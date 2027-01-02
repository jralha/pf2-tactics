import { describe, expect, test } from 'vitest';
import { resolve } from '../src/rules/character';
import { clericFocusPoints } from '../src/rules/cleric';
import { adjust, attack, damage } from '../src/rules/combat';
import { Degree } from '../src/rules/checks';
import type { Combatant } from '../src/rules/combatant';
import { DOMAINS } from '../src/rules/domains';
import { DOMAIN_SPELLS, domainAuras } from '../src/rules/domainSpells';
import { afflict } from '../src/rules/effects';
import type { Encounter } from '../src/rules/encounter';
import { suggestedFeats, validateSelection } from '../src/rules/feats';
import { cloneBattle } from '../src/rules/forecast';
import { sq } from '../src/rules/grid';
import { demoralize, skillMod } from '../src/rules/maneuvers';
import { plansFrom } from '../src/rules/plans';
import { modeKey, Question, type ReactionMode, reactionsOf } from '../src/rules/reactions';
import { spellNamed } from '../src/rules/spells';
import { fixDice, offered, scene } from './support/scene';

const PARTY = ['Cleric', 'Fighter', 'Rogue', 'Wizard', 'Druid'];
/** A creature's saves are fixed, so tests have to force them. */
const force = (u: Combatant, stats: Partial<Record<'fort' | 'will', number>>) => { Object.assign(u, stats); };

/** A Cloistered Cleric of a domain beside a Fighter, with two tough foes. Level 8 also knows the advanced spell. */
function field(domain: string, level = 1, places: Record<string, [number, number]> = {}) {
  const feats = level >= 8 ? [`Advanced Domain (${domain})`] : [];
  const set = scene(level, { Cleric: { feats, choices: { domain } }, Fighter: { feats: [] } }, 'Cleric', { Cleric: [2, 4], Fighter: [1, 4], foe0: [4, 4], foe1: [5, 4], ...places }, PARTY);
  // No foe here has defenses that change the numbers.
  for (const foe of set.foes) Object.assign(foe, { hp: 500, maxHp: 500, reaction: false, monster: { ...foe.monster!, speciesName: 'Orc Veteran' } });
  const ally = set.e.order.find(u => u.name === 'Fighter')!;
  for (const u of [set.hero, ally]) Object.assign(u, { hp: 200, maxHp: 200, reaction: true });
  set.e.actions = 3;
  return { ...set, ally, foe: set.foes[0], other: set.foes[1] };
}
const turnOf = (e: Encounter, unit: Combatant) => { e.index = e.order.indexOf(unit); e.actions = 3; };
/** Every turn up to the next one of a unit, with the foes passing theirs. */
function passTo(e: Encounter, unit: Combatant) { do e.endTurn(); while (e.active !== unit && !e.result); }
const spent = (e: Encounter) => e.cleric.maxFocus - e.cleric.focus;
const mode = (e: Encounter, reaction: string, to: ReactionMode) => e.modes.set(modeKey('Cleric', reaction), to);
/** Let a hero or foe Strike, with every d20 showing one face. */
function hit(e: Encounter, by: Combatant, t: Combatant, d20 = 19): Degree { turnOf(e, by); fixDice(e, d20); return attack(e, t, 'Strike', by.monster?.attacks[0] ?? null); }

