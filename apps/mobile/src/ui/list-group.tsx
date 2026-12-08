import type { LucideIcon } from 'lucide-react-native';
import { ChevronRight } from 'lucide-react-native';
import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { Text as RNText, type StyleProp, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { Text } from './text';
import { useTheme } from './theme-provider';

export type ListIconTone = 'accent' | 'success' | 'danger' | 'neutral';

export interface ListRowProps {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  iconTone?: ListIconTone;
  value?: string;
  chevron?: boolean;
  trailing?: ReactNode;
  destructive?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function ListRow({
  title,
  subtitle,
  icon: Icon,
  iconTone = 'accent',
  value,
  chevron = false,
  trailing,
  destructive = false,
  onPress,
  accessibilityLabel,
}: ListRowProps) {
  const { c, type, space, layout, radius } = useTheme();
  const tileBg =
    iconTone === 'danger'
      ? c.dangerSoft
      : iconTone === 'success'
        ? c.successSoft
        : iconTone === 'neutral'
          ? c.sunken
          : c.accentSoft;
  const tileFg =
    iconTone === 'danger'
      ? c.danger
      : iconTone === 'success'
        ? c.success
        : iconTone === 'neutral'
          ? c.textMuted
          : c.accentText;

  const content = (
    <>
      {Icon !== undefined ? (
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: radius.sm,
            backgroundColor: tileBg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon size={16} color={tileFg} strokeWidth={1.75} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: space.xxs }}>
        <Text variant="bodyStrong" numberOfLines={1} style={destructive ? { color: c.danger } : undefined}>
          {title}
        </Text>
        {subtitle !== undefined ? (
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing !== undefined ? (
        trailing
      ) : (
        <>
          {value !== undefined ? (
            <RNText style={[type.label, { color: c.textMuted }]} numberOfLines={1}>
              {value}
            </RNText>
          ) : null}
          {chevron ? <ChevronRight size={18} color={c.textFaint} strokeWidth={1.75} /> : null}
        </>
      )}
    </>
  );

  const rowStyle: StyleProp<ViewStyle> = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: layout.rowMinHeight,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  };

  if (onPress === undefined) {
    return <View style={rowStyle}>{content}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={rowStyle}
    >
      {content}
    </Pressable>
  );
}

export function ListGroup({ children }: { children: ReactNode }) {
  const { c, scheme, radius, space, shadow } = useTheme();
  const rows = Children.toArray(children);
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: scheme === 'dark' ? 1 : 0,
        borderColor: c.border,
        overflow: 'hidden',
        ...(scheme === 'light' ? shadow(1) : null),
      }}
    >
      {rows.map((row, index) => (
        <Fragment key={isValidElement(row) ? String(row.key) : `row-${index}`}>
          {row}
          {index < rows.length - 1 ? (
            <View style={{ height: 1, backgroundColor: c.border, marginLeft: space.lg }} />
          ) : null}
        </Fragment>
      ))}
    </View>
  );
}
