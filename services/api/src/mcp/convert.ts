import type { ToolResult, ToolSpec } from '@hector/agent-core';
import { z } from 'zod';
import type { ToolNamer } from './names';

type JSONSchema7 = NonNullable<ToolSpec['jsonSchema']>;

export const MCP_TOOL_TIER = 3;
export const MCP_RESULT_MAX_CHARS = 100_000;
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

const CallResult = z.looseObject({
  content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })).optional(),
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

export function mcpToolResult(raw: unknown): ToolResult {
  const parsed = CallResult.safeParse(raw);
  if (!parsed.success) return { output: { error: 'invalid_mcp_result' }, isError: true };
  const { content = [], structuredContent, isError = false } = parsed.data;
  const text = content
    .map((part) => (part.type === 'text' && part.text !== undefined ? part.text : `[${part.type} content omitted]`))
    .join('\n');
  const truncated = text.length > MCP_RESULT_MAX_CHARS;
  return {
    output: {
      text: truncated ? text.slice(0, MCP_RESULT_MAX_CHARS) : text,
      ...(truncated ? { truncated } : {}),
      ...(structuredContent === undefined ? {} : { structuredContent }),
    },
    isError,
  };
}
