import { posix } from 'node:path';
import type { ToolResult } from '@hector/agent-core';
import { and, attachments, eq, messages, sql, withUser } from '@hector/db';
import { z } from 'zod';
import { MAX_ATTACHMENT_BYTES } from '../routes/attachments';
import { pursuitStartTool } from '../tools/pursuits';
import { type ToolContext, type ToolDefinition, toolError } from '../tools/registry';
import { resolvePath } from '../tools/runner';
import { callRunner, isToolResult, type UsableRunner } from '../tools/runner-access';

export const MAX_PURSUIT_ATTACHMENTS = 10;

export interface PursuitRunContext {
  pursuitId: string;
  depth: number;
  runner: UsableRunner | null;
}

const attachInput = z.object({
  path: z.string().min(1).max(4096),
  name: z.string().trim().min(1).max(200).optional(),
});

const BINARY_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

const TEXT_TYPES: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
};

function extensionOf(name: string): string {
  return posix.extname(name).slice(1).toLowerCase();
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function attachmentMediaType(name: string, bytes: Uint8Array): string | null {
  const extension = extensionOf(name);
  const binary = BINARY_TYPES[extension];
  if (binary !== undefined) return binary;
  if (!isUtf8(bytes)) return null;
  return TEXT_TYPES[extension] ?? 'text/plain';
}

async function attachmentCount(ctx: ToolContext): Promise<number> {
  const rows = await withUser(ctx.deps.db.app, ctx.auth, (tx) =>
    tx
      .select({ n: sql<number>`cardinality(${messages.attachmentIds})` })
      .from(messages)
      .where(eq(messages.id, ctx.messageId))
      .limit(1),
  );
  return rows[0]?.n ?? 0;
}

type ReadOutcome = { bytes: Uint8Array } | ToolResult;

async function readWorkspaceFile(ctx: ToolContext, runner: UsableRunner, path: string): Promise<ReadOutcome> {
  const chunks: Buffer[] = [];
  let size = 0;
  const result = await callRunner(
    ctx,
    runner,
    { type: 'fs.read', path, encoding: 'base64' },
    {
      onChunk: (chunk) => {
        if (chunk.stream !== 'body' || size > MAX_ATTACHMENT_BYTES) return;
        const piece = Buffer.from(chunk.data, 'base64');
        size += piece.length;
        chunks.push(piece);
      },
    },
  );
  if (isToolResult(result)) return result;
  if (!result.ok) return { output: { error: result.error.code, message: result.error.message }, isError: true };
  if (size > MAX_ATTACHMENT_BYTES) return toolError('File is larger than 10 MiB');
  return { bytes: new Uint8Array(Buffer.concat(chunks)) };
}

async function storeAttachment(
  ctx: ToolContext,
  file: { name: string; mediaType: string; bytes: Uint8Array },
): Promise<string | null> {
  return withUser(ctx.deps.db.app, ctx.auth, async (tx) => {
    const inserted = await tx
      .insert(attachments)
      .values({
        userId: ctx.auth.userId,
        name: file.name,
        mediaType: file.mediaType,
        size: file.bytes.length,
        data: file.bytes,
      })
      .returning({ id: attachments.id });
    const id = inserted[0]?.id;
    if (id === undefined) return null;
    const linked = await tx
      .update(messages)
      .set({ attachmentIds: sql`array_append(${messages.attachmentIds}, ${id}::uuid)` })
      .where(
        and(eq(messages.id, ctx.messageId), sql`cardinality(${messages.attachmentIds}) < ${MAX_PURSUIT_ATTACHMENTS}`),
      )
      .returning({ id: messages.id });
    if (linked.length === 0) {
      await tx.delete(attachments).where(eq(attachments.id, id));
      return null;
    }
    return id;
  });
}

function pursuitAttachTool(run: PursuitRunContext): ToolDefinition {
  return {
    spec: {
      name: 'pursuit_attach',
      description:
        'Attach a file from your workspace to this Pursuit deliverable (images, text or PDF, at most 10 MiB, ' +
        `${MAX_PURSUIT_ATTACHMENTS} files). Relative paths resolve against the workspace.`,
      inputSchema: attachInput,
    },
    tier: 1,
    taints: false,
    async execute(ctx, input) {
      const { path, name } = attachInput.parse(input);
      const runner = run.runner;
      if (runner === null) return toolError('This Pursuit has no workspace to attach from');
      const resolved = resolvePath(runner.allowedDirs[0] ?? null, path);
      if (resolved === null) return toolError('Pass an absolute path');
      if ((await attachmentCount(ctx)) >= MAX_PURSUIT_ATTACHMENTS) {
        return toolError(`A Pursuit can attach at most ${MAX_PURSUIT_ATTACHMENTS} files`);
      }
      const read = await readWorkspaceFile(ctx, runner, resolved);
      if ('isError' in read) return read;
      const fileName = name ?? posix.basename(resolved);
      const mediaType = attachmentMediaType(fileName, read.bytes);
      if (mediaType === null) return toolError('Only images, text and PDF files can be attached');
      const id = await storeAttachment(ctx, { name: fileName, mediaType, bytes: read.bytes });
      if (id === null) return toolError(`A Pursuit can attach at most ${MAX_PURSUIT_ATTACHMENTS} files`);
      return { output: { id, name: fileName, mediaType, size: read.bytes.length }, isError: false };
    },
  };
}

export function pursuitTools(run: PursuitRunContext): ToolDefinition[] {
  return [pursuitAttachTool(run), pursuitStartTool(run.pursuitId)];
}
