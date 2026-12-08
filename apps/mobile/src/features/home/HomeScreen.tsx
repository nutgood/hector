import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrandTitle } from '../../components/ui/HectorMark';
import type { RootParamList, WorkspaceTab } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { resetDraft } from '../../state/thread-settings';
import { InboxPane } from '../inbox/InboxPane';
import { MemoryPane } from '../memory/MemoryPane';
import { PursuitsPane } from '../pursuits/PursuitsPane';
import { SettingsPane } from '../settings/SettingsPane';
import { ChatsPane } from './ChatsPane';
import { TabDock, WORKSPACE_TABS } from './TabDock';

type Props = NativeStackScreenProps<RootParamList, 'Home'>;

const SEARCH_PLACEHOLDERS: Partial<Record<WorkspaceTab, string>> = {
  chats: 'Search chats',
  memory: 'Search memory',
};

function renderBrandTitle() {
  return <BrandTitle />;
}

export function HomeScreen({ navigation, route }: Props) {
  const requested = route.params?.tab;
  const [tab, setTab] = useState<WorkspaceTab>(requested ?? 'chats');
  const [query, setQuery] = useState('');
  const { unreadCount } = useAppData();

  const [seenRequest, setSeenRequest] = useState(requested);
  if (requested !== seenRequest) {
    setSeenRequest(requested);
    if (requested !== undefined) {
      setTab(requested);
      setQuery('');
    }
  }

  useLayoutEffect(() => {
    const label = WORKSPACE_TABS.find((entry) => entry.tab === tab)?.label ?? 'Hector';
    const placeholder = SEARCH_PLACEHOLDERS[tab];
    navigation.setOptions({
      title: label,
      headerTitle: tab === 'chats' ? renderBrandTitle : undefined,
      headerSearchBarOptions:
        placeholder === undefined
          ? undefined
          : {
              placeholder,
              placement: 'stacked',
              autoCapitalize: 'none',
              hideWhenScrolling: false,
              obscureBackground: false,
              onChangeText: (event) => setQuery(event.nativeEvent.text),
              onCancelButtonPress: () => setQuery(''),
            },
    });
  }, [navigation, tab]);

  function select(next: WorkspaceTab): void {
    setQuery('');
    setTab(next);
  }

  function compose(): void {
    resetDraft();
    navigation.navigate('Thread', {});
  }

  return (
    <View style={styles.flex}>
      {tab === 'chats' ? <ChatsPane query={query} /> : null}
      {tab === 'inbox' ? <InboxPane /> : null}
      {tab === 'pursuits' ? <PursuitsPane /> : null}
      {tab === 'memory' ? <MemoryPane query={query} /> : null}
      {tab === 'settings' ? <SettingsPane /> : null}
      <TabDock selected={tab} badges={{ inbox: unreadCount }} onSelect={select} onCompose={compose} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
