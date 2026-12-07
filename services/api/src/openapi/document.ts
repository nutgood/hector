import { ErrorBody } from '@hector/protocol';
import { z } from 'zod';
import type { HttpMethod, ResponseCode, RouteAuth, RouteSpec } from './route-spec';

export interface OpenApiInfo {
  title: string;
  version: string;
}

type JsonObject = Record<string, unknown>;

const METHOD_ORDER: HttpMethod[] = ['get', 'post', 'put', 'patch', 'delete'];

const SECURITY: Record<RouteAuth, JsonObject[]> = {
  none: [],
  refresh: [],
  session: [{ bearer: [] }, { cookie: [] }],
  admin: [{ bearer: [] }, { cookie: [] }],
};

const ERROR_REF = { $ref: '#/components/schemas/ErrorBody' };

function toJsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonObject {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io, unrepresentable: 'throw' }) as JsonObject;
  delete json.$schema;
  return json;
}

export function toOpenApiPath(honoPath: string): string {
  return honoPath
    .split('/')
    .map((segment) => (segment.startsWith(':') ? `{${segment.slice(1)}}` : segment))
    .join('/');
}

function parameterList(schema: z.ZodType, location: 'path' | 'query'): JsonObject[] {
  const json = toJsonSchema(schema, 'input');
  const required = new Set((Array.isArray(json.required) ? (json.required as unknown[]) : []).map(String));
  const properties = (json.properties ?? {}) as Record<string, JsonObject>;
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: location,
    required: location === 'path' || required.has(name),
    schema: property,
  }));
}

function jsonContent(schema: JsonObject): JsonObject {
  return { 'application/json': { schema } };
}

function contentFor(contentType: string | undefined, schema: JsonObject): JsonObject {
  return { [contentType ?? 'application/json']: { schema } };
}

function buildResponses(spec: RouteSpec): JsonObject {
  const codes = new Set<number>([...Object.keys(spec.responses).map(Number), ...(spec.errors ?? [])]);
  const responses: JsonObject = {};
  for (const code of [...codes].sort((a, b) => a - b)) {
    const success = spec.responses[code as ResponseCode];
    if (success === undefined) {
      responses[String(code)] = { description: `${code} error`, content: jsonContent(ERROR_REF) };
    } else if (success.schema === undefined) {
      responses[String(code)] = { description: success.description };
    } else {
      responses[String(code)] = {
        description: success.description,
        content: contentFor(success.contentType, toJsonSchema(success.schema, 'output')),
      };
    }
  }
  return responses;
}

function buildOperation(spec: RouteSpec): JsonObject {
  const parameters = [
    ...(spec.request?.params === undefined ? [] : parameterList(spec.request.params, 'path')),
    ...(spec.request?.query === undefined ? [] : parameterList(spec.request.query, 'query')),
  ];
  const operation: JsonObject = {
    operationId: spec.operationId,
    summary: spec.summary,
    tags: [spec.tag],
    security: SECURITY[spec.auth],
  };
  if (parameters.length > 0) operation.parameters = parameters;
  if (spec.request?.body !== undefined) {
    operation.requestBody = { required: true, content: jsonContent(toJsonSchema(spec.request.body, 'input')) };
  }
  operation.responses = buildResponses(spec);
  return operation;
}

export function buildOpenApi(specs: RouteSpec[], info: OpenApiInfo): Record<string, unknown> {
  const byPath = new Map<string, RouteSpec[]>();
  for (const spec of specs) {
    const path = toOpenApiPath(spec.path);
    const existing = byPath.get(path);
    if (existing === undefined) byPath.set(path, [spec]);
    else existing.push(spec);
  }
  const paths: JsonObject = {};
  for (const path of [...byPath.keys()].sort()) {
    const item: JsonObject = {};
    for (const method of METHOD_ORDER) {
      for (const spec of byPath.get(path) ?? []) {
        if (spec.method === method) item[method] = buildOperation(spec);
      }
    }
    paths[path] = item;
  }
  return {
    openapi: '3.1.0',
    info: { title: info.title, version: info.version },
    paths,
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer' },
        cookie: { type: 'apiKey', in: 'cookie', name: '__Host-hector_at' },
      },
      schemas: { ErrorBody: toJsonSchema(ErrorBody, 'output') },
    },
  };
}
