import type { Clock } from '@hector/core';
import { type K8sClient, K8sError, type K8sObject, type K8sResource } from './client';

export interface FakeK8sHooks {
  onCreate?(resource: K8sResource, object: K8sObject): void;
  onDelete?(resource: K8sResource, object: K8sObject): void;
}

export interface FakeK8s extends K8sClient {
  calls: string[];
  find(resource: K8sResource, name: string): K8sObject | undefined;
  names(resource: K8sResource): string[];
  failCreates(resource: K8sResource | null): void;
}

function matches(object: K8sObject, selector: string): boolean {
  const labels = object.metadata.labels ?? {};
  return selector.split(',').every((term) => {
    const [key, value] = term.split('=');
    if (key === undefined) return true;
    return value === undefined ? key in labels : labels[key] === value;
  });
}

export function createFakeK8s(clock: Clock, hooks: FakeK8sHooks = {}): FakeK8s {
  const store = new Map<string, K8sObject>();
  const calls: string[] = [];
  let failing: K8sResource | null = null;
  const key = (resource: K8sResource, namespace: string, name: string): string => `${resource}/${namespace}/${name}`;

  return {
    calls,
    find(resource, name) {
      return [...store.entries()].find(([k]) => k.startsWith(`${resource}/`) && k.endsWith(`/${name}`))?.[1];
    },
    names(resource) {
      return [...store.entries()]
        .filter(([k]) => k.startsWith(`${resource}/`))
        .map(([, object]) => object.metadata.name)
        .sort();
    },
    failCreates(resource) {
      failing = resource;
    },
    async create(resource, namespace, body) {
      calls.push(`create ${resource} ${body.metadata.name}`);
      if (failing === resource) throw new K8sError(500, 'InternalError', 'injected failure');
      const k = key(resource, namespace, body.metadata.name);
      if (store.has(k)) throw new K8sError(409, 'AlreadyExists', `${k} already exists`);
      const object: K8sObject = {
        ...body,
        metadata: { ...body.metadata, namespace, creationTimestamp: clock.now().toISOString() },
        ...(resource === 'pods' ? { status: { phase: 'Running' } } : {}),
      };
      store.set(k, object);
      hooks.onCreate?.(resource, object);
      return object;
    },
    async get(resource, namespace, name) {
      return store.get(key(resource, namespace, name)) ?? null;
    },
    async delete(resource, namespace, name) {
      const k = key(resource, namespace, name);
      const object = store.get(k);
      if (object === undefined) return false;
      calls.push(`delete ${resource} ${name}`);
      store.delete(k);
      hooks.onDelete?.(resource, object);
      return true;
    },
    async list(resource, namespace, labelSelector) {
      return [...store.entries()]
        .filter(([k, object]) => k.startsWith(`${resource}/${namespace}/`) && matches(object, labelSelector))
        .map(([, object]) => object);
    },
  };
}
