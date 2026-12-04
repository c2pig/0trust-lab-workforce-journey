import {
  isEntraGraphConfigured,
  lookupEntraUser,
  revokeUserSignInSessions
} from '../pam/graph-membership';
import type { PamAccessRequest, PamExecutionMode } from '../pam/policy';
import {
  approvePamRequest,
  createPamRequest,
  revokeAllSessionPamRequests
} from '../pam/service';

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface WorkforceJourneyEnv {
  STATE_KV?: KVNamespace;
  ENVIRONMENT?: string;
  LAB1_JWT_SECRET?: string;
  OTLP_ENDPOINT?: string;
  OTLP_AUTH_HEADER?: string;
  // Entra External ID (CIAM) + Microsoft Graph + Optional external PAM_API_URL override
  ENTRA_EXT_TENANT_ID?: string;
  ENTRA_EXT_CLIENT_ID?: string;
  ENTRA_EXT_CLIENT_SECRET?: string;
  ENTRA_EXT_AUTHORITY?: string; // e.g. https://<subdomain>.ciamlogin.com/<tenantId>/v2.0
  PRIVILEGED_GROUP_ID?: string;
  PAM_API_URL?: string;
  PAM_API_TOKEN?: string;
  CRON_SECRET?: string;
  MAX_ACTIVATION_MINUTES?: string;
}

export type WorkforceJourneyIdpMode = 'edge-webcrypto' | 'entra-external-id';

export interface ScimUserRecord {
  schemas: string[];
  id: string;
  userName: string;
  displayName: string;
  department: string;
  active: boolean;
  status: 'ACTIVE' | 'REVOKED';
  roles: string[];
  active_jtis: string[];
  provisioned_at: string;
  revoked_at?: string;
  idp_adapter: WorkforceJourneyIdpMode;
  entra_oid?: string;
  privileged_group_active?: boolean;
  graph_request_id?: string;
}

export interface ProvisionUserInput {
  sessionId: string;
  personaId: string;
  email: string;
  displayName: string;
  department: string;
  roles: string[];
  sessionJti: string;
  entraOid?: string;
}

export interface ElevateJitInput {
  sessionId: string;
  jitJti: string;
  requestId?: string;
  requesterObjectId?: string;
  requesterUpn?: string;
  approverObjectId?: string;
  entraOid?: string;
  justification: string;
  ttlSeconds: number;
}

export interface RevokeSessionsInput {
  sessionId: string;
  jtiList: string[];
  reason: string;
  entraOid?: string;
}

export interface IdpAdapter {
  readonly mode: WorkforceJourneyIdpMode;
  readonly executionMode: PamExecutionMode;
  provisionUser(input: ProvisionUserInput): Promise<{
    scim_record: ScimUserRecord;
    storage: 'cloudflare-kv' | 'ephemeral-edge';
    external_sync: string;
    execution_mode: PamExecutionMode;
    graph_request_id?: string;
  }>;
  elevateJit(input: ElevateJitInput): Promise<{
    scim_record: ScimUserRecord | null;
    external_sync: string;
    execution_mode: PamExecutionMode;
    graph_request_id?: string;
    pam_api_status?: string;
    pam_request?: PamAccessRequest;
  }>;
  isJtiRevoked(sessionId: string, jti: string): Promise<boolean>;
  revokeSessions(input: RevokeSessionsInput): Promise<{
    revoked_jtis: string[];
    external_sync: string;
    execution_mode: PamExecutionMode;
    storage: 'cloudflare-kv' | 'ephemeral-edge';
    graph_request_id?: string;
  }>;
  getDirectoryRecord(sessionId: string): Promise<ScimUserRecord | null>;
}

const SESSION_TTL_SECONDS = 3600; // 1 hour per-visitor isolated state
export const JIT_REQUEST_TTL_SECONDS = 3600; // 1 hour per-visitor isolated state

export interface JitRequestRecord {
  request_id: string;
  session_id: string;
  status: 'PENDING' | 'APPROVED' | 'DENIED';
  requester: {
    sub: string;
    email: string;
    name: string;
    department: string;
    base_roles: string[];
    session_jti: string;
    entra_oid?: string;
  };
  requested_roles: string[];
  requested_scope: 'admin:temp';
  justification: string;
  ttl_seconds: number;
  sod_check: {
    rule_id: 'SOD-FIN-001';
    status: 'PASS';
    checked_at: string;
  };
  idp_mode: WorkforceJourneyIdpMode;
  created_at: string;
  decided_at?: string;
  decided_by?: string;
  decision_reason?: string;
  jit_jti?: string;
}

