import { expect, test } from 'bun:test';
import { type ExpoAppConstants, easProjectId } from './push-project';

const ID = '3f1c9a52-7d4e-4b8a-9c21-0e6f5d2b7a14';

const cases: Record<string, { constants: ExpoAppConstants; expected: string | undefined }> = {
  'reads extra.eas.projectId from app config': {
    constants: { expoConfig: { extra: { eas: { projectId: ID } } } },
    expected: ID,
  },
  'falls back to easConfig.projectId': {
    constants: { expoConfig: { extra: {} }, easConfig: { projectId: ID } },
    expected: ID,
  },
  'prefers app config over easConfig': {
    constants: { expoConfig: { extra: { eas: { projectId: ID } } }, easConfig: { projectId: 'other' } },
    expected: ID,
  },
  'trims whitespace': {
    constants: { expoConfig: { extra: { eas: { projectId: ` ${ID}\n` } } } },
    expected: ID,
  },
  'skips a blank app config id': {
    constants: { expoConfig: { extra: { eas: { projectId: '  ' } } }, easConfig: { projectId: ID } },
    expected: ID,
  },
  'ignores a non-string id': {
    constants: { expoConfig: { extra: { eas: { projectId: 42 } } } },
    expected: undefined,
  },
  'missing everywhere': {
    constants: { expoConfig: null, easConfig: null },
    expected: undefined,
  },
  'extra without eas': {
    constants: { expoConfig: { extra: { router: {} } } },
    expected: undefined,
  },
};

for (const [name, tc] of Object.entries(cases)) {
  test(name, () => {
    expect(easProjectId(tc.constants)).toBe(tc.expected);
  });
}
