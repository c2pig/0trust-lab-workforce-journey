import type { Hono } from 'hono';
import {
  createBaseLabApp,
  type BaseCloudRunEnv,
  type KVNamespace
} from '@c2pig/lab-runtime';
import type { WorkforceJourneyEnv } from './lib/idpAdapter';
import { onRequestGet as configGet } from './routes/config';
import { onRequestGet as entraCallbackGet } from './routes/entra/callback';
import { onRequestGet as entraLoginGet } from './routes/entra/login';
import { onRequestGet as entraSessionGet } from './routes/entra/session';
import { onRequestPost as jitDecisionPost } from './routes/jit-decision';
import { onRequestPost as jitSubmitPost } from './routes/jit-submit';
import { onRequestPost as loginProvisionPost } from './routes/login-provision';
import { onRequestPost as logoutPost } from './routes/logout';
import { onRequestPost as protectedCallPost } from './routes/protected-call';
import { onRequestPost as requestJitPost } from './routes/request-jit';
import {
  onPamApprovePost,
  onPamCronExpireGet,
  onPamDenyPost,
  onPamRequestsGet,
  onPamRequestsPost,
  onPamRevokePost
} from './pam/routes';

export { verifyRouterSecret } from '@c2pig/lab-runtime';

export interface CloudRunEnv extends WorkforceJourneyEnv, BaseCloudRunEnv {}

export function createCloudRunApp(options?: {
  env?: CloudRunEnv;
  kv?: KVNamespace;
}): Hono {
  return createBaseLabApp<CloudRunEnv>({
    labSlug: 'workforce-journey',
    env: options?.env,
    kv: options?.kv,
    extraEnv: {
      LAB1_JWT_SECRET: process.env.LAB1_JWT_SECRET,
      ENTRA_EXT_TENANT_ID: process.env.ENTRA_EXT_TENANT_ID,
      ENTRA_EXT_CLIENT_ID: process.env.ENTRA_EXT_CLIENT_ID,
      ENTRA_EXT_CLIENT_SECRET: process.env.ENTRA_EXT_CLIENT_SECRET,
      ENTRA_EXT_AUTHORITY: process.env.ENTRA_EXT_AUTHORITY,
      PRIVILEGED_GROUP_ID: process.env.PRIVILEGED_GROUP_ID,
      PAM_API_URL: process.env.PAM_API_URL,
      PAM_API_TOKEN: process.env.PAM_API_TOKEN,
      CRON_SECRET: process.env.CRON_SECRET,
      MAX_ACTIVATION_MINUTES: process.env.MAX_ACTIVATION_MINUTES
    },
    registerRoutes: (app, wrap) => {
      app.get('/api/workforce-journey/config', wrap(configGet));
      app.post('/api/workforce-journey/login-provision', wrap(loginProvisionPost));
      app.post('/api/workforce-journey/jit-submit', wrap(jitSubmitPost));
      app.post('/api/workforce-journey/jit-decision', wrap(jitDecisionPost));
      app.post('/api/workforce-journey/request-jit', wrap(requestJitPost));
      app.post('/api/workforce-journey/protected-call', wrap(protectedCallPost));
      app.post('/api/workforce-journey/logout', wrap(logoutPost));
      app.get('/api/workforce-journey/entra/login', wrap(entraLoginGet));
      app.get('/api/workforce-journey/entra/callback', wrap(entraCallbackGet));
      app.get('/api/workforce-journey/entra/session', wrap(entraSessionGet));

      // Vendored in-repo PAM API routes (scoped per sessionId)
      app.get('/api/workforce-journey/pam/requests', wrap(onPamRequestsGet));
      app.post('/api/workforce-journey/pam/requests', wrap(onPamRequestsPost));
      app.post('/api/workforce-journey/pam/requests/:id/approve', wrap(onPamApprovePost));
      app.post('/api/workforce-journey/pam/requests/:id/deny', wrap(onPamDenyPost));
      app.post('/api/workforce-journey/pam/requests/:id/revoke', wrap(onPamRevokePost));
      app.get('/api/workforce-journey/pam/cron/expire', wrap(onPamCronExpireGet));

      // Direct /api/pam/* aliases for standalone PAM API parity
      app.get('/api/pam/requests', wrap(onPamRequestsGet));
      app.post('/api/pam/requests', wrap(onPamRequestsPost));
      app.post('/api/pam/requests/:id/approve', wrap(onPamApprovePost));
      app.post('/api/pam/requests/:id/deny', wrap(onPamDenyPost));
      app.post('/api/pam/requests/:id/revoke', wrap(onPamRevokePost));
      app.get('/api/pam/cron/expire', wrap(onPamCronExpireGet));
    }
  });
}
