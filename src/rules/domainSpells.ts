import { petrified } from './afflictions';
import { basicSave, Degree } from './checks';
import { clericShieldOfFaith } from './cleric';
import { adjust, damage, landBlow, provoke } from './combat';
import type { Combatant } from './combatant';
import { isAnimal } from './defenses';
import { advancedFeats, DOMAINS, initialFeats } from './domains';
import { afflict, type Condition, crossed, cure, type Effect, layZone, mend, TIRING } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { beforeEnemy, type ClassRules, focusPool } from './hooks';
import { afterMonsterStrike } from './monsters';
import { reacts } from './reactions';
import { inside, resist } from './riders';
import { MASTER, type Skill } from './skills';
import { atCost, type Cast, none, single, spell, type SpellSpec } from './spec';
import type { FreeSpell } from './spells';
import { strideSquares, strideTo } from './strides';
import type { EnemyAttack } from './types';

// The focus spells of every domain but healing, which Clerics and Champions share.

/** A hit whose damage and other effects have yet to arrive. */
export interface HeldBlow { by: number; target: number; /** Who delayed it. */ source: number; profile: EnemyAttack | null; ranged: boolean; crit: boolean; offGuard: boolean; weakened: number }

/** What a battle remembers about domain spells. */
export class DomainState {
  /** The acting hero has hurt a foe this turn, for Cry of Destruction. */
  fierce = false;
  held: HeldBlow[] = [];
  /** Flame Barrier's answer to the effect being resolved, or 0 resistance when it was declined. */
  barrier: { step: number; target: number; resist: number } | null = null;
  /** Enduring Might's answer, kept the same way. */
  endured: { step: number; target: number; resist: number } | null = null;
  /** The hero whose Focus Point is already going into the spell being cast. */
  paying: number | null = null;
  /** The last turn on which Diamond Dust hurt each creature. */
  readonly dusted = new Map<number, string>();
}

const PRACTICE = 'Practice Makes Perfect', DELAY = 'Delay Consequence', BARRIER = 'Flame Barrier', CRY = 'Cry of Destruction', RAY = 'Fire Ray', FLASH = 'Dazzling Flash', RUSH = 'Athletic Rush', MIGHT = 'Enduring Might', BOLT = 'Winter Bolt', DUST = 'Diamond Dust';
const TIRELESS = 'Tireless Worker', RELEASE = 'Release Luminance', STILL = 'Still the Dust', STIR = 'Stir the Dust', CLEAR = 'Clear Eyes';
const DUST_FEET = 15, RUIN_FEET = 15, LIGHT_FEET = 30;

/** The feats that teach each spell. */
const TAUGHT = new Map(DOMAINS.flatMap((d): [string, string[]][] => [[d.initial, initialFeats(d.name)], [d.advanced, advancedFeats(d.name)]]));
const knows = (u: Combatant, name: string): boolean => TAUGHT.get(name)!.some(feat => u.has(feat));
const effectOf = (u: Combatant, kind: Condition): Effect | undefined => u.effects.find(x => x.kind === kind);
/** Whether a creature is in an aura around another. */
const around = (e: Encounter, center: Combatant, at: Square, feet: number): boolean => center.at.feet(at) <= feet && e.board.lineOfEffect(center.at, at);

// --- Spells cast on your turn -------------------------------------------------------------------

/** The ground under a creature burns until its next turn ends. */
function scorch({ e, rank }: Cast, t: Combatant): void {
  layZone(e, { name: RAY, squares: [t.at], owner: t.id, turns: t.hp > 0 ? 2 : 1, rank, when: 'end', hazard: (battle, unit, zone) => {
    inside(battle, unit, RAY);
    damage(battle, unit, adjust(battle, unit, 'Fire', battle.roll(6, zone.rank)), false, false);
  } });
}