describe('learning domains', () => {
  test('every spell is known by name, except healing ones, which have their own rules', () => {
    for (const { name, initial, advanced } of DOMAINS.slice(1)) for (const spell of [initial, advanced])
      if (!['Practice Makes Perfect', 'Delay Consequence', 'Flame Barrier', 'Enduring Might'].includes(spell)) expect([name, spell, DOMAIN_SPELLS.some(s => s.name.split(': ')[0] === spell)]).toEqual([name, spell, true]);
    for (const s of DOMAIN_SPELLS) expect(spellNamed(s.name)).toBe(s);
  });
  test('a Cloistered Cleric starts with one domain and can learn more', () => {
    const valid = (feats: string[], choices: Record<string, string>, subclass = 'Cloistered Cleric', level = 8) => validateSelection('Cleric', level, feats, subclass, undefined, 0, choices).valid;
    expect(valid(['Advanced Domain (Fire)'], { domain: 'Fire' })).toBe(true);
    expect(valid(['Advanced Domain (Fire)'], { domain: 'Sun' })).toBe(false);
    expect(valid(['Domain Initiate (Fire)', 'Advanced Domain (Fire)', 'Advanced Domain (Sun)'], { domain: 'Sun' }, 'Cloistered Cleric', 10)).toBe(true);
    expect(valid(['Domain Initiate (Fire)'], { domain: 'Fire' })).toBe(false);
    expect(valid(['Shield of Faith'], { domain: 'Fire' }, 'Cloistered Cleric', 10)).toBe(true);
    // A Warpriest has to learn the first one.
    expect(valid(['Shield of Faith'], {}, 'Warpriest', 10)).toBe(false);
    expect(valid(['Domain Initiate (Cold)', 'Shield of Faith'], {}, 'Warpriest', 10)).toBe(true);
    expect(suggestedFeats('Cleric', 10, 'Cloistered Cleric', { domain: 'Time' })).toContain('Advanced Domain (Time)');
  });
  test('each domain spell adds a Focus Point', () => {
    const pool = (level: number, build: { subclass?: string; feats: string[]; choices?: Record<string, string> }) => { const { e } = scene(level, { Cleric: build }, 'Cleric', {}, PARTY); e.options(); return e.cleric.maxFocus; };
    expect(pool(1, { feats: [] })).toBe(1);
    expect(pool(8, { feats: ['Advanced Domain (Healing)'] })).toBe(2);
    expect(pool(10, { feats: ['Domain Initiate (Fire)', 'Advanced Domain (Fire)', 'Advanced Domain (Healing)'] })).toBe(3);
    expect(pool(1, { subclass: 'Warpriest', feats: [] })).toBe(0);
  });
  test('a Champion follows one domain and casts from the same pool as devotion spells', () => {
    expect(validateSelection('Champion', 4, ["Deity's Domain (Fire)", "Deity's Domain (Sun)"]).valid).toBe(false);
    expect(validateSelection('Champion', 8, ["Deity's Domain (Fire)", "Advanced Deity's Domain (Sun)"]).valid).toBe(false);
    const { e, hero, foes } = scene(8, { Champion: { feats: ["Deity's Domain (Fire)", "Advanced Deity's Domain (Fire)"] } }, 'Champion', { Champion: [2, 4], foe0: [4, 4] }, ['Champion', 'Fighter', 'Rogue', 'Wizard', 'Cleric']);
    expect(e.champion.focus).toBe(3);
    expect(offered(e, 'Fire Ray')).toContain(foes[0].at);
    fixDice(e, 15);
    expect(e.act('Fire Ray', foes[0].at)).toBe(true);
    expect(e.champion.focus).toBe(2);
    expect(reactionsOf(hero).map(r => r.name)).toContain('Flame Barrier');
  });
  test('older saves keep their healing domain', () => {
    const plans = plansFrom({ plans: {
      4: { Cleric: { feats: ['Healing Hands', 'Domain Initiate'] }, Champion: { feats: ["Deity's Domain"] }, Monk: {} },
      8: { Cleric: { subclass: 'Warpriest', feats: ['Domain Initiate', 'Advanced Domain'] } },
    } });
    // A Cloistered Cleric has it without a feat now.
    expect(plans[4].Cleric.feats).toEqual(['Healing Hands']);
    expect(plans[4].Champion.feats).toEqual(["Deity's Domain (Healing)"]);
    expect(plans[8].Cleric.feats).toEqual(['Domain Initiate (Healing)', 'Advanced Domain (Healing)']);
    expect(resolve('Cleric', 8, { ...plans[8].Cleric, feats: plans[8].Cleric.feats! }).errors).toEqual([]);
  });
  test('Shield of Faith answers any domain spell, cast or used as a reaction', () => {
    const set = (domain: string) => scene(10, { Cleric: { feats: ['Shield of Faith'], choices: { domain } } }, 'Cleric', { Cleric: [2, 4], foe0: [4, 4] }, PARTY);
    const { e, foes } = set('Fire');
    fixDice(e, 15);
    // A Reactive Strike could disrupt the spell.
    for (const foe of foes) foe.reaction = false;
    e.act('Fire Ray', foes[0].at);
    expect(e.cleric.shieldOfFaith).toBe(true);
    const time = set('Time'), { hero } = time;
    mode(time.e, 'Delay Consequence', 'Always React');
    hit(time.e, time.foes[0], hero);
    expect(time.e.cleric.shieldOfFaith).toBe(true);
  });
});