// Isolate-scoped ephemeral fallback stores when STATE_KV is not bound (e.g., local Wrangler without KV)
const ephemeralDirStore = new Map<string, { value: string; expiresAt: number }>();
const ephemeralRevokedStore = new Map<string, { value: string; expiresAt: number }>();
const ephemeralJitReqStore = new Map<string, { value: string; expiresAt: number }>();

function getEphemeral(store: Map<string, { value: string; expiresAt: number }>, key: string): string | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.value;
}

function putEphemeral(
  store: Map<string, { value: string; expiresAt: number }>,
  key: string,
  value: string,
  ttlSeconds: number
): void {
  store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export function dirKey(sessionId: string): string {
  return `lab1:dir:${sessionId}`;
}

export function revokedKey(sessionId: string, jti: string): string {
  return `lab1:revoked:${sessionId}:${jti}`;
}

export function jitRequestKey(sessionId: string, requestId: string): string {
  return `lab1:jit-req:${sessionId}:${requestId}`;
}

export async function saveJitRequestRecord(
  env: WorkforceJourneyEnv,
  sessionId: string,
  record: JitRequestRecord
): Promise<'cloudflare-kv' | 'ephemeral-edge'> {
  const key = jitRequestKey(sessionId, record.request_id);
  const serialized = JSON.stringify(record);
  if (env.STATE_KV) {
    await env.STATE_KV.put(key, serialized, { expirationTtl: JIT_REQUEST_TTL_SECONDS });
    return 'cloudflare-kv';
  }
  putEphemeral(ephemeralJitReqStore, key, serialized, JIT_REQUEST_TTL_SECONDS);
  return 'ephemeral-edge';
}

export async function getJitRequestRecord(
  env: WorkforceJourneyEnv,
  sessionId: string,
  requestId: string
): Promise<JitRequestRecord | null> {
  const key = jitRequestKey(sessionId, requestId);
  const raw = env.STATE_KV
    ? await env.STATE_KV.get(key)
    : getEphemeral(ephemeralJitReqStore, key);
  return raw ? (JSON.parse(raw) as JitRequestRecord) : null;
}

export function isEntraExternalConfigured(env: WorkforceJourneyEnv): boolean {
  return isEntraGraphConfigured(env);
}

export function createIdpAdapter(
  env: WorkforceJourneyEnv,
  requestedMode?: 'sandbox' | 'entra-external-id'
): IdpAdapter {
  const useEntra = requestedMode === 'entra-external-id' && isEntraExternalConfigured(env);
  const mode: WorkforceJourneyIdpMode = useEntra ? 'entra-external-id' : 'edge-webcrypto';
  const executionMode: PamExecutionMode = useEntra ? 'entra-external-id' : 'sandbox-fallback';

  return {
    mode,
    executionMode,

    async provisionUser(input: ProvisionUserInput) {
      const now = new Date().toISOString();
      let graphRequestId: string | undefined;
      let externalSync = 'Edge WebCrypto + Firestore/KV ($0/mo default)';

      if (mode === 'entra-external-id' && input.entraOid) {
        const gRes = await lookupEntraUser(env, input.entraOid);
        graphRequestId = gRes.requestId;
        externalSync = gRes.ok
          ? `Microsoft Graph GET /users/${input.entraOid} (HTTP ${gRes.status})`
          : `Microsoft Graph user lookup returned HTTP ${gRes.status}`;
      }

      const scimRecord: ScimUserRecord = {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        id: input.entraOid ? input.entraOid : `scim_${input.personaId}`,
        userName: input.email,
        displayName: input.displayName,
        department: input.department,
        active: true,
        status: 'ACTIVE',
        roles: input.roles,
        active_jtis: [input.sessionJti],
        provisioned_at: now,
        idp_adapter: mode,
        entra_oid: input.entraOid,
        privileged_group_active: false,
        graph_request_id: graphRequestId
      };

      if (env.STATE_KV) {
        await env.STATE_KV.put(dirKey(input.sessionId), JSON.stringify(scimRecord), {
          expirationTtl: SESSION_TTL_SECONDS
        });
      } else {
        putEphemeral(ephemeralDirStore, dirKey(input.sessionId), JSON.stringify(scimRecord), SESSION_TTL_SECONDS);
      }

      return {
        scim_record: scimRecord,
        storage: env.STATE_KV ? 'cloudflare-kv' : 'ephemeral-edge',
        external_sync: externalSync,
        execution_mode: executionMode,
        graph_request_id: graphRequestId
      };
    },

    async elevateJit(input: ElevateJitInput) {
      let graphRequestId: string | undefined;
      let pamApiStatus = 'in-repo-pam:pending';
      let externalSync = 'In-Repo PAM 15m JIT Token minted';
      let privilegedGroupActive = false;
      let pamRequest: PamAccessRequest | undefined;

      // 1. Optional external PAM_API_URL override if explicitly configured
      if (env.PAM_API_URL && input.entraOid) {
        try {
          const pamRes = await fetch(`${env.PAM_API_URL.replace(/\/$/, '')}/api/requests`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(env.PAM_API_TOKEN ? { Authorization: `Bearer ${env.PAM_API_TOKEN}` } : {})
            },
            body: JSON.stringify({
              userId: input.entraOid,
              justification: input.justification,
              durationMinutes: Math.round(input.ttlSeconds / 60)
            })
          });
          pamApiStatus = `external-pam-api HTTP ${pamRes.status}`;
        } catch {
          pamApiStatus = 'external-pam-api unreachable (in-repo PAM active)';
        }
      }

      // 2. Execute against in-repo PAM service by default (with Graph membership when Entra is configured)
      const requesterObjectId = input.requesterObjectId || input.entraOid || 'maya-lin';
      const requesterUpn = input.requesterUpn || 'maya.lin@acme-corp.io';
      const approverObjectId = input.approverObjectId || 'marcus-chen';
      const pamEnv = useEntra ? env : { ...env, ENTRA_EXT_CLIENT_SECRET: undefined };

      if (input.requestId) {
        let approved = await approvePamRequest(pamEnv, {
          sessionId: input.sessionId,
          requestId: input.requestId,
          approverObjectId,
          requesterObjectIdForGraph: input.entraOid
        });
        if (!approved.ok && approved.errorCode === 'NOT_FOUND') {
          await createPamRequest(pamEnv, {
            sessionId: input.sessionId,
            requestId: input.requestId,
            requesterObjectId,
            requesterUpn,
            justification: input.justification,
            durationMinutes: Math.max(1, Math.round(input.ttlSeconds / 60)),
            enforceSingleOpen: false
          });
          approved = await approvePamRequest(pamEnv, {
            sessionId: input.sessionId,
            requestId: input.requestId,
            approverObjectId,
            requesterObjectIdForGraph: input.entraOid
          });
        }
        if (approved.ok && approved.data) {
          pamRequest = approved.data.request;
          pamApiStatus = `in-repo-pam:${pamRequest.status}`;
          graphRequestId = pamRequest.graphRequestId;
          privilegedGroupActive = Boolean(pamRequest.graphMemberAdded);
        } else {
          pamApiStatus = `in-repo-pam:${approved.errorCode || 'error'}`;
        }
      } else {
        const created = await createPamRequest(pamEnv, {
          sessionId: input.sessionId,
          requesterObjectId,
          requesterUpn,
          justification: input.justification,
          durationMinutes: Math.max(1, Math.round(input.ttlSeconds / 60)),
          enforceSingleOpen: false
        });
        if (created.ok && created.data) {
          const approved = await approvePamRequest(pamEnv, {
            sessionId: input.sessionId,
            requestId: created.data.request.id,
            approverObjectId,
            requesterObjectIdForGraph: input.entraOid
          });
          if (approved.ok && approved.data) {
            pamRequest = approved.data.request;
            pamApiStatus = `in-repo-pam:${pamRequest.status}`;
            graphRequestId = pamRequest.graphRequestId;
            privilegedGroupActive = Boolean(pamRequest.graphMemberAdded);
          }
        }
      }

      if (useEntra && input.entraOid && env.PRIVILEGED_GROUP_ID) {
        externalSync = privilegedGroupActive
          ? `Graph group add (${env.PRIVILEGED_GROUP_ID}) active`
          : `In-Repo PAM active (Graph group ${env.PRIVILEGED_GROUP_ID})`;
      }

      let updated: ScimUserRecord | null = null;
      const raw = env.STATE_KV
        ? await env.STATE_KV.get(dirKey(input.sessionId))
        : getEphemeral(ephemeralDirStore, dirKey(input.sessionId));
      if (raw) {
        const record = JSON.parse(raw) as ScimUserRecord;
        if (!record.active_jtis.includes(input.jitJti)) {
          record.active_jtis.push(input.jitJti);
        }
        record.privileged_group_active = privilegedGroupActive || record.privileged_group_active;
        if (graphRequestId) record.graph_request_id = graphRequestId;
        if (env.STATE_KV) {
          await env.STATE_KV.put(dirKey(input.sessionId), JSON.stringify(record), {
            expirationTtl: SESSION_TTL_SECONDS
          });
        } else {
          putEphemeral(ephemeralDirStore, dirKey(input.sessionId), JSON.stringify(record), SESSION_TTL_SECONDS);
        }
        updated = record;
      }

      return {
        scim_record: updated,
        external_sync: externalSync,
        execution_mode: executionMode,
        graph_request_id: graphRequestId,
        pam_api_status: pamApiStatus,
        pam_request: pamRequest
      };
    },

    async isJtiRevoked(sessionId: string, jti: string) {
      if (!env.STATE_KV) {
        return getEphemeral(ephemeralRevokedStore, revokedKey(sessionId, jti)) !== null;
      }
      const marker = await env.STATE_KV.get(revokedKey(sessionId, jti));
      return marker !== null;
    },

    async revokeSessions(input: RevokeSessionsInput) {
      const now = new Date().toISOString();
      const allJtis = new Set<string>(input.jtiList.filter(Boolean));
      let graphRequestId: string | undefined;
      let externalSync = 'OpenID CAEP session-revoked written to STATE_KV + In-Repo PAM';
      let targetOid = input.entraOid;

      const raw = env.STATE_KV
        ? await env.STATE_KV.get(dirKey(input.sessionId))
        : getEphemeral(ephemeralDirStore, dirKey(input.sessionId));
      if (raw) {
        const record = JSON.parse(raw) as ScimUserRecord;
        if (!targetOid && record.entra_oid) targetOid = record.entra_oid;
        for (const jti of record.active_jtis || []) {
          allJtis.add(jti);
        }
        record.active = false;
        record.status = 'REVOKED';
        record.privileged_group_active = false;
        record.revoked_at = now;
        if (env.STATE_KV) {
          await env.STATE_KV.put(dirKey(input.sessionId), JSON.stringify(record), {
            expirationTtl: SESSION_TTL_SECONDS
          });
        } else {
          putEphemeral(ephemeralDirStore, dirKey(input.sessionId), JSON.stringify(record), SESSION_TTL_SECONDS);
        }
      }

      const jtiArray = Array.from(allJtis);
      if (env.STATE_KV) {
        await Promise.all(
          jtiArray.map((jti) =>
            env.STATE_KV!.put(
              revokedKey(input.sessionId, jti),
              JSON.stringify({ revoked_at: now, reason: input.reason }),
              { expirationTtl: SESSION_TTL_SECONDS }
            )
          )
        );
      } else {
        for (const jti of jtiArray) {
          putEphemeral(
            ephemeralRevokedStore,
            revokedKey(input.sessionId, jti),
            JSON.stringify({ revoked_at: now, reason: input.reason }),
            SESSION_TTL_SECONDS
          );
        }
      }

      const pamEnv = useEntra ? env : { ...env, ENTRA_EXT_CLIENT_SECRET: undefined };
      const pamRevoke = await revokeAllSessionPamRequests(pamEnv, input.sessionId);
      if (pamRevoke.graphRequestId) {
        graphRequestId = pamRevoke.graphRequestId;
      }

      if (useEntra && targetOid) {
        const revRes = await revokeUserSignInSessions(env, targetOid);
        if (revRes.requestId) graphRequestId = revRes.requestId;
        externalSync = `Graph POST /users/${targetOid}/revokeSignInSessions (HTTP ${revRes.status})`;
      }

      return {
        revoked_jtis: Array.from(allJtis),
        external_sync: externalSync,
        execution_mode: executionMode,
        storage: env.STATE_KV ? 'cloudflare-kv' : 'ephemeral-edge',
        graph_request_id: graphRequestId
      };
    },

    async getDirectoryRecord(sessionId: string) {
      const raw = env.STATE_KV
        ? await env.STATE_KV.get(dirKey(sessionId))
        : getEphemeral(ephemeralDirStore, dirKey(sessionId));
      return raw ? (JSON.parse(raw) as ScimUserRecord) : null;
    }
  };
}
