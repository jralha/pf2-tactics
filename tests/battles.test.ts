import { describe, expect, test } from 'vitest';
import { Encounter } from '../src/rules/encounter';
import { exportReplay, playReplay } from '../src/rules/replay';
import { chooser, faults, MAPS, playRandom, randomBuilds, randomParty } from './support/play';

/** One battle with a random party on a random map. */
function battle(level: number, seed: number): { e: Encounter; pick: (count: number) => number } {
  const pick = chooser(seed);
  const e = new Encounter(level, BigInt(seed), randomBuilds(level, pick), randomParty(pick));
  // The game only offers maps whose walls miss every starting square.
  const maps = MAPS.filter(map => !map.cells.some(c => c.obstacle && e.order.some(u => u.at.x === c.x && u.at.y === c.y)));
  const map = maps[pick(maps.length)];
  e.board.loadTerrain(map);
  return { e, pick };
}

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