describe('destruction', () => {
  test('Cry of Destruction rolls d12s once the Cleric has hurt a foe this turn', () => {
    const { e, hero, foe, other } = field('Destruction', 3, { foe1: [9, 9] });
    fixDice(e, 5);
    for (const u of [foe, other]) force(u, { fort: -50 });
    expect(e.act('Cry of Destruction', foe.at)).toBe(true);
    // 2d8, doubled by the critical failures.
    expect([500 - foe.hp, 500 - other.hp, spent(e)]).toEqual([32, 0, 1]);
    e.cleric.focus = 1;
    turnOf(e, hero);
    foe.hp = 500;
    e.act('Cry of Destruction', foe.at);
    expect(500 - foe.hp).toBe(48);
    passTo(e, hero);
    expect(e.domains.fierce).toBe(false);
  });
  test('Destructive Aura lowers resistances but neither immunity nor weakness', () => {
    const { e, hero, foe, ally } = field('Destruction', 8);
    (foe as unknown as { monster: object }).monster = { ...foe.monster!, speciesName: 'Gargoyle' };
    expect(adjust(e, foe, 'Physical', 10)).toBe(5);
    expect(e.act('Destructive Aura', hero.at)).toBe(true);
    expect([adjust(e, foe, 'Physical', 10), adjust(e, foe, 'Physical', 4), adjust(e, foe, 'Bleed', 10)]).toEqual([7, 1, 0]);
    (foe as unknown as { monster: object }).monster = { ...foe.monster!, speciesName: 'Frost Giant' };
    expect([adjust(e, foe, 'Fire', 10), adjust(e, foe, 'Cold', 10)]).toEqual([20, 0]);
    afflict(e, ally, 'resistAll', 5, 'battle');
    expect(adjust(e, ally, 'Cold', 10)).toBe(7);
    ally.at = sq(9, 9);
    expect(adjust(e, ally, 'Cold', 10)).toBe(5);
    expect(domainAuras(e)).toContain(foe.at);
  });
});

