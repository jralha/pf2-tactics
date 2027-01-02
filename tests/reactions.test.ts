import { describe, expect, test } from 'vitest';
import type { Encounter } from '../src/rules/encounter';
import { cloneBattle, forecast } from '../src/rules/forecast';
import { DEFAULT_MODE, Question, REACTION_MODES, type ReactionMode, reactionsOf } from '../src/rules/reactions';
import { exportReplay, playReplay } from '../src/rules/replay';
import { CLASS_NAMES } from '../src/rules/types';
import { battle, chooser, playRandom } from './support/play';
import { fixDice, scene } from './support/scene';

const DODGE = 'Rogue:Nimble Dodge';
/** A foe about to attack a Rogue with Nimble Dodge. */
function ambush(mode: ReactionMode): { e: Encounter; dodged: () => boolean } {
  const { e, hero, foes } = scene(4, { Rogue: { feats: ['Nimble Dodge'] } }, 'Rogue', { Rogue: [4, 4], foe0: [5, 4] }, ['Rogue', 'Investigator', 'Cleric', 'Magus', 'Wizard']);
  e.index = e.order.indexOf(foes[0]);
  fixDice(e, 10);
  e.modes.set(DODGE, mode);
  return { e, dodged: () => !hero.reaction };
}

describe('the five modes', () => {
  test('without a player, asking modes react when it helps', () => {
    for (const mode of REACTION_MODES) {
      const { e, dodged } = ambush(mode);
      e.enemyStep();
      expect(dodged(), mode).toBe(mode !== 'Don’t React');
    }
  });
  test('with a player, only Smart Ask and Manual ask', () => {
    for (const mode of REACTION_MODES) {
      const { e } = ambush(mode);
      e.asking = true;
      const asks = mode === 'Smart Ask' || mode === 'Manual';
      if (asks) expect(() => e.enemyStep()).toThrow(Question); else expect(() => e.enemyStep()).not.toThrow();
    }
  });
  test('Smart Ask stays quiet when a reaction changes nothing, and Manual does not', () => {
    // A 19 hits far above a terrified Guardian’s AC, so a raised shield would not help.
    for (const mode of ['Smart Ask', 'Manual', 'Always React'] as const) {
      const { e, hero, foes } = scene(4, { Guardian: { feats: ['Reactive Shield'] } }, 'Guardian', { Guardian: [4, 4], foe0: [5, 4] });
      e.index = e.order.indexOf(foes[0]);
      hero.frightened = 15;
      fixDice(e, 19);
      e.asking = true;
      e.modes.set('Guardian:Reactive Shield', mode).set('Guardian:Shield Block', 'Don’t React').set('Guardian:Intercept Attack', 'Don’t React');
      if (mode === 'Manual') { expect(() => e.enemyStep()).toThrow(Question); continue; }
      e.enemyStep();
      expect(hero.shield, mode).toBe(mode === 'Always React' ? 2 : 0);
    }
  });
  test('an answer is used in place of the question', () => {
    for (const react of [true, false]) {
      const { e, dodged } = ambush('Manual');
      e.asking = true;
      e.answers = [react];
      e.enemyStep();
      expect(dodged()).toBe(react);
      expect(e.commands.at(-1)!.answers).toEqual([react]);
    }
  });
  test('a forecast never asks', () => {
    const { e, foes } = scene(1, {}, 'Guardian', { Guardian: [4, 4], foe0: [5, 4] });
    e.asking = true;
    expect(forecast(e, 'Strike', foes[0].at)).not.toBeNull();
  });
});

test('every reaction in the panel belongs to a hero that can have it', () => {
  const { e } = scene(10, {}, 'Fighter', {}, ['Fighter', 'Guardian', 'Cleric', 'Magus', 'Wizard']);
  expect(reactionsOf(e.order.find(u => u.name === 'Fighter')!).map(r => r.name)).toContain('Reactive Strike');
  expect(reactionsOf(e.order.find(u => u.hostile)!)).toEqual([]);
  expect(CLASS_NAMES.length).toBe(14);
});

/** Run one command as the interface does: answer each question and start the command over. */
function answering(live: { e: Encounter }, pick: (count: number) => number, command: (e: Encounter) => void): number {
  const before = cloneBattle(live.e), answers: boolean[] = [];
  for (;;) {
    live.e.answers = [...answers];
    const seen = live.e.history.length;
    try { command(live.e); return answers.length; } catch (error) {
      if (!(error instanceof Question)) throw error;
      const shown = [...live.e.history];
      answers.push(pick(2) === 0);
      live.e = cloneBattle(before);
      const check = cloneBattle(before);
      check.answers = [...answers];
      try { command(check); } catch (again) { if (!(again instanceof Question)) throw again; }
      // What the player has already seen must happen again exactly.
      expect(check.history.slice(0, shown.length)).toEqual(shown);
      expect(shown.length).toBeGreaterThanOrEqual(seen);
    }
  }
}

test.each([1, 4, 7, 10])('level %i battles with random answers and modes replay exactly', level => {
  let asked = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const { e, pick } = battle(level, level * 500 + seed), live = { e };
    e.asking = true;
    for (let step = 0; step < 300 && !live.e.result; step++) {
      const { active } = live.e;
      if (pick(25) === 0) {
        const hero = live.e.order.filter(u => !u.hostile)[pick(5)], list = reactionsOf(hero, live.e.order);
        if (list.length > 0) live.e.setMode(`${hero.name}:${list[pick(list.length)].name}`, REACTION_MODES[pick(5)]);
      }
      if (active.hostile) { asked += answering(live, pick, b => b.enemyStep()); continue; }
      const options = live.e.options().filter(o => o.targets.length > 0 && live.e.targetLimit(o.name) === 1);
      if (options.length === 0 || pick(6) === 0) { asked += answering(live, pick, b => b.endTurn()); continue; }
      const option = options[pick(options.length)], at = option.targets[pick(option.targets.length)];
      asked += answering(live, pick, b => { expect(b.act(option.name, at)).toBe(true); });
    }
    const again = playReplay(JSON.parse(JSON.stringify(exportReplay(live.e))));
    expect(again.history).toEqual(live.e.history);
  }
  expect(asked).toBeGreaterThan(0);
  expect(DEFAULT_MODE).toBe('Smart Ask');
});

test('random play never asks unless a player is there', () => {
  const pick = chooser(9), { e } = battle(5, 9);
  expect(() => playRandom(e, pick, 100)).not.toThrow();
});
