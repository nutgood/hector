import { describe, expect, test } from 'bun:test';
import { createToolNamer } from './names';

describe('createToolNamer', () => {
  const cases: Record<string, [string, string, string]> = {
    'keeps a plain name': ['fixture', 'echo', 'mcp__fixture__echo'],
    'replaces dashes and dots': ['my-server', 'list.items-now', 'mcp__my_server__list_items_now'],
    'replaces spaces and unicode': ['srv', 'héllo wörld', 'mcp__srv__h_llo_w_rld'],
  };
  for (const [name, [server, tool, expected]] of Object.entries(cases)) {
    test(name, () => {
      expect(createToolNamer().assign(server, tool)).toBe(expected);
    });
  }

  test('limits names to 64 characters of [a-zA-Z0-9_]', () => {
    const name = createToolNamer().assign('server', 'x'.repeat(200));
    expect(name).toHaveLength(64);
    expect(name).toMatch(/^[a-zA-Z0-9_]+$/);
  });

  test('keeps colliding names unique, including truncated ones', () => {
    const namer = createToolNamer();
    const long = 'y'.repeat(100);
    const names = [
      namer.assign('a-b', 'tool'),
      namer.assign('a_b', 'tool'),
      namer.assign('a.b', 'tool'),
      namer.assign('s', long),
      namer.assign('s', `${long}z`),
    ];
    expect(new Set(names).size).toBe(names.length);
    expect(names.slice(0, 3)).toEqual(['mcp__a_b__tool', 'mcp__a_b__tool_2', 'mcp__a_b__tool_3']);
    for (const name of names) expect(name.length).toBeLessThanOrEqual(64);
  });
});
