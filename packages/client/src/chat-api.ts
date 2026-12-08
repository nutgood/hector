import type { AttachmentInfo, CreateThreadRequest, SendMessageRequest, Thread } from '@hector/protocol';
import { AttachmentResponse, StreamEvent, ThreadDetail, ThreadList, ThreadResponse } from '@hector/protocol';
import type { Api } from './api';
import { toApiError } from './api';

export type PickedFile =
  | { name: string; mediaType: string; data: Uint8Array<ArrayBuffer> }
  | { name: string; mediaType: string; uri: string };

type StreamReader = {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
};

function readerOf(response: Response): StreamReader | null {
  const body: unknown = (response as { body?: unknown }).body;
  if (body !== null && typeof body === 'object' && 'getReader' in body && typeof body.getReader === 'function') {
    return (body as { getReader(): StreamReader }).getReader();
  }
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function parseSseChunks(buffer: string): { events: StreamEvent[]; rest: string } {
  const frames = buffer.split(/\r?\n\r?\n/);
  const rest = frames.pop() ?? '';
  const events: StreamEvent[] = [];
  for (const frame of frames) {
    for (const line of frame.split(/\r?\n/)) {
      if (!line.startsWith('data:')) {
        continue;
      }
      const payload = line.slice('data:'.length).trim();
      const value = payload.length === 0 ? undefined : parseJson(payload);
      if (value === undefined) {
        continue;
      }
      const parsed = StreamEvent.safeParse(value);
      if (parsed.success) {
        events.push(parsed.data);
      }
    }
  }
  return { events, rest };
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function listThreads(client: Api): Promise<Thread[]> {
  return client.request('/threads', 'GET', ThreadList).then((data) => data.items);
}

export function createThread(client: Api, input: CreateThreadRequest = {}): Promise<Thread> {
  return client.request('/threads', 'POST', ThreadResponse, input).then((data) => data.thread);
}

export function getThread(client: Api, id: string): Promise<ThreadDetail> {
  return client.request(`/threads/${encodeURIComponent(id)}`, 'GET', ThreadDetail);
}

export function renameThread(client: Api, id: string, title: string): Promise<Thread> {
  return client
    .request(`/threads/${encodeURIComponent(id)}`, 'PATCH', ThreadResponse, { title })
    .then((data) => data.thread);
}

export function setThreadModel(client: Api, id: string, model: string | null): Promise<Thread> {
  return client
    .request(`/threads/${encodeURIComponent(id)}`, 'PATCH', ThreadResponse, { model })
    .then((data) => data.thread);
}

export function deleteThread(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/threads/${encodeURIComponent(id)}`, 'DELETE');
}

export function cancelTurn(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/threads/${encodeURIComponent(id)}/cancel`, 'POST');
}

export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

const BASE64_CHUNK = 0x8000;

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + BASE64_CHUNK));
  }
  return btoa(binary);
}

export function attachmentDataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${encodeBase64(bytes)}`;
}

async function sendOk(client: Api, path: string, method: string, body?: unknown, signal?: AbortSignal) {
  let response = await client.send(path, method, body, signal);
  if (response.status === 401) {
    const failure = toApiError(response, await readJsonBody(response));
    if (failure.code !== 'session_expired') {
      throw failure;
    }
    response = await client.retryAfterSessionExpired(path, method, body, signal);
  }
  if (!response.ok) {
    throw toApiError(response, await readJsonBody(response));
  }
  return response;
}

export async function downloadAttachment(client: Api, id: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await sendOk(client, `/attachments/${encodeURIComponent(id)}`, 'GET');
  return new Uint8Array(await response.arrayBuffer());
}

export function uploadAttachment(client: Api, file: PickedFile): Promise<AttachmentInfo> {
  const form = new FormData();
  if ('data' in file) {
    form.append('file', new Blob([file.data], { type: file.mediaType }), file.name);
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.mediaType } as unknown as Blob);
  }
  return client.request('/attachments', 'POST', AttachmentResponse, form).then((data) => data.attachment);
}

export async function sendMessage(
  client: Api,
  threadId: string,
  body: SendMessageRequest,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await sendOk(client, `/threads/${encodeURIComponent(threadId)}/messages`, 'POST', body, signal);
  const reader = readerOf(response);
  if (reader === null) {
    for (const event of parseSseChunks(await response.text()).events) {
      onEvent(event);
    }
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let frame = await reader.read();
  while (!frame.done) {
    buffer += decoder.decode(frame.value, { stream: true });
    const parsed = parseSseChunks(buffer);
    buffer = parsed.rest;
    for (const event of parsed.events) {
      onEvent(event);
    }
    frame = await reader.read();
  }
  for (const event of parseSseChunks(`${buffer}\n\n`).events) {
    onEvent(event);
  }
}
