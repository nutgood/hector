import type {
  MemoryFile,
  MemoryFileEntry,
  MemoryScope,
  MemorySearchResult,
  MemoryVersionEntry,
  PutMemoryFileRequest,
  RestoreMemoryRequest,
} from '@hector/protocol';
import {
  MemoryFileList,
  MemoryFileResponse,
  MemorySearchResults,
  MemoryVersionContent,
  MemoryVersionList,
} from '@hector/protocol';
import type { Api } from './api';
import { ApiError, toApiError } from './api';

export const STANDARD_FILES: Record<MemoryScope, readonly string[]> = {
  personal: ['about.md', 'interests.md', 'preferences.md', 'people.md'],
  household: ['about.md'],
};

export const EXPORT_FILENAME = 'hector-memory.tar';

export function isStandardFile(scope: MemoryScope, path: string): boolean {
  return STANDARD_FILES[scope].includes(path);
}

export function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function memoryFilePath(scope: MemoryScope, path: string): string {
  const segments = path.split('/').map(encodeURIComponent).join('/');
  return `/memory/files/${scope}/${segments}`;
}

export function listMemoryFiles(client: Api, scope?: MemoryScope): Promise<MemoryFileEntry[]> {
  const query = scope === undefined ? '' : `?scope=${scope}`;
  return client.request(`/memory/files${query}`, 'GET', MemoryFileList).then((data) => data.items);
}

export function getMemoryFile(client: Api, scope: MemoryScope, path: string): Promise<MemoryFile> {
  return client.request(memoryFilePath(scope, path), 'GET', MemoryFileResponse).then((data) => data.file);
}

export function putMemoryFile(
  client: Api,
  scope: MemoryScope,
  path: string,
  content: string,
  baseVersion: number,
): Promise<MemoryFile> {
  const body: PutMemoryFileRequest = { content, baseVersion };
  return client.request(memoryFilePath(scope, path), 'PUT', MemoryFileResponse, body).then((data) => data.file);
}

export function deleteMemoryFile(client: Api, scope: MemoryScope, path: string): Promise<void> {
  return client.requestVoid(memoryFilePath(scope, path), 'DELETE');
}

export function listMemoryVersions(client: Api, scope: MemoryScope, path: string): Promise<MemoryVersionEntry[]> {
  return client.request(`${memoryFilePath(scope, path)}/versions`, 'GET', MemoryVersionList).then((data) => data.items);
}

export function getMemoryVersion(client: Api, scope: MemoryScope, path: string, version: number): Promise<string> {
  return client
    .request(`${memoryFilePath(scope, path)}/versions/${version}`, 'GET', MemoryVersionContent)
    .then((data) => data.content);
}

export function restoreMemoryVersion(
  client: Api,
  scope: MemoryScope,
  path: string,
  version: number,
): Promise<MemoryFile> {
  const body: RestoreMemoryRequest = { version };
  return client
    .request(`${memoryFilePath(scope, path)}/restore`, 'POST', MemoryFileResponse, body)
    .then((data) => data.file);
}

export function searchMemory(client: Api, query: string): Promise<MemorySearchResult[]> {
  return client
    .request(`/memory/search?q=${encodeURIComponent(query)}`, 'GET', MemorySearchResults)
    .then((data) => data.items);
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export async function exportMemory(client: Api): Promise<Blob> {
  const path = '/memory/export';
  let response = await client.send(path, 'GET');
  if (response.status === 401) {
    const failure = toApiError(response, await readJsonBody(response));
    if (failure.code !== 'session_expired') {
      throw failure;
    }
    response = await client.retryAfterSessionExpired(path, 'GET');
  }
  if (!response.ok) {
    throw toApiError(response, await readJsonBody(response));
  }
  return response.blob();
}

export async function downloadMemoryExport(client: Api): Promise<void> {
  saveBlob(await exportMemory(client), EXPORT_FILENAME);
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
