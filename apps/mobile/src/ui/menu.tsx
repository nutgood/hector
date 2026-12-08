import type { LucideIcon } from 'lucide-react-native';
import { type RefObject, useCallback, useRef, useState } from 'react';
import {
  Modal,
  Pressable as RNPressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import { Pressable } from './pressable';
import { Rule } from './rule';
import { Sheet } from './sheet';
import { Text } from './text';
import { useIsWide, useTheme } from './theme-provider';

export interface MenuAction {
  label: string;
  icon?: LucideIcon;
  tone?: 'default' | 'danger';
  onPress: () => void;
}

export interface MenuAnchor {
  x: number;
  y: number;
}

export interface MenuProps {
  visible: boolean;
  onDismiss: () => void;
  title: string;
  actions: MenuAction[];
  anchor?: MenuAnchor | null;
}

const POPOVER_WIDTH = 224;

export function useMenuAnchor(): {
  ref: RefObject<ViewInstance | null>;
  anchor: MenuAnchor | null;
  measure: (then: () => void) => void;
} {
  const ref = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  const measure = useCallback((then: () => void) => {
    const node = ref.current;
    if (node === null) {
      then();
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      setAnchor({ x: x + width, y: y + height });
      then();
    });
  }, []);
  return { ref, anchor, measure };
}

function ActionRows({ actions, onDismiss }: { actions: MenuAction[]; onDismiss: () => void }) {
  const { c, space } = useTheme();
  return (
    <View>
      {actions.map((action, index) => {
        const Icon = action.icon;
        const color = action.tone === 'danger' ? c.danger : c.ink;
        return (
          <View key={action.label}>
            {index > 0 ? <Rule /> : null}
            <Pressable
              onPress={() => {
                onDismiss();
                action.onPress();
              }}
              accessibilityRole="menuitem"
              accessibilityLabel={action.label}
              hoverStyle={{ backgroundColor: c.wash }}
              hitSlop={0}
              style={[styles.row, { gap: space.md, paddingHorizontal: space.lg }]}
            >
              {Icon !== undefined ? <Icon size={16} color={color} strokeWidth={1.5} /> : null}
              <Text variant="mono" style={{ color }}>
                {action.label}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

export function Menu({ visible, onDismiss, title, actions, anchor }: MenuProps) {
  const { c, border, space } = useTheme();
  const wide = useIsWide();
  const { width } = useWindowDimensions();

  if (!wide) {
    return (
      <Sheet visible={visible} onDismiss={onDismiss} title={title} flush>
        <ActionRows actions={actions} onDismiss={onDismiss} />
      </Sheet>
    );
  }

  const top = (anchor?.y ?? space.huge) + space.xs;
  const right = anchor === null || anchor === undefined ? space.xl : Math.max(space.sm, width - anchor.x);

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onDismiss}>
      <View style={styles.host}>
        <RNPressable
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={onDismiss}
          style={[StyleSheet.absoluteFill, styles.clear]}
        />
        <View
          accessibilityRole="menu"
          style={{
            position: 'absolute',
            top,
            right,
            width: POPOVER_WIDTH,
            backgroundColor: c.bg,
            borderWidth: border.hairline,
            borderColor: c.lineStrong,
          }}
        >
          <ActionRows actions={actions} onDismiss={onDismiss} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  clear: { backgroundColor: 'transparent', outlineWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
});