/** The bolt bursts at the end of its target's turn. */
function shatter(e: Encounter, unit: Combatant, bolt: Effect, when: 'start' | 'end'): void {
  if (when !== 'end') return;
  unit.effects = unit.effects.filter(x => x !== bolt);
  e.history.push(`${BOLT} shatters · ${unit.name}`);
  const amount = e.roll(12, bolt.value) * (bolt.memo?.twice ? 2 : 1);
  for (const u of e.order.filter(o => o.hp > 0 && o.at.feet(unit.at) <= 5)) damage(e, u, adjust(e, u, 'Cold', amount), false, false);
}

function dazzle({ e, caster }: Cast, t: Combatant, save: Degree): void {
  const more = { source: caster, name: FLASH };
  if (save <= Degree.Failure) afflict(e, t, 'blinded', 1, 'start', save === Degree.Failure ? { ...more, memo: { left: 1 } } : more);
  if (save <= Degree.Success) afflict(e, t, 'dazzled', 1, save === Degree.Success ? 'start' : save === Degree.Failure ? 'minute' : 'battle', more);
}

function stopTime({ e, caster, spec }: Cast, t: Combatant, save: Degree): void {
  const more = { source: caster, name: spec.name };
  if (save === Degree.Success) afflict(e, t, 'stunned', 1, 'minute', more);
  if (save > Degree.Failure) return;
  t.reaction = false;
  // Only the longest stasis allows more saves.
  afflict(e, t, 'stasis', 1, save === Degree.Failure ? 'start' : 3, { ...more, dc: save === Degree.Failure ? 0 : caster.spellDc });
}

/** At the end of a turn it could not take, a creature held for three rounds tries to slip free sooner. */
export function stasisTurnEnd(e: Encounter, unit: Combatant): void {
  const hold = effectOf(unit, 'stasis');
  if (!hold || hold.dc === 0) return;
  e.history.push(`${unit.name} · Stasis save (DC ${hold.dc})`);
  const save = resist(e, unit, 'will', hold.dc);
  if (save === Degree.Success) hold.turns--;
  if (save < Degree.Success || (save === Degree.Success && hold.turns > 0)) return;
  cure(unit, 'stasis');
  e.history.push(`${unit.name} · Free of stasis`);
}

const FOCUS = { focus: true, baseRank: 1 } as const;
/** An emanation that stays around its caster. It can be cast with nobody in it. */
const AURA = { ...none, focus: true, baseRank: 4, rangeFeet: 0, area: 'Emanation', defense: 'None', aim: 'self', aims: (_e: Encounter, a: Combatant) => [a.at] } as const;
/** Surround the caster with an aura, in place of an earlier one. */
const surround = (kind: Condition, value: (up: number) => number, memo?: (up: number) => Effect['memo']) => ({ e, caster, spec, up }: Cast) => {
  cure(caster, kind);
  afflict(e, caster, kind, value(up), 'minute', { source: caster, name: spec.name, memo: memo?.(up) });
};

/** Whether someone has a condition that Tireless Worker could suppress. */
const burdened = (u: Combatant, kind: Condition): boolean => !u.relieved(kind) && u.level(kind) > 0;
const NAMES: Partial<Record<Condition, string>> = { clumsy: 'Clumsy', enfeebled: 'Enfeebled', fatigued: 'Fatigued' };

