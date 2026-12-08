import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { GlassSurface } from '../../components/ui/GlassSurface';
import { useTheme } from '../../lib/theme';
import type { WorkspaceTab } from '../../navigation';

export const WORKSPACE_TABS: { tab: WorkspaceTab; label: string; icon: AppSymbolName }[] = [
  { tab: 'chats', label: 'Chats', icon: 'bubble.left.and.text.bubble.right' },
  { tab: 'inbox', label: 'Inbox', icon: 'tray' },
  { tab: 'pursuits', label: 'Pursuits', icon: 'scope' },
  { tab: 'memory', label: 'Memory', icon: 'brain' },
  { tab: 'settings', label: 'Settings', icon: 'gearshape' },
];

export const DOCK_HEIGHT = 62;

export function useDockInset(): number {
  const insets = useSafeAreaInsets();
  return DOCK_HEIGHT + Math.max(insets.bottom, 12) + 16;
}

export interface TabDockProps {
  selected: WorkspaceTab;
  badges: Partial<Record<WorkspaceTab, number>>;
  onSelect: (tab: WorkspaceTab) => void;
  onCompose: () => void;
}

export function TabDock({ selected, badges, onSelect, onCompose }: TabDockProps) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: Math.max(insets.bottom - 6, 10) }]}>
      <GlassSurface interactive style={styles.tabs}>
        <View accessibilityRole="tablist" style={styles.tabRow}>
          {WORKSPACE_TABS.map(({ tab, label, icon }) => {
            const active = tab === selected;
            const badge = badges[tab] ?? 0;
            return (
              <Pressable
                key={tab}
                accessibilityRole="tab"
                accessibilityLabel={badge > 0 ? `${label}, ${badge} new` : label}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (!active) {
                    void Haptics.selectionAsync();
                    onSelect(tab);
                  }
                }}
                style={[styles.tab, active && { backgroundColor: c.primaryWash }]}
              >
                <View>
                  <AppSymbol
                    name={icon}
                    size={21}
                    color={active ? c.primaryText : c.foreground}
                    weight={active ? 'semibold' : 'regular'}
                  />
                  {badge > 0 ? (
                    <View style={[styles.badge, { backgroundColor: c.primary, borderColor: c.screen }]} />
                  ) : null}
                </View>
                <AppText
                  textRole="micro"
                  weight={active ? 'bold' : 'medium'}
                  tone={active ? 'primaryText' : 'foreground'}
                  numberOfLines={1}
                >
                  {label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
      <GlassSurface interactive radius={DOCK_HEIGHT / 2} style={styles.compose}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chat"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onCompose();
          }}
          style={({ pressed }) => [styles.composeButton, { opacity: pressed ? 0.6 : 1 }]}
        >
          <AppSymbol name="square.and.pencil" size={22} color={c.foreground} weight="medium" />
        </Pressable>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  tabs: { flex: 1, height: DOCK_HEIGHT },
  tabRow: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 5 },
  tab: { flex: 1, height: DOCK_HEIGHT - 10, borderRadius: 26, alignItems: 'center', justifyContent: 'center', gap: 2 },
  badge: { position: 'absolute', top: -2, right: -5, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
  compose: { width: DOCK_HEIGHT, height: DOCK_HEIGHT },
  composeButton: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
