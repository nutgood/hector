import { useLocalSearchParams } from 'expo-router';
import { PursuitScreen } from '../../../src/pursuits-ui/pursuit-screen';

export default function PursuitRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PursuitScreen key={id} id={id} />;
}