describe('fire', () => {
  test('Fire Ray burns the target’s space until its next turn ends', () => {
    const { e, hero, foe, ally } = field('Fire');
    fixDice(e, 15);
    e.act('Fire Ray', foe.at);
    expect(500 - foe.hp).toBe(12);
    const ground = foe.at;
    // Whoever ends a turn there burns.
    passTo(e, foe);
    foe.at = sq(8, 8);
    ally.at = ground;
    expect(e.zones.map(z => z.name)).toEqual(['Fire Ray']);
    e.endTurn();
    expect([foe.hp, e.zones]).toEqual([488, []]);
    turnOf(e, hero);
    e.cleric.focus = 1;
    foe.at = sq(4, 4);
    e.act('Fire Ray', foe.at);
    passTo(e, foe);
    const before = foe.hp;
    e.endTurn();
    expect(before - foe.hp).toBe(6);
  });
  test('a critical failure lights nothing, and a plain miss still does', () => {
    for (const [d20, zones] of [[1, 0], [0, 1]] as const) {
      const { e, hero, foe } = field('Fire');
      // A roll that misses by less than 10.
      fixDice(e, d20 || foe.ac - 1 - (hero.spellDc - 10));
      e.act('Fire Ray', foe.at);
      expect([foe.hp, e.zones.length]).toEqual([500, zones]);
    }
  });
  test('Flame Barrier covers every part of one effect', () => {
    const { e, hero, foe, ally } = field('Fire', 8);
    turnOf(e, foe);
    mode(e, 'Flame Barrier', 'Always React');
    e.commands.push({ round: 1, actor: foe.id, action: 'AI', at: foe.at, targets: null });
    expect([adjust(e, ally, 'Fire', 20), adjust(e, ally, 'Fire', 10), adjust(e, ally, 'Cold', 20)]).toEqual([5, 0, 20]);
    expect([hero.reaction, spent(e)]).toEqual([false, 1]);
    e.commands.push({ round: 1, actor: foe.id, action: 'AI', at: foe.at, targets: null });
    expect(adjust(e, ally, 'Fire', 20)).toBe(20);
  });
});

describe('might', () => {
  test('Athletic Rush carries its caster 10 feet further and helps Athletics for a round', () => {
    const { e, hero } = field('Might', 1, { foe0: [9, 9], foe1: [8, 9] }), speed = e.speedOf(hero), plain = skillMod(e, hero, 'Athletics');
    const far = offered(e, 'Athletic Rush').filter(at => !offered(e, 'Stride').includes(at) && at !== hero.at);
    expect(far.length).toBeGreaterThan(0);
    expect(offered(e, 'Athletic Rush')).toContain(hero.at);
    expect(e.act('Athletic Rush', far[0])).toBe(true);
    expect([hero.at, e.actions, spent(e), e.speedOf(hero) - speed, skillMod(e, hero, 'Athletics') - plain]).toEqual([far[0], 2, 1, 10, 2]);
    passTo(e, hero);
    expect([e.speedOf(hero) - speed, skillMod(e, hero, 'Athletics') - plain]).toEqual([0, 0]);
  });
  test('Enduring Might resists every part of one attack, only for its caster', () => {
    const { e, hero, foe, ally } = field('Might', 8), resist = 8 + hero.str, step = () => e.commands.push({ round: 1, actor: foe.id, action: 'AI', at: foe.at, targets: null });
    turnOf(e, foe);
    mode(e, 'Enduring Might', 'Always React');
    step();
    damage(e, ally, 20, false, false);
    expect([ally.hp, spent(e)]).toEqual([180, 0]);
    damage(e, hero, 30, false, false);
    damage(e, hero, 20, false, false);
    expect([hero.hp, hero.reaction, spent(e)]).toEqual([200 - 50 + 2 * resist, false, 1]);
    step();
    damage(e, hero, 20, false, false);
    expect(hero.hp).toBe(200 - 70 + 2 * resist);
  });
});

