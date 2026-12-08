import type { NativeStackHeaderItem, NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { useLayoutEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTheme } from '../../lib/theme';

export interface SheetConfirmation {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  showLabel?: boolean;
}

export interface SheetHeaderOptions {
  title?: string;
  dismissLabel: 'Close' | 'Cancel';
  onDismiss: () => void;
  confirm?: SheetConfirmation;
  trailing?: NativeStackHeaderItem[];
}

interface OptionsTarget {
  setOptions: (options: Partial<NativeStackNavigationOptions>) => void;
}

export function useSheetHeader(navigation: OptionsTarget, options: SheetHeaderOptions): void {
  const { c } = useTheme();
  useLayoutEffect(() => {
    const { confirm, trailing = [] } = options;
    const confirmItem: NativeStackHeaderItem[] =
      confirm === undefined || confirm.loading === true
        ? []
        : [
            {
              type: 'button',
              label: confirm.label,
              accessibilityLabel: confirm.label,
              ...(confirm.showLabel === true ? {} : { icon: { type: 'sfSymbol', name: 'checkmark' } as const }),
              variant: 'prominent',
              tintColor: c.prominentAction,
              disabled: confirm.disabled === true,
              onPress: confirm.onPress,
            },
          ];
    const rightItems = [...trailing, ...confirmItem];
    navigation.setOptions({
      ...(options.title === undefined ? {} : { title: options.title }),
      headerBackVisible: false,
      unstable_headerLeftItems: () => [
        {
          type: 'button',
          label: options.dismissLabel,
          accessibilityLabel: options.dismissLabel,
          icon: { type: 'sfSymbol', name: 'xmark' },
          onPress: options.onDismiss,
        },
      ],
      unstable_headerRightItems: rightItems.length === 0 ? undefined : () => rightItems,
      headerRight:
        confirm?.loading === true
          ? () => (
              <View
                style={styles.busy}
                accessible
                accessibilityLabel={confirm.label}
                accessibilityState={{ busy: true }}
              >
                <ActivityIndicator color={c.foregroundMuted} />
              </View>
            )
          : undefined,
    });
  });
}

const styles = StyleSheet.create({
  busy: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
