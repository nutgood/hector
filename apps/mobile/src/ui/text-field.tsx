import { useState } from 'react';
import {
  Text as RNText,
  type StyleProp,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { useTheme } from './theme-provider';

export interface TextFieldProps {
  label?: string;
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  error?: string | null;
  hint?: string;
  multiline?: boolean;
  focused?: boolean;
  secureTextEntry?: boolean;
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoCorrect?: boolean;
  keyboardType?: TextInputProps['keyboardType'];
  autoFocus?: boolean;
  editable?: boolean;
  submitBehavior?: TextInputProps['submitBehavior'];
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  hint,
  multiline = false,
  focused: focusedProp,
  secureTextEntry,
  autoCapitalize,
  autoCorrect,
  keyboardType,
  autoFocus,
  editable = true,
  submitBehavior,
  onSubmitEditing,
  style,
}: TextFieldProps) {
  const { c, type, space, radius, layout } = useTheme();
  const [focused, setFocused] = useState(false);
  const [contentHeight, setContentHeight] = useState<number>(layout.inputHeight);
  const ring = focused || (focusedProp ?? false);
  const hasError = error !== null && error !== undefined && error.length > 0;
  const lineCount = type.body.lineHeight * 6;
  const innerHeight = layout.inputHeight - 4;

  const inputStyle: StyleProp<TextStyle> = [
    type.body,
    {
      color: c.text,
      backgroundColor: editable ? c.surface : c.sunken,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: hasError ? c.danger : c.border,
      paddingHorizontal: space.lg,
      paddingVertical: multiline ? space.sm : 0,
      minHeight: innerHeight,
      outlineWidth: 0,
      textAlignVertical: multiline ? 'top' : 'center',
    },
    multiline
      ? {
          height: Math.min(Math.max(contentHeight, innerHeight), lineCount + space.sm * 2),
          maxHeight: lineCount + space.sm * 2,
        }
      : { height: innerHeight },
  ];

  return (
    <View style={[{ width: '100%', gap: space.xs }, style]}>
      {label !== undefined ? (
        <RNText style={[type.label, { color: hasError ? c.danger : c.textMuted }]}>{label}</RNText>
      ) : null}
      <View
        style={{
          borderRadius: radius.md + 2,
          borderWidth: 2,
          borderColor: ring ? c.accent : 'transparent',
        }}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={c.textFaint}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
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
      </View>
      {hasError ? (
        <RNText style={[type.caption, { color: c.danger }]}>{error}</RNText>
      ) : hint !== undefined ? (
        <RNText style={[type.caption, { color: c.textFaint }]}>{hint}</RNText>
      ) : null}
    </View>
  );
}
