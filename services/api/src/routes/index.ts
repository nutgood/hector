import type { Hono } from 'hono';
import type { Deps } from '../deps';
import type { AppEnv } from '../http/env';
import type { RouteSpec } from '../openapi/route-spec';
import { adminRouteSpecs, adminRoutes } from './admin';
import { approvalsRouteSpecs, approvalsRoutes } from './approvals';
import { attachmentsRouteSpecs, attachmentsRoutes } from './attachments';
import { auditRouteSpecs, auditRoutes } from './audit';
import { authFlowRouteSpecs, authFlowRoutes } from './auth-flows';
import { authNativeRouteSpecs, authNativeRoutes } from './auth-native';
import { authSessionRouteSpecs, authSessionRoutes } from './auth-session';
import { browserLiveRouteSpecs, browserLiveRoutes } from './browser-live';
import { chatRouteSpecs, chatRoutes } from './chat';
import { healthRouteSpecs, healthRoutes } from './health';
import { inboxRouteSpecs, inboxRoutes } from './inbox';
import { integrationsRouteSpecs, integrationsRoutes } from './integrations';
import { jobsRouteSpecs, jobsRoutes } from './jobs';
import { meRouteSpecs, meRoutes } from './me';
import { meCredentialRouteSpecs, meCredentialRoutes } from './me-credentials';
import { memoryRouteSpecs, memoryRoutes } from './memory';
import { modelsRouteSpecs, modelsRoutes } from './models';
import { oauthRouteSpecs, oauthRoutes } from './oauth';
import { providersRouteSpecs, providersRoutes } from './providers';
import { pursuitsRouteSpecs, pursuitsRoutes } from './pursuits';
import { runnersRouteSpecs, runnersRoutes } from './runners';
import { secretsRouteSpecs, secretsRoutes } from './secrets';
import { settingsRouteSpecs, settingsRoutes } from './settings';
import { threadsRouteSpecs, threadsRoutes } from './threads';
import type { WsRouteOptions } from './ws';
import { wsRouteSpecs, wsRoutes, wsUpgradeRequiredRoutes } from './ws';

export interface MountOptions {
  ws?: WsRouteOptions;
}

export const routeSpecs: RouteSpec[] = [
  ...healthRouteSpecs,
  ...authSessionRouteSpecs,
  ...wsRouteSpecs,
  ...authFlowRouteSpecs,
  ...meRouteSpecs,
  ...auditRouteSpecs,
  ...adminRouteSpecs,
  ...meCredentialRouteSpecs,
  ...providersRouteSpecs,
  ...modelsRouteSpecs,
  ...authNativeRouteSpecs,
  ...threadsRouteSpecs,
  ...attachmentsRouteSpecs,
  ...chatRouteSpecs,
  ...memoryRouteSpecs,
  ...settingsRouteSpecs,
  ...runnersRouteSpecs,
  ...browserLiveRouteSpecs,
  ...approvalsRouteSpecs,
  ...inboxRouteSpecs,
  ...jobsRouteSpecs,
  ...secretsRouteSpecs,
  ...oauthRouteSpecs,
  ...integrationsRouteSpecs,
  ...pursuitsRouteSpecs,
];

export function mountRoutes(app: Hono<AppEnv>, deps: Deps, opts?: MountOptions): void {
  app.route('/', healthRoutes(deps));
  app.route('/', authSessionRoutes(deps));
  if (opts?.ws === undefined) {
    app.route('/', wsUpgradeRequiredRoutes());
  } else {
    app.route('/', wsRoutes(deps, opts.ws));
  }
  app.route('/', authFlowRoutes(deps));
  app.route('/', meRoutes(deps));
  app.route('/', auditRoutes(deps));
  app.route('/', adminRoutes(deps));
  app.route('/', meCredentialRoutes(deps));
  app.route('/', providersRoutes(deps));
  app.route('/', modelsRoutes(deps));
  app.route('/', authNativeRoutes(deps));
  app.route('/', threadsRoutes(deps));
  app.route('/', attachmentsRoutes(deps));
  app.route('/', chatRoutes(deps));
  app.route('/', memoryRoutes(deps));
  app.route('/', settingsRoutes(deps));
  app.route('/', runnersRoutes(deps));
  app.route('/', browserLiveRoutes(deps, opts?.ws));
  app.route('/', approvalsRoutes(deps));
  app.route('/', inboxRoutes(deps));
  app.route('/', jobsRoutes(deps));
  app.route('/', secretsRoutes(deps));
  app.route('/', oauthRoutes(deps));
  app.route('/', integrationsRoutes(deps));
  app.route('/', pursuitsRoutes(deps));
}
