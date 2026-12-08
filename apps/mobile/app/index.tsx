import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { useSignedIn } from '../src/session';
import { useIsWide, useTheme } from '../src/ui';

export default function Index() {
  const { c } = useTheme();
  const signedIn = useSignedIn();
  const wide = useIsWide();
  if (signedIn === null) {
    return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  }
  return <Redirect href={signedIn ? (wide ? '/threads' : '/inbox') : '/sign-in'} />;
}