export const DOMAIN_SPELLS: SpellSpec[] = [
  spell({ ...FOCUS, name: CRY, kind: 'Sonic', rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Fortitude', dice: 1, sides: 8, heightenDice: 1,
    text: '1d8 sonic per rank in a 15-foot cone, or d12s if you have already hurt a foe this turn. Basic Fortitude save. It also hurts allies.' }),
  spell({ ...AURA, name: 'Destructive Aura', areaFeet: RUIN_FEET, step: 2, effect: surround('ruin', up => 2 + 2 * up),
    text: 'For a minute, resistances of everyone within 15 feet, you and your allies included, are 2 lower.' }),
  spell({ ...FOCUS, ...single, name: RAY, kind: 'Fire', rangeFeet: 60, defense: 'SpellAttack', dice: 2, sides: 6, heightenDice: 2,
    rider: (c, t, degree) => { if (degree > Degree.CriticalFailure) scorch(c, t); }, after: c => { for (const t of c.targets) if (t.hp <= 0) scorch(c, t); },
    text: 'Spell attack for 2d6 fire per rank, within 60 feet. Unless you critically fail, the target’s space burns until its next turn ends: 1d6 fire per rank to anyone who ends a turn there.' }),
  spell({ ...FOCUS, ...single, ...none, name: RUSH, actions: 1, rangeFeet: 500, defense: 'None', aim: 'space',
    spaces: (e, a) => [a.at, ...strideSquares(e, a, e.speedOf(a) + Math.max(0, 10 - a.level('speedBonus')), e.odd)],
    effect: ({ e, caster, at }) => {
      const more = { source: caster, name: RUSH };
      afflict(e, caster, 'speedBonus', 10, 'start', more);
      afflict(e, caster, 'athleticsStatus', 2, 'start', more);
      strideTo(e, caster, at);
    },
    text: 'Until your next turn you are 10 feet faster and have +2 status to Athletics, which helps you Trip, Shove, Grapple, Disarm and Reposition. Stride right away as part of the spell, or choose your own square to stay put.' }),
  spell({ ...FOCUS, ...none, name: FLASH, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Fortitude', rider: dazzle, byRank: rank => (rank >= 3 ? { rangeFeet: 30, areaFeet: 30 } : {}),
    text: 'A flash in a 15-foot cone, or 30 feet from rank 3. Fortitude save: dazzled for a round on a success; blinded for a round and dazzled for a minute on a failure, which an action can shorten; longer on a critical failure. Allies are caught too.' }),
  spell({ ...AURA, name: 'Vital Luminance', actions: 1, areaFeet: LIGHT_FEET, effect: surround('luminance', up => 4 + up, up => ({ left: 4 + up })),
    text: 'For a minute, shine in a 30-foot radius and store light: 4 now and 4 more each turn, or 5 at rank 5. Release it with an action to restore that many HP to someone in the light.' }),
  spell({ ...FOCUS, ...single, name: BOLT, kind: 'Physical', rangeFeet: 60, defense: 'SpellAttack', dice: 1, sides: 8, heightenDice: 1,
    rider: ({ e, caster, rank }, t, degree) => {
      if (degree >= Degree.Success) afflict(e, t, 'iceBolt', rank, 'theirs', { source: caster, name: BOLT, pulse: shatter, memo: { left: degree === Degree.CriticalSuccess ? 2 : 1, twice: degree === Degree.CriticalSuccess } });
    },
    text: 'Spell attack for 1d8 piercing per rank, within 60 feet. The icicle sticks, and shatters when the target’s next turn ends: 1d12 cold per rank to it and everyone beside it. It can be pulled out with an action, or two after a critical hit.' }),
  spell({ ...AURA, name: DUST, kind: 'Cold', areaFeet: DUST_FEET, step: 2, aim: 'foe', effect: surround('dust', up => 2 + up, () => ({ left: 1 })),
    text: 'For a minute, ice crystals whirl within 15 feet of you. Anyone else, allies included, who enters or ends a turn there takes 2d6 cold, once per turn. Basic Fortitude save. An action stills or stirs the crystals.' }),
  ...TIRING.map((kind, i) => spell({ ...single, ...none, focus: true, baseRank: 4, name: `${TIRELESS}: ${NAMES[kind]}`, rangeFeet: 30, defense: 'None', aim: 'ally', fits: (_e, _a, u) => u.hp > 0 && burdened(u, kind), sustain: () => {},
    effect: ({ e, caster, spec, targets: [t] }) => { afflict(e, t, 'tireless', i + 1, 'minute', { source: caster, name: spec.name }); },
    text: `Suppress the ${kind} condition on an ally within 30 feet while you Sustain the spell, up to a minute. Its duration waits meanwhile.` })),
  spell({ ...single, ...none, focus: true, baseRank: 4, name: 'Stasis', rangeFeet: 30, defense: 'Will', incapacitation: true, rider: stopTime,
    text: 'Will save. A success stuns the foe 1. On a failure time stops for it for a round, or three on a critical failure: it does nothing, and nothing can touch it. Foes above twice the spell’s rank do better.' }),
];

