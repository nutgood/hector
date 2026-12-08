import { HttpError } from '@hector/core';
import { withUser } from '@hector/db';
import { IdParam, JobCreate, JobList, JobPatch, JobResponse } from '@hector/protocol';
import { type Context, Hono } from 'hono';
import { requireSession } from '../auth/require-session';
import type { Deps } from '../deps';
import type { AppEnv, AuthContext } from '../http/env';
import { readJson } from '../http/validate';
import { createJob, deleteJob, listJobs, markJobDue, patchJob } from '../inbox/jobs';
import { defineRoutes } from '../openapi/route-spec';

export const jobsRouteSpecs = defineRoutes([
  {
    method: 'get',
    path: '/api/v1/jobs',
    operationId: 'jobsList',
    summary: 'List your scheduled jobs, watches and heartbeat',
    tag: 'jobs',
    auth: 'session',
    responses: { 200: { description: 'Jobs, oldest first', schema: JobList } },
    errors: [401],
  },
  {
    method: 'post',
    path: '/api/v1/jobs',
    operationId: 'jobsCreate',
    summary: 'Create a cron job or a watch',
    tag: 'jobs',
    auth: 'session',
    request: { body: JobCreate },
    responses: { 201: { description: 'The created job', schema: JobResponse } },
    errors: [400, 401, 409],
  },
  {
    method: 'patch',
    path: '/api/v1/jobs/:id',
    operationId: 'jobsPatch',
    summary: 'Update a job; the next run is recomputed when its timing or enabled state changes',
    tag: 'jobs',
    auth: 'session',
    request: { params: IdParam, body: JobPatch },
    responses: { 200: { description: 'The updated job', schema: JobResponse } },
    errors: [400, 401, 404],
  },
  {
    method: 'delete',
    path: '/api/v1/jobs/:id',
    operationId: 'jobsDelete',
    summary: 'Delete a job',
    tag: 'jobs',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Job deleted' } },
    errors: [400, 401, 404],
  },
  {
    method: 'post',
    path: '/api/v1/jobs/:id/run',
    operationId: 'jobsRunNow',
    summary: 'Make a job due now so the next scheduler tick runs it',
    tag: 'jobs',
    auth: 'session',
    request: { params: IdParam },
    responses: { 204: { description: 'Job queued to run' } },
    errors: [401, 404, 409],
  },
]);

function requireAuth(c: Context<AppEnv>): AuthContext {
  const auth = c.var.auth;
  if (auth === undefined) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return auth;
}

export function jobsRoutes(deps: Deps): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use('/api/v1/jobs', requireSession(deps));
  routes.use('/api/v1/jobs/*', requireSession(deps));

  routes.get('/api/v1/jobs', async (c) => {
    const auth = requireAuth(c);
    const jobs = await withUser(deps.db.app, auth, listJobs);
    return c.json(JobList.parse({ jobs }));
  });

  routes.post('/api/v1/jobs', async (c) => {
    const auth = requireAuth(c);
    const input = await readJson(c, JobCreate);
    const job = await withUser(deps.db.app, auth, (tx) => createJob(tx, auth.userId, input, deps.clock.now()));
    return c.json(JobResponse.parse({ job }), 201);
  });

  routes.patch('/api/v1/jobs/:id', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    const patch = await readJson(c, JobPatch);
    const job = await withUser(deps.db.app, auth, (tx) => patchJob(tx, id, patch, deps.clock.now()));
    return c.json(JobResponse.parse({ job }));
  });

  routes.delete('/api/v1/jobs/:id', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    await withUser(deps.db.app, auth, (tx) => deleteJob(tx, id));
    return c.body(null, 204);
  });

  routes.post('/api/v1/jobs/:id/run', async (c) => {
    const auth = requireAuth(c);
    const { id } = IdParam.parse(c.req.param());
    await withUser(deps.db.app, auth, (tx) => markJobDue(tx, id, deps.clock.now()));
    return c.body(null, 204);
  });

  return routes;
}
