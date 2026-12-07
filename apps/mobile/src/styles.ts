import { StyleSheet } from 'react-native';

export const screen = StyleSheet.create({
  container: { flex: 1, gap: 12, justifyContent: 'center', padding: 24 },
  title: { fontSize: 28, fontWeight: '700' },
  heading: { fontSize: 18, fontWeight: '600' },
  body: { fontSize: 15 },
  muted: { color: '#5b5b5b', fontSize: 15 },
  error: { color: '#b3261e', fontSize: 15 },
  input: { borderWidth: 1, borderColor: '#9a9a9a', borderRadius: 6, fontSize: 16, padding: 10 },
  code: { fontFamily: 'monospace', fontSize: 15 },
});
