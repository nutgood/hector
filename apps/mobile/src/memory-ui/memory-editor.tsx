import { visualLineCount } from '@hector/client/memory-format';
import { useState } from 'react';
import { TextInput } from 'react-native';
import { useIsWide, useTheme } from '../ui';

const MONO_ADVANCE = 0.6;

export interface MemoryEditorProps {
  value: string;
  onChangeText: (text: string) => void;
}

export function MemoryEditor({ value, onChangeText }: MemoryEditorProps) {
  const { c, type, space, border } = useTheme();
  const wide = useIsWide();
  const [focused, setFocused] = useState(false);
  const [width, setWidth] = useState(0);
  const minHeight = wide ? 480 : 360;
  const padding = space.lg;
  const columns = Math.max(1, Math.floor((width - padding * 2) / (type.mono.fontSize * MONO_ADVANCE)));
  const lines = visualLineCount(value, columns) + 2;

  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      multiline
      autoFocus
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      textAlignVertical="top"
      accessibilityLabel="File content"
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[
        type.mono,
        {
          color: c.ink,
          backgroundColor: c.surface,
          borderWidth: border.hairline,
          borderColor: focused ? c.ink : c.line,
          padding,
          outlineWidth: 0,
          minHeight,
          height: Math.max(minHeight, lines * type.mono.lineHeight + padding * 2),
        },
      ]}
    />
  );
}
