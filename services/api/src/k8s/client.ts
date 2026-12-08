import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

export type K8sResource = 'pods' | 'persistentvolumeclaims' | 'secrets';

export const K8sObject = z.looseObject({
  metadata: z.looseObject({
    name: z.string(),
    namespace: z.string().optional(),
    labels: z.record(z.string(), z.string()).optional(),
    resourceVersion: z.string().optional(),
    creationTimestamp: z.string().optional(),
    deletionTimestamp: z.string().optional(),
  }),
  status: z.looseObject({ phase: z.string().optional() }).optional(),
});
export type K8sObject = z.infer<typeof K8sObject>;

export const K8sLabelPatch = z.looseObject({
  metadata: z.looseObject({
    labels: z.record(z.string(), z.union([z.string(), z.null()])).optional(),
    resourceVersion: z.string().optional(),
  }),
});
export type K8sLabelPatch = z.infer<typeof K8sLabelPatch>;

export interface K8sClient {
  create(resource: K8sResource, namespace: string, body: K8sObject): Promise<K8sObject>;
  get(resource: K8sResource, namespace: string, name: string): Promise<K8sObject | null>;
  patch(resource: K8sResource, namespace: string, name: string, body: K8sLabelPatch): Promise<K8sObject>;
  delete(resource: K8sResource, namespace: string, name: string): Promise<boolean>;
  list(resource: K8sResource, namespace: string, labelSelector: string): Promise<K8sObject[]>;
}

export class K8sError extends Error {
  readonly status: number;
  readonly reason: string;

  constructor(status: number, reason: string, message: string) {
    super(message);
    this.name = 'K8sError';
    this.status = status;
    this.reason = reason;
  }
}

export function isK8sConflict(err: unknown): boolean {
  return err instanceof K8sError && err.status === 409;
}

const SERVICE_ACCOUNT_DIR = '/var/run/secrets/kubernetes.io/serviceaccount';
const API_SERVER = 'https://kubernetes.default.svc';
const REQUEST_TIMEOUT_MS = 15_000;
const Status = z.looseObject({ reason: z.string().optional(), message: z.string().optional() });
const ObjectList = z.looseObject({ items: z.array(K8sObject) });

async function k8sError(res: Response): Promise<K8sError> {
  const status = Status.safeParse(await res.json().catch(() => null));
  const reason = status.success ? (status.data.reason ?? '') : '';
  const message = status.success ? (status.data.message ?? '') : '';
  return new K8sError(res.status, reason, `kubernetes api responded ${res.status} ${reason} ${message}`.trim());
}

export function createInClusterK8sClient(opts: { serviceAccountDir?: string; server?: string } = {}): K8sClient {
  const dir = opts.serviceAccountDir ?? SERVICE_ACCOUNT_DIR;
  const server = opts.server ?? API_SERVER;
  let ca: Promise<string> | undefined;

  async function call(
    method: string,
    path: string,
    body?: unknown,
    contentType = 'application/json',
  ): Promise<Response> {
    ca ??= readFile(join(dir, 'ca.crt'), 'utf8');
    const token = (await readFile(join(dir, 'token'), 'utf8')).trim();
    return fetch(`${server}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': contentType }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      tls: { ca: await ca },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  const collection = (resource: K8sResource, namespace: string): string =>
    `/api/v1/namespaces/${encodeURIComponent(namespace)}/${resource}`;
  const item = (resource: K8sResource, namespace: string, name: string): string =>
    `${collection(resource, namespace)}/${encodeURIComponent(name)}`;

  return {
    async create(resource, namespace, body) {
      const res = await call('POST', collection(resource, namespace), body);
      if (!res.ok) throw await k8sError(res);
      return K8sObject.parse(await res.json());
    },
    async patch(resource, namespace, name, body) {
      const path = item(resource, namespace, name);
      const res = await call('PATCH', path, body, 'application/merge-patch+json');
      if (!res.ok) throw await k8sError(res);
      return K8sObject.parse(await res.json());
    },
    async get(resource, namespace, name) {
      const res = await call('GET', item(resource, namespace, name));
      if (res.status === 404) return null;
      if (!res.ok) throw await k8sError(res);
      return K8sObject.parse(await res.json());
    },
    async delete(resource, namespace, name) {
      const res = await call('DELETE', item(resource, namespace, name), { propagationPolicy: 'Background' });
      if (res.status === 404) return false;
      if (!res.ok) throw await k8sError(res);
      return true;
    },
    async list(resource, namespace, labelSelector) {
      const query = new URLSearchParams({ labelSelector });
      const res = await call('GET', `${collection(resource, namespace)}?${query}`);
      if (!res.ok) throw await k8sError(res);
      return ObjectList.parse(await res.json()).items;
    },
  };
}
