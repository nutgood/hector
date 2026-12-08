import { Children, createContext, Fragment, isValidElement, type ReactNode, useContext } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { Rule } from './rule';
import { Text, type TextTone } from './text';
import { useTheme } from './theme-provider';

const InsetContext = createContext(0);

export interface IndexRowProps {
  title: string;
  id?: string;
  description?: string;
  monoDescription?: boolean;
  monoTitle?: boolean;
  detail?: string;
  note?: string;
  meta?: string;
  metaWidth?: number;
  leading?: ReactNode;
  trailing?: ReactNode;
  prominent?: boolean;
  dense?: boolean;
  selected?: boolean;
  titleTone?: TextTone;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function IndexRow({
  title,
  id,
  description,
  monoDescription = false,
  monoTitle = false,
  detail,
  note,
  meta,
  metaWidth,
  leading,
  trailing,
  prominent = false,
  dense = false,
  selected = false,
  titleTone = 'ink',
  onPress,
  accessibilityLabel,
}: IndexRowProps) {
  const { c, space, layout, type } = useTheme();
  const inset = useContext(InsetContext);
  const titleStyle = dense ? { fontSize: 15, lineHeight: 22 } : undefined;

  const content = (
    <>
      {selected ? <View style={[styles.accentBar, { backgroundColor: c.accent }]} /> : null}
      {id !== undefined ? (
        <Text variant="meta" tone="ink3" style={[styles.id, prominent && { lineHeight: type.heading.lineHeight }]}>
          {id}
        </Text>
      ) : null}
      {leading}
      <View style={styles.body}>
        <Text
          variant={prominent ? 'heading' : 'body'}
          tone={titleTone}
          numberOfLines={1}
          style={[
            titleStyle,
            selected && dense && { fontFamily: type.bodyStrong.fontFamily },
            monoTitle && { fontFamily: type.mono.fontFamily, fontSize: 15, lineHeight: 22 },
          ]}
        >
          {title}
        </Text>
        {description !== undefined ? (
          <Text variant={monoDescription ? 'meta' : 'small'} tone={monoDescription ? 'ink3' : 'ink2'} numberOfLines={1}>
            {description}
          </Text>
        ) : null}
        {detail !== undefined ? (
          <Text variant="meta" tone="ink2" numberOfLines={2} style={{ marginTop: space.xs }}>
            {detail}
          </Text>
        ) : null}
        {note !== undefined ? (
          <Text variant="meta" tone="accent" numberOfLines={2} style={{ marginTop: space.xxs }}>
            {note}
          </Text>
        ) : null}
      </View>
      {meta !== undefined ? (
        <Text
          variant="meta"
          tone="ink3"
          numberOfLines={1}
          style={metaWidth === undefined ? undefined : { width: metaWidth, textAlign: 'right' }}
        >
          {meta}
        </Text>
      ) : null}
      {trailing}
    </>
  );

  const rowStyle: StyleProp<ViewStyle> = {
    flexDirection: 'row',
    alignItems: prominent || detail !== undefined || note !== undefined ? 'flex-start' : 'center',
    gap: space.md,
    minHeight: layout.rowMinHeight,
    paddingHorizontal: inset,
    paddingVertical: dense ? space.sm : prominent ? space.lg + space.xs : space.md,
  };

  if (onPress === undefined) {
    return <View style={[styles.host, rowStyle]}>{content}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ selected }}
      hoverStyle={{ backgroundColor: c.wash }}
      hitSlop={0}
      style={[styles.host, rowStyle, selected && { backgroundColor: c.wash }]}
    >
      {content}
    </Pressable>
  );
}

export interface IndexProps {
  children: ReactNode;
  inset?: number;
  bleed?: boolean;
  rules?: 'all' | 'between';
}

export function Index({ children, inset = 0, bleed = false, rules = 'all' }: IndexProps) {
  const rows = Children.toArray(children);
  return (
    <InsetContext.Provider value={inset}>
      <View style={bleed ? { marginHorizontal: -inset } : undefined}>
        {rules === 'all' ? <Rule /> : null}
        {rows.map((row, index) => (
          <Fragment key={isValidElement(row) ? String(row.key) : `row-${index}`}>
            {row}
            {index < rows.length - 1 ? <Rule /> : null}
          </Fragment>
        ))}
        {rules === 'all' ? <Rule /> : null}
      </View>
    </InsetContext.Provider>
  );
}

const styles = StyleSheet.create({
  host: { position: 'relative' },
  body: { flex: 1, minWidth: 0, gap: 2 },
  accentBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 2,
  },
  id: { minWidth: 28 },
});
