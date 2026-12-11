import type { WorkforceJourneyEnv } from '../lib/idpAdapter';
import {
  extractBearerToken,
  parseJsonBodyWithLimit,
  sanitizeSessionId,
  verifyWorkforceJourneyJwt,
  type WorkforceJourneyJwtPayload
} from '../lib/workforceJourneyCrypto';
import {
  approvePamRequest,
  createPamRequest,
  denyPamRequest,
  expireDuePamRequests,
  listSessionPamRequests,
  revokePamRequest
} from './service';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

async function authenticatePamRequest(
  request: Request,
  env: WorkforceJourneyEnv,
  opts: { approver?: boolean } = {}
): Promise<
  | { ok: true; claims: WorkforceJourneyJwtPayload; sessionId: string; isApprover: boolean }
  | { ok: false; response: Response }
> {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, response: jsonResponse({ error: 'Unauthorized' }, 401) };
  }

  const verified = await verifyWorkforceJourneyJwt(token, env.LAB1_JWT_SECRET, env.ENVIRONMENT);
  if (!verified.valid || !verified.decoded) {
    return {
      ok: false,
      response: jsonResponse(
        { error: verified.expired ? 'Token expired' : 'Unauthorized' },
        401
      )
    };
  }

  const claims = verified.decoded.payload;
  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  const isApprover = roles.includes('Audit Approver');
  if (opts.approver && !isApprover) {
    return { ok: false, response: jsonResponse({ error: 'Approvers only' }, 403) };
  }

  const sessionId = sanitizeSessionId(
    request.headers.get('X-Session-Id') || claims.sid
  );
  if (claims.sid && claims.sid !== sessionId) {
    return { ok: false, response: jsonResponse({ error: 'Session mismatch' }, 403) };
  }

  return { ok: true, claims, sessionId, isApprover };
}

function extractRequestIdFromPath(pathname: string): string | null {
  const match = pathname.match(/\/requests\/([^/]+)\/(approve|deny|revoke)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export async function onPamRequestsGet(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const auth = await authenticatePamRequest(context.request, context.env);
  if (!auth.ok) return auth.response;

  const requests = await listSessionPamRequests(context.env, auth.sessionId, {
    requesterObjectId: auth.claims.sub,
    isApprover: auth.isApprover
  });
  return jsonResponse({ requests });
}

export async function onPamRequestsPost(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const auth = await authenticatePamRequest(context.request, context.env);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBodyWithLimit<{
    justification?: string;
    ticket?: string;
    durationMinutes?: number;
  }>(context.request, { allowEmpty: false });
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.message }, parsed.status);
  }

  const result = await createPamRequest(context.env, {
    sessionId: auth.sessionId,
    requesterObjectId: auth.claims.sub,
    requesterUpn: auth.claims.email,
    justification: parsed.body.justification || '',
    ticket: parsed.body.ticket,
    durationMinutes: parsed.body.durationMinutes,
    enforceSingleOpen: true
  });

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result.data, result.status);
}

export async function onPamApprovePost(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const auth = await authenticatePamRequest(context.request, context.env, { approver: true });
  if (!auth.ok) return auth.response;

  const id = extractRequestIdFromPath(new URL(context.request.url).pathname);
  if (!id) {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const result = await approvePamRequest(context.env, {
    sessionId: auth.sessionId,
    requestId: id,
    approverObjectId: auth.claims.sub
  });
  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result.data, result.status);
}

export async function onPamDenyPost(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const auth = await authenticatePamRequest(context.request, context.env, { approver: true });
  if (!auth.ok) return auth.response;

  const id = extractRequestIdFromPath(new URL(context.request.url).pathname);
  if (!id) {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const result = await denyPamRequest(context.env, {
    sessionId: auth.sessionId,
    requestId: id,
    approverObjectId: auth.claims.sub
  });
  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result.data, result.status);
}

export async function onPamRevokePost(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const auth = await authenticatePamRequest(context.request, context.env);
  if (!auth.ok) return auth.response;

  const id = extractRequestIdFromPath(new URL(context.request.url).pathname);
  if (!id) {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const result = await revokePamRequest(context.env, {
    sessionId: auth.sessionId,
    requestId: id,
    actorObjectId: auth.claims.sub,
    isApprover: auth.isApprover
  });
  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  return jsonResponse(result.data, result.status);
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b))
  ]);
  const ua = new Uint8Array(ha);
  const ub = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i]! ^ ub[i]!;
  return diff === 0 && a.length === b.length;
}

export async function onPamCronExpireGet(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const secret = context.env.CRON_SECRET || (typeof process !== 'undefined' ? process.env.CRON_SECRET : undefined);
  const authHeader = context.request.headers.get('authorization') || '';
  if (!secret || !(await constantTimeEqual(authHeader, `Bearer ${secret}`))) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const rawSid = context.request.headers.get('X-Session-Id') || new URL(context.request.url).searchParams.get('sessionId');
  const sessionId = rawSid ? sanitizeSessionId(rawSid) : undefined;
  const result = await expireDuePamRequests(context.env, { sessionId });
  if (result.conflicts > 0 && result.expired === 0) {
    return jsonResponse({ error: 'Store changed, retry' }, 409);
  }
  return jsonResponse({ expired: result.expired });
}
