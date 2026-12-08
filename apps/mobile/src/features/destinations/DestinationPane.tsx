import { ScrollView, StyleSheet } from 'react-native';
import type { AppSymbolName } from '../../components/ui/AppSymbol';
import { EmptyState } from '../../components/ui/EmptyState';
import { useDockInset } from '../home/TabDock';

export interface DestinationPaneProps {
  icon: AppSymbolName;
  title: string;
  detail: string;
}

export function DestinationPane({ icon, title, detail }: DestinationPaneProps) {
  const bottom = useDockInset();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
    >
      <EmptyState icon={icon} title={title} detail={detail} />
    </ScrollView>
  );
}

export const DESTINATIONS = {
  inbox: {
    icon: 'tray',
    title: 'Inbox is on its way',
    detail: 'Digests, reminders and things Hector needs from you will land here. Use Hector on the web until then.',
  },
  pursuits: {
    icon: 'scope',
    title: 'Pursuits are on their way',
    detail: 'Long-running goals Hector works on in the background will show up here. Use Hector on the web until then.',
  },
  memory: {
    icon: 'brain',
    title: 'Memory is on its way',
    detail:
      'What Hector remembers about you and your household will be browsable here. Use Hector on the web until then.',
  },
} as const satisfies Record<string, DestinationPaneProps>;

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center' },
});
