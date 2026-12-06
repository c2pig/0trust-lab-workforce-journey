import {
  addPrivilegedMembership,
  isEntraGraphConfigured,
  revokePrivilegedMembership,
  type GraphEnv
} from './graph-membership';
import {
  clampDuration,
  dueForExpiry,
  hasOpenRequest,
  type PamAccessRequest,
  type PamExecutionMode
} from './policy';
import {
  getPamRequestById,
  listPamRequests,
  listTrackedPamSessions,
  PamStoreConflictError,
  savePamRequests,
  type PamStoreEnv
} from './store';

export interface PamEnv extends PamStoreEnv, GraphEnv {
  MAX_ACTIVATION_MINUTES?: string;
  CRON_SECRET?: string;
}

export type PamServiceErrorCode =
  | 'VALIDATION_ERROR'
  | 'OPEN_REQUEST_EXISTS'
  | 'NOT_FOUND'
  | 'INVALID_STATE'
  | 'SELF_APPROVAL_FORBIDDEN'
  | 'FORBIDDEN'
  | 'STORE_CONFLICT'
  | 'GRAPH_ERROR';

export interface PamServiceResult<T> {
  ok: boolean;
  status: number;
  errorCode?: PamServiceErrorCode;
  error?: string;
  data?: T;
}

export function resolveExecutionMode(env: GraphEnv): PamExecutionMode {
  return isEntraGraphConfigured(env) ? 'entra-external-id' : 'sandbox-fallback';
}

export async function listSessionPamRequests(
  env: PamEnv,
  sessionId: string,
  filter?: { requesterObjectId?: string; isApprover?: boolean }
): Promise<PamAccessRequest[]> {
  const loaded = await listPamRequests(env, sessionId);
  if (filter?.isApprover || !filter?.requesterObjectId) {
    return loaded.requests;
  }
  return loaded.requests.filter((item) => item.requesterObjectId === filter.requesterObjectId);
}

