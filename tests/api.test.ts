import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKvAdapter } from '../server/kvAdapter';
import { onRequestPost as loginProvisionPost } from '../functions/api/workforce-journey/login-provision';
import { onRequestPost as requestJitPost } from '../functions/api/workforce-journey/request-jit';
import { onRequestPost as jitSubmitPost } from '../functions/api/workforce-journey/jit-submit';
import { onRequestPost as jitDecisionPost } from '../functions/api/workforce-journey/jit-decision';
import { onRequestPost as protectedCallPost } from '../functions/api/workforce-journey/protected-call';
import { onRequestPost as logoutPost } from '../functions/api/workforce-journey/logout';

function makeEnv(kv = new MemoryKvAdapter({ labSlug: 'workforce-journey' })) {
  return {
    STATE_KV: kv,
    ENVIRONMENT: 'test',
    LAB1_JWT_SECRET: 'test-lab1-jwt-secret-0123456789abcdef'
  };
}

function makePost(
  path: string,
  body: unknown,
  sessionId: string,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request(`https://lab.0trust.dev${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Session-Id': sessionId,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

describe('Layer 2: Lab 1 Workforce Journey API Routes against MemoryKvAdapter', () => {
  it('retires legacy 1-step request-jit with 410 ENDPOINT_RETIRED', async () => {
    const res = await requestJitPost();
    assert.equal(res.status, 410);
    const data = (await res.json()) as { error: string };
    assert.equal(data.error, 'ENDPOINT_RETIRED');
  });

  it('handles multiple JIT requests, denial keeping protected-call 403, and already-decided request_id', async () => {
    const env = makeEnv();
    const sessionId = 'lab1-multi-jit';

    // 1. Login & provision Maya Lin
    const loginRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { personaId: 'maya-lin', roles: ['Payment Creator'] },
        sessionId
      ),
      env
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { session_jwt: string; approver_jwt: string };

    // 2. Submit JIT #1
    const jit1Res = await jitSubmitPost({
      request: makePost(
        '/api/workforce-journey/jit-submit',
        { ttl_seconds: 900, justification: 'Q4 close' },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(jit1Res.status, 201);
    const jit1Data = (await jit1Res.json()) as { request_id: string };
    assert.ok(jit1Data.request_id);

    // 3. Submit JIT #2 while #1 is PENDING
    const jit2Res = await jitSubmitPost({
      request: makePost(
        '/api/workforce-journey/jit-submit',
        { ttl_seconds: 600, justification: 'Urgent audit' },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(jit2Res.status, 201);

    // 4. Deny JIT #1 using approver_jwt
    const denyRes = await jitDecisionPost({
      request: makePost(
        '/api/workforce-journey/jit-decision',
        { request_id: jit1Data.request_id, decision: 'deny' },
        sessionId,
        { Authorization: `Bearer ${loginData.approver_jwt}` }
      ),
      env
    });
    assert.equal(denyRes.status, 200);

    // 5. Protected call still fails 403 after denial
    const deniedCallRes = await protectedCallPost({
      request: makePost(
        '/api/workforce-journey/protected-call',
        { action: 'APPROVE_WIRE_TRANSFER' },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(deniedCallRes.status, 403);

    // 6. Re-deciding already-decided request_id fails 409
    const reDecideRes = await jitDecisionPost({
      request: makePost(
        '/api/workforce-journey/jit-decision',
        { request_id: jit1Data.request_id, decision: 'approve' },
        sessionId,
        { Authorization: `Bearer ${loginData.approver_jwt}` }
      ),
      env
    });
    assert.equal(reDecideRes.status, 409);
  });

  it('enforces SOD-FIN-001 and ZSP max 900s TTL on jit-submit and jit-decision', async () => {
    const env = makeEnv();
    const sessionId = 'lab1-sod-zsp';

    const loginRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { personaId: 'maya-lin', roles: ['Payment Creator'] },
        sessionId
      ),
      env
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { session_jwt: string; approver_jwt: string };

    // SoD conflict when requesting Audit Approver while holding Payment Creator
    const sodRes = await jitSubmitPost({
      request: makePost(
        '/api/workforce-journey/jit-submit',
        { requested_roles: ['Audit Approver'], ttl_seconds: 900 },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(sodRes.status, 403);
    assert.equal(((await sodRes.json()) as { error: string }).error, 'SOD_CONFLICT');

    // TTL > 900 rejected
    const ttlRes = await jitSubmitPost({
      request: makePost(
        '/api/workforce-journey/jit-submit',
        { ttl_seconds: 1200, justification: 'Too long' },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(ttlRes.status, 400);
    assert.equal(((await ttlRes.json()) as { error: string }).error, 'ZSP_MAX_TTL_EXCEEDED');

    // Valid submit, then grant_permanent rejected on jit-decision
    const validSub = await jitSubmitPost({
      request: makePost(
        '/api/workforce-journey/jit-submit',
        { ttl_seconds: 900, justification: 'Valid close' },
        sessionId,
        { Authorization: `Bearer ${loginData.session_jwt}` }
      ),
      env
    });
    assert.equal(validSub.status, 201);
    const { request_id } = (await validSub.json()) as { request_id: string };

    const permRes = await jitDecisionPost({
      request: makePost(
        '/api/workforce-journey/jit-decision',
        { request_id, decision: 'grant_permanent' },
        sessionId,
        { Authorization: `Bearer ${loginData.approver_jwt}` }
      ),
      env
    });
    assert.equal(permRes.status, 403);
    assert.equal(((await permRes.json()) as { error: string }).error, 'ZSP_POLICY_VIOLATION');
  });

  it('rejects body.entra_ticket fallback and enforces single-use lab1_entra_ticket redemption', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'workforce-journey' });
    const env = makeEnv(kv);
    const sessionId = 'lab1-entra-single-use';
    const ticket = 'entra-ticket-abc123';

    await kv.put(
      `lab1:entra-oidc:${ticket}`,
      JSON.stringify({ oid: 'oid-ext-1', email: 'ext@example.com', name: 'Ext User' }),
      { expirationTtl: 3600 }
    );

    // 1. Body fallback without cookie must be rejected
    const bodyOnlyRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { mode: 'entra-external-id', roles: ['Viewer'], entra_ticket: ticket },
        sessionId
      ),
      env
    });
    assert.equal(bodyOnlyRes.status, 401);
    assert.equal(((await bodyOnlyRes.json()) as { error: string }).error, 'ENTRA_OIDC_REQUIRED');

    // 2. First redemption via HttpOnly cookie succeeds
    const firstRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { mode: 'entra-external-id', roles: ['Viewer'] },
        sessionId,
        { Cookie: `lab1_entra_ticket=${ticket}` }
      ),
      env
    });
    assert.equal(firstRes.status, 200);

    // 3. Replay with the same cookie fails with 401 ENTRA_TICKET_EXPIRED
    const replayRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { mode: 'entra-external-id', roles: ['Viewer'] },
        sessionId,
        { Cookie: `lab1_entra_ticket=${ticket}` }
      ),
      env
    });
    assert.equal(replayRes.status, 401);
    assert.equal(((await replayRes.json()) as { error: string }).error, 'ENTRA_TICKET_EXPIRED');
  });

  it('returns generic client error messages on 500 in login-provision without leaking raw error details', async () => {
    const env = {
      STATE_KV: new MemoryKvAdapter({ labSlug: 'workforce-journey' }),
      ENVIRONMENT: 'production'
      // LAB1_JWT_SECRET intentionally missing to trigger 500 JWT_SECRET_NOT_CONFIGURED
    };
    const res = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { personaId: 'maya-lin', roles: ['Payment Creator'] },
        'lab1-500-sanitize'
      ),
      env
    });
    assert.equal(res.status, 500);
    const data = (await res.json()) as { error: string; message: string };
    assert.equal(data.error, 'JWT_SECRET_NOT_CONFIGURED');
    assert.equal(data.message, 'JWT signing secret is not configured.');
  });

  it('enforces CAEP revocation on logout (protected-call with revoked jti fails 401) and session isolation', async () => {
    const env = makeEnv();
    const sidA = 'lab1-caep-A';
    const sidB = 'lab1-caep-B';

    const loginARes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { personaId: 'maya-lin', roles: ['Payment Creator'] },
        sidA
      ),
      env
    });
    assert.equal(loginARes.status, 200);
    const loginAData = (await loginARes.json()) as { session_jwt: string };

    // Logout A -> revokes jti
    const logoutRes = await logoutPost({
      request: makePost(
        '/api/workforce-journey/logout',
        {},
        sidA,
        { Authorization: `Bearer ${loginAData.session_jwt}` }
      ),
      env
    });
    assert.equal(logoutRes.status, 200);

    // Reuse revoked token -> 401
    const reuseRes = await protectedCallPost({
      request: makePost(
        '/api/workforce-journey/protected-call',
        { action: 'VIEW_LEDGER' },
        sidA,
        { Authorization: `Bearer ${loginAData.session_jwt}` }
      ),
      env
    });
    assert.equal(reuseRes.status, 401);

    // Session B is unaffected
    const loginBRes = await loginProvisionPost({
      request: makePost(
        '/api/workforce-journey/login-provision',
        { personaId: 'maya-lin', roles: ['Payment Creator'] },
        sidB
      ),
      env
    });
    assert.equal(loginBRes.status, 200);
  });
});
