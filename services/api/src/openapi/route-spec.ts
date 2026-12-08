import { z } from 'zod';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type RouteAuth = 'none' | 'session' | 'admin' | 'refresh';

export interface RouteResponse {
  description: string;
  schema?: z.ZodType;
  contentType?: string;
}

export type ResponseCode = 200 | 201 | 204 | 302 | 503;

export interface RouteSpec {
  method: HttpMethod;
  path: string;
  operationId: string;
  summary: string;
  tag: string;
  auth: RouteAuth;
  request?: {
    body?: z.ZodType;
    query?: z.ZodType;
    params?: z.ZodType;
  };
  responses: Partial<Record<ResponseCode, RouteResponse>>;
  errors?: number[];
}

const OPERATION_ID = /^[a-z][A-Za-z0-9]*$/;
const PARAM = /:([A-Za-z_][A-Za-z0-9_]*)/g;

function fail(route: string, problem: string): never {
  throw new Error(`${route}: ${problem}`);
}

function pathParamNames(path: string): string[] {
  return [...path.matchAll(PARAM)].map((match) => match[1] ?? '');
}

function schemaKeys(schema: z.ZodType): string[] {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'throw' }) as {
    type?: string;
    properties?: Record<string, unknown>;
  };
  if (json.type !== 'object') fail('schema', 'schema must describe an object');
  return Object.keys(json.properties ?? {});
}

function validate(spec: RouteSpec): void {
  const route = `${spec.method.toUpperCase()} ${spec.path}`;
  if (!spec.path.startsWith('/')) fail(route, 'path must start with /');
  if (!OPERATION_ID.test(spec.operationId)) fail(route, `operationId ${spec.operationId} is not lowerCamelCase`);
  const names = pathParamNames(spec.path);
  const params = spec.request?.params;
  if (names.length > 0 && params === undefined) fail(route, 'path params require request.params');
  if (params !== undefined) {
    const keys = schemaKeys(params);
    for (const name of names) {
      if (!keys.includes(name)) fail(route, `path param ${name} is missing from request.params`);
    }
    for (const key of keys) {
      if (!names.includes(key)) fail(route, `request.params key ${key} is not a path param`);
    }
  }
  if (Object.keys(spec.responses).length === 0) fail(route, 'at least one success response is required');
}

export function defineRoutes(specs: RouteSpec[]): RouteSpec[] {
  const seen = new Set<string>();
  const operations = new Set<string>();
  for (const spec of specs) {
    validate(spec);
    const route = `${spec.method} ${spec.path}`;
    if (seen.has(route)) fail(route, 'duplicate method and path');
    if (operations.has(spec.operationId)) fail(route, `duplicate operationId ${spec.operationId}`);
    seen.add(route);
    operations.add(spec.operationId);
  }
  return specs;
}
