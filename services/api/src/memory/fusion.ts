export function reciprocalRankFusion<T>(lists: T[][], key: (item: T) => string, limit: number): T[] {
  const scores = new Map<string, { item: T; score: number }>();
  for (const list of lists) {
    for (const [index, item] of list.entries()) {
      const id = key(item);
      const previous = scores.get(id);
      scores.set(id, { item: previous?.item ?? item, score: (previous?.score ?? 0) + 1 / (60 + index + 1) });
    }
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item }) => item);
}
