import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudRunApp } from '../server/app';
import { MemoryKvAdapter } from '../server/kvAdapter';
import { createIdpAdapter } from '../functions/api/lib/idpAdapter';
import { signWorkforceJourneyJwt, verifyWorkforceJourneyJwt } from '../functions/api/lib/workforceJourneyCrypto';
import { savePamRequests } from '../functions/api/pam/store';
import type { PamAccessRequest } from '../functions/api/pam/policy';

const TEST_SECRET = 'test-lab1-jwt-secret-0123456789abcdef';
const ROUTER_SECRET = 'test-router-secret-0123456789abcdef';
const CRON_SECRET = 'test-cron-secret-0123456789';

function makeApp(kv = new MemoryKvAdapter({ labSlug: 'workforce-journey' })) {
  return {
    kv,
    app: createCloudRunApp({
      kv,
      env: {
        ENVIRONMENT: 'test',
        LAB_SLUG: 'workforce-journey',
        LAB_ROUTER_SECRET: ROUTER_SECRET,
        LAB1_JWT_SECRET: TEST_SECRET,
        CRON_SECRET,
        STATE_KV: kv
      }
    })
  };
}

async function mintToken(opts: {
  sub: string;
  email: string;
  roles: string[];
  sid: string;
}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const signed = await signWorkforceJourneyJwt(
    {
      iss: 'https://iam.0trust.dev',
      sub: opts.sub,
      email: opts.email,
      name: opts.sub,
      department: 'Finance',
      roles: opts.roles,
      scope: 'session:base',
      token_type: 'session',
      jti: `jti_${crypto.randomUUID().slice(0, 8)}`,
      sid: opts.sid,
      iat: nowSec,
      exp: nowSec + 3600
    },
    TEST_SECRET,
    'test'
  );
  return signed.token;
}

