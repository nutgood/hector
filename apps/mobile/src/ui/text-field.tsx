import { type ReactNode, useState } from 'react';
import {
  Platform,
  type StyleProp,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface TextFieldProps {
  label?: string;
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  error?: string | null;
  hint?: string;
  mono?: boolean;
  multiline?: boolean;
  focused?: boolean;
  secureTextEntry?: boolean;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoCorrect?: boolean;
  autoComplete?: TextInputProps['autoComplete'];
  accessory?: ReactNode;
  keyboardType?: TextInputProps['keyboardType'];
  autoFocus?: boolean;
  editable?: boolean;
  submitBehavior?: TextInputProps['submitBehavior'];
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
}

const MAX_LINES = 8;

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  hint,
  mono = false,
  multiline = false,
  focused: focusedProp,
  secureTextEntry,
  autoCapitalize,
  autoCorrect,
  autoComplete,
  accessory,
  keyboardType,
  autoFocus,
  editable = true,
  submitBehavior,
  onSubmitEditing,
  style,
}: TextFieldProps) {
  const { c, type, space, layout, border } = useTheme();
  const [focused, setFocused] = useState(false);
  const [contentHeight, setContentHeight] = useState<number>(layout.inputHeight);
  const ring = focused || (focusedProp ?? false);
  const hasError = error !== null && error !== undefined && error.length > 0;
  const lineHeight = mono ? type.mono.lineHeight : type.body.lineHeight;
  const boxHeight = layout.inputHeight - border.hairline * 2;
  const padding = space.md * 2;
  const grownHeight = Math.min(Math.max(contentHeight + padding, boxHeight), lineHeight * MAX_LINES + padding);
  const maxHeight = lineHeight * MAX_LINES + padding;

  const inputStyle: StyleProp<TextStyle> = [
    mono ? type.mono : type.body,
    {
      color: c.ink,
      backgroundColor: editable ? c.surface : c.sunken,
      borderWidth: border.hairline,
      borderColor: hasError ? c.danger : ring ? c.ink : c.line,
      paddingHorizontal: space.lg,
      paddingRight: accessory === undefined ? space.lg : layout.inputHeight,
      paddingVertical: multiline ? space.md : 0,
      minHeight: boxHeight,
      outlineWidth: 0,
      outlineStyle: 'solid',
      textAlignVertical: multiline ? 'top' : 'center',
    },
    multiline
      ? Platform.OS === 'web'
        ? { minHeight: boxHeight, maxHeight, height: 'auto' }
        : { height: grownHeight, maxHeight }
      : { height: boxHeight },
  ];

  return (
    <View style={[{ width: '100%', gap: space.sm }, style]}>
      {label !== undefined ? (
        <Text variant="label" tone={hasError ? 'danger' : 'ink2'}>
          {label}
        </Text>
      ) : null}
      <View style={{ position: 'relative' }}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.ink3}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          autoComplete={autoComplete}
          keyboardType={keyboardType}
          autoFocus={autoFocus}
          editable={editable}
          submitBehavior={submitBehavior}
          onSubmitEditing={onSubmitEditing}
          multiline={multiline}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onContentSizeChange={
            multiline ? (event) => setContentHeight(event.nativeEvent.contentSize.height) : undefined
          }
          accessibilityLabel={label ?? placeholder}
          style={inputStyle}
        />
        {accessory !== undefined ? (
          <View
            style={{
              position: 'absolute',
              right: border.hairline,
              top: border.hairline,
              bottom: border.hairline,
              justifyContent: 'center',
            }}
          >
            {accessory}
          </View>
        ) : null}
      </View>
      {hasError ? (
        <Text variant="meta" tone="danger">
          {error}
        </Text>
      ) : hint !== undefined ? (
        <Text variant="meta" tone="ink3">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
