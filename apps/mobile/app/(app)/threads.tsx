import { useRouter } from 'expo-router';
import { Button, Text, View } from 'react-native';
import { api } from '../../src/app-context';
import { screen } from '../../src/styles';

export default function ThreadsScreen() {
  const router = useRouter();

  async function signOut(): Promise<void> {
    await api.logout().catch(() => undefined);
    router.replace('/sign-in');
  }

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Chats</Text>
      <Text style={screen.muted}>No chats yet. Chat lands in M1-06.</Text>
      <Button title="Settings" onPress={() => router.push('/settings')} />
      <Button title="Sign out" onPress={signOut} />
    </View>
  );
}
