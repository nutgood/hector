import type { LucideIcon } from 'lucide-react-native';
import { Text, View } from 'react-native';
import { Pressable } from './pressable';
import { Sheet } from './sheet';
import { useIsWide, useTheme } from './theme-provider';

export interface MenuAction {
  label: string;
  icon?: LucideIcon;
  tone?: 'default' | 'danger';
  onPress: () => void;
}

export interface MenuProps {
  visible: boolean;
  onDismiss: () => void;
  title?: string;
  actions: MenuAction[];
}

export function Menu({ visible, onDismiss, title, actions }: MenuProps) {
  const { c, type, space, layout } = useTheme();
  const wide = useIsWide();

  return (
    <Sheet visible={visible} onDismiss={onDismiss} title={title}>
      <View>
        {actions.map((action, index) => {
          const Icon = action.icon;
          const color = action.tone === 'danger' ? c.danger : c.text;
          return (
            <View key={action.label}>
              {index > 0 ? <View style={{ height: 1, backgroundColor: c.border, marginLeft: space.lg }} /> : null}
              <Pressable
                onPress={() => {
                  onDismiss();
                  action.onPress();
                }}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.md,
                  minHeight: layout.rowMinHeight,
                }}
              >
                {Icon !== undefined ? <Icon size={18} color={color} strokeWidth={1.75} /> : null}
                <Text style={[type.body, { color }]}>{action.label}</Text>
              </Pressable>
            </View>
          );
        })}
        {!wide ? (
          <Pressable
            onPress={onDismiss}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            style={{
              alignItems: 'center',
              minHeight: layout.rowMinHeight,
              justifyContent: 'center',
              marginTop: space.sm,
            }}
          >
            <Text style={[type.bodyStrong, { color: c.textMuted }]}>Cancel</Text>
          </Pressable>
        ) : null}
      </View>
    </Sheet>
  );
}
