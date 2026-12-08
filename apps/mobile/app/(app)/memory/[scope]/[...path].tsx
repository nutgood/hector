import { MemoryPath, MemoryScope } from '@hector/protocol';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { MemoryFileScreen } from '../../../../src/memory-ui/memory-file-screen';
import { pathFromRoute } from '../../../../src/memory-ui/memory-format';
import { SettingsPage } from '../../../../src/settings-ui/settings-page';
import { Text } from '../../../../src/ui';

export default function MemoryFileRoute() {
  const params = useLocalSearchParams<{ scope: string; path: string[] | string; edit?: string }>();
  const joined = pathFromRoute(params.path);
  const scope = MemoryScope.safeParse(params.scope);
  const path = MemoryPath.safeParse(joined);
  if (!scope.success || !path.success) {
    return (
      <SettingsPage title="Not found" backLabel="memory">
        <View>
          <Text variant="meta" tone="danger">
            {`${params.scope ?? ''}/${joined} is not a memory file path · not_found`}
          </Text>
        </View>
      </SettingsPage>
    );
  }
  return (
    <MemoryFileScreen
      key={`${scope.data}/${path.data}`}
      scope={scope.data}
      path={path.data}
      startEditing={params.edit === '1'}
    />
  );
}
