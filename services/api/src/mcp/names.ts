const MAX_TOOL_NAME_LENGTH = 64;

export interface ToolNamer {
  assign(server: string, tool: string): string;
}

function sanitize(segment: string): string {
  return segment.replace(/[^a-zA-Z0-9_]/g, '_');
}

export function createToolNamer(): ToolNamer {
  const used = new Set<string>();
  return {
    assign(server, tool) {
      const base = `mcp__${sanitize(server)}__${sanitize(tool)}`;
      let candidate = base.slice(0, MAX_TOOL_NAME_LENGTH);
      for (let copy = 2; used.has(candidate); copy += 1) {
        const suffix = `_${copy}`;
        candidate = `${base.slice(0, MAX_TOOL_NAME_LENGTH - suffix.length)}${suffix}`;
      }
      used.add(candidate);
      return candidate;
    },
  };
}
