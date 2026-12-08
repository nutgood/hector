import { clockTime, errorText } from '@hector/client/format';
import {
  addedNames,
  type PermissionView,
  payloadPermissions,
  permissionView,
  releasePermissions,
  resolvedInstallLabel,
  tierTag,
} from '@hector/client/integration-format';
import { installIntegration, listIntegrations } from '@hector/client/integrations-api';
import { secretHandle } from '@hector/client/secrets-api';
import type { ApprovalStatus, IntegrationInstallPayload, IntegrationInstallState } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Card, Pill, StatusLine } from '../../components/ui/Card';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';

export interface InstallCardProps {
  request: IntegrationInstallPayload;
  status: ApprovalStatus;
  decidedAt: string | null;
  cancelling: boolean;
  onCancel: () => void;
  onSettled: (status: ApprovalStatus) => void;
}

function useInstalled(name: string): IntegrationInstallState | null {
  const [installed, setInstalled] = useState<IntegrationInstallState | null>(null);
  useEffect(() => {
    let live = true;
    listIntegrations(api).then(
      (items) => {
        if (live) {
          setInstalled(items.find((item) => item.name === name && item.source !== 'catalog')?.installed ?? null);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [name]);
  return installed;
}

function PermissionRows({ view }: { view: PermissionView }) {
  const { c } = useTheme();
  return (
    <View style={[styles.permissions, { borderColor: c.border }]}>
      {view.tools.map((tool) => (
        <View key={tool.name} style={styles.permission}>
          <View style={styles.permissionHead}>
            <AppText textRole="footnote" weight="medium" mono numberOfLines={1} style={styles.flex}>
              {tool.name}
            </AppText>
            {tool.change !== null ? <Pill label={tool.change === 'new' ? 'New' : 'Raised'} tone="primaryText" /> : null}
            <AppText textRole="caption" tone={tool.change === 'raised' ? 'primaryText' : 'foregroundTertiary'}>
              {tierTag(tool.tier)}
            </AppText>
          </View>
          {tool.description !== null && tool.description.length > 0 ? (
            <AppText textRole="caption" tone="foregroundMuted">
              {tool.description}
            </AppText>
          ) : null}
        </View>
      ))}
      {view.hosts.length > 0 ? (
        <AppText textRole="caption" tone="foregroundMuted" style={styles.permission}>
          {`Network: ${view.hosts.map((host) => host.host).join(', ')}`}
        </AppText>
      ) : null}
      {view.secrets.length > 0 ? (
        <AppText textRole="caption" tone="foregroundMuted" style={styles.permission}>
          {`Credentials: ${view.secrets.map((secret) => secretHandle(secret.name)).join(', ')}`}
        </AppText>
      ) : null}
    </View>
  );
}

export function InstallCard(props: InstallCardProps) {
  if (props.status !== 'pending') {
    const time = props.decidedAt === null ? undefined : clockTime(props.decidedAt);
    return (
      <StatusLine
        icon={props.status === 'approved' ? 'checkmark.circle' : 'xmark.circle'}
        label={resolvedInstallLabel(props.status, props.request.name, props.request.version)}
        tone={props.status === 'approved' ? 'successForeground' : 'foregroundMuted'}
        trailing={time}
      />
    );
  }
  return <PendingInstall {...props} />;
}

function PendingInstall({ request, cancelling, onCancel, onSettled }: InstallCardProps) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installed = useInstalled(request.name);
  const view = permissionView(payloadPermissions(request), installed === null ? null : releasePermissions(installed));
  const added = addedNames(view);
  const update = installed !== null;
  const context = update
    ? `Update from ${installed.version} · ${added ?? (request.addsPermissions ? 'adds permissions' : 'no new permissions')}`
    : 'New install · runs in its own sandbox';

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
    <Card alert accessibilityLabel={`Install ${request.name} ${request.version}?`}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <StatusLine
            icon="puzzlepiece.extension"
            label={update ? 'Update integration' : 'Install integration'}
            tone="warningForeground"
          />
        </View>
        <Pill label="Tier 4" />
      </View>
      <View style={styles.body}>
        <AppText textRole="headline" weight="bold">{`Install ${request.name} ${request.version}?`}</AppText>
        {request.description.length > 0 ? (
          <AppText textRole="footnote" tone="foregroundMuted">
            {request.description}
          </AppText>
        ) : null}
        <AppText textRole="caption" tone={update && request.addsPermissions ? 'primaryText' : 'foregroundTertiary'}>
          {context}
        </AppText>
      </View>
      <PermissionRows view={view} />
      {error !== null ? <Notice message={error} /> : null}
      <View style={styles.actions}>
        <Button
          label="Cancel"
          size="compact"
          loading={cancelling}
          disabled={installing}
          onPress={onCancel}
          style={styles.flex}
          fullWidth
        />
        <Button
          label="Install"
          size="compact"
          tone="primary"
          loading={installing}
          disabled={cancelling}
          onPress={() => void install()}
          style={styles.flex}
          fullWidth
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1, minWidth: 0 },
  body: { gap: 4 },
  permissions: { borderTopWidth: StyleSheet.hairlineWidth },
  permission: { paddingVertical: 8, gap: 2 },
  permissionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
});
