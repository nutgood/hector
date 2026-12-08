import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { useSignedIn } from '../src/session';
import { useTheme } from '../src/ui';

export default function Index() {
  const { c } = useTheme();
  const signedIn = useSignedIn();
  if (signedIn === null) {
    return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  }
  return <Redirect href={signedIn ? '/threads' : '/sign-in'} />;
}