/** Once you have hurt a foe, the cry rolls d12s. */
const FIERCE = { ...DOMAIN_SPELLS.find(s => s.name === CRY)!, sides: 12 };

function spells(e: Encounter, a: Combatant): FreeSpell[] {
  if (a.name !== 'Cleric' && a.name !== 'Champion') return [];
  const fits = (s: SpellSpec) => {
    const [name, kind] = s.name.split(': ');
    // Only the conditions someone has now, to keep the list short.
    return knows(a, name) && (!kind || e.order.some(u => !u.hostile && burdened(u, TIRING.find(k => NAMES[k] === kind)!)));
  };
  return DOMAIN_SPELLS.filter(fits).map(s => ({ spec: atCost(s.name === CRY && e.domains.fierce ? FIERCE : s, s.actions, e.rank), rank: e.rank, focus: true }));
}

// --- Spells cast as reactions -------------------------------------------------------------------

/** Heroes who could answer something at a square with a reaction spell. */
const ready = (e: Encounter, name: string, at: Square, feet: number): Combatant[] =>
  e.order.filter(u => !u.hostile && u.hp > 0 && u.reaction && knows(u, name) && !petrified(e, u) && (focusPool(e, u)?.focus ?? 0) > (e.domains.paying === u.id ? 1 : 0) && around(e, u, at, feet));

function spend(e: Encounter, c: Combatant, name: string): void {
  c.reaction = false;
  focusPool(e, c)!.focus--;
  e.history.push(`${c.name} · ${name}`);
  clericShieldOfFaith(e, c);
}

/** Practice Makes Perfect: a status bonus to a skill check that failed. `results` gives the outcomes with a bonus, one for each foe the check is against. */
export function practice(e: Encounter, a: Combatant, skill: Skill, results: (bonus: number) => Degree[]): number {
  const before = a.hostile ? [] : results(0);
  if (!before.some(degree => degree < Degree.Success)) return 0;
  const bonus = (a.ranks[skill] ?? 0) >= MASTER ? 3 : 2;
  for (const c of ready(e, PRACTICE, a.at, 30)) {
    if (!a.ranks[skill] && !c.ranks[skill]) continue;
    if (!reacts(e, c, PRACTICE, `${a.name} fails a check with ${skill}. Adds ${bonus} to it, for a Focus Point.`, results(bonus).some((degree, i) => degree !== before[i]))) continue;
    spend(e, c, PRACTICE);
    return bonus;
  }
  return 0;
}

/** Flame Barrier: resistance to fire damage that a hero is about to take. It covers every part of one effect. */
export function flameBarrier(e: Encounter, unit: Combatant, amount: number): number {
  const s = e.domains, step = e.commands.length;
  if (unit.hostile || amount <= 0 || petrified(e, unit)) return 0;
  if (s.barrier?.step === step && s.barrier.target === unit.id) return s.barrier.resist;
  const resistance = 15 + 5 * Math.trunc((e.rank - 4) / 2);
  for (const c of ready(e, BARRIER, unit.at, 60)) {
    s.barrier = { step, target: unit.id, resist: 0 };
    if (!reacts(e, c, BARRIER, `${amount} fire damage to ${c === unit ? 'you' : unit.name}. Resists ${resistance}, for a Focus Point.`)) continue;
    spend(e, c, BARRIER);
    s.barrier.resist = resistance;
    return resistance;
  }
  return 0;
}

