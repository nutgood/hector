import type { Job, JobCreate, JobPatch } from '@hector/protocol';
import { JobList, JobResponse } from '@hector/protocol';
import { type Api, ApiError } from './api';

export function listJobs(client: Api): Promise<Job[]> {
  return client.request('/jobs', 'GET', JobList).then((data) => data.jobs);
}

export function createJob(client: Api, input: JobCreate): Promise<Job> {
  return client.request('/jobs', 'POST', JobResponse, input).then((data) => data.job);
}

export function patchJob(client: Api, id: string, patch: JobPatch): Promise<Job> {
  return client.request(`/jobs/${encodeURIComponent(id)}`, 'PATCH', JobResponse, patch).then((data) => data.job);
}

export function deleteJob(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/jobs/${encodeURIComponent(id)}`, 'DELETE');
}

export function runJobNow(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/jobs/${encodeURIComponent(id)}/run`, 'POST');
}

export interface FieldErrors {
  fields: Record<string, string>;
  general: string | null;
}

function detailEntries(details: unknown): { path: string; message: string }[] {
  if (!Array.isArray(details)) {
    return [];
  }
  return details.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const path: unknown = (entry as { path?: unknown }).path;
    const message: unknown = (entry as { message?: unknown }).message;
    return typeof path === 'string' && typeof message === 'string' ? [{ path, message }] : [];
  });
}

export function fieldErrors(cause: unknown, fallback: (cause: unknown) => string): FieldErrors {
  if (!(cause instanceof ApiError) || cause.code !== 'validation_failed') {
    return { fields: {}, general: fallback(cause) };
  }
  const fields: Record<string, string> = {};
  for (const { path, message } of detailEntries(cause.details)) {
    const field = path.split('.')[0] ?? '';
    if (field.length > 0 && fields[field] === undefined) {
      fields[field] = message;
    }
  }
  if (Object.keys(fields).length > 0) {
    return { fields, general: null };
  }
  if (/cron|schedule/i.test(cause.message)) {
    return { fields: { schedule: cause.message }, general: null };
  }
  if (/timezone/i.test(cause.message)) {
    return { fields: { timezone: cause.message }, general: null };
  }
  return { fields: {}, general: fallback(cause) };
}
