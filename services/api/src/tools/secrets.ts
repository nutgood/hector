import { and, eq, inArray, isNull, secrets, withUser } from '@hector/db';
import { SecretRequest } from '@hector/protocol';
import { secretHandle } from '../vault/store';
import { requestApproval } from './approvals';
import { type ToolContext, type ToolDefinition, toolError } from './registry';

export const SECRETS_REQUEST_TOOL = 'secrets_request';

async function clientSecretExists(ctx: ToolContext, name: string): Promise<boolean> {
  const rows = await withUser(ctx.deps.db.app, ctx.auth, (tx) =>
    tx
      .select({ id: secrets.id })
      .from(secrets)
      .where(
        and(
          eq(secrets.ownerId, ctx.auth.userId),
          eq(secrets.name, name),
          inArray(secrets.kind, ['password', 'api_key']),
          isNull(secrets.revokedAt),
        ),
      )
      .limit(1),
  );
  return rows.length > 0;
}

export const secretsRequestTool: ToolDefinition = {
  spec: {
    name: SECRETS_REQUEST_TOOL,
    description:
      'Ask the user to save a credential to the vault through a secure card. Never ask for passwords or keys in chat. ' +
      'allowedHosts lists the hostnames the credential may be sent to. Waits for the user and returns only a ' +
      'secret://<name> handle; the value is never shown to you. Saving under an existing name rotates that secret. ' +
      'For kind oauth, pass oauth { authorizeUrl, tokenUrl, scopes, clientId, clientSecretName? }; the user connects ' +
      'through the provider. clientSecretName names a password or api_key secret already holding the client secret.',
    inputSchema: SecretRequest,
  },
  tier: 1,
  taints: false,
  async execute(ctx, input) {
    const request = SecretRequest.parse(input);
    const clientSecretName = request.oauth?.clientSecretName;
    if (clientSecretName !== undefined && !(await clientSecretExists(ctx, clientSecretName))) {
      return toolError('client_secret_not_found');
    }
    const outcome = await requestApproval(
      ctx.deps,
      ctx.auth,
      {
        threadId: ctx.threadId,
        messageId: ctx.messageId,
        kind: 'secret',
        reason: request.purpose,
        tool: SECRETS_REQUEST_TOOL,
        input: request,
        payload: request,
        tier: 1,
        tainted: ctx.tainted,
        runner: null,
      },
      ctx,
    );
    if (outcome === 'cancelled') return toolError('cancelled');
    if (outcome !== 'approved') return toolError('denied');
    ctx.secretsChanged();
    return { output: { handle: secretHandle(request.name) }, isError: false };
  },
};
