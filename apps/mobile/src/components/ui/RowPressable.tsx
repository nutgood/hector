import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, View, type ViewStyle } from 'react-native';
import { useTheme } from '../../lib/theme';

export type RowPressableProps = Omit<PressableProps, 'children' | 'style'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  pressedColor?: string;
};

export function RowPressable({ children, style, pressedColor, ...props }: RowPressableProps) {
  const { c } = useTheme();
  return (
    <Pressable {...props} style={[{ position: 'relative', overflow: 'hidden' }, style]}>
      {({ pressed }) => (
        <>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: pressedColor ?? c.rowHover,
              opacity: pressed && props.disabled !== true ? 1 : 0,
            }}
          />
          {children}
        </>
      )}
    </Pressable>
  );
}
