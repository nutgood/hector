import { type PermissionView, type ToolPermission, tierLabel, tierTag } from '@hector/client/integration-format';
import { secretHandle, secretKindLabel } from '@hector/client/secrets-api';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Rule, Text, useTheme } from '../ui';

function Group({ label, children }: { label: string; children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="ink3">
        {label}
      </Text>
      <View>{children}</View>
    </View>
  );
}

function Marked({ marked, children }: { marked: boolean; children: ReactNode }) {
  const { c, space } = useTheme();
  return (
    <View
      style={[
        styles.marked,
        {
          paddingVertical: space.sm + 2,
          paddingLeft: space.md,
          borderLeftColor: marked ? c.accent : 'transparent',
          backgroundColor: marked ? c.accentWash : 'transparent',
        },
      ]}
    >
      {children}
    </View>
  );
}

function ToolLine({ tool }: { tool: ToolPermission }) {
  const { space } = useTheme();
  const tier =
    tool.change === 'raised' && tool.fromTier !== null
      ? `tier ${tool.fromTier} → ${tool.tier} · ${tierLabel(tool.tier)}`
      : tierTag(tool.tier);
  return (
    <Marked marked={tool.change !== null}>
      <View style={[styles.row, { gap: space.sm, paddingRight: space.md }]}>
        <Text variant="monoStrong" numberOfLines={1} selectable style={styles.shrink}>
          {tool.name}
        </Text>
        {tool.change !== null ? <Badge label={tool.change === 'new' ? 'new' : 'raised'} tone="accent" /> : null}
        <View style={styles.flex} />
        <Text variant="meta" tone={tool.change === 'raised' ? 'accent' : 'ink3'} numberOfLines={1}>
          {tier}
        </Text>
      </View>
      {tool.description !== null && tool.description.length > 0 ? (
        <Text variant="small" tone="ink2" style={{ paddingRight: space.md }}>
          {tool.description}
        </Text>
      ) : null}
    </Marked>
  );
}

function Rows({ children }: { children: ReactNode[] }) {
  return (
    <>
      <Rule />
      {children.map((child, index) => (
        <View key={String(index)}>
          {child}
          <Rule />
        </View>
      ))}
    </>
  );
}

export function PermissionList({ view, changesOnly = false }: { view: PermissionView; changesOnly?: boolean }) {
  const { space } = useTheme();
  const removed = [...view.removed.tools, ...view.removed.hosts, ...view.removed.secrets];
  const show = (count: number) => !changesOnly || count > 0;
  return (
    <View style={{ gap: space.lg }}>
      {show(view.tools.length) ? (
        <Group label="Tools">
          <Rows>
            {view.tools.map((tool) => (
              <ToolLine key={tool.name} tool={tool} />
            ))}
          </Rows>
        </Group>
      ) : null}
      {show(view.hosts.length) ? (
        <Group label="Sends requests only to">
          <Rows>
            {view.hosts.map((host) => (
              <Marked key={host.host} marked={host.isNew}>
                <View style={[styles.row, { gap: space.sm }]}>
                  <Text variant="mono" selectable numberOfLines={1} style={styles.shrink}>
                    {host.host}
                  </Text>
                  {host.isNew ? <Badge label="new" tone="accent" /> : null}
                </View>
              </Marked>
            ))}
          </Rows>
        </Group>
      ) : null}
      {show(view.secrets.length) ? (
        <Group label="Uses your secrets">
          {view.secrets.length === 0 ? (
            <Text variant="meta" tone="ink3">
              none
            </Text>
          ) : (
            <Rows>
              {view.secrets.map((secret) => (
                <Marked key={secret.name} marked={secret.isNew}>
                  <View style={[styles.row, { gap: space.sm, paddingRight: space.md }]}>
                    <Text variant="mono" selectable numberOfLines={1} style={styles.shrink}>
                      {secretHandle(secret.name)}
                    </Text>
                    {secret.isNew ? <Badge label="new" tone="accent" /> : null}
                    <View style={styles.flex} />
                    <Text variant="meta" tone="ink3">
                      {secretKindLabel(secret.kind)}
                    </Text>
                  </View>
                  {secret.purpose !== null && secret.purpose.length > 0 ? (
                    <Text variant="small" tone="ink2" style={{ paddingRight: space.md }}>
                      {secret.purpose}
                    </Text>
                  ) : null}
                </Marked>
              ))}
            </Rows>
          )}
        </Group>
      ) : null}
      {removed.length > 0 ? (
        <Text variant="meta" tone="ink3">
          {`no longer uses ${removed.join(' · ')}`}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  marked: { borderLeftWidth: 2, gap: 2 },
});
