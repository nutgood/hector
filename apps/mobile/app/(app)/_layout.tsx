import { Redirect, Stack } from 'expo-router';
import { View } from 'react-native';
import { useSignedIn } from '../../src/session';
import { Spinner, useTheme } from '../../src/ui';

export default function AppLayout() {
  const { c } = useTheme();
  const signedIn = useSignedIn();
  if (signedIn === null) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Spinner size={22} />
      </View>
    );
  }
  if (!signedIn) {
    return <Redirect href="/sign-in" />;
  }
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />;
}
