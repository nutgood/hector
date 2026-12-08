import type { ReactNode } from 'react';
import { StyleSheet, Switch, View } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppText, AppTextInput, type AppTextInputProps } from './AppText';

export type FormFieldProps = AppTextInputProps & {
  label: string;
  hint?: string;
  error?: string | null;
  accessory?: ReactNode;
};

export function FormField({ label, hint, error, accessory, style, multiline, ...input }: FormFieldProps) {
  const { c } = useTheme();
  const problem = error !== undefined && error !== null;
  return (
    <View style={styles.field}>
      <AppText textRole="footnote" weight="medium" tone={problem ? 'dangerForeground' : 'foregroundMuted'}>
        {label}
      </AppText>
      <View>
        <AppTextInput
          accessibilityLabel={label}
          multiline={multiline}
          {...input}
          style={[
            multiline === true && styles.multiline,
            problem && { borderColor: c.dangerBorder },
            accessory !== undefined && styles.withAccessory,
            style,
          ]}
        />
        {accessory !== undefined ? <View style={styles.accessory}>{accessory}</View> : null}
      </View>
      {problem ? (
        <AppText textRole="label" tone="dangerForeground">
          {error}
        </AppText>
      ) : hint !== undefined ? (
        <AppText textRole="label" tone="foregroundMuted">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function ThemedSwitch({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  const { c } = useTheme();
  return (
    <Switch
      value={value}
      disabled={disabled}
      onValueChange={onValueChange}
      trackColor={{ true: c.primary, false: undefined }}
      accessibilityLabel={accessibilityLabel}
    />
  );
}

export function FactRow({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <View
      style={styles.fact}
      accessible
      accessibilityLabel={typeof children === 'string' ? `${label}: ${children}` : label}
    >
      <AppText textRole="footnote" tone="foregroundMuted" style={styles.factLabel}>
        {label}
      </AppText>
      {typeof children === 'string' ? (
        <AppText textRole="footnote" mono={mono} selectable style={styles.factValue}>
          {children}
        </AppText>
      ) : (
        <View style={styles.factValue}>{children}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  withAccessory: { paddingRight: 48 },
  accessory: { position: 'absolute', right: 6, top: 0, bottom: 0, justifyContent: 'center' },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingHorizontal: 16, paddingVertical: 12 },
  factLabel: { width: 92 },
  factValue: { flex: 1, minWidth: 0 },
});
