import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface EmptyStateProps {
  label: string;
  title: string;
  body?: string;
  action?: ReactNode;
}

export function EmptyState({ label, title, body, action }: EmptyStateProps) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.md, paddingVertical: space.xl, maxWidth: 420 }}>
      <Text variant="label" tone="ink2">
        {label}
      </Text>
      <Text variant="title">{title}</Text>
      {body !== undefined ? (
        <Text variant="body" tone="ink2">
          {body}
        </Text>
      ) : null}
      {action !== undefined ? <View style={{ marginTop: space.sm }}>{action}</View> : null}
    </View>
  );
}
