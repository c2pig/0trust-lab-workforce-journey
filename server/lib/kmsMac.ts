/**
 * A stable secret derived by Cloud KMS: macSign(label) with a pinned HMAC_SHA256 key version (GCP_KMS_MAC_KEY_VERSION).
 * The key never leaves KMS and nothing is stored in Secret Manager. Used as the HS256 key for the lab's session JWTs.
 * Returns null when the KMS MAC key is not configured (local dev, CI) so callers fall back to LAB1_JWT_SECRET.
 */
type MacSigner = (keyVersion: string, data: Uint8Array) => Promise<Uint8Array>;

const METADATA_TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const cache = new Map<string, string>();
let warned = false;

const toB64 = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const kmsMacSign: MacSigner = async (keyVersion, data) => {
  const tokenRes = await fetch(METADATA_TOKEN_URL, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(2000) });
  const { access_token: token } = (await tokenRes.json()) as { access_token?: string };
  if (!tokenRes.ok || !token) throw new Error('GCP_KMS_NO_TOKEN');
  const res = await fetch(`https://cloudkms.googleapis.com/v1/${keyVersion}:macSign`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: toB64(data) }),
    signal: AbortSignal.timeout(4000)
  });
  const body = (await res.json()) as { mac?: string };
  if (!res.ok || !body.mac) throw new Error(`GCP_KMS_MAC_SIGN_HTTP_${res.status}`);
  return fromB64(body.mac);
};

let signer: MacSigner = kmsMacSign;

export async function kmsDerivedJwtSecret(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const version = env.GCP_KMS_MAC_KEY_VERSION?.trim();
  if (!version) return null;
  const hit = cache.get(version);
  if (hit) return hit;
  try {
    const mac = await signer(version, new TextEncoder().encode('0trust-workforce-journey|jwt-hs256-v1'));
    const b64 = toB64(mac);
    cache.set(version, b64);
    return b64;
  } catch (err) {
    if (env.CRYPTO_KEYS_FAIL_CLOSED === 'true') throw err;
    if (env.ENVIRONMENT === 'production' && !warned) {
      warned = true;
      console.warn('[workforce-journey] KMS MAC key unavailable, falling back to LAB1_JWT_SECRET:', err instanceof Error ? err.message : 'unknown');
    }
    return null;
  }
}

/** Test hook. */
export function setKmsMacSignerForTests(fn: MacSigner | null): void {
  signer = fn ?? kmsMacSign;
  cache.clear();
  warned = false;
}
