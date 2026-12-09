import { z } from 'zod';
import { list, NameString, Timestamp } from './common';

const frame = { v: z.literal(1) };
const request = { ...frame, id: z.string().min(1) };
const stringMap = z.record(z.string(), z.string());

export const RunnerMcpTool = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputSchema: z.unknown(),
});
export type RunnerMcpTool = z.infer<typeof RunnerMcpTool>;

export const RunnerMcpServer = z.strictObject({ server: z.string(), tools: z.array(RunnerMcpTool) });
export type RunnerMcpServer = z.infer<typeof RunnerMcpServer>;

export const BrowserCapability = z.literal('browser');
export const BrowserMcpServer = z.literal('browser');
export const BrowserMcpTool = z.enum([
  'browser_navigate',
  'browser_snapshot',
  'browser_take_screenshot',
  'browser_tabs',
  'browser_navigate_back',
  'browser_click',
  'browser_type',
  'browser_select_option',
  'browser_press_key',
]);
export type BrowserMcpTool = z.infer<typeof BrowserMcpTool>;

export function isBrowserMcpTool(name: string): name is BrowserMcpTool {
  return BrowserMcpTool.safeParse(name).success;
}

const BROWSER_MAX_COORD = 10_000;
const BROWSER_MAX_TEXT = 1000;
const BROWSER_MAX_URL = 2048;
const coord = z.number().min(0).max(BROWSER_MAX_COORD);
const delta = z.number().min(-BROWSER_MAX_COORD).max(BROWSER_MAX_COORD);

export const BrowserKey = z.enum([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
export type BrowserKey = z.infer<typeof BrowserKey>;

export const BrowserInputEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('click'), x: coord, y: coord }),
  z.strictObject({ type: z.literal('scroll'), dx: delta, dy: delta, x: coord.optional(), y: coord.optional() }),
  z.strictObject({ type: z.literal('key'), key: BrowserKey }),
  z.strictObject({ type: z.literal('text'), text: z.string().min(1).max(BROWSER_MAX_TEXT) }),
]);
export type BrowserInputEvent = z.infer<typeof BrowserInputEvent>;

export const BrowserFrameMeta = z.strictObject({
  w: z.number().int().positive().max(BROWSER_MAX_COORD),
  h: z.number().int().positive().max(BROWSER_MAX_COORD),
  url: z.string().max(BROWSER_MAX_URL).optional(),
});
export type BrowserFrameMeta = z.infer<typeof BrowserFrameMeta>;

export const RunnerHello = z.strictObject({
  ...frame,
  type: z.literal('hello'),
  runnerId: z.uuid(),
  version: z.string(),
  platform: z.string(),
  capabilities: z.array(z.string()),
  allowedDirs: z.array(z.string()),
  models: z.array(z.strictObject({ id: z.string(), baseUrl: z.string() })).optional(),
  mcp: z.array(RunnerMcpServer).optional(),
});
export type RunnerHello = z.infer<typeof RunnerHello>;

export const RunnerRequest = z.discriminatedUnion('type', [
  z.strictObject({
    ...request,
    type: z.literal('exec'),
    command: z.string(),
    cwd: z.string(),
    env: stringMap.optional(),
    timeoutMs: z.number().int().positive().max(1_800_000).default(120_000),
  }),
  z.strictObject({
    ...request,
    type: z.literal('fs.read'),
    path: z.string(),
    encoding: z.literal('base64').optional(),
  }),
  z.strictObject({ ...request, type: z.literal('fs.write'), path: z.string(), content: z.string(), mode: z.string() }),
  z.strictObject({ ...request, type: z.literal('fs.list'), path: z.string() }),
  z.strictObject({
    ...request,
    type: z.literal('mcp.call'),
    server: z.string(),
    tool: z.string(),
    input: z.unknown(),
    userId: z.uuid().optional(),
  }),
  z.strictObject({
    ...request,
    type: z.literal('infer'),
    method: z.string(),
    path: z.string(),
    headers: stringMap,
    body: z.string(),
  }),
  z.strictObject({ ...request, type: z.literal('browser.live'), userId: z.uuid() }),
  z.strictObject({ ...request, type: z.literal('browser.input'), userId: z.uuid(), event: BrowserInputEvent }),
  z.strictObject({ ...request, type: z.literal('cancel'), targetId: z.string() }),
]);
export type RunnerRequest = z.infer<typeof RunnerRequest>;

