import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { GlassSurface } from '../../components/ui/GlassSurface';
import { useTheme } from '../../lib/theme';
import type { WorkspaceTab } from '../../navigation';

interface TabSpec {
  tab: WorkspaceTab;
  label: string;
  icon: AppSymbolName;
  selectedIcon: AppSymbolName;
}

export const WORKSPACE_TABS: TabSpec[] = [
  { tab: 'chats', label: 'Chats', icon: 'text.bubble', selectedIcon: 'text.bubble.fill' },
  { tab: 'inbox', label: 'Inbox', icon: 'tray', selectedIcon: 'tray.fill' },
  { tab: 'pursuits', label: 'Pursuits', icon: 'scope', selectedIcon: 'scope' },
  { tab: 'memory', label: 'Memory', icon: 'brain', selectedIcon: 'brain.fill' },
  { tab: 'settings', label: 'Settings', icon: 'gearshape', selectedIcon: 'gearshape.fill' },
];

const EDGE = 16;
const GAP = 12;
const BAR_HEIGHT = 56;
const TAB_WIDTH = 60;
const BOTTOM = 6;

export function useDockInset(): number {
  const insets = useSafeAreaInsets();
  return BAR_HEIGHT + insets.bottom + BOTTOM + 20;
}

export interface TabDockProps {
  selected: WorkspaceTab;
  badges: Partial<Record<WorkspaceTab, number>>;
  onSelect: (tab: WorkspaceTab) => void;
  onCompose: () => void;
}

export function TabDock({ selected, badges, onSelect, onCompose }: TabDockProps) {
  const { c, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const room = width - EDGE * 2 - GAP - BAR_HEIGHT;
  const barWidth = Math.min(WORKSPACE_TABS.length * TAB_WIDTH + 8, room);
  return (
    <View
      pointerEvents="box-none"
      style={[styles.dock, { bottom: insets.bottom > 0 ? insets.bottom - 14 + BOTTOM : 12 }]}
    >
      <GlassSurface interactive radius={BAR_HEIGHT / 2} style={{ width: barWidth, height: BAR_HEIGHT }}>
        <View accessibilityRole="tablist" style={styles.tabRow}>
          {WORKSPACE_TABS.map(({ tab, label, icon, selectedIcon }) => {
            const active = tab === selected;
            const badge = badges[tab] ?? 0;
            return (
              <Pressable
                key={tab}
                accessibilityRole="tab"
                accessibilityLabel={badge > 0 ? `${label}, ${badge} new` : label}
                accessibilityState={{ selected: active }}
                testID={`workspace-tab-${tab}`}
                onPress={() => {
                  if (!active) {
                    void Haptics.selectionAsync();
                    onSelect(tab);
                  }
                }}
                style={[
                  styles.tab,
                  active && {
                    backgroundColor: scheme === 'dark' ? 'rgba(245, 245, 245, 0.1)' : 'rgba(39, 39, 42, 0.07)',
                  },
                ]}
              >
                <View>
                  <AppSymbol
                    name={active ? selectedIcon : icon}
                    size={23}
                    color={active ? c.primaryText : c.foreground}
                    weight={active ? 'semibold' : 'regular'}
                  />
                  {badge > 0 ? (
                    <View style={[styles.badge, { backgroundColor: c.primary, borderColor: c.glassFallback }]} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
      <GlassSurface interactive radius={BAR_HEIGHT / 2} style={styles.compose}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chat"
          testID="workspace-compose"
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
  dock: {
    position: 'absolute',
    left: EDGE,
    right: EDGE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: GAP,
  },
  tabRow: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  tab: {
    flex: 1,
    height: BAR_HEIGHT - 8,
    borderRadius: (BAR_HEIGHT - 8) / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: { position: 'absolute', top: -2, right: -5, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  compose: { width: BAR_HEIGHT, height: BAR_HEIGHT },
  composeButton: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
