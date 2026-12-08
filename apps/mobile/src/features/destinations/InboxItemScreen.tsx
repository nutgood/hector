import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScrollView, StyleSheet } from 'react-native';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { RootParamList } from '../../navigation';

export function InboxItemScreen({ navigation }: NativeStackScreenProps<RootParamList, 'InboxItem'>) {
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <EmptyState
        icon="tray"
        title="Opened from a notification"
        detail="Inbox items open here once the inbox reaches the iOS app. Use Hector on the web to read this one."
        action={<Button label="Back to chats" onPress={() => navigation.navigate('Home', { tab: 'chats' })} />}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center' },
});
