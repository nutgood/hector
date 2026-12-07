import { Redirect } from 'expo-router';
import { Text, View } from 'react-native';
import { useSignedIn } from '../src/session';
import { screen } from '../src/styles';

export default function Index() {
  const signedIn = useSignedIn();
  if (signedIn === null) {
    return (
      <View style={screen.container}>
        <Text style={screen.muted}>Loading…</Text>
      </View>
    );
  }
  return <Redirect href={signedIn ? '/threads' : '/sign-in'} />;
}