/** Enduring Might: resistance to all the damage of an attack or effect. It covers every part of it, and does not add to a champion's protection. */
function endure(e: Encounter, unit: Combatant, amount: number): number {
  const s = e.domains, step = e.commands.length, { hurt } = e.champion;
  if (unit.hostile || unit.hp <= 0) return amount;
  if (s.endured?.step !== step || s.endured.target !== unit.id) {
    if (!ready(e, MIGHT, unit.at, 0).includes(unit)) return amount;
    const resistance = Math.max(0, 8 + unit.str + 2 * (e.rank - 4));
    s.endured = { step, target: unit.id, resist: 0 };
    if (!reacts(e, unit, MIGHT, `${amount} damage to you. Resists ${resistance} damage of every type, for a Focus Point.`)) return amount;
    spend(e, unit, MIGHT);
    s.endured.resist = resistance;
  }
  const already = hurt?.step === step && hurt.target === unit.id ? hurt.resist : 0;
  const resisted = Math.min(amount, Math.max(0, s.endured.resist - already - resistanceLoss(e, unit)));
  if (resisted > 0) e.history.push(`${unit.name} · Resists ${resisted}`);
  return amount - resisted;
}

/** Delay Consequence: put off everything a hit does until the start of the caster's next turn. */
export function delayed(e: Encounter, a: Combatant, t: Combatant, blow: Pick<HeldBlow, 'profile' | 'ranged' | 'crit' | 'offGuard' | 'weakened'>): boolean {
  if (t.hostile || t.hp <= 0) return false;
  const { profile, crit } = blow, worst = ((profile?.dice ?? a.dice) * (profile?.sides ?? a.sides) + (profile?.bonus ?? a.bonus)) * (crit ? 2 : 1);
  for (const c of ready(e, DELAY, t.at, 30)) {
    const text = `${a.name} ${crit ? 'critically hits' : 'hits'} ${c === t ? 'you' : t.name}. The damage and everything else the hit does wait until your next turn starts, for a Focus Point.`;
    if (!reacts(e, c, DELAY, text, worst >= t.hp + t.tempHp)) continue;
    spend(e, c, DELAY);
    afflict(e, t, 'delayed', 1, 'start', { source: c, name: DELAY });
    e.domains.held.push({ by: a.id, target: t.id, source: c.id, ...blow });
    e.history.push(`${t.name} · Hit delayed`);
    return true;
  }
  return false;
}

/** Let the hits land whose delay is over. */
function landHeld(e: Encounter): void {
  for (const blow of [...e.domains.held]) {
    const find = (id: number) => e.order.find(u => u.id === id)!, t = find(blow.target), a = find(blow.by);
    if (t.effects.some(x => x.kind === 'delayed' && x.source === blow.source)) continue;
    e.domains.held = e.domains.held.filter(x => x !== blow);
    if (t.dead || e.result) continue;
    e.history.push(`${t.name} · The delayed hit lands`);
    landBlow(e, a, t, blow);
    if (blow.profile) afterMonsterStrike(e, a, t, blow.profile, blow.crit ? Degree.CriticalSuccess : Degree.Success);
  }
}

// --- Auras and lasting effects ------------------------------------------------------------------

/** How much Destructive Aura lowers a creature's resistances. Auras do not add up. */
export const resistanceLoss = (e: Encounter, unit: Combatant): number =>
  e.order.reduce((most, c) => (c.level('ruin') > most && !c.dead && around(e, c, unit.at, RUIN_FEET) ? c.level('ruin') : most), 0);

/** The squares of every domain aura, for the board. */
export const domainAuras = (e: Encounter): Square[] => e.order.flatMap(c => {
  const feet = Math.max(c.level('ruin') > 0 ? RUIN_FEET : 0, c.level('luminance') > 0 ? LIGHT_FEET : 0, whirling(c) ? DUST_FEET : 0);
  return feet > 0 && !c.dead ? e.board.cells().filter(at => around(e, c, at, feet)) : [];
});

/** Diamond Dust that has not been stilled. */
const whirling = (c: Combatant): Effect | undefined => c.effects.find(x => x.kind === 'dust' && x.memo?.left === 1);

