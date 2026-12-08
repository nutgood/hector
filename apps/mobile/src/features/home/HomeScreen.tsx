import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrandTitle } from '../../components/ui/HectorMark';
import type { RootParamList, WorkspaceTab } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { resetDraft } from '../../state/thread-settings';
import { DESTINATIONS, DestinationPane } from '../destinations/DestinationPane';
import { SettingsPane } from '../settings/SettingsPane';
import { ChatsPane } from './ChatsPane';
import { TabDock, WORKSPACE_TABS } from './TabDock';

type Props = NativeStackScreenProps<RootParamList, 'Home'>;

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
    }
  }

  useLayoutEffect(() => {
    const label = WORKSPACE_TABS.find((entry) => entry.tab === tab)?.label ?? 'Hector';
    navigation.setOptions(
      tab === 'chats'
        ? {
            title: 'Chats',
            headerTitle: renderBrandTitle,
            headerSearchBarOptions: {
              placeholder: 'Search chats',
              placement: 'stacked',
              autoCapitalize: 'none',
              hideWhenScrolling: false,
              obscureBackground: false,
              onChangeText: (event) => setQuery(event.nativeEvent.text),
              onCancelButtonPress: () => setQuery(''),
            },
          }
        : { title: label, headerTitle: undefined, headerSearchBarOptions: undefined },
    );
  }, [navigation, tab]);

  function compose(): void {
    resetDraft();
    navigation.navigate('Thread', {});
  }

  return (
    <View style={styles.flex}>
      {tab === 'chats' ? <ChatsPane query={query} /> : null}
      {tab === 'inbox' ? <DestinationPane {...DESTINATIONS.inbox} /> : null}
      {tab === 'pursuits' ? <DestinationPane {...DESTINATIONS.pursuits} /> : null}
      {tab === 'memory' ? <DestinationPane {...DESTINATIONS.memory} /> : null}
      {tab === 'settings' ? <SettingsPane /> : null}
      <TabDock selected={tab} badges={{ inbox: unreadCount }} onSelect={setTab} onCompose={compose} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