export const InferHead = z.strictObject({
  status: z.number().int().min(100).max(599),
  headers: stringMap,
});
export type InferHead = z.infer<typeof InferHead>;

// For an infer request: one 'head' chunk (JSON-encoded InferHead) comes first, then 'body' chunks carrying base64 of
// the raw response bytes, then an ok result with a null value. An fs.read with encoding 'base64' sends the file as
// 'body' chunks of base64, then an ok result with its size. exec requests use 'stdout' and 'stderr' as plain text.
// browser.live sends 'frame' chunks (base64 JPEG with meta) until it is cancelled.
export const RunnerChunk = z.strictObject({
  ...request,
  type: z.literal('chunk'),
  stream: z.enum(['stdout', 'stderr', 'head', 'body', 'frame']),
  data: z.string(),
  meta: BrowserFrameMeta.optional(),
});
export type RunnerChunk = z.infer<typeof RunnerChunk>;
export const RunnerResult = z.union([
  z.strictObject({ ...request, type: z.literal('result'), ok: z.literal(true), value: z.unknown() }),
  z.strictObject({
    ...request,
    type: z.literal('result'),
    ok: z.literal(false),
    error: z.strictObject({ code: z.string(), message: z.string() }),
  }),
]);
export type RunnerResult = z.infer<typeof RunnerResult>;
export const RunnerPing = z.strictObject({ ...frame, type: z.literal('ping') });
export const RunnerPong = z.strictObject({ ...frame, type: z.literal('pong') });
export const RunnerMessage = z.union([RunnerHello, RunnerChunk, RunnerResult, RunnerPing, RunnerPong]);

export const RunnerPairStartRequest = z.strictObject({
  name: NameString,
  platform: z.string().min(1).max(200),
  capabilities: z.array(z.string()).max(100),
});
export const RunnerPairStartResponse = z.object({
  pairingId: z.uuid(),
  userCode: z.string(),
  pollSecret: z.string(),
  expiresAt: Timestamp,
});
export const RunnerPairPollRequest = z.strictObject({ pairingId: z.uuid(), pollSecret: z.string() });
export const RunnerPairPollResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('approved'), runnerId: z.uuid(), token: z.string() }),
]);
export const RunnerPairApproveRequest = z.strictObject({ userCode: z.string(), name: NameString.optional() });
export type RunnerPairApproveRequest = z.infer<typeof RunnerPairApproveRequest>;
export const Runner = z.object({
  id: z.uuid(),
  ownerId: z.uuid(),
  name: NameString,
  kind: z.enum(['personal', 'sandbox']),
  platform: z.string(),
  version: z.string(),
  capabilities: z.array(z.string()),
  allowedDirs: z.array(z.string()),
  sharedWithHousehold: z.boolean(),
  lastSeenAt: Timestamp.nullable(),
  createdAt: Timestamp,
  online: z.boolean(),
});
export type Runner = z.infer<typeof Runner>;
export const RunnerList = list(Runner).extend({ sandboxEnabled: z.boolean() });
export type RunnerList = z.infer<typeof RunnerList>;
export const RunnerResponse = z.object({ runner: Runner });
export const RunnerUpdateRequest = z.strictObject({
  name: NameString.optional(),
  sharedWithHousehold: z.boolean().optional(),
});
export type RunnerUpdateRequest = z.infer<typeof RunnerUpdateRequest>;

export const BrowserLiveFrame = z.strictObject({
  type: z.literal('frame'),
  data: z.string(),
  ...BrowserFrameMeta.shape,
});
export const BrowserLiveServerMessage = z.discriminatedUnion('type', [
  BrowserLiveFrame,
  z.strictObject({ type: z.literal('input-error'), code: z.string() }),
]);
export type BrowserLiveServerMessage = z.infer<typeof BrowserLiveServerMessage>;
export const BrowserLiveClientMessage = z.strictObject({ type: z.literal('input'), event: BrowserInputEvent });
export type BrowserLiveClientMessage = z.infer<typeof BrowserLiveClientMessage>;
