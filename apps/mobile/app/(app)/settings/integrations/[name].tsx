import { useLocalSearchParams } from 'expo-router';
import { IntegrationScreen } from '../../../../src/integrations-ui/integration-screen';

export default function IntegrationRoute() {
  const { name } = useLocalSearchParams<{ name: string }>();
  return <IntegrationScreen key={name} name={name} />;
}
