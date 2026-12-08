import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, body, action }: EmptyStateProps) {
  const { c, radius, space } = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xxxl }}>
      <View
        style={{
          width: 56,
          height: 56,
          borderRadius: radius.lg,
          backgroundColor: c.accentSoft,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: space.sm,
        }}
      >
        <Icon size={26} color={c.accentText} strokeWidth={1.75} />
      </View>
      <Text variant="heading" style={{ textAlign: 'center' }}>
        {title}
      </Text>
      {body !== undefined ? (
        <Text variant="caption" tone="muted" style={{ textAlign: 'center', maxWidth: 320 }}>
          {body}
        </Text>
      ) : null}
      {action !== undefined ? <View style={{ marginTop: space.sm }}>{action}</View> : null}
    </View>
  );
}
