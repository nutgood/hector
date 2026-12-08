import type { ToolImage, ToolResult, ToolSpec } from '@hector/agent-core';
import { ToolImageMediaType } from '@hector/protocol';
import { z } from 'zod';
import type { ToolNamer } from './names';

type JSONSchema7 = NonNullable<ToolSpec['jsonSchema']>;

export const MCP_TOOL_TIER = 3;
export const MCP_RESULT_MAX_CHARS = 100_000;
export const MCP_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const MAX_DESCRIPTION_CHARS = 1000;
const MAX_SCHEMA_CHARS = 32 * 1024;

export interface McpToolContext {
  namer: ToolNamer;
  trusted: ReadonlySet<string>;
}

export interface ReportedMcpTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

const anyObject = z.record(z.string(), z.unknown());
const PERMISSIVE_SCHEMA: JSONSchema7 = { type: 'object', additionalProperties: true };

const ContentPart = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  data: z.string().optional(),
  mimeType: z.string().optional(),
});
type ContentPart = z.infer<typeof ContentPart>;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const CallResult = z.looseObject({
  content: z.array(ContentPart).optional(),
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
});

function isObjectSchema(value: unknown): value is JSONSchema7 {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'object';
}

function inputJsonSchema(reported: unknown): JSONSchema7 {
  if (!isObjectSchema(reported)) return PERMISSIVE_SCHEMA;
  const { $schema: _dialect, ...schema } = reported;
  return JSON.stringify(schema).length > MAX_SCHEMA_CHARS ? PERMISSIVE_SCHEMA : schema;
}

export function mcpToolSpec(name: string, server: string, tool: ReportedMcpTool): ToolSpec {
  const description = tool.description.trim().slice(0, MAX_DESCRIPTION_CHARS);
  return {
    name,
    description: description === '' ? `Tool ${tool.name} from the MCP server ${server}` : description,
    inputSchema: anyObject,
    jsonSchema: inputJsonSchema(tool.inputSchema),
  };
}

export function base64Bytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

function imageOf(part: ContentPart): ToolImage | 'too-large' | null {
  if (part.type !== 'image' || part.data === undefined || !BASE64.test(part.data)) return null;
  const mediaType = ToolImageMediaType.safeParse(part.mimeType);
  if (!mediaType.success) return null;
  if (base64Bytes(part.data) > MCP_IMAGE_MAX_BYTES) return 'too-large';
  return { mediaType: mediaType.data, data: part.data };
}

function partText(part: ContentPart, keepImages: boolean, images: ToolImage[]): string | null {
  if (part.type === 'text' && part.text !== undefined) return part.text;
  if (keepImages) {
    const image = imageOf(part);
    if (image === 'too-large') return '[image omitted: too large]';
    if (image !== null) {
      images.push(image);
      return null;
    }
  }
  return `[${part.type} content omitted]`;
}

export function mcpToolResult(raw: unknown, options: { keepImages?: boolean } = {}): ToolResult {
  const parsed = CallResult.safeParse(raw);
  if (!parsed.success) return { output: { error: 'invalid_mcp_result' }, isError: true };
  const { content = [], structuredContent, isError = false } = parsed.data;
  const images: ToolImage[] = [];
  const text = content
    .map((part) => partText(part, options.keepImages === true, images))
    .filter((value): value is string => value !== null)
    .join('\n');
  const truncated = text.length > MCP_RESULT_MAX_CHARS;
  return {
    output: {
      text: truncated ? text.slice(0, MCP_RESULT_MAX_CHARS) : text,
      ...(truncated ? { truncated } : {}),
      ...(structuredContent === undefined ? {} : { structuredContent }),
    },
    isError,
    ...(images.length === 0 ? {} : { images }),
  };
}
