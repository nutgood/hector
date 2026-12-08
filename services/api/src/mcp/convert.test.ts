import { describe, expect, test } from 'bun:test';
import { base64Bytes, MCP_IMAGE_MAX_BYTES, MCP_RESULT_MAX_CHARS, mcpToolResult, mcpToolSpec } from './convert';

describe('mcpToolSpec', () => {
  const tool = (inputSchema: unknown, description = 'Does a thing') => ({ name: 'do-it', description, inputSchema });

  test('passes an object schema through without its $schema dialect', () => {
    const schema = { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { a: {} } };
    const spec = mcpToolSpec('mcp__s__do_it', 's', tool(schema));
    expect(spec.jsonSchema).toEqual({ type: 'object', properties: { a: {} } });
    expect(spec.name).toBe('mcp__s__do_it');
    expect(spec.description).toBe('Does a thing');
  });

  const permissive = { type: 'object', additionalProperties: true };
  const fallbacks: Record<string, unknown> = {
    'a missing schema': undefined,
    'a non-object schema': { type: 'string' },
    'a string schema': 'nope',
    'an oversized schema': { type: 'object', properties: { big: { description: 'x'.repeat(40_000) } } },
  };
  for (const [name, schema] of Object.entries(fallbacks)) {
    test(`falls back to a permissive object schema for ${name}`, () => {
      expect(mcpToolSpec('n', 's', tool(schema)).jsonSchema).toEqual(permissive);
    });
  }

  test('accepts any object input and describes tools that have no description', () => {
    const spec = mcpToolSpec('n', 'files', tool({ type: 'object' }, '  '));
    expect(spec.inputSchema.safeParse({ any: 'thing' }).success).toBe(true);
    expect(spec.inputSchema.safeParse('text').success).toBe(false);
    expect(spec.description).toBe('Tool do-it from the MCP server files');
  });

  test('truncates long descriptions', () => {
    expect(mcpToolSpec('n', 's', tool({ type: 'object' }, 'd'.repeat(5000))).description).toHaveLength(1000);
  });
});

describe('mcpToolResult', () => {
  test('joins text parts and keeps structured content', () => {
    expect(
      mcpToolResult({
        content: [
          { type: 'text', text: 'one' },
          { type: 'text', text: 'two' },
        ],
        structuredContent: { n: 1 },
      }),
    ).toEqual({ output: { text: 'one\ntwo', structuredContent: { n: 1 } }, isError: false });
  });

  test('marks isError results and replaces non-text parts with a placeholder', () => {
    expect(mcpToolResult({ content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }], isError: true })).toEqual(
      {
        output: { text: '[image content omitted]' },
        isError: true,
      },
    );
  });

  test('keeps image parts out of the text and returns them as images when asked', () => {
    const result = mcpToolResult(
      {
        content: [
          { type: 'text', text: 'Took the screenshot' },
          { type: 'image', data: '/9j/AAAA', mimeType: 'image/jpeg' },
        ],
      },
      { keepImages: true },
    );
    expect(result).toEqual({
      output: { text: 'Took the screenshot' },
      isError: false,
      images: [{ mediaType: 'image/jpeg', data: '/9j/AAAA' }],
    });
  });

  const dropped: Record<string, [unknown, string]> = {
    'an unsupported media type': [
      { type: 'image', data: 'AAAA', mimeType: 'image/svg+xml' },
      '[image content omitted]',
    ],
    'data that is not base64': [
      { type: 'image', data: 'not base64!', mimeType: 'image/png' },
      '[image content omitted]',
    ],
    'an image over the cap': [
      { type: 'image', data: 'A'.repeat(Math.ceil((MCP_IMAGE_MAX_BYTES + 3) / 3) * 4), mimeType: 'image/png' },
      '[image omitted: too large]',
    ],
  };
  for (const [name, [part, text]] of Object.entries(dropped)) {
    test(`drops ${name}`, () => {
      expect(mcpToolResult({ content: [part] }, { keepImages: true })).toEqual({ output: { text }, isError: false });
    });
  }

  test('measures decoded base64 sizes', () => {
    expect([base64Bytes(''), base64Bytes('AQID'), base64Bytes('AQI='), base64Bytes('AQ==')]).toEqual([0, 3, 2, 1]);
  });

  test('rejects malformed results', () => {
    expect(mcpToolResult('nope')).toEqual({ output: { error: 'invalid_mcp_result' }, isError: true });
    expect(mcpToolResult({ content: 'nope' })).toEqual({ output: { error: 'invalid_mcp_result' }, isError: true });
  });

  test('caps very long text', () => {
    const result = mcpToolResult({ content: [{ type: 'text', text: 'a'.repeat(MCP_RESULT_MAX_CHARS + 50) }] });
    expect(result.output).toMatchObject({ truncated: true });
    expect(String((result.output as { text: string }).text)).toHaveLength(MCP_RESULT_MAX_CHARS);
  });
});
