import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { setKmsMacSignerForTests } from '../server/lib/kmsMac';
import { signWorkforceJourneyJwt, verifyWorkforceJourneyJwt } from '../server/lib/workforceJourneyCrypto';

const payload = {
  iss: 'test',
  sub: 'u1',
  email: 'jordan.lee@fincore.example',
  name: 'Jordan Lee',
  department: 'it',
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 300
} as unknown as Parameters<typeof signWorkforceJourneyJwt>[0];

describe('KMS-derived JWT key (no stored secret)', () => {
  afterEach(() => {
    setKmsMacSignerForTests(null);
    delete process.env.GCP_KMS_MAC_KEY_VERSION;
    delete process.env.CRYPTO_KEYS_FAIL_CLOSED;
  });

  it('signs and verifies with the KMS-derived key and ignores LAB1_JWT_SECRET', async () => {
    setKmsMacSignerForTests(async (_v, data) => new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))));
    process.env.GCP_KMS_MAC_KEY_VERSION = 'projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1';
    const signed = await signWorkforceJourneyJwt(payload, 'some-other-secret-1234567', 'production');
    const verified = await verifyWorkforceJourneyJwt(signed.token, 'a-totally-different-secret', 'production');
    assert.equal(verified.valid, true);
  });

  it('throws when KMS fails and CRYPTO_KEYS_FAIL_CLOSED=true', async () => {
    setKmsMacSignerForTests(async () => {
      throw new Error('GCP_KMS_MAC_SIGN_HTTP_403');
    });
    process.env.GCP_KMS_MAC_KEY_VERSION = 'projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1';
    process.env.CRYPTO_KEYS_FAIL_CLOSED = 'true';
    await assert.rejects(signWorkforceJourneyJwt(payload, 'x'.repeat(20), 'production'), /GCP_KMS_MAC_SIGN_HTTP_403/);
  });

  it('falls back to LAB1_JWT_SECRET when KMS fails and not fail-closed', async () => {
    setKmsMacSignerForTests(async () => {
      throw new Error('boom');
    });
    process.env.GCP_KMS_MAC_KEY_VERSION = 'projects/p/locations/l/keyRings/r/cryptoKeys/k/cryptoKeyVersions/1';
    const secret = 'x'.repeat(20);
    const signed = await signWorkforceJourneyJwt(payload, secret, 'production');
    delete process.env.GCP_KMS_MAC_KEY_VERSION;
    assert.equal((await verifyWorkforceJourneyJwt(signed.token, secret, 'production')).valid, true);
  });
});
