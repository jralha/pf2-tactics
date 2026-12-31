import { describe, expect, test } from 'vitest';
import { exportReplay, playReplay } from '../src/rules/replay';
import { battle, faults, playRandom } from './support/play';

describe('random play', () => {
  const levels = Array.from({ length: 10 }, (_, i) => i + 1);
  test.each(levels)('level %i never reaches an impossible state', level => {
    for (let i = 0; i < 12; i++) {
      const { e, pick } = battle(level, level * 1000 + i + 1);
      playRandom(e, pick);
      expect(faults(e)).toEqual([]);
    }
  });
  test.each(levels)('a level %i replay gives the same battle', level => {
    const { e, pick } = battle(level, level * 77 + 5);
    playRandom(e, pick);
    const again = playReplay(JSON.parse(JSON.stringify(exportReplay(e))));
    expect(again.history).toEqual(e.history);
    expect(again.order.map(u => [u.name, u.hp, u.at])).toEqual(e.order.map(u => [u.name, u.hp, u.at]));
  });
});
