import type { PamExecutionMode } from './policy';

export interface GraphEnv {
  ENTRA_EXT_TENANT_ID?: string;
  ENTRA_EXT_CLIENT_ID?: string;
  ENTRA_EXT_CLIENT_SECRET?: string;
  ENTRA_EXT_AUTHORITY?: string;
  PRIVILEGED_GROUP_ID?: string;
}

export interface GraphCallResult {
  ok: boolean;
  status: number;
  requestId?: string;
  executionMode: PamExecutionMode;
  json?: Record<string, unknown>;
  error?: string;
}

export function isEntraGraphConfigured(env: GraphEnv): boolean {
  return Boolean(
    env.ENTRA_EXT_TENANT_ID && env.ENTRA_EXT_CLIENT_ID && env.ENTRA_EXT_CLIENT_SECRET
  );
}

export async function getGraphAppToken(env: GraphEnv): Promise<string | null> {
  if (!isEntraGraphConfigured(env)) {
    return null;
  }
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(
    env.ENTRA_EXT_TENANT_ID!
  )}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: env.ENTRA_EXT_CLIENT_ID!,
    client_secret: env.ENTRA_EXT_CLIENT_SECRET!,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials'
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token?: string };
  return data.access_token || null;
}

export async function callGraph(
  token: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{
  ok: boolean;
  status: number;
  requestId?: string;
  json?: Record<string, unknown>;
  text?: string;
}> {
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const requestId =
    res.headers.get('request-id') || res.headers.get('x-ms-request-id') || undefined;
  let json: Record<string, unknown> | undefined;
  let text: string | undefined;
  try {
    text = await res.text();
    if (text) {
      json = JSON.parse(text) as Record<string, unknown>;
    }
  } catch {
    // 204 No Content is common for $ref / revokeSignInSessions
  }
  return { ok: res.ok, status: res.status, requestId, json, text };
}

export async function lookupEntraUser(
  env: GraphEnv,
  userId: string
): Promise<GraphCallResult> {
  if (!isEntraGraphConfigured(env) || !userId) {
    return {
      ok: true,
      status: 200,
      executionMode: 'sandbox-fallback'
    };
  }
  try {
    const token = await getGraphAppToken(env);
    if (!token) {
      return {
        ok: false,
        status: 502,
        executionMode: 'entra-external-id',
        error: 'Failed to acquire Microsoft Graph app token'
      };
    }
    const gRes = await callGraph(
      token,
      'GET',
      `/users/${encodeURIComponent(userId)}?$select=id,displayName,mail,accountEnabled`
    );
    return {
      ok: gRes.ok,
      status: gRes.status,
      requestId: gRes.requestId,
      executionMode: 'entra-external-id',
      json: gRes.json
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      executionMode: 'entra-external-id',
      error: err instanceof Error ? err.message : 'Graph user lookup failed'
    };
  }
}

export async function addPrivilegedMembership(
  env: GraphEnv,
  userId: string
): Promise<GraphCallResult> {
  const groupId = env.PRIVILEGED_GROUP_ID;
  if (!isEntraGraphConfigured(env) || !groupId || !userId) {
    return {
      ok: true,
      status: 200,
      executionMode: 'sandbox-fallback'
    };
  }

  try {
    const token = await getGraphAppToken(env);
    if (!token) {
      return {
        ok: false,
        status: 502,
        executionMode: 'entra-external-id',
        error: 'Failed to acquire Microsoft Graph app token'
      };
    }
    const gRes = await callGraph(
      token,
      'POST',
      `/groups/${encodeURIComponent(groupId)}/members/$ref`,
      { '@odata.id': `https://graph.microsoft.com/v1.0/directoryObjects/${userId}` }
    );
    const alreadyMember =
      gRes.status === 400 &&
      (gRes.text?.includes('added object references already exist') ?? true);
    return {
      ok: gRes.ok || alreadyMember,
      status: gRes.status,
      requestId: gRes.requestId,
      executionMode: 'entra-external-id',
      json: gRes.json,
      error: gRes.ok || alreadyMember ? undefined : `Graph addGroupMember HTTP ${gRes.status}`
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      executionMode: 'entra-external-id',
      error: err instanceof Error ? err.message : 'addGroupMember failed'
    };
  }
}

export async function revokePrivilegedMembership(
  env: GraphEnv,
  userId: string
): Promise<GraphCallResult> {
  const groupId = env.PRIVILEGED_GROUP_ID;
  if (!isEntraGraphConfigured(env) || !groupId || !userId) {
    return {
      ok: true,
      status: 204,
      executionMode: 'sandbox-fallback'
    };
  }

  try {
    const token = await getGraphAppToken(env);
    if (!token) {
      return {
        ok: false,
        status: 502,
        executionMode: 'entra-external-id',
        error: 'Failed to acquire Microsoft Graph app token'
      };
    }
    const gRes = await callGraph(
      token,
      'DELETE',
      `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/$ref`
    );
    const ok = gRes.ok || gRes.status === 204 || gRes.status === 404;
    return {
      ok,
      status: gRes.status,
      requestId: gRes.requestId,
      executionMode: 'entra-external-id',
      error: ok ? undefined : `Graph removeGroupMember HTTP ${gRes.status}`
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      executionMode: 'entra-external-id',
      error: err instanceof Error ? err.message : 'removeGroupMember failed'
    };
  }
}

export async function revokeUserSignInSessions(
  env: GraphEnv,
  userId: string
): Promise<GraphCallResult> {
  if (!isEntraGraphConfigured(env) || !userId) {
    return {
      ok: true,
      status: 200,
      executionMode: 'sandbox-fallback'
    };
  }

  try {
    const token = await getGraphAppToken(env);
    if (!token) {
      return {
        ok: false,
        status: 502,
        executionMode: 'entra-external-id',
        error: 'Failed to acquire Microsoft Graph app token'
      };
    }
    const revRes = await callGraph(
      token,
      'POST',
      `/users/${encodeURIComponent(userId)}/revokeSignInSessions`
    );
    return {
      ok: revRes.ok,
      status: revRes.status,
      requestId: revRes.requestId,
      executionMode: 'entra-external-id',
      json: revRes.json,
      error: revRes.ok ? undefined : `Graph revokeSignInSessions HTTP ${revRes.status}`
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      executionMode: 'entra-external-id',
      error: err instanceof Error ? err.message : 'revokeSignInSessions failed'
    };
  }
}
