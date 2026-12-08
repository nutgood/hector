import { Button, Host, HStack, Picker, Popover, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelStyle,
  padding,
  pickerStyle,
  presentationBackground,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { useTheme } from '../../lib/theme';

export interface NumberFieldProps {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  min?: number;
  max?: number;
  values?: number[];
  formatValue?: (value: number) => string;
  disabled?: boolean;
}

function choicesOf({ min = 0, max = 0, values, value }: NumberFieldProps): number[] {
  const base = values ?? Array.from({ length: max - min + 1 }, (_, index) => min + index);
  const all = base.includes(value) ? base : [...base, value];
  return [...all].sort((a, b) => a - b);
}

export function NumberField(props: NumberFieldProps) {
  const { scheme, c } = useTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(props.value);
  const format = (value: number): string => props.formatValue?.(value) ?? String(value);
  const choices = choicesOf({ ...props, value: draft });
  return (
    <Host matchContents colorScheme={scheme} seedColor={c.primary}>
      <Popover isPresented={open} onIsPresentedChange={setOpen}>
        <Popover.Trigger>
          <Button
            onPress={() => {
              if (props.disabled === true) return;
              setDraft(props.value);
              setOpen(true);
            }}
            modifiers={[
              buttonStyle('bordered'),
              disabled(props.disabled === true),
              accessibilityLabel(`${props.label}: ${format(props.value)}`),
              frame({ minWidth: 64, minHeight: 44 }),
              foregroundStyle(c.primaryText),
              font({ size: 16 }),
            ]}
          >
            <Text>{format(props.value)}</Text>
          </Button>
        </Popover.Trigger>
        <Popover.Content>
          <VStack modifiers={[padding({ all: 12 }), frame({ width: 240 }), presentationBackground(c.sheet)]}>
            <Picker
              label={props.label}
              selection={draft}
              onSelectionChange={setDraft}
              modifiers={[pickerStyle('wheel'), frame({ height: 180 })]}
            >
              {choices.map((value) => (
                <Text key={value} modifiers={[tag(value), foregroundStyle(c.foreground)]}>
                  {format(value)}
                </Text>
              ))}
            </Picker>
            <HStack>
              <Button
                label="Cancel"
                systemImage="xmark"
                onPress={() => setOpen(false)}
                modifiers={[
                  labelStyle('iconOnly'),
                  buttonStyle('bordered'),
                  buttonBorderShape('circle'),
                  tint(c.foreground),
                ]}
              />
              <Spacer />
              <Button
                label="Done"
                systemImage="checkmark"
                onPress={() => {
                  setOpen(false);
                  if (props.disabled !== true && draft !== props.value) props.onValueChange(draft);
                }}
                modifiers={[
                  labelStyle('iconOnly'),
                  buttonStyle('borderedProminent'),
                  buttonBorderShape('circle'),
                  tint(c.prominentAction),
                  foregroundStyle(c.prominentActionForeground),
                ]}
              />
            </HStack>
          </VStack>
        </Popover.Content>
      </Popover>
    </Host>
  );
}
