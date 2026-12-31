import { describe, expect, test } from 'vitest';
import { cloneBattle } from '../src/rules/forecast';
import { exportReplay, playReplay } from '../src/rules/replay';
import { battle, chooser, faults, playRandom } from './support/play';

const COPIES = 4;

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
  // Reaction prompts and forecasts copy the battle, so lasting effects must not hold on to the one they began in.
  test.each(levels)('a level %i battle survives being copied before every step', level => {
    for (let seed = 1; seed <= COPIES; seed++) {
      const { e, pick } = battle(level, level * 3000 + seed);
      let live = e;
      for (let step = 0; step < 300 && !live.result; step++) {
        playRandom(cloneBattle(live), chooser(step + 1), 1);
        live = cloneBattle(live);
        playRandom(live, pick, 1);
      }
      expect(playReplay(JSON.parse(JSON.stringify(exportReplay(live)))).history).toEqual(live.history);
    }
  });
});
