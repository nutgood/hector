import { expect, test } from 'bun:test';
import type { ChatMessage, ChatToolResult } from '@hector/agent-core';
import { limitReplayedScreenshots, OLDER_SCREENSHOT_MARKER } from './replay';

const image = (n: number) => ({ mediaType: 'image/png' as const, data: `shot${n}` });

function shot(n: number): ChatToolResult {
  return {
    id: `s${n}`,
    name: 'browser_take_screenshot',
    output: { text: `shot ${n}` },
    isError: false,
    images: [image(n)],
  };
}

function imagesOf(history: ChatMessage[]): string[] {
  return history.flatMap((message) =>
    message.role === 'tool' ? message.results.flatMap((result) => (result.images ?? []).map((i) => i.data)) : [],
  );
}

test('only the last three screenshots are replayed and older ones carry the omitted marker', () => {
  const history: ChatMessage[] = [
    { role: 'user', content: 'go', attachments: [] },
    { role: 'tool', results: [shot(1), shot(2)] },
    { role: 'assistant', content: 'looked', attachments: [] },
    {
      role: 'tool',
      results: [shot(3), { id: 'n', name: 'browser_click', output: { text: 'clicked' }, isError: false }],
    },
    { role: 'tool', results: [shot(4), shot(5)] },
  ];
  const limited = limitReplayedScreenshots(history);
  expect(imagesOf(limited)).toEqual(['shot3', 'shot4', 'shot5']);
  expect(limited[1]).toEqual({
    role: 'tool',
    results: [
      {
        id: 's1',
        name: 'browser_take_screenshot',
        output: { text: `shot 1\n${OLDER_SCREENSHOT_MARKER}` },
        isError: false,
      },
      {
        id: 's2',
        name: 'browser_take_screenshot',
        output: { text: `shot 2\n${OLDER_SCREENSHOT_MARKER}` },
        isError: false,
      },
    ],
  });
  expect(limited.slice(2)).toEqual(history.slice(2));
  expect(imagesOf(history)).toHaveLength(5);
});

test('a history with few screenshots is replayed unchanged', () => {
  const history: ChatMessage[] = [
    { role: 'tool', results: [shot(1)] },
    { role: 'assistant', content: 'ok', attachments: [] },
  ];
  expect(limitReplayedScreenshots(history)).toEqual(history);
});

test('an omitted screenshot whose output has no text keeps its output as is', () => {
  const bare: ChatToolResult = { id: 'b', name: 'x', output: null, isError: false, images: [image(0)] };
  const history: ChatMessage[] = [{ role: 'tool', results: [bare, shot(1)] }];
  expect(limitReplayedScreenshots(history, 1)).toEqual([
    { role: 'tool', results: [{ id: 'b', name: 'x', output: null, isError: false }, shot(1)] },
  ]);
});
