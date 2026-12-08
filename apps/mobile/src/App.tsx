import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import {
  DarkTheme,
  DefaultTheme,
  type LinkingOptions,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { fonts, type Palette, useTheme } from './lib/theme';
import type { RootParamList } from './navigation';
import { NotificationRouter, navigationRef, RootStack } from './Stack';
import { SessionProvider, useSession } from './session';
import { AppDataProvider } from './state/app-data';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const linking: LinkingOptions<RootParamList> = {
  prefixes: [Linking.createURL('/'), 'hector://'],
  filter: (url) => !url.startsWith('hector://auth'),
  config: {
    initialRouteName: 'Home',
    screens: {
      Home: '',
      Thread: 'threads/:threadId?',
      InboxItem: 'inbox/:itemId',
      Licenses: 'settings/licenses',
    },
  },
};

function navigationTheme(c: Palette, dark: boolean): Theme {
  const base = dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark,
    colors: {
      ...base.colors,
      primary: c.primary,
      background: c.screen,
      card: c.screen,
      text: c.foreground,
      border: c.border,
      notification: c.primary,
    },
    fonts: {
      regular: { fontFamily: fonts.regular, fontWeight: '400' },
      medium: { fontFamily: fonts.medium, fontWeight: '500' },
      bold: { fontFamily: fonts.bold, fontWeight: '700' },
      heavy: { fontFamily: fonts.bold, fontWeight: '800' },
    },
  };
}

function AppContent({ fontsReady }: { fontsReady: boolean }) {
  const { c, scheme } = useTheme();
  const { status } = useSession();
  const ready = fontsReady && status !== 'loading';

  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [ready]);

  if (!ready) {
    return null;
  }
  const navigation = (
    <NavigationContainer ref={navigationRef} linking={linking} theme={navigationTheme(c, scheme === 'dark')}>
      <RootStack />
    </NavigationContainer>
  );
  return (
    <>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      {status === 'signedIn' ? (
        <AppDataProvider>
          <NotificationRouter />
          {navigation}
        </AppDataProvider>
      ) : (
        navigation
      )}
    </>
  );
}

export default function App() {
  const [loaded, error] = useFonts({
    [fonts.regular]: DMSans_400Regular,
    [fonts.medium]: DMSans_500Medium,
    [fonts.bold]: DMSans_700Bold,
  });
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <AppContent fontsReady={loaded || error !== null} />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
