import { useLocalSearchParams } from 'expo-router';
import { InboxItemScreen } from '../../../src/inbox-ui/inbox-item-screen';

export default function InboxItemRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <InboxItemScreen key={id} id={id} />;
}