describe('sun', () => {
  test('Dazzling Flash blinds, and a foe can rub its eyes unless it critically failed', () => {
    const { e, foe } = field('Sun');
    fixDice(e, 10);
    force(foe, { fort: e.active.spellDc - 11 });
    e.act('Dazzling Flash', foe.at);
    expect([foe.level('blinded'), foe.level('dazzled')]).toEqual([1, 1]);
    passTo(e, foe);
    e.enemyStep();
    expect([foe.level('blinded'), foe.level('dazzled'), e.actions]).toEqual([0, 1, 2]);
    const worse = field('Sun');
    fixDice(worse.e, 1);
    worse.e.act('Dazzling Flash', worse.foe.at);
    passTo(worse.e, worse.foe);
    worse.e.enemyStep();
    expect(worse.foe.level('blinded')).toBe(1);
  });
  test('the flash reaches 30 feet from rank 3, and catches allies, who can clear their eyes', () => {
    const low = field('Sun', 3, { foe0: [7, 4], foe1: [9, 9] });
    expect(offered(low.e, 'Dazzling Flash')).toEqual([]);
    const { e, ally, foe } = field('Sun', 5, { Fighter: [3, 4], foe0: [7, 4] });
    fixDice(e, 2);
    force(ally, { fort: e.active.spellDc - 5 });
    expect(e.act('Dazzling Flash', foe.at)).toBe(true);
    expect(ally.level('blinded')).toBe(1);
    turnOf(e, ally);
    expect(e.act('Clear Eyes', ally.at)).toBe(true);
    expect([ally.level('blinded'), offered(e, 'Clear Eyes')]).toEqual([0, []]);
  });
  test('Vital Luminance stores light each turn and heals when released', () => {
    const { e, hero, ally } = field('Sun', 8);
    expect(e.act('Vital Luminance', hero.at)).toBe(true);
    expect([hero.level('luminance'), e.actions, offered(e, 'Release Luminance')]).toEqual([4, 2, []]);
    passTo(e, hero);
    passTo(e, hero);
    ally.hp = 150;
    expect(hero.level('luminance')).toBe(12);
    expect(e.act('Release Luminance', ally.at)).toBe(true);
    expect([ally.hp, hero.level('luminance')]).toEqual([162, 0]);
  });
});

describe('cold', () => {
  test('Winter Bolt shatters at the end of the target’s next turn and hurts everyone beside it', () => {
    const { e, foe, other, ally } = field('Cold', 3);
    fixDice(e, 15);
    e.act('Winter Bolt', foe.at);
    expect(500 - foe.hp).toBe(16);
    ally.at = sq(4, 3);
    passTo(e, foe);
    const before = [foe.hp, other.hp, ally.hp];
    expect(foe.level('iceBolt')).toBe(2);
    e.endTurn();
    expect([before[0] - foe.hp, before[1] - other.hp, before[2] - ally.hp, foe.level('iceBolt')]).toEqual([24, 24, 24, 0]);
  });
  test('a critical hit doubles both parts and takes two actions to remove', () => {
    const { e, foe } = field('Cold');
    fixDice(e, 20);
    e.act('Winter Bolt', foe.at);
    expect(500 - foe.hp).toBe(16);
    passTo(e, foe);
    const trial = cloneBattle(e), twin = trial.order.find(u => u.id === foe.id)!, before = twin.hp;
    trial.endTurn();
    expect(before - twin.hp).toBe(24);
    expect(foe.level('iceBolt')).toBe(1);
    e.actions = 2;
    e.enemyStep();
    expect([foe.level('iceBolt'), e.actions]).toEqual([1, 1]);
    e.enemyStep();
    expect([foe.level('iceBolt'), e.actions]).toEqual([0, 0]);
  });
  test('Diamond Dust hurts whoever enters or ends a turn in it, once per turn, until it is stilled', () => {
    const { e, hero, foe, ally } = field('Cold', 8, { foe0: [9, 4], foe1: [9, 9], Fighter: [0, 9] });
    fixDice(e, 2);
    force(foe, { fort: -50 });
    expect(e.act('Diamond Dust', hero.at)).toBe(true);
    turnOf(e, foe);
    const step = offered(e, 'Stride').find(at => at.feet(hero.at) === 15)!;
    e.act('Stride', step);
    // 2d6, doubled by the critical failure.
    expect(500 - foe.hp).toBe(24);
    e.endTurn();
    expect(500 - foe.hp).toBe(24);
    turnOf(e, hero);
    expect(e.act('Still the Dust', hero.at)).toBe(true);
    expect(domainAuras(e)).toEqual([]);
    ally.at = sq(3, 4);
    turnOf(e, ally);
    e.endTurn();
    expect(ally.hp).toBe(200);
    turnOf(e, hero);
    e.act('Stir the Dust', hero.at);
    e.round++;
    turnOf(e, ally);
    e.endTurn();
    expect([ally.hp < 200, hero.hp]).toEqual([true, 200]);
  });
});

