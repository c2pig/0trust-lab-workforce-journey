import { isEntraExternalConfigured, type WorkforceJourneyEnv } from '../lib/idpAdapter';

export async function onRequestGet(context: { env: WorkforceJourneyEnv }): Promise<Response> {
  return new Response(
    JSON.stringify({
      sandbox_available: true,
      entra_external_id_configured: isEntraExternalConfigured(context.env),
      pam_api_configured: true,
      pam_mode: context.env.PAM_API_URL ? 'external-override' : 'in-repo',
      execution_mode: isEntraExternalConfigured(context.env)
        ? 'entra-external-id'
        : 'sandbox-fallback',
      privileged_group_configured: Boolean(context.env.PRIVILEGED_GROUP_ID),
      jwt_secret_configured:
        context.env.ENVIRONMENT !== 'production' ||
        Boolean(process.env.GCP_KMS_MAC_KEY_VERSION) ||
        Boolean(context.env.LAB1_JWT_SECRET && context.env.LAB1_JWT_SECRET.length >= 16)
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      }
    }
  );
}