describe('Vendored In-Repo PAM API, Entra/Graph Adapter & Session Isolation', () => {
  it('executes full PAM request -> approve -> revoke lifecycle and enforces self-approval & single-open guards', async () => {
    const { app } = makeApp();
    const sid = 'pam-lifecycle-1';
    const requesterJwt = await mintToken({
      sub: 'maya-lin',
      email: 'maya.lin@acme-corp.io',
      roles: ['Viewer', 'Payment Creator'],
      sid
    });
    const approverJwt = await mintToken({
      sub: 'marcus-chen',
      email: 'marcus.chen@acme-corp.io',
      roles: ['Audit Approver'],
      sid
    });

    // 0. /config reports in-repo PAM active
    const cfgRes = await app.request('https://lab.0trust.dev/api/workforce-journey/config', {
      headers: { 'X-Lab-Router-Secret': ROUTER_SECRET }
    });
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as {
      pam_api_configured: boolean;
      pam_mode: string;
      execution_mode: string;
    };
    assert.equal(cfg.pam_api_configured, true);
    assert.equal(cfg.pam_mode, 'in-repo');
    assert.equal(cfg.execution_mode, 'sandbox-fallback');

    // 1. Create PAM request
    const createRes = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/requests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lab-Router-Secret': ROUTER_SECRET,
        'X-Session-Id': sid,
        Authorization: `Bearer ${requesterJwt}`
      },
      body: JSON.stringify({
        justification: 'Q4 Ledger Close reconciliation',
        ticket: 'INC-4821',
        durationMinutes: 15
      })
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { request: PamAccessRequest };
    assert.equal(created.request.status, 'pending');
    assert.equal(created.request.executionMode, 'sandbox-fallback');

    // 2. Duplicate open request returns 409
    const dupRes = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/requests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lab-Router-Secret': ROUTER_SECRET,
        'X-Session-Id': sid,
        Authorization: `Bearer ${requesterJwt}`
      },
      body: JSON.stringify({ justification: 'Duplicate request' })
    });
    assert.equal(dupRes.status, 409);

    // 3. Non-approver cannot approve (403)
    const nonApproverRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${created.request.id}/approve`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sid,
          Authorization: `Bearer ${requesterJwt}`
        }
      }
    );
    assert.equal(nonApproverRes.status, 403);

    // 4. Self-approval blocked even if requester has Audit Approver role
    const selfApproverJwt = await mintToken({
      sub: 'maya-lin',
      email: 'maya.lin@acme-corp.io',
      roles: ['Audit Approver'],
      sid
    });
    const selfApproveRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${created.request.id}/approve`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sid,
          Authorization: `Bearer ${selfApproverJwt}`
        }
      }
    );
    assert.equal(selfApproveRes.status, 403);

    // 5. Marcus approves -> active
    const approveRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${created.request.id}/approve`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sid,
          Authorization: `Bearer ${approverJwt}`
        }
      }
    );
    assert.equal(approveRes.status, 200);
    const approved = (await approveRes.json()) as { request: PamAccessRequest };
    assert.equal(approved.request.status, 'active');
    assert.ok(approved.request.expiresAt);

    // 6. Revoke -> revoked
    const revokeRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${created.request.id}/revoke`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sid,
          Authorization: `Bearer ${approverJwt}`
        }
      }
    );
    assert.equal(revokeRes.status, 200);
    const revoked = (await revokeRes.json()) as { request: PamAccessRequest };
    assert.equal(revoked.request.status, 'revoked');
  });

  it('supports deny, cron/expire, and strict per-session isolation', async () => {
    const { app, kv } = makeApp();
    const sidA = 'pam-iso-a';
    const sidB = 'pam-iso-b';

    const reqAJwt = await mintToken({
      sub: 'maya-lin',
      email: 'maya.lin@acme-corp.io',
      roles: ['Payment Creator'],
      sid: sidA
    });
    const apprAJwt = await mintToken({
      sub: 'marcus-chen',
      email: 'marcus.chen@acme-corp.io',
      roles: ['Audit Approver'],
      sid: sidA
    });
    const apprBJwt = await mintToken({
      sub: 'marcus-chen',
      email: 'marcus.chen@acme-corp.io',
      roles: ['Audit Approver'],
      sid: sidB
    });

    // Create in Session A
    const createRes = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/requests', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lab-Router-Secret': ROUTER_SECRET,
        'X-Session-Id': sidA,
        Authorization: `Bearer ${reqAJwt}`
      },
      body: JSON.stringify({ justification: 'Session A request' })
    });
    assert.equal(createRes.status, 201);
    const { request } = (await createRes.json()) as { request: PamAccessRequest };

    // Session B cannot see or approve Session A's request
    const listBRes = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/requests', {
      headers: {
        'X-Lab-Router-Secret': ROUTER_SECRET,
        'X-Session-Id': sidB,
        Authorization: `Bearer ${apprBJwt}`
      }
    });
    assert.equal(listBRes.status, 200);
    const listB = (await listBRes.json()) as { requests: PamAccessRequest[] };
    assert.equal(listB.requests.length, 0);

    const crossApproveRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${request.id}/approve`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sidB,
          Authorization: `Bearer ${apprBJwt}`
        }
      }
    );
    assert.equal(crossApproveRes.status, 404);

    // Deny in Session A -> denied, and cannot be approved afterwards (409)
    const denyRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${request.id}/deny`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sidA,
          Authorization: `Bearer ${apprAJwt}`
        }
      }
    );
    assert.equal(denyRes.status, 200);
    const denied = (await denyRes.json()) as { request: PamAccessRequest };
    assert.equal(denied.request.status, 'denied');

    const reApproveRes = await app.request(
      `https://lab.0trust.dev/api/workforce-journey/pam/requests/${request.id}/approve`,
      {
        method: 'POST',
        headers: {
          'X-Lab-Router-Secret': ROUTER_SECRET,
          'X-Session-Id': sidA,
          Authorization: `Bearer ${apprAJwt}`
        }
      }
    );
    assert.equal(reApproveRes.status, 409);

    // Seed an expired active request and verify /cron/expire
    await savePamRequests(
      { STATE_KV: kv },
      'pam-expire-sid',
      [
        {
          id: 'req_expired_1',
          sessionId: 'pam-expire-sid',
          requesterObjectId: 'maya-lin',
          requesterUpn: 'maya.lin@acme-corp.io',
          justification: 'Expired test',
          requestedDurationMinutes: 15,
          status: 'active',
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          graphMemberAdded: false
        }
      ],
      0
    );

    const unauthCron = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/cron/expire', {
      headers: { 'X-Lab-Router-Secret': ROUTER_SECRET }
    });
    assert.equal(unauthCron.status, 401);

    const cronRes = await app.request('https://lab.0trust.dev/api/workforce-journey/pam/cron/expire', {
      headers: {
        'X-Lab-Router-Secret': ROUTER_SECRET,
        Authorization: `Bearer ${CRON_SECRET}`
      }
    });
    assert.equal(cronRes.status, 200);
    const cronData = (await cronRes.json()) as { expired: number };
    assert.equal(cronData.expired, 1);
  });

  it('executes Entra External ID + Microsoft Graph group add/remove and falls back gracefully when secrets are absent', async () => {
    const kv = new MemoryKvAdapter({ labSlug: 'workforce-journey' });
    const graphCalls: Array<{ url: string; method: string }> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';
      graphCalls.push({ url, method });

      if (url.includes('login.microsoftonline.com')) {
        return new Response(JSON.stringify({ access_token: 'mock-graph-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('graph.microsoft.com')) {
        const status = method === 'POST' || method === 'DELETE' ? 204 : 200;
        const body = status === 200 ? JSON.stringify({ id: 'oid-maya-123' }) : null;
        return new Response(body, {
          status,
          headers: { 'request-id': 'graph-req-abc-123' }
        });
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    }) as typeof fetch;

    try {
      const entraEnv = {
        STATE_KV: kv,
        ENTRA_EXT_TENANT_ID: 'tenant-123',
        ENTRA_EXT_CLIENT_ID: 'client-123',
        ENTRA_EXT_CLIENT_SECRET: 'secret-123',
        PRIVILEGED_GROUP_ID: 'group-jit-123'
      };
      const idp = createIdpAdapter(entraEnv, 'entra-external-id');
      assert.equal(idp.mode, 'entra-external-id');
      assert.equal(idp.executionMode, 'entra-external-id');

      const prov = await idp.provisionUser({
        sessionId: 'entra-sess-1',
        personaId: 'maya-lin',
        email: 'maya.lin@acme-corp.io',
        displayName: 'Maya Lin',
        department: 'Finance',
        roles: ['Viewer', 'Payment Creator'],
        sessionJti: 'sess_1',
        entraOid: 'oid-maya-123'
      });
      assert.equal(prov.execution_mode, 'entra-external-id');
      assert.equal(prov.graph_request_id, 'graph-req-abc-123');

      const elev = await idp.elevateJit({
        sessionId: 'entra-sess-1',
        jitJti: 'jit_1',
        requestId: 'REQ-ENTRA-1',
        requesterObjectId: 'oid-maya-123',
        requesterUpn: 'maya.lin@acme-corp.io',
        approverObjectId: 'marcus-chen',
        entraOid: 'oid-maya-123',
        justification: 'Entra live JIT',
        ttlSeconds: 900
      });
      assert.equal(elev.execution_mode, 'entra-external-id');
      assert.equal(elev.graph_request_id, 'graph-req-abc-123');
      assert.equal(elev.pam_request?.graphMemberAdded, true);
      assert.equal(elev.scim_record?.privileged_group_active, true);

      const rev = await idp.revokeSessions({
        sessionId: 'entra-sess-1',
        jtiList: ['sess_1', 'jit_1'],
        reason: 'CAEP test',
        entraOid: 'oid-maya-123'
      });
      assert.equal(rev.execution_mode, 'entra-external-id');
      assert.ok(
        graphCalls.some((c) => c.method === 'DELETE' && c.url.includes('/groups/group-jit-123/members/oid-maya-123/$ref'))
      );
      assert.ok(
        graphCalls.some((c) => c.method === 'POST' && c.url.includes('/users/oid-maya-123/revokeSignInSessions'))
      );

      // Sandbox fallback when Entra secrets are absent
      const fallbackIdp = createIdpAdapter({ STATE_KV: kv }, 'entra-external-id');
      assert.equal(fallbackIdp.mode, 'edge-webcrypto');
      assert.equal(fallbackIdp.executionMode, 'sandbox-fallback');

      // WebCrypto JWT round-trip verification
      const jwt = await mintToken({
        sub: 'maya-lin',
        email: 'maya.lin@acme-corp.io',
        roles: ['Viewer'],
        sid: 'entra-sess-1'
      });
      const verified = await verifyWorkforceJourneyJwt(jwt, TEST_SECRET, 'test');
      assert.equal(verified.valid, true);
      assert.equal(verified.decoded?.payload.sid, 'entra-sess-1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