describe('time', () => {
  test('Delay Consequence puts off the whole hit until the Cleric’s next turn', () => {
    const { e, hero, foe, ally } = field('Time');
    mode(e, 'Delay Consequence', 'Always React');
    expect(hit(e, foe, ally)).toBe(Degree.Failure);
    expect([ally.hp, ally.level('delayed'), spent(e), hero.reaction]).toEqual([200, 1, 1, false]);
    // A second hit lands at once.
    hit(e, foe, ally);
    const after = ally.hp;
    expect(after).toBeLessThan(200);
    passTo(e, hero);
    expect([ally.hp, ally.level('delayed'), e.domains.held]).toEqual([2 * after - 200, 0, []]);
  });
  test('it is offered when the hit could bring someone down', () => {
    const { e, foe, ally } = field('Time');
    e.asking = true;
    hit(e, foe, ally);
    expect(ally.hp).toBeLessThan(200);
    ally.hp = 1;
    expect(() => hit(e, foe, ally)).toThrow(Question);
  });
  test('it cannot spend the Focus Point of the spell that provoked the hit', () => {
    for (const [points, delays] of [[1, 0], [2, 1]]) {
      const { e, hero, foe } = field('Time', 10, { foe0: [3, 4] });
      mode(e, 'Delay Consequence', 'Always React');
      clericFocusPoints(e);
      e.cleric.focus = points;
      foe.reaction = true;
      fixDice(e, 15);
      expect(e.act('Stasis', foe.at)).toBe(true);
      expect(e.history.some(line => line.includes('Reactive Strike'))).toBe(true);
      expect([points, e.cleric.focus, hero.level('delayed')]).toEqual([points, 0, delays]);
    }
  });
  test('a delayed hit drives someone who is already dying closer to death', () => {
    const { e, hero, foe, ally } = field('Time');
    mode(e, 'Delay Consequence', 'Always React');
    hit(e, foe, ally);
    damage(e, ally, 500, false, false);
    expect(ally.dying).toBe(1);
    fixDice(e, 10);
    passTo(e, hero);
    expect(ally.dying + ally.wounded).toBeGreaterThanOrEqual(1);
    expect(e.domains.held).toEqual([]);
  });
  test('the delay works in a copied battle too', () => {
    const { e, hero, foe, ally } = field('Time');
    mode(e, 'Delay Consequence', 'Always React');
    hit(e, foe, ally);
    const copy = cloneBattle(e), there = (u: Combatant) => copy.order.find(o => o.id === u.id)!;
    fixDice(copy, 10);
    passTo(copy, there(hero));
    expect([there(ally).hp < 200, ally.hp, e.domains.held.length]).toEqual([true, 200, 1]);
  });
  test('Stasis takes a foe out of the battle for a round', () => {
    const { e, hero, foe, ally } = field('Time', 8);
    Object.assign(foe, { will: e.active.spellDc - 11, frightened: 2 });
    (foe as unknown as { monster: object }).monster = { ...foe.monster!, level: 8 };
    fixDice(e, 12);
    afflict(e, foe, 'clumsy', 1, 1);
    foe.fireDice = 1;
    foe.fireSides = 6;
    expect(e.act('Stasis', foe.at)).toBe(true);
    expect(foe.level('stasis')).toBe(1);
    damage(e, foe, 50, false, false);
    expect(foe.hp).toBe(500);
    afflict(e, foe, 'slowed', 1, 'battle');
    expect(foe.level('slowed')).toBe(0);
    expect(e.options().some(o => o.targets.includes(foe.at))).toBe(false);
    // It loses its turn, and nothing it suffers runs down.
    const turns: number[] = [];
    do { e.endTurn(); turns.push(e.active.id); } while (e.active !== hero);
    expect(turns).not.toContain(foe.id);
    expect([foe.level('stasis'), foe.hp, foe.frightened, foe.level('clumsy'), foe.fireDice]).toEqual([0, 500, 2, 1, 1]);
    expect(ally.hp).toBe(200);
  });
  test('a critical failure holds for three rounds, and saves shorten it', () => {
    for (const [d20, rounds] of [[1, 3], [10, 2], [20, 1]] as const) {
      const { e, hero, foe } = field('Time', 8);
      (foe as unknown as { monster: object }).monster = { ...foe.monster!, level: 8 };
      fixDice(e, 1);
      force(foe, { will: hero.spellDc - 11 });
      e.act('Stasis', foe.at);
      // Later saves: a failure, a success by less than 10, and a critical success.
      fixDice(e, d20);
      force(foe, { will: hero.spellDc - (d20 === 10 ? 10 : 11) });
      let lost = 0;
      for (let round = 0; round < 5 && foe.level('stasis') > 0; round++) {
        lost++;
        let acted = false;
        do { e.endTurn(); acted ||= e.active === foe; } while (e.active !== hero);
        if (acted) { lost--; break; }
      }
      expect([d20, lost]).toEqual([d20, rounds]);
    }
  });
});

