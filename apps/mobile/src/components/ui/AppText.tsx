import { Text, TextInput, type TextInputProps, type TextProps } from 'react-native';
import { fonts, type Palette, type TextRole, typography, useTheme } from '../../lib/theme';

export type TextWeight = 'regular' | 'medium' | 'bold';
export type TextTone = keyof Palette;

export type AppTextProps = TextProps & {
  textRole?: TextRole;
  weight?: TextWeight;
  tone?: TextTone;
  mono?: boolean;
};

export function AppText({
  textRole = 'body',
  weight = 'regular',
  tone = 'foreground',
  mono,
  style,
  ...props
}: AppTextProps) {
  const { c } = useTheme();
  return (
    <Text
      {...props}
      style={[
        typography[textRole],
        { fontFamily: mono ? fonts.mono : fonts[weight], color: c[tone] },
        mono && { fontSize: typography[textRole].fontSize - 1 },
        style,
      ]}
    />
  );
}

export type AppTextInputProps = Omit<TextInputProps, 'placeholderTextColor'> & { mono?: boolean };

export function AppTextInput({ style, mono, ...props }: AppTextInputProps) {
  const { c } = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.placeholder}
      selectionColor={c.primary}
      cursorColor={c.primary}
      {...props}
      style={[
        typography.body,
        {
          minHeight: 54,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: c.inputBorder,
          backgroundColor: c.input,
          paddingHorizontal: 14,
          paddingVertical: 12,
          fontFamily: mono ? fonts.mono : fonts.regular,
          color: c.foreground,
        },
        style,
      ]}
    />
  );
}
