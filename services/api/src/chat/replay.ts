import type { ChatMessage, ChatToolResult } from '@hector/agent-core';

export const REPLAYED_SCREENSHOTS = 3;
export const OLDER_SCREENSHOT_MARKER = '[image omitted: older screenshot]';

function withoutImages(result: ChatToolResult): ChatToolResult {
  const { images: _images, ...rest } = result;
  const output = rest.output;
  if (typeof output !== 'object' || output === null || Array.isArray(output) || !('text' in output)) return rest;
  const text = typeof output.text === 'string' && output.text !== '' ? `${output.text}\n` : '';
  return { ...rest, output: { ...output, text: `${text}${OLDER_SCREENSHOT_MARKER}` } };
}

export function limitReplayedScreenshots(history: ChatMessage[], keep = REPLAYED_SCREENSHOTS): ChatMessage[] {
  let remaining = keep;
  const replayed = (result: ChatToolResult): ChatToolResult => {
    if (result.images === undefined || result.images.length === 0) return result;
    if (remaining > 0) {
      remaining -= 1;
      return result;
    }
    return withoutImages(result);
  };
  return history
    .toReversed()
    .map((message) =>
      message.role === 'tool'
        ? { role: 'tool' as const, results: message.results.toReversed().map(replayed).toReversed() }
        : message,
    )
    .toReversed();
}