describe('toil', () => {
  /** An Intimidation check by the Fighter that fails by one. */
  function short(e: Encounter, a: Combatant, t: Combatant, by = 1): Degree {
    turnOf(e, a);
    a.ranks.Intimidation = 1;
    fixDice(e, 10);
    const trial = cloneBattle(e), [twin, foe] = [a, t].map(u => trial.order.find(o => o.id === u.id)!);
    trial.modes.set(modeKey('Cleric', 'Practice Makes Perfect'), 'Don’t React');
    fixDice(trial, 10);
    demoralize(trial, twin, foe);
    const total = Number(trial.history.findLast(line => line.startsWith('d20'))!.match(/= (-?\d+)/)![1]);
    force(t, { will: total + by - 10 });
    return demoralize(e, a, t);
  }
  test('Practice Makes Perfect turns a near miss into a success', () => {
    const { e, hero, foe, ally } = field('Toil');
    expect(short(e, ally, foe)).toBe(Degree.Success);
    expect([foe.frightened, spent(e), hero.reaction]).toEqual([1, 1, false]);
  });
  test('it is not wasted on a check it cannot save, or one nobody is trained in', () => {
    const far = field('Toil');
    expect(short(far.e, far.ally, far.foe, 4)).toBe(Degree.Failure);
    expect(spent(far.e)).toBe(0);
    const { e, hero, foe, ally } = field('Toil');
    hero.ranks.Intimidation = 0;
    ally.ranks.Intimidation = 0;
    fixDice(e, 10);
    force(foe, { will: 30 });
    mode(e, 'Practice Makes Perfect', 'Always React');
    demoralize(e, ally, foe);
    expect(spent(e)).toBe(0);
    // Training of either one is enough.
    hero.ranks.Intimidation = 1;
    demoralize(e, ally, foe);
    expect(spent(e)).toBe(1);
  });
  test('Tireless Worker suppresses a condition and stops its clock', () => {
    const { e, hero, ally } = field('Toil', 8);
    expect(e.options().some(o => o.name.startsWith('Tireless Worker'))).toBe(false);
    afflict(e, ally, 'enfeebled', 2, 2, { source: hero });
    expect(e.options().filter(o => o.name.startsWith('Tireless Worker')).map(o => o.name)).toEqual(['Tireless Worker: Enfeebled']);
    expect(e.act('Tireless Worker: Enfeebled', ally.at)).toBe(true);
    expect(ally.level('enfeebled')).toBe(0);
    for (let round = 0; round < 3; round++) {
      passTo(e, hero);
      expect(e.act('Sustain: Tireless Worker: Enfeebled', hero.at)).toBe(true);
    }
    expect(ally.level('enfeebled')).toBe(0);
    passTo(e, hero);
    e.endTurn();
    expect(ally.level('enfeebled')).toBe(2);
  });
});
