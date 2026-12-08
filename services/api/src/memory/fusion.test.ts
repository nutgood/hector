import { expect, test } from 'bun:test';
import { reciprocalRankFusion } from './fusion';

test('fuses ranks and boosts entries present in both lists', () => {
  expect(
    reciprocalRankFusion(
      [
        ['a', 'b'],
        ['c', 'b'],
      ],
      (x) => x,
      3,
    ),
  ).toEqual(['b', 'a', 'c']);
  expect(reciprocalRankFusion([[], ['a', 'b']], (x) => x, 1)).toEqual(['a']);
});
