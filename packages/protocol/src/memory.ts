import { z } from 'zod';
import { list, Timestamp } from './common';

export const MemoryScope = z.enum(['personal', 'household']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryPath = z.string().regex(/^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,2}\.md$/, {
  error: 'path must be 1 to 3 lowercase segments ending in .md',
});
export type MemoryPath = z.infer<typeof MemoryPath>;

export const MemoryVia = z.enum(['user', 'agent']);
export type MemoryVia = z.infer<typeof MemoryVia>;

export const MemoryFileEntry = z.object({
  scope: MemoryScope,
  path: MemoryPath,
  version: z.number().int(),
  updatedAt: Timestamp,
  updatedVia: MemoryVia,
});
export type MemoryFileEntry = z.infer<typeof MemoryFileEntry>;

export const MemoryFile = MemoryFileEntry.extend({ content: z.string() });
export type MemoryFile = z.infer<typeof MemoryFile>;

export const MemoryFileList = list(MemoryFileEntry);
export type MemoryFileList = z.infer<typeof MemoryFileList>;

export const MemoryFileResponse = z.object({ file: MemoryFile });
export type MemoryFileResponse = z.infer<typeof MemoryFileResponse>;

export const MemoryFileParams = z.object({ scope: MemoryScope, path: MemoryPath });
export type MemoryFileParams = z.infer<typeof MemoryFileParams>;

export const MemoryVersionParams = z.object({
  scope: MemoryScope,
  path: MemoryPath,
  version: z.string().regex(/^[1-9][0-9]{0,8}$/, { error: 'version must be a positive integer' }),
});
export type MemoryVersionParams = z.infer<typeof MemoryVersionParams>;

export const MemoryListQuery = z.object({ scope: MemoryScope.optional() });
export type MemoryListQuery = z.infer<typeof MemoryListQuery>;

export const MemorySearchQuery = z.object({ q: z.string().trim().min(1).max(200) });
export type MemorySearchQuery = z.infer<typeof MemorySearchQuery>;

export const PutMemoryFileRequest = z.strictObject({
  content: z.string().max(65_536),
  baseVersion: z.number().int().min(0),
});
export type PutMemoryFileRequest = z.infer<typeof PutMemoryFileRequest>;

export const MemoryVersionEntry = z.object({
  version: z.number().int(),
  via: MemoryVia,
  authorName: z.string(),
  createdAt: Timestamp,
});
export type MemoryVersionEntry = z.infer<typeof MemoryVersionEntry>;

export const MemoryVersionList = list(MemoryVersionEntry);
export type MemoryVersionList = z.infer<typeof MemoryVersionList>;

export const MemoryVersionContent = z.object({ content: z.string() });
export type MemoryVersionContent = z.infer<typeof MemoryVersionContent>;

export const RestoreMemoryRequest = z.strictObject({ version: z.number().int().min(1) });
export type RestoreMemoryRequest = z.infer<typeof RestoreMemoryRequest>;

export const MemorySearchResult = z.object({
  scope: MemoryScope,
  path: MemoryPath,
  snippet: z.string(),
});
export type MemorySearchResult = z.infer<typeof MemorySearchResult>;

export const MemorySearchResults = list(MemorySearchResult);
export type MemorySearchResults = z.infer<typeof MemorySearchResults>;