/** Run every Diamond Dust that `inDust` says has caught a creature. */
function freeze(e: Encounter, unit: Combatant, inDust: (c: Combatant) => boolean): void {
  for (const c of e.order.filter(u => u !== unit && !u.dead && whirling(u))) {
    const turn = `${e.round}:${e.active.id}`;
    if (unit.hp <= 0 || e.domains.dusted.get(unit.id) === turn || !inDust(c)) continue;
    e.domains.dusted.set(unit.id, turn);
    inside(e, unit, DUST);
    const amount = e.roll(6, whirling(c)!.value), save = resist(e, unit, 'fort', c.spellDc);
    damage(e, unit, adjust(e, unit, 'Cold', basicSave(amount, save)), false, save === Degree.CriticalFailure);
  }
}

/** A creature that deals with a domain spell stuck to it or its eyes. Returns true if it took an action. */
export function shakeOff(e: Encounter): boolean {
  const a = e.active, eyes = a.effects.find(rubbable), bolt = effectOf(a, 'iceBolt');
  // The bolt can wait for the last action, which is worth the least. Animals leave it in.
  const pull = bolt && !isAnimal(a.monster!.speciesName) && e.actions === bolt.memo!.left;
  if (e.actions < 1 || (!eyes && !pull)) return false;
  e.actions--;
  if (eyes) {
    a.effects = a.effects.filter(x => x !== eyes);
    e.history.push(`${a.name} · Rubs its eyes`);
  } else {
    if (--bolt!.memo!.left! <= 0) a.effects = a.effects.filter(x => x !== bolt);
    e.history.push(`${a.name} · ${a.effects.includes(bolt!) ? 'Works' : 'Pulls'} the icicle loose`);
  }
  beforeEnemy(e, a, 'handle');
  return true;
}
const rubbable = (x: Effect): boolean => x.kind === 'blinded' && x.name === FLASH && x.memo?.left === 1;

const hurtInLight = (e: Encounter, a: Combatant): Square[] => e.order.filter(u => !u.hostile && !u.dead && !petrified(e, u) && u.hp < u.maxHp && around(e, a, u.at, LIGHT_FEET)).map(u => u.at);

export const domains: ClassRules = {
  spells,
  *options(e, a) {
    if (a.level('luminance') > 0) yield { name: RELEASE, cost: 1, targets: hurtInLight(e, a) };
    if (a.level('dust') > 0) yield { name: whirling(a) ? STILL : STIR, cost: 1, targets: [a.at] };
    if (a.effects.some(rubbable)) yield { name: CLEAR, cost: 1, targets: [a.at] };
  },
  act(e, name, at) {
    const a = e.active;
    switch (name) {
      case RELEASE: {
        const light = a.level('luminance'), t = e.order.find(u => u.at === at && !u.hostile)!;
        cure(a, 'luminance');
        e.history.push(`${a.name} · ${RELEASE} → ${t.name}`);
        mend(e, t, light);
        return true;
      }
      case STILL: case STIR:
        effectOf(a, 'dust')!.memo!.left = name === STIR ? 1 : 0;
        e.history.push(`${a.name} · ${name}`);
        return true;
      case CLEAR:
        e.history.push(`${a.name} · ${CLEAR}`);
        if (!provoke(e, a, true)) a.effects = a.effects.filter(x => !rubbable(x));
        return true;
      default: return false;
    }
  },
  turnStart: (e, unit) => {
    e.domains.fierce = false;
    const light = effectOf(unit, 'luminance');
    if (light) light.value += light.memo!.left!;
    landHeld(e);
  },
  turnEnd: (e, unit) => {
    e.domains.fierce = false;
    freeze(e, unit, c => around(e, c, unit.at, DUST_FEET));
    // The ground burns until the turn of the creature that Fire Ray was aimed at ends, wherever it went.
    e.zones = e.zones.filter(z => z.name !== RAY || z.owner !== unit.id);
  },
  moved: (e, unit, from) => freeze(e, unit, c => {
    if (around(e, c, from, DUST_FEET)) return false;
    return around(e, c, unit.at, DUST_FEET) || crossed(e, unit, { squares: e.board.cells().filter(at => around(e, c, at, DUST_FEET)), crossing: true }, from).length > 0;
  }),
  mitigate: endure,
  harmed: (e, target) => { if (target.hostile && !e.active.hostile) e.domains.fierce = true; },
};
