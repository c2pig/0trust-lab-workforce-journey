import { isEntraExternalConfigured, type WorkforceJourneyEnv } from '../../lib/idpAdapter';
import { resolvePublicOrigin } from '@c2pig/lab-runtime';

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const padded =
      parts[1].replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((parts[1].length + 3) % 4);
    const json = atob(padded);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function onRequestGet(context: {
  request: Request;
  env: WorkforceJourneyEnv;
}): Promise<Response> {
  const url = new URL(context.request.url);
  const origin = resolvePublicOrigin(context.request);

  const error = url.searchParams.get('error');
  if (error) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=${encodeURIComponent(error)}`,
      302
    );
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state || !isEntraExternalConfigured(context.env)) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=INVALID_CALLBACK`,
      302
    );
  }

  if (!context.env.STATE_KV) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=STATE_KV_UNAVAILABLE`,
      302
    );
  }

  const raw = await context.env.STATE_KV.get(`lab1:pkce:${state}`);
  if (!raw) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=PKCE_STATE_EXPIRED`,
      302
    );
  }
  const parsed = JSON.parse(raw) as {
    code_verifier: string;
    redirect_uri: string;
    nonce?: string;
  };
  const codeVerifier = parsed.code_verifier;
  const redirectUri = parsed.redirect_uri;
  const expectedNonce = parsed.nonce;
  await context.env.STATE_KV.delete(`lab1:pkce:${state}`);

  const baseAuthority = (
    context.env.ENTRA_EXT_AUTHORITY ||
    `https://login.microsoftonline.com/${encodeURIComponent(context.env.ENTRA_EXT_TENANT_ID!)}/v2.0`
  ).replace(/\/v2\.0\/?$/, '');

  const tokenParams = new URLSearchParams({
    client_id: context.env.ENTRA_EXT_CLIENT_ID!,
    client_secret: context.env.ENTRA_EXT_CLIENT_SECRET!,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier
  });

  const tokenRes = await fetch(`${baseAuthority}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenParams.toString()
  });

  if (!tokenRes.ok) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=TOKEN_EXCHANGE_FAILED`,
      302
    );
  }

  const tokenData = (await tokenRes.json()) as { id_token?: string };
  // OIDC Core 3.1.3.7 allows skipping asymmetric JWKS signature verification when the ID token is received
  // directly from the IdP token endpoint over TLS with client authentication/PKCE; iss, aud, exp, and nonce are checked below.
  const claims = tokenData.id_token ? decodeJwtPayload(tokenData.id_token) : null;
  if (!claims) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=INVALID_ID_TOKEN`,
      302
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const iss = typeof claims.iss === 'string' ? claims.iss : '';
  const tenantId = context.env.ENTRA_EXT_TENANT_ID?.trim();
  const configuredAuthority = context.env.ENTRA_EXT_AUTHORITY?.trim();
  const normalizedBase = baseAuthority.replace(/\/+$/, '');
  const allowedIssuers = new Set<string>([
    `${normalizedBase}/v2.0`,
    normalizedBase
  ]);
  if (configuredAuthority) {
    allowedIssuers.add(configuredAuthority.replace(/\/+$/, ''));
  }
  if (tenantId) {
    allowedIssuers.add(`https://login.microsoftonline.com/${tenantId}/v2.0`);
    allowedIssuers.add(`https://${tenantId}.ciamlogin.com/${tenantId}/v2.0`);
  }
  const normalizedIss = iss.trim().replace(/\/+$/, '');
  const issValid = normalizedIss.startsWith('https://') && allowedIssuers.has(normalizedIss);

  const aud = claims.aud;
  const audMatches =
    aud === context.env.ENTRA_EXT_CLIENT_ID ||
    (Array.isArray(aud) && aud.includes(context.env.ENTRA_EXT_CLIENT_ID));
  const expValid = typeof claims.exp === 'number' && Number.isFinite(claims.exp) && claims.exp > nowSec;
  const nonceValid = !expectedNonce || claims.nonce === expectedNonce;

  if (!issValid || !audMatches || !expValid || !nonceValid) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=INVALID_ID_TOKEN_CLAIMS`,
      302
    );
  }

  const oid = String(claims.oid || claims.sub || '');
  const email = String(
    claims.email || claims.preferred_username || 'external.visitor@entra-ciam'
  );
  const name = String(claims.name || email.split('@')[0]);

  if (!oid) {
    return Response.redirect(
      `${origin}/workforce-journey?entra_error=MISSING_OID_CLAIM`,
      302
    );
  }

  const ticketBytes = new Uint8Array(16);
  crypto.getRandomValues(ticketBytes);
  const ticket = Array.from(ticketBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  await context.env.STATE_KV.put(
    `lab1:entra-oidc:${ticket}`,
    JSON.stringify({ oid, email, name, verified_at: new Date().toISOString() }),
    { expirationTtl: 3600 }
  );

  const secureAttr = origin.startsWith('https://') ? '; Secure' : '';
  const cookieHeader = `lab1_entra_ticket=${ticket}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600${secureAttr}`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${origin}/workforce-journey?entra_auth=1`,
      'Set-Cookie': cookieHeader,
      'Cache-Control': 'no-store'
    }
  });
}