export async function createPamRequest(
  env: PamEnv,
  input: {
    sessionId: string;
    requestId?: string;
    requesterObjectId: string;
    requesterUpn: string;
    justification: string;
    ticket?: string;
    durationMinutes?: number;
    enforceSingleOpen?: boolean;
  }
): Promise<PamServiceResult<{ request: PamAccessRequest }>> {
  const justification = (input.justification || '').trim();
  if (justification.length < 3) {
    return {
      ok: false,
      status: 400,
      errorCode: 'VALIDATION_ERROR',
      error: 'justification required'
    };
  }

  const loaded = await listPamRequests(env, input.sessionId);
  if (input.enforceSingleOpen !== false && hasOpenRequest(loaded.requests, input.requesterObjectId)) {
    return {
      ok: false,
      status: 409,
      errorCode: 'OPEN_REQUEST_EXISTS',
      error: 'An open request already exists'
    };
  }

  const created: PamAccessRequest = {
    id: input.requestId || `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
    sessionId: input.sessionId,
    requesterObjectId: input.requesterObjectId,
    requesterUpn: input.requesterUpn,
    justification,
    ticket: input.ticket ? String(input.ticket) : undefined,
    requestedDurationMinutes: clampDuration(
      Number(input.durationMinutes),
      env.MAX_ACTIVATION_MINUTES
    ),
    status: 'pending',
    executionMode: resolveExecutionMode(env)
  };

  loaded.requests.push(created);
  try {
    await savePamRequests(env, input.sessionId, loaded.requests, loaded.version);
  } catch (err) {
    if (err instanceof PamStoreConflictError) {
      return {
        ok: false,
        status: 409,
        errorCode: 'STORE_CONFLICT',
        error: 'Store changed, retry'
      };
    }
    throw err;
  }

  return { ok: true, status: 201, data: { request: created } };
}

export async function approvePamRequest(
  env: PamEnv,
  input: {
    sessionId: string;
    requestId: string;
    approverObjectId: string;
    requesterObjectIdForGraph?: string;
  }
): Promise<PamServiceResult<{ request: PamAccessRequest }>> {
  const loaded = await getPamRequestById(env, input.sessionId, input.requestId);
  if (!loaded) {
    return { ok: false, status: 404, errorCode: 'NOT_FOUND', error: 'Not found' };
  }
  if (loaded.request.status !== 'pending') {
    return {
      ok: false,
      status: 409,
      errorCode: 'INVALID_STATE',
      error: 'Not pending'
    };
  }
  if (
    loaded.request.requesterObjectId.toLowerCase() === input.approverObjectId.toLowerCase()
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: 'SELF_APPROVAL_FORBIDDEN',
      error: 'Cannot approve your own request'
    };
  }

  const graphTargetId = input.requesterObjectIdForGraph || loaded.request.requesterObjectId;
  const graphResult = await addPrivilegedMembership(env, graphTargetId);
  if (!graphResult.ok) {
    return {
      ok: false,
      status: 502,
      errorCode: 'GRAPH_ERROR',
      error: graphResult.error || 'Failed to grant group membership'
    };
  }

  const now = new Date();
  const isEntraGraph =
    graphResult.executionMode === 'entra-external-id' && Boolean(env.PRIVILEGED_GROUP_ID);
  loaded.request.status = 'active';
  loaded.request.approverObjectId = input.approverObjectId;
  loaded.request.approvedAt = now.toISOString();
  loaded.request.expiresAt = new Date(
    now.getTime() + loaded.request.requestedDurationMinutes * 60_000
  ).toISOString();
  loaded.request.graphMemberAdded = isEntraGraph;
  loaded.request.graphRequestId = graphResult.requestId;
  loaded.request.executionMode = graphResult.executionMode;

  try {
    await savePamRequests(env, input.sessionId, loaded.all, loaded.version);
  } catch (err) {
    if (isEntraGraph) {
      await revokePrivilegedMembership(env, graphTargetId);
    }
    if (err instanceof PamStoreConflictError) {
      return {
        ok: false,
        status: 409,
        errorCode: 'STORE_CONFLICT',
        error: 'Store changed, retry'
      };
    }
    throw err;
  }

  return { ok: true, status: 200, data: { request: loaded.request } };
}

export async function denyPamRequest(
  env: PamEnv,
  input: {
    sessionId: string;
    requestId: string;
    approverObjectId: string;
  }
): Promise<PamServiceResult<{ request: PamAccessRequest }>> {
  const loaded = await getPamRequestById(env, input.sessionId, input.requestId);
  if (!loaded) {
    return { ok: false, status: 404, errorCode: 'NOT_FOUND', error: 'Not found' };
  }
  if (loaded.request.status !== 'pending') {
    return {
      ok: false,
      status: 409,
      errorCode: 'INVALID_STATE',
      error: 'Not pending'
    };
  }

  loaded.request.status = 'denied';
  loaded.request.approverObjectId = input.approverObjectId;
  loaded.request.deniedAt = new Date().toISOString();
  loaded.request.executionMode = resolveExecutionMode(env);

  try {
    await savePamRequests(env, input.sessionId, loaded.all, loaded.version);
  } catch (err) {
    if (err instanceof PamStoreConflictError) {
      return {
        ok: false,
        status: 409,
        errorCode: 'STORE_CONFLICT',
        error: 'Store changed, retry'
      };
    }
    throw err;
  }

  return { ok: true, status: 200, data: { request: loaded.request } };
}

export async function revokePamRequest(
  env: PamEnv,
  input: {
    sessionId: string;
    requestId: string;
    actorObjectId: string;
    isApprover?: boolean;
  }
): Promise<PamServiceResult<{ request: PamAccessRequest }>> {
  const loaded = await getPamRequestById(env, input.sessionId, input.requestId);
  if (!loaded) {
    return { ok: false, status: 404, errorCode: 'NOT_FOUND', error: 'Not found' };
  }
  const allowed =
    Boolean(input.isApprover) ||
    input.actorObjectId.toLowerCase() === loaded.request.requesterObjectId.toLowerCase();
  if (!allowed) {
    return { ok: false, status: 403, errorCode: 'FORBIDDEN', error: 'Forbidden' };
  }
  if (loaded.request.status !== 'active') {
    return {
      ok: false,
      status: 409,
      errorCode: 'INVALID_STATE',
      error: 'Not active'
    };
  }

  if (loaded.request.graphMemberAdded) {
    const removed = await revokePrivilegedMembership(env, loaded.request.requesterObjectId);
    if (!removed.ok) {
      return {
        ok: false,
        status: 502,
        errorCode: 'GRAPH_ERROR',
        error: removed.error || 'Failed to revoke group membership'
      };
    }
    loaded.request.graphRequestId = removed.requestId || loaded.request.graphRequestId;
  }

  loaded.request.status = 'revoked';
  loaded.request.revokedAt = new Date().toISOString();
  loaded.request.graphMemberAdded = false;

  try {
    await savePamRequests(env, input.sessionId, loaded.all, loaded.version);
  } catch (err) {
    if (err instanceof PamStoreConflictError) {
      return {
        ok: false,
        status: 409,
        errorCode: 'STORE_CONFLICT',
        error: 'Store changed, retry'
      };
    }
    throw err;
  }

  return { ok: true, status: 200, data: { request: loaded.request } };
}

export async function revokeAllSessionPamRequests(
  env: PamEnv,
  sessionId: string
): Promise<{ revokedCount: number; graphRequestId?: string }> {
  const loaded = await listPamRequests(env, sessionId);
  let revokedCount = 0;
  let graphRequestId: string | undefined;
  const nowIso = new Date().toISOString();

  for (const request of loaded.requests) {
    if (request.status === 'active' || request.status === 'pending') {
      if (request.graphMemberAdded) {
        const removed = await revokePrivilegedMembership(env, request.requesterObjectId);
        if (removed.requestId) graphRequestId = removed.requestId;
        request.graphMemberAdded = false;
      }
      request.status = 'revoked';
      request.revokedAt = nowIso;
      revokedCount += 1;
    }
  }

  if (revokedCount > 0) {
    try {
      await savePamRequests(env, sessionId, loaded.requests, loaded.version);
    } catch {
      // Best-effort sync on CAEP logout
    }
  }

  return { revokedCount, graphRequestId };
}

export async function expireDuePamRequests(
  env: PamEnv,
  options?: { sessionId?: string; now?: Date }
): Promise<{ expired: number; conflicts: number }> {
  const now = options?.now ?? new Date();
  const sessionIds = options?.sessionId
    ? [options.sessionId]
    : await listTrackedPamSessions(env);

  let expired = 0;
  let conflicts = 0;

  for (const sid of sessionIds) {
    const loaded = await listPamRequests(env, sid);
    const due = dueForExpiry(loaded.requests, now);
    if (due.length === 0) continue;

    let sessionExpired = 0;
    for (const request of due) {
      if (request.graphMemberAdded) {
        const removed = await revokePrivilegedMembership(env, request.requesterObjectId);
        if (!removed.ok) {
          continue;
        }
        if (removed.requestId) request.graphRequestId = removed.requestId;
      }
      request.status = 'expired';
      request.expiredAt = now.toISOString();
      request.graphMemberAdded = false;
      sessionExpired += 1;
    }

    if (sessionExpired > 0) {
      try {
        await savePamRequests(env, sid, loaded.requests, loaded.version);
        expired += sessionExpired;
      } catch (err) {
        if (err instanceof PamStoreConflictError) {
          conflicts += 1;
        } else {
          throw err;
        }
      }
    }
  }

  return { expired, conflicts };
}
