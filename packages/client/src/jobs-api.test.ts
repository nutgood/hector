import { expect, test } from 'bun:test';
import type { Job } from '@hector/protocol';
import type { Api, FetchLike } from './api';
import { ApiError, createApi } from './api';
import { createJob, deleteJob, fieldErrors, listJobs, patchJob, runJobNow } from './jobs-api';

const jobId = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b60';

const job: Job = {
  id: jobId,
  kind: 'cron',
  title: 'Morning brief',
  prompt: 'Summarise my day',
  schedule: '0 7 * * 1-5',
  timezone: 'America/Toronto',
  url: null,
  condition: null,
  everyMinutes: null,
  silent: false,
  enabled: true,
  nextRunAt: '2026-12-08T12:00:00.000Z',
  lastRunAt: null,
  runningSince: null,
  createdAt: '2026-12-07T10:00:00.000Z',
};

type RecordedCall = { url: string; method: string; body: unknown };

function fakeClient(status: number, payload?: unknown): { client: Api; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({
      url: input,
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    if (payload === undefined) {
      return new Response(null, { status });
    }
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  const client = createApi({
    baseUrl: 'http://api.test',
    mode: 'web',
    tokenStore: { load: async () => null, save: async () => {} },
    fetchImpl,
  });
  return { client, calls };
}

test('listJobs unwraps the list', async () => {
  const { client, calls } = fakeClient(200, { jobs: [job] });
  expect(await listJobs(client)).toEqual([job]);
  expect(calls[0]?.url).toBe('http://api.test/api/v1/jobs');
});

test('createJob posts the job', async () => {
  const { client, calls } = fakeClient(201, { job });
  const input = {
    kind: 'cron' as const,
    title: 'Morning brief',
    prompt: 'Summarise my day',
    schedule: '0 7 * * 1-5',
    timezone: 'America/Toronto',
    silent: false,
    enabled: true,
  };
  expect(await createJob(client, input)).toEqual(job);
  expect(calls[0]).toEqual({ url: 'http://api.test/api/v1/jobs', method: 'POST', body: input });
});

test('patchJob sends the patch', async () => {
  const { client, calls } = fakeClient(200, { job: { ...job, enabled: false } });
  expect((await patchJob(client, jobId, { enabled: false })).enabled).toBe(false);
  expect(calls[0]).toEqual({ url: `http://api.test/api/v1/jobs/${jobId}`, method: 'PATCH', body: { enabled: false } });
});

test('deleteJob and runJobNow hit their routes', async () => {
  const removed = fakeClient(204);
  await deleteJob(removed.client, jobId);
  expect(removed.calls[0]).toMatchObject({ url: `http://api.test/api/v1/jobs/${jobId}`, method: 'DELETE' });

  const ran = fakeClient(204);
  await runJobNow(ran.client, jobId);
  expect(ran.calls[0]).toMatchObject({ url: `http://api.test/api/v1/jobs/${jobId}/run`, method: 'POST' });
});

test('runJobNow surfaces a disabled job conflict', async () => {
  const { client } = fakeClient(409, {
    error: { code: 'conflict', message: 'Enable the job before running it', requestId: 'r' },
  });
  await expect(runJobNow(client, jobId)).rejects.toMatchObject({ status: 409, code: 'conflict' });
});

const fallback = (cause: unknown): string => (cause instanceof ApiError ? cause.message : 'oops');

const errorCases: Record<string, { cause: unknown; expected: ReturnType<typeof fieldErrors> }> = {
  'zod details map to their fields': {
    cause: new ApiError(400, 'validation_failed', 'Request validation failed', [
      { path: 'url', message: 'Invalid URL' },
      { path: 'everyMinutes', message: 'Too small' },
      { path: 'url', message: 'second message is ignored' },
    ]),
    expected: { fields: { url: 'Invalid URL', everyMinutes: 'Too small' }, general: null },
  },
  'a cron message lands on the schedule': {
    cause: new ApiError(400, 'validation_failed', 'Invalid cron expression'),
    expected: { fields: { schedule: 'Invalid cron expression' }, general: null },
  },
  'a timezone message lands on the timezone': {
    cause: new ApiError(400, 'validation_failed', 'Invalid timezone'),
    expected: { fields: { timezone: 'Invalid timezone' }, general: null },
  },
  'other validation messages stay general': {
    cause: new ApiError(400, 'validation_failed', 'Not valid for a watch job: prompt'),
    expected: { fields: {}, general: 'Not valid for a watch job: prompt' },
  },
  'non-validation errors stay general': {
    cause: new Error('boom'),
    expected: { fields: {}, general: 'oops' },
  },
};

for (const [name, tc] of Object.entries(errorCases)) {
  test(`fieldErrors: ${name}`, () => {
    expect(fieldErrors(tc.cause, fallback)).toEqual(tc.expected);
  });
}
