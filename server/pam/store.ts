import type { PamAccessRequest } from './policy';

export interface PamKVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface PamStoreEnv {
  STATE_KV?: PamKVNamespace;
}

export interface PamRequestsFile {
  version: number;
  requests: PamAccessRequest[];
}

export class PamStoreConflictError extends Error {
  constructor() {
    super('PAM request store version conflict');
    this.name = 'PamStoreConflictError';
  }
}

export const PAM_REQUEST_TTL_SECONDS = 3600;
const PAM_SESSIONS_INDEX_KEY = 'lab1:pam:sessions';

const ephemeralPamStore = new Map<string, { value: string; expiresAt: number }>();

function getEphemeral(key: string): string | null {
  const entry = ephemeralPamStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ephemeralPamStore.delete(key);
    return null;
  }
  return entry.value;
}

function putEphemeral(key: string, value: string, ttlSeconds: number): void {
  ephemeralPamStore.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export function pamSessionKey(sessionId: string): string {
  return `lab1:pam:${sessionId}`;
}

async function kvGet(env: PamStoreEnv, key: string): Promise<string | null> {
  if (env.STATE_KV) {
    return env.STATE_KV.get(key);
  }
  return getEphemeral(key);
}

async function kvPut(
  env: PamStoreEnv,
  key: string,
  value: string,
  ttlSeconds: number
): Promise<void> {
  if (env.STATE_KV) {
    await env.STATE_KV.put(key, value, { expirationTtl: ttlSeconds });
    return;
  }
  putEphemeral(key, value, ttlSeconds);
}

export async function listTrackedPamSessions(env: PamStoreEnv): Promise<string[]> {
  const raw = await kvGet(env, PAM_SESSIONS_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

async function trackPamSession(env: PamStoreEnv, sessionId: string): Promise<void> {
  const existing = await listTrackedPamSessions(env);
  if (!existing.includes(sessionId)) {
    const updated = [...existing.slice(-99), sessionId];
    await kvPut(env, PAM_SESSIONS_INDEX_KEY, JSON.stringify(updated), PAM_REQUEST_TTL_SECONDS);
  }
}

export async function listPamRequests(
  env: PamStoreEnv,
  sessionId: string
): Promise<PamRequestsFile> {
  const raw = await kvGet(env, pamSessionKey(sessionId));
  if (!raw) {
    return { version: 0, requests: [] };
  }
  try {
    const parsed = JSON.parse(raw) as PamRequestsFile;
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 0,
      requests: Array.isArray(parsed.requests)
        ? parsed.requests.map((item) => ({ ...item }))
        : []
    };
  } catch {
    return { version: 0, requests: [] };
  }
}

export async function savePamRequests(
  env: PamStoreEnv,
  sessionId: string,
  requests: PamAccessRequest[],
  expectedVersion: number
): Promise<number> {
  const current = await listPamRequests(env, sessionId);
  if (current.version !== expectedVersion) {
    throw new PamStoreConflictError();
  }
  const nextVersion = expectedVersion + 1;
  const payload: PamRequestsFile = { version: nextVersion, requests };
  await kvPut(env, pamSessionKey(sessionId), JSON.stringify(payload), PAM_REQUEST_TTL_SECONDS);
  await trackPamSession(env, sessionId);
  return nextVersion;
}

export async function getPamRequestById(
  env: PamStoreEnv,
  sessionId: string,
  id: string
): Promise<{ all: PamAccessRequest[]; version: number; request: PamAccessRequest } | null> {
  const loaded = await listPamRequests(env, sessionId);
  const request = loaded.requests.find((item) => item.id === id);
  if (!request) {
    return null;
  }
  return { all: loaded.requests, version: loaded.version, request };
}

export function resetEphemeralPamStore(): void {
  ephemeralPamStore.clear();
}
