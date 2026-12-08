import type { ApprovalStatus, IntegrationInstallPayload, IntegrationPermissions } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { installIntegration, listIntegrations, listIntegrationVersions } from '../integrations-api';
import { addedText, permissionView, resolvedInstallLabel, summaryDetails } from '../integrations-ui/integration-format';
import { PermissionList } from '../integrations-ui/permission-list';
import { Badge, Button, StatusDot, Text, useIsWide, useTheme } from '../ui';
import { clockTime, errorText } from './format';

export interface InstallCardProps {
  request: IntegrationInstallPayload;
  status: ApprovalStatus;
  decidedAt: string | null;
  cancelling: boolean;
  onCancel: () => void;
  onSettled: (status: ApprovalStatus) => void;
}

interface Installed {
  version: string;
  permissions: IntegrationPermissions | null;
}

function useInstalled(name: string): Installed | null {
  const [installed, setInstalled] = useState<Installed | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const current = (await listIntegrations(api)).find((item) => item.name === name)?.installed ?? null;
      if (current === null || !live) {
        return;
      }
      setInstalled({ version: current.version, permissions: null });
      const versions = await listIntegrationVersions(api, name);
      const match = versions.find((entry) => entry.id === current.versionId);
      if (live && match !== undefined) {
        setInstalled({ version: current.version, permissions: match.permissions });
      }
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [name]);
  return installed;
}

function ResolvedInstall({ request, status, decidedAt }: Pick<InstallCardProps, 'request' | 'status' | 'decidedAt'>) {
  const { c, space, border } = useTheme();
  const time = decidedAt === null ? null : clockTime(decidedAt);
  const label = resolvedInstallLabel(status, request.name, request.version);
  return (
    <View
      accessibilityLabel={label}
      style={[
        styles.row,
        styles.card,
        {
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          borderWidth: border.hairline,
          borderColor: c.line,
        },
      ]}
    >
      <View style={styles.shrink}>
        <StatusDot label={label} tone={status === 'approved' ? 'success' : 'ink3'} />
      </View>
      <View style={styles.flex} />
      {time !== null ? (
        <Text variant="meta" tone="ink3">
          {time}
        </Text>
      ) : null}
    </View>
  );
}

export function InstallCard(props: InstallCardProps) {
  if (props.status !== 'pending') {
    return <ResolvedInstall request={props.request} status={props.status} decidedAt={props.decidedAt} />;
  }
  return <PendingInstall {...props} />;
}

function PendingInstall({ request, cancelling, onCancel, onSettled }: InstallCardProps) {
  const { c, space, border } = useTheme();
  const wide = useIsWide();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installed = useInstalled(request.name);
  const details = summaryDetails(request.summary);
  const view = permissionView(request.permissions, installed?.permissions ?? null, details);
  const added = addedText(view);
  const update = installed !== null;
  const busy = installing || cancelling;
  const context = update
    ? `update from ${installed.version} · ${added ?? (request.addsPermissions ? 'adds permissions' : 'no new permissions')}`
    : 'new install · runs in its own sandbox';

  async function install(): Promise<void> {
    setInstalling(true);
    setError(null);
    try {
      await installIntegration(api, request.name, request.versionId);
      onSettled('approved');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setInstalling(false);
    }
  }

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`Install ${request.name} ${request.version}?`}
      style={[
        styles.card,
        {
          backgroundColor: c.surface,
          borderWidth: border.hairline,
          borderColor: c.line,
          borderTopWidth: 2,
          borderTopColor: c.accent,
        },
      ]}
    >
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <View style={[styles.row, { gap: space.sm }]}>
            <Text variant="label" tone="accent" style={styles.flex}>
              {update ? 'Update integration' : 'Install integration'}
            </Text>
            {request.addsPermissions && update ? <Badge label="new permissions" tone="accent" /> : null}
            <Badge label="tier 4" />
          </View>
          <Text variant="heading">{`Install ${request.name} ${request.version}?`}</Text>
          {details.description.length > 0 ? (
            <Text variant="small" tone="ink2">
              {details.description}
            </Text>
          ) : null}
          <Text variant="meta" tone={update && request.addsPermissions ? 'accent' : 'ink3'}>
            {context}
          </Text>
        </View>

        <PermissionList view={view} />

        {error !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <View style={[styles.row, { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg }]}>
        <Button
          label="Install"
          arrow
          size="sm"
          loading={installing}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.primary : styles.flex}
          onPress={() => void install()}
        />
        <Button
          label="Cancel"
          size="sm"
          variant="secondary"
          loading={cancelling}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.button : styles.flex}
          onPress={onCancel}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  primary: { minWidth: 160 },
  button: { minWidth: 112 },
});
