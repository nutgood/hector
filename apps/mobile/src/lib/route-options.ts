import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { Platform } from 'react-native';
import { fonts } from './theme';

export const liquidGlass = Platform.OS === 'ios' && isGlassEffectAPIAvailable();

const TITLE_STYLE = { fontFamily: fonts.bold, fontSize: 17 } as const;

function headerOptions(): NativeStackNavigationOptions {
  return {
    headerShown: true,
    headerBackButtonDisplayMode: 'minimal',
    headerBackTitle: '',
    headerLargeTitle: false,
    headerShadowVisible: false,
    headerTitleStyle: TITLE_STYLE,
    headerTransparent: liquidGlass,
    headerStyle: liquidGlass ? { backgroundColor: 'transparent' } : undefined,
    headerBlurEffect: liquidGlass ? undefined : 'systemChromeMaterial',
    scrollEdgeEffects: liquidGlass ? { top: 'soft', bottom: 'hidden', left: 'hidden', right: 'hidden' } : undefined,
  };
}

export function pageRoute(options: { title?: string; root?: boolean } = {}): NativeStackNavigationOptions {
  return {
    ...headerOptions(),
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.root === true ? { headerBackVisible: false } : {}),
  };
}

export function sheetRoute(options: { title?: string; detents?: number[] } = {}): NativeStackNavigationOptions {
  return {
    ...headerOptions(),
    headerTransparent: false,
    headerStyle: undefined,
    headerBlurEffect: undefined,
    scrollEdgeEffects: undefined,
    ...(options.title === undefined ? {} : { title: options.title }),
    headerBackVisible: false,
    gestureEnabled: true,
    presentation: 'formSheet',
    sheetGrabberVisible: true,
    sheetCornerRadius: 28,
    sheetAllowedDetents: options.detents ?? [0.6, 1],
  };
}

export function modalRoute(options: { title?: string } = {}): NativeStackNavigationOptions {
  return {
    headerShown: false,
    ...(options.title === undefined ? {} : { title: options.title }),
    presentation: 'fullScreenModal',
  };
}
