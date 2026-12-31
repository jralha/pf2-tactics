import { basicSave, Degree } from './checks';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import { canParalyze, isAnimal, type DamageKind } from './defenses';
import { afflict, type Condition, frighten, grantTempHp, ignite, layZone, mend, type Span } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { settleSave } from './saves';
import { type Cast, spell, type SpellSpec, type Tradition } from './spec';
import { pushAway } from './spells';

const A: Tradition[] = ['arcane'], D: Tradition[] = ['divine'], P: Tradition[] = ['primal'];
const AP: Tradition[] = ['arcane', 'primal'], AD: Tradition[] = ['arcane', 'divine'], DP: Tradition[] = ['divine', 'primal'];
const ADP: Tradition[] = ['arcane', 'divine', 'primal'];

/** Spells the first five classes prepare, checked against Archives of Nethys (Player Core, Player Core 2, Secrets of Magic). */
export const SPELLS = {
  ForceBarrage: spell({ name: 'Force Barrage', traditions: A, kind: 'Force', baseRank: 1, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'AutoHit', dice: 1, sides: 4, variableActions: true }),
  BreatheFire: spell({ name: 'Breathe Fire', traditions: AP, kind: 'Fire', baseRank: 1, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 2 }),
  Thunderstrike: spell({ name: 'Thunderstrike', traditions: AP, kind: 'Electricity', extraKind: 'Sonic', baseRank: 1, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'Reflex', dice: 1, sides: 12, heightenDice: 1, extraDice: 1, extraSides: 4, extraHeightenDice: 1 }),
  HydraulicPush: spell({ name: 'Hydraulic Push', traditions: AP, kind: 'Physical', traits: ['water'], baseRank: 1, rangeFeet: 60, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 3, sides: 6, heightenDice: 2, knockback: true }),
  NoiseBlast: spell({ name: 'Noise Blast', traditions: AD, kind: 'Sonic', baseRank: 2, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'Fortitude', dice: 2, sides: 10, heightenDice: 1 }),
  BlazingBolt: spell({ name: 'Blazing Bolt', traditions: AP, kind: 'Fire', baseRank: 2, rangeFeet: 60, area: 'TwoTargets', areaFeet: 0, defense: 'SpellAttack', dice: 4, sides: 6, heightenDice: 2 }),
  VomitSwarm: spell({ name: 'Vomit Swarm', traditions: AP, baseRank: 2, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 2, sides: 8, heightenDice: 1 }),
  Fireball: spell({ name: 'Fireball', traditions: AP, kind: 'Fire', baseRank: 3, rangeFeet: 500, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 6, heightenDice: 2 }),
  LightningBolt: spell({ name: 'Lightning Bolt', traditions: AP, kind: 'Electricity', baseRank: 3, rangeFeet: 120, area: 'Line', areaFeet: 120, defense: 'Reflex', dice: 4, sides: 12, heightenDice: 1 }),
  VisionOfDeath: spell({ name: 'Vision of Death', traditions: AD, kind: 'Mental', baseRank: 4, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'Will', dice: 8, sides: 6, heightenDice: 2, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 4 }),
  ChromaticRay: spell({ name: 'Chromatic Ray', traditions: A, baseRank: 4, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 0, sides: 0, chromaticRay: true }),
  WeaponStorm: spell({ name: 'Weapon Storm', traditions: AP, kind: 'Physical', baseRank: 4, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 4, sides: 8, heightenDice: 1, useWeaponDie: true }),
  ConeOfCold: spell({ name: 'Cone of Cold', traditions: AP, kind: 'Cold', baseRank: 5, rangeFeet: 60, area: 'Cone', areaFeet: 60, defense: 'Reflex', dice: 12, sides: 6, heightenDice: 2 }),
  ImpalingSpike: spell({ name: 'Impaling Spike', traditions: AP, kind: 'Physical', baseRank: 5, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Reflex', dice: 8, sides: 6, heightenDice: 2, exposeOnCritFail: true }),
  ConcordantChoir: spell({ name: 'Concordant Choir', traditions: D, kind: 'Sonic', baseRank: 1, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 2 }),
  Fear: spell({ name: 'Fear', traditions: ADP, baseRank: 1, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Will', dice: 0, sides: 0, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 3 }),
  Harm: spell({ name: 'Harm', traditions: D, kind: 'Void', baseRank: 1, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 1, sides: 8, heightenDice: 1 }),
  InnerRadianceTorrent: spell({ name: 'Inner Radiance Torrent', traditions: D, kind: 'Force', baseRank: 2, rangeFeet: 60, area: 'Line', areaFeet: 60, defense: 'Reflex', dice: 4, sides: 4, heightenDice: 4 }),
  SuddenBlight: spell({ name: 'Sudden Blight', traditions: DP, kind: 'Void', baseRank: 2, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Fortitude', dice: 2, sides: 10, heightenDice: 1 }),
  HolyLight: spell({ name: 'Holy Light', traditions: DP, kind: 'Fire', baseRank: 3, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 5, sides: 6, heightenDice: 2 }),
  CrisisOfFaith: spell({ name: 'Crisis of Faith', traditions: D, kind: 'Mental', baseRank: 3, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Will', dice: 6, sides: 6, heightenDice: 2 }),
  AgonizingDespair: spell({ name: 'Agonizing Despair', traditions: AD, kind: 'Mental', baseRank: 3, rangeFeet: 60, area: 'Single', areaFeet: 0, defense: 'Will', dice: 4, sides: 6, heightenDice: 2, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 3 }),
  DivineWrath: spell({ name: 'Divine Wrath', traditions: D, kind: 'Spirit', selective: true, baseRank: 4, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Fortitude', dice: 4, sides: 10, heightenDice: 1, basicSaveDoubleCrit: false }),
  PainfulVibrations: spell({ name: 'Painful Vibrations', traditions: D, kind: 'Sonic', baseRank: 4, rangeFeet: 100, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 8, sides: 6, heightenDice: 2 }),
  DivineImmolation: spell({ name: 'Divine Immolation', traditions: D, kind: 'Spirit', selective: true, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 6, heightenDice: 1, persistentFireDice: 2, persistentFireHeightenDice: 1 }),
  ShadowBlast: spell({ name: 'Shadow Blast', traditions: AD, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 15, defense: 'ReflexOrWill', dice: 6, sides: 8, heightenDice: 1 }),
  RipTheSpirit: spell({ name: 'Rip the Spirit', traditions: D, kind: 'Spirit', baseRank: 5, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 10, sides: 6, heightenDice: 2 }),
};

// --- Helpers for riders -------------------------------------------------------------------------

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;
/** Give the victim a condition by save result: [critical failure, failure, success] as value and span. */
const byDegree = (kind: Condition, table: [number, Span][], name: string) => (c: Cast, victim: Combatant, save: Degree) => {
  const entry = table[save];
  if (entry) afflict(c.e, victim, kind, entry[0], entry[1], { source: c.caster, name });
};
const shove = (failure: number, critical: number) => ({ e, caster }: Cast, victim: Combatant, save: Degree) => {
  if (save <= Failure) pushAway(e, caster.at, victim, save === CriticalFailure ? critical : failure);
};
const burn = (e: Encounter, victim: Combatant, kind: DamageKind, dice: number, sides: number, flat = 0) => ignite(e, victim, { kind, dice, sides, flat });
/** Put a bonus on every target of a harmless spell. */
const grant = (kind: Condition, value: number | ((c: Cast) => number), span: Span, name: string) => (c: Cast) => {
  for (const t of c.targets) afflict(c.e, t, kind, typeof value === 'number' ? value : value(c), span, { source: c.caster, name });
};
const lacks = (kind: Condition) => (_e: Encounter, _a: Combatant, t: Combatant) => t.level(kind) === 0;
const allies = (e: Encounter) => e.order.filter(u => !u.hostile && u.hp > 0);
/** Every open square within a burst that the spell can reach. */
const burst = (e: Encounter, at: Square, feet: number): Square[] => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));
/** The four squares of a patch, from its near corner. */
export const patch = (e: Encounter, at: Square): Square[] => e.board.cells().filter(c => c.x >= at.x && c.x <= at.x + 1 && c.y >= at.y && c.y <= at.y + 1);
function topple(e: Encounter, t: Combatant): void {
  if (t.hp <= 0 || t.prone) return;
  t.prone = true;
  e.history.push(`${t.name} · Prone`);
}
/** Drained costs Hit Points equal to the creature's level for each step. */
export function drain(e: Encounter, victim: Combatant, value: number, caster: Combatant, name: string): void {
  const before = victim.level('drained');
  if (value <= before) return;
  afflict(e, victim, 'drained', value, 'battle', { source: caster, name });
  damage(e, victim, Math.max(1, victim.monster?.level ?? e.level) * (value - before), false, false);
}
/** A saving throw against an area that is already on the board. */
function resist(e: Encounter, unit: Combatant, which: 'fort' | 'reflex' | 'will', dc: number): Degree {
  return settleSave(e, unit, which, e.check(e.roll(20), unit.save(which), dc));
}
/** Name the creature a lasting area is about to affect. */
const inside = (e: Encounter, unit: Combatant, name: string) => e.history.push(`${name} · ${unit.name}`);

const single = { area: 'Single', areaFeet: 0 } as const;
const none = { dice: 0, sides: 0 } as const;
/** A harmless spell on one willing creature within reach, or yourself. */
const boon = { ...single, ...none, defense: 'None', aim: 'ally', rangeFeet: 5 } as const;
const self = { ...boon, aim: 'self', rangeFeet: 0 } as const;
const cantrip = { cantrip: true, baseRank: 1 } as const;

// --- Cantrips -----------------------------------------------------------------------------------

const CANTRIPS: SpellSpec[] = [
  spell({ ...cantrip, name: 'Electric Arc', traditions: AP, kind: 'Electricity', rangeFeet: 30, area: 'TwoTargets', areaFeet: 0, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 1,
    text: '2d4 electricity to one or two foes, plus 1d4 per rank. Basic Reflex save.' }),
  spell({ ...cantrip, ...single, name: 'Frostbite', traditions: AP, kind: 'Cold', rangeFeet: 60, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 1,
    text: '2d4 cold, plus 1d4 per rank. Basic Fortitude save.' }),
  spell({ ...cantrip, ...single, name: 'Ignition', traditions: AP, kind: 'Fire', rangeFeet: 30, defense: 'SpellAttack', dice: 2, sides: 4, heightenDice: 1,
    text: 'Spell attack for 2d4 fire, plus 1d4 per rank. A critical hit also burns for 1d4 persistent fire per rank.',
    rider: ({ e, rank }, t, degree) => { if (degree === CriticalSuccess) burn(e, t, 'Fire', rank, 4); } }),
  spell({ ...cantrip, name: 'Caustic Blast', traditions: AP, kind: 'Acid', step: 2, rangeFeet: 30, area: 'Burst', areaFeet: 5, defense: 'Reflex', dice: 1, sides: 8, heightenDice: 1,
    text: '1d8 acid in a 5-foot burst, plus 1d8 every two ranks. Basic Reflex save; a critical failure adds persistent acid.',
    rider: ({ e, up }, t, save) => { if (save === CriticalFailure) burn(e, t, 'Acid', 0, 0, 1 + up); } }),
  spell({ ...cantrip, ...single, name: 'Gouging Claw', traditions: AP, kind: 'Physical', rangeFeet: 5, defense: 'SpellAttack', dice: 2, sides: 6, heightenDice: 1,
    text: 'Melee spell attack for 2d6 physical and 2 persistent bleed, plus 1d6 and 1 bleed per rank.',
    rider: ({ e, up }, t, degree) => { if (degree >= Success) burn(e, t, 'Bleed', 0, 0, (2 + up) * (degree === CriticalSuccess ? 2 : 1)); } }),
  spell({ ...cantrip, ...single, ...none, name: 'Tangle Vine', traditions: AP, traits: ['plant'], rangeFeet: 30, defense: 'SpellAttack', fits: lacks('immobilized'),
    text: 'Spell attack. A hit slows the foe by 10 feet for a round and a critical hit immobilizes it. It lasts 2 rounds from rank 2 and a minute from rank 4.',
    rider: ({ e, caster, rank }, t, degree) => {
      if (degree < Success) return;
      const more = { source: caster, name: 'Tangle Vine', dc: caster.spellDc }, span: Span = rank >= 4 ? 'minute' : rank >= 2 ? 2 : 1;
      afflict(e, t, 'speedPenalty', 10, span, more);
      if (degree === CriticalSuccess) afflict(e, t, 'immobilized', 1, span, more);
    } }),
  spell({ ...cantrip, name: 'Gale Blast', traditions: AP, kind: 'Physical', traits: ['air'], rangeFeet: 0, area: 'Emanation', areaFeet: 5, defense: 'Fortitude', dice: 1, sides: 6, heightenDice: 1,
    text: '1d6 bludgeoning per rank to every creature beside you. Fortitude save; a failure also pushes it 5 feet, or 10 on a critical failure.', rider: shove(1, 2) }),
  spell({ ...cantrip, name: 'Haunting Hymn', traditions: D, kind: 'Sonic', step: 2, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Fortitude', dice: 1, sides: 8, heightenDice: 1,
    text: '1d8 sonic in a 15-foot cone, plus 1d8 every two ranks. Basic Fortitude save.' }),
  spell({ ...cantrip, ...single, name: 'Live Wire', traditions: AP, kind: 'Physical', extraKind: 'Electricity', step: 2, rangeFeet: 30, defense: 'SpellAttack', dice: 1, sides: 4, heightenDice: 1, extraDice: 1, extraSides: 4, extraHeightenDice: 1,
    text: 'Spell attack for 1d4 slashing and 1d4 electricity, plus 1d4 each every two ranks. A miss still deals the electricity, unless it is a critical miss.',
    rider: ({ e, up }, t, degree) => {
      if (degree === CriticalSuccess) burn(e, t, 'Electricity', 1 + up, 4);
      else if (degree === Failure) damage(e, t, adjust(e, t, 'Electricity', e.roll(4, 1 + up)), false, false);
    } }),
  spell({ ...cantrip, ...single, name: 'Puff of Poison', traditions: AP, kind: 'Poison', step: 2, rangeFeet: 10, defense: 'Fortitude', dice: 1, sides: 4, heightenDice: 1,
    text: '1d4 poison and 1d4 persistent poison, plus 1d4 each every two ranks. Fortitude save; a success halves the damage and stops the rest.',
    rider: ({ e, up }, t, save) => { if (save <= Failure) burn(e, t, 'Poison', (1 + up) * (save === CriticalFailure ? 2 : 1), 4); } }),
  spell({ ...cantrip, name: 'Spout', traditions: AP, kind: 'Physical', traits: ['water'], ...single, rangeFeet: 30, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 1,
    text: '2d4 bludgeoning to one square, plus 1d4 per rank. Basic Reflex save; a critical failure leaves the foe off-guard until the end of your next turn.',
    rider: ({ e, caster }, t, save) => { if (save === CriticalFailure) afflict(e, t, 'offGuard', 1, 'end', { source: caster, name: 'Spout' }); } }),
  spell({ ...cantrip, name: 'Scatter Scree', traditions: AP, kind: 'Physical', ...single, rangeFeet: 30, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 1,
    text: '2d4 bludgeoning, plus 1d4 per rank, with a basic Reflex save. The square and one beside it become difficult terrain for a minute.',
    after: ({ e, caster, at }) => {
      const beside = e.board.cells().filter(c => c.feet(at) === 5 && (c.x === at.x || c.y === at.y)).sort((p, q) => p.feet(caster.at) - q.feet(caster.at))[0];
      layZone(e, { name: 'Scatter Scree', squares: beside ? [at, beside] : [at], owner: caster.id, turns: 10, rough: 5 });
    } }),
  spell({ ...cantrip, ...single, name: 'Needle Darts', traditions: ADP, kind: 'Physical', rangeFeet: 60, defense: 'SpellAttack', dice: 3, sides: 4, heightenDice: 1,
    text: 'Spell attack for 3d4 piercing, plus 1d4 per rank. A critical hit also bleeds for 1 per rank.',
    rider: ({ e, rank }, t, degree) => { if (degree === CriticalSuccess) burn(e, t, 'Bleed', 0, 0, rank); } }),
  spell({ ...cantrip, name: 'Slashing Gust', traditions: AP, kind: 'Physical', traits: ['air'], rangeFeet: 60, area: 'TwoTargets', areaFeet: 0, defense: 'SpellAttack', dice: 2, sides: 4, heightenDice: 1,
    text: 'Spell attack against one or two foes for 2d4 slashing, plus 1d4 per rank. A critical hit also bleeds for 1d4 per rank.',
    rider: ({ e, rank }, t, degree) => { if (degree === CriticalSuccess) burn(e, t, 'Bleed', rank, 4); } }),
  spell({ ...cantrip, ...boon, name: 'Guidance', traditions: DP, traits: ['verbal'], rangeFeet: 30, actions: 1, fits: (e, _a, t) => !e.immune.has(`Guidance ${t.id}`),
    text: '+1 status bonus to one ally’s next attack roll before your next turn. Each ally can have it once per battle.',
    effect: c => {
      grant('guided', 1, 'start', 'Guidance')(c);
      for (const t of c.targets) { c.e.immune.add(`Guidance ${t.id}`); c.e.history.push(`${t.name} · Guidance +1`); }
    } }),
  spell({ ...cantrip, ...boon, name: 'Forbidding Ward', traditions: D, rangeFeet: 30, fits: lacks('warded'), sustain: () => {},
    text: 'Ward an ally against the nearest foe: +1 status bonus to AC against it while you Sustain the spell.',
    effect: ({ e, targets }) => {
      for (const t of targets) {
        const foe = e.order.filter(u => u.hostile && u.hp > 0).sort((x, y) => x.at.feet(t.at) - y.at.feet(t.at))[0];
        if (!foe) continue;
        afflict(e, t, 'warded', 1, 'battle', { source: foe, name: 'Forbidding Ward' });
        e.history.push(`${t.name} · Warded against ${foe.name}`);
      }
    } }),
];

// --- Rank 1 -------------------------------------------------------------------------------------

const RANK_1: SpellSpec[] = [
  spell({ name: 'Heal', traditions: DP, traits: ['healing'], baseRank: 1, ...boon, variableActions: true,
    byCost: { 1: { rangeFeet: 5 }, 2: { rangeFeet: 30 }, 3: { rangeFeet: 0, area: 'Emanation', areaFeet: 30 } },
    fits: (_e, _a, t) => t.hp < t.maxHp && t.dying < 4,
    text: 'Restore 1d8 HP per rank. One action touches, two reach 30 feet and add 8 per rank, and three heal every ally within 30 feet.',
    effect: ({ e, caster, rank, cost, targets }) => {
      const amount = e.roll(caster.has('Healing Hands') ? 10 : 8, rank) + (cost === 2 ? 8 * rank : 0);
      for (const t of targets) if (t.hp < t.maxHp) mend(e, t, amount);
    } }),
  spell({ name: 'Bane', traditions: D, baseRank: 1, rangeFeet: 0, area: 'Emanation', areaFeet: 10, ...none, defense: 'Will', selective: true,
    text: 'Foes within 10 feet take a −1 status penalty to attack rolls for a minute. Will save negates.',
    rider: byDegree('attackPenalty', [[1, 'minute'], [1, 'minute']], 'Bane') }),
  spell({ name: 'Bless', traditions: D, baseRank: 1, ...self, area: 'Emanation', areaFeet: 15, fits: lacks('attackStatus'),
    text: 'You and allies within 15 feet gain a +1 status bonus to attack rolls for a minute.',
    effect: c => { grant('attackStatus', 1, 'minute', 'Bless')(c); c.e.history.push(`Bless · ${c.targets.length} allies`); } }),
  spell({ name: 'Command', traditions: AD, traits: ['mental'], baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: lacks('commanded'),
    text: 'On a failed Will save the foe loses its first action and drops prone. On a critical failure it loses the whole turn.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      if (save === CriticalFailure) afflict(e, t, 'stunned', 3, 'minute', { source: caster, name: 'Command' });
      else afflict(e, t, 'commanded', 1, 'theirs', { source: caster, name: 'Command' });
    } }),
  spell({ name: 'Dizzying Colors', traditions: A, baseRank: 1, incapacitation: true, rangeFeet: 15, area: 'Cone', areaFeet: 15, ...none, defense: 'Will',
    text: 'Will save in a 15-foot cone. A success dazzles for a round; a failure stuns 1, blinds for a round and dazzles for a minute. Incapacitation.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Dizzying Colors' };
      if (save === Success) { afflict(e, t, 'dazzled', 1, 1, more); return; }
      afflict(e, t, 'stunned', save === Failure ? 1 : 3, 'minute', more);
      afflict(e, t, 'blinded', 1, save === Failure ? 1 : 'minute', more);
      afflict(e, t, 'dazzled', 1, 'minute', more);
    } }),
  spell({ name: 'Enfeeble', traditions: AD, baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Fortitude',
    text: 'Fortitude save. Success: enfeebled 1 for a round. Failure: enfeebled 2 for a minute. Critical failure: enfeebled 3.',
    rider: byDegree('enfeebled', [[3, 'minute'], [2, 'minute'], [1, 'start']], 'Enfeeble') }),
  spell({ name: 'Fleet Step', traditions: AP, baseRank: 1, ...self, fits: lacks('speedBonus'), text: 'Your Speed rises by 30 feet for a minute.', effect: grant('speedBonus', 30, 'minute', 'Fleet Step') }),
  spell({ name: 'Tailwind', traditions: AP, traits: ['air'], baseRank: 1, ...self, fits: lacks('speedBonus'), text: 'Your Speed rises by 10 feet for the whole battle.', effect: grant('speedBonus', 10, 'battle', 'Tailwind') }),
  spell({ name: 'Grease', traditions: AP, baseRank: 1, rangeFeet: 30, area: 'Patch', areaFeet: 10, ...none, defense: 'Reflex',
    text: 'Grease four squares for a minute. Creatures on them, or that Stride onto them later, fall prone unless they succeed at a Reflex save.',
    rider: ({ e }, t, save) => { if (save <= Failure) topple(e, t); },
    after: ({ e, caster, at }) => layZone(e, { name: 'Grease', squares: patch(e, at), owner: caster.id, turns: 10, dc: caster.spellDc, when: 'enter',
      hazard: (battle, unit, zone) => { inside(battle, unit, 'Grease'); if (resist(battle, unit, 'reflex', zone.dc) <= Failure) topple(battle, unit); } }) }),
  spell({ name: 'Grim Tendrils', traditions: A, kind: 'Void', baseRank: 1, rangeFeet: 30, area: 'Line', areaFeet: 30, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 2,
    text: '2d4 void per rank in a 30-foot line and 1 persistent bleed per rank. Basic Fortitude save; a success also stops the bleeding.',
    rider: ({ e, rank }, t, save) => { if (save <= Failure) burn(e, t, 'Bleed', 0, 0, rank * (save === CriticalFailure ? 2 : 1)); } }),
  spell({ name: 'Gust of Wind', traditions: AP, traits: ['air'], baseRank: 1, rangeFeet: 60, area: 'Line', areaFeet: 60, ...none, defense: 'Fortitude',
    text: 'A 60-foot line of wind. A failed Fortitude save knocks a creature prone. A critical failure also pushes it 30 feet and deals 2d6.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      if (save === CriticalFailure) { pushAway(e, caster.at, t, 6); damage(e, t, e.roll(6, 2), true, false); }
      topple(e, t);
    } }),
  spell({ name: 'Protection', traditions: D, baseRank: 1, ...boon, fits: lacks('acStatus'),
    text: 'An ally in reach gains a +1 status bonus to AC and saves for a minute. From rank 3 it also covers allies within 10 feet of them.',
    effect: c => {
      const { e, rank, at } = c;
      if (rank >= 3) c.targets = allies(e).filter(u => u.at.feet(at) <= 10);
      grant('acStatus', 1, 'minute', 'Protection')(c);
      grant('saveStatus', 1, 'minute', 'Protection')(c);
      for (const t of c.targets) e.history.push(`${t.name} · Protection +1`);
    } }),
  spell({ name: 'Pummeling Rubble', traditions: AP, kind: 'Physical', baseRank: 1, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 2,
    text: '2d4 bludgeoning per rank in a 15-foot cone. Reflex save; a failure also pushes 5 feet, or 10 on a critical failure.', rider: shove(1, 2) }),
  spell({ name: 'Chilling Spray', traditions: AP, kind: 'Cold', baseRank: 1, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 2,
    text: '2d4 cold per rank in a 15-foot cone. Reflex save; a failure also costs 5 feet of Speed for 2 rounds, or 10 on a critical failure.', rider: byDegree('speedPenalty', [[10, 2], [5, 2]], 'Chilling Spray') }),
  spell({ name: 'Runic Weapon', traditions: ADP, baseRank: 1, ...boon, fits: (e, _a, t) => e.level < 4 && t.weapon !== null && t.level('runic') === 0,
    text: 'An ally’s weapon becomes +1 striking for a minute: two damage dice, and +1 to hit if it had no potency rune. Useful before level 4.',
    effect: ({ e, caster, targets }) => {
      for (const t of targets) {
        afflict(e, t, 'runic', e.level < 2 ? 2 : 1, 'minute', { source: caster, name: 'Runic Weapon' });
        e.history.push(`${t.name} · Runic Weapon`);
      }
    } }),
  spell({ name: 'Spider Sting', traditions: AP, kind: 'Physical', baseRank: 1, rangeFeet: 5, ...single, defense: 'Fortitude', dice: 0, sides: 0,
    text: '1d4 piercing and spider venom. A failed Fortitude save poisons for 1d4 each round and enfeebles 1, or 2 on a critical failure.',
    rider: ({ e, caster }, t, save) => {
      damage(e, t, e.roll(4), true, false);
      if (t.hp <= 0 || save === CriticalSuccess) return;
      damage(e, t, adjust(e, t, 'Poison', e.roll(4)), false, false);
      if (save === Success || t.hp <= 0) return;
      burn(e, t, 'Poison', 1, 4);
      afflict(e, t, 'enfeebled', save === CriticalFailure ? 2 : 1, 4, { source: caster, name: 'Spider Sting' });
    } }),
  spell({ name: 'Sure Strike', traditions: A, traits: ['verbal'], baseRank: 1, ...self, actions: 1, fits: (e, _a, t) => !e.immune.has(`Sure Strike ${t.id}`),
    text: 'Roll your next attack this turn twice and keep the better die. It ignores concealment. Once per battle.',
    effect: c => { grant('sureStrike', 1, 'turn', 'Sure Strike')(c); c.e.immune.add(`Sure Strike ${c.caster.id}`); } }),
  spell({ name: 'Leaden Steps', traditions: AP, baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Fortitude', sustain: () => {},
    text: 'Fortitude save. The foe is clumsy 1, 10 feet slower and weak to electricity (2, plus 1 per rank above the first) while you Sustain the spell.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      const span: Span = save === Success ? 'end' : 'minute', more = { source: caster, name: 'Leaden Steps' };
      afflict(e, t, 'clumsy', 1, span, more);
      afflict(e, t, 'speedPenalty', 10, span, more);
      afflict(e, t, 'shockWeakness', (save === CriticalFailure ? 3 : 2) + up, span, more);
    } }),
  spell({ name: 'Mud Pit', traditions: AP, traits: ['water'], baseRank: 1, actions: 3, rangeFeet: 60, area: 'Burst', areaFeet: 15, ...none, defense: 'None',
    text: 'A 15-foot burst of ground becomes difficult terrain for a minute.',
    effect: ({ e, caster, at, spec }) => layZone(e, { name: 'Mud Pit', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5 }) }),
  spell({ name: 'Noxious Vapors', traditions: AP, kind: 'Poison', baseRank: 1, rangeFeet: 0, area: 'Emanation', areaFeet: 10, defense: 'Fortitude', dice: 1, sides: 6, heightenDice: 1,
    text: '1d6 poison per rank to every other creature within 10 feet, with a basic Fortitude save. The smoke conceals everyone in it for a round.',
    rider: ({ e, caster }, t, save) => { if (save === CriticalFailure) afflict(e, t, 'sickened', 1, 'minute', { source: caster, name: 'Noxious Vapors' }); },
    after: ({ e, caster, spec }) => layZone(e, { name: 'Noxious Vapors', squares: burst(e, caster.at, spec.areaFeet), owner: caster.id, turns: 1, hides: true }) }),
];

// --- Rank 2 -------------------------------------------------------------------------------------

const RANK_2: SpellSpec[] = [
  spell({ name: 'Acid Grip', traditions: AP, kind: 'Acid', step: 2, baseRank: 2, rangeFeet: 120, ...single, defense: 'Reflex', dice: 2, sides: 8, heightenDice: 2,
    text: '2d8 acid and 1d6 persistent acid, plus both again every two ranks. Reflex save; a failure drags the foe 10 feet towards your side, or 20 on a critical failure.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      drag(e, t, caster.at, save === Success ? 1 : save === Failure ? 2 : 4);
      if (save === Success) return;
      burn(e, t, 'Acid', 1 + up, 6);
      afflict(e, t, 'speedPenalty', 10, 3, { source: caster, name: 'Acid Grip' });
    } }),
  spell({ name: 'Blur', traditions: A, baseRank: 2, ...boon, fits: lacks('concealed'), text: 'An ally in reach is concealed for a minute: attacks against them need a DC 5 flat check.', effect: grant('concealed', 1, 'minute', 'Blur') }),
  spell({ name: 'Entangling Flora', traditions: AP, traits: ['plant'], baseRank: 2, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'A 20-foot burst becomes difficult terrain for a minute. Creatures that start their turn there must succeed at a Reflex save or lose 10 feet of Speed, and are immobilized on a critical failure.',
    effect: ({ e, caster, at, spec }) => layZone(e, { name: 'Entangling Flora', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5, dc: caster.spellDc, when: 'start', hazard: entangle }) }),
  spell({ name: 'False Vitality', traditions: A, baseRank: 2, ...self, fits: (_e, _a, t) => t.tempHp < 10, text: 'Gain 10 temporary HP, plus 3 per rank above 2nd.', effect: ({ e, caster, up }) => grantTempHp(e, caster, 10 + 3 * up) }),
  spell({ name: 'Laughing Fit', traditions: A, traits: ['mental'], baseRank: 2, rangeFeet: 30, ...single, ...none, defense: 'Will', sustain: () => {},
    text: 'Will save. A success costs the foe its reactions. A failure also slows it 1, and a critical failure leaves it prone and unable to act for a round. Lasts while you Sustain it.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Laughing Fit' };
      t.reaction = false;
      afflict(e, t, 'noReactions', 1, 'minute', more);
      if (save === Success) return;
      afflict(e, t, 'slowed', 1, 'minute', more);
      if (save !== CriticalFailure) return;
      t.prone = true;
      afflict(e, t, 'stunned', 3, 'minute', more);
    } }),
  spell({ name: 'Mist', traditions: AP, traits: ['water'], baseRank: 2, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'A 20-foot burst of fog for a minute. Attacks into it, out of it or within it need a DC 5 flat check.',
    effect: ({ e, caster, at, spec }) => layZone(e, { name: 'Mist', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, hides: true }) }),
  spell({ name: 'Oaken Resilience', traditions: AP, traits: ['plant'], step: 2, baseRank: 2, ...boon, fits: lacks('resistPhysical'),
    text: 'An ally in reach resists 2 physical damage for the battle but is weak to fire 3. Both grow every two ranks. The rules exclude slashing damage; this game does not track it separately.',
    effect: c => { grant('resistPhysical', 2 + 2 * c.up, 'battle', 'Oaken Resilience')(c); grant('fireWeakness', 3 + 3 * c.up, 'battle', 'Oaken Resilience')(c); for (const t of c.targets) c.e.history.push(`${t.name} · Oaken Resilience`); } }),
  spell({ name: 'Resist Energy', traditions: ADP, baseRank: 2, ...boon, fits: lacks('resistFire'),
    text: 'An ally in reach resists 5 fire damage, the energy most foes here use. From rank 4 it is 10, and a second ally beside them is covered too.',
    effect: c => {
      const { e, rank, at } = c;
      if (rank >= 4) c.targets = [...c.targets, ...allies(e).filter(u => u.at !== at && u.level('resistFire') === 0 && u.at.feet(c.caster.at) <= 5).slice(0, 1)];
      grant('resistFire', rank >= 4 ? 10 : 5, 'battle', 'Resist Energy')(c);
      for (const t of c.targets) e.history.push(`${t.name} · Resist Energy`);
    } }),
  spell({ name: 'Spiritual Armament', traditions: D, kind: 'Spirit', step: 2, baseRank: 2, rangeFeet: 120, ...single, defense: 'SpellAttack', dice: 2, sides: 8, heightenDice: 1, sustainAims: true, sustain: repeatAttack,
    text: 'Spell attack for 2d8, plus 1d8 every two ranks. Sustain the spell to attack any foe within 120 feet again.' }),
  spell({ name: 'Stupefy', traditions: A, traits: ['mental'], baseRank: 2, rangeFeet: 30, ...single, ...none, defense: 'Will',
    text: 'Will save. Success: stupefied 1 for a round. Failure: stupefied 2 for a minute. Critical failure: stupefied 3.', rider: byDegree('stupefied', [[3, 'minute'], [2, 'minute'], [1, 'start']], 'Stupefy') }),
  spell({ name: 'Invisibility', traditions: A, traits: [], baseRank: 2, ...boon, fits: lacks('invisible'),
    text: 'An ally in reach turns invisible until their first attack: foes are off-guard to them and need a DC 11 flat check to hit them. From rank 4 attacking does not end it, but it lasts a minute.',
    effect: c => grant('invisible', 1, 'minute', c.rank >= 4 ? 'Greater invisibility' : 'Invisibility')(c) }),
  spell({ name: 'Web', traditions: AP, baseRank: 2, actions: 3, rangeFeet: 30, area: 'Burst', areaFeet: 10, ...none, defense: 'None',
    text: 'A 10-foot burst of web for a minute. It is difficult terrain, and creatures that start their turn in it must succeed at a Reflex save or be slowed by 10 feet, or immobilized on a critical failure.',
    effect: ({ e, caster, at, spec }) => layZone(e, { name: 'Web', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5, dc: caster.spellDc, when: 'start', hazard: entangle }) }),
  spell({ name: 'Animated Assault', traditions: A, kind: 'Physical', step: 2, baseRank: 2, rangeFeet: 120, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 2, sides: 10, heightenDice: 2,
    text: '2d10 bludgeoning in a 10-foot burst, plus 2d10 every two ranks. Basic Reflex save. Sustain the spell to deal half as many dice there again.',
    sustain: c => strikeArea(c, 'Physical', 1 + c.up, 10, 'reflex') }),
];

// --- Rank 3 -------------------------------------------------------------------------------------

const RANK_3: SpellSpec[] = [
  spell({ name: 'Blindness', traditions: ADP, baseRank: 3, incapacitation: true, rangeFeet: 30, ...single, ...none, defense: 'Fortitude', fits: lacks('blinded'),
    text: 'Fortitude save. A success blinds the foe until its next turn, a failure for a minute and a critical failure for good. Incapacitation.', rider: byDegree('blinded', [[1, 'battle'], [1, 'minute'], [1, 1]], 'Blindness') }),
  spell({ name: 'Chilling Darkness', traditions: D, kind: 'Cold', baseRank: 3, rangeFeet: 120, ...single, defense: 'SpellAttack', dice: 5, sides: 6, heightenDice: 2, text: 'Spell attack for 5d6 cold, plus 2d6 per rank.' }),
  spell({ name: 'Crashing Wave', traditions: AP, kind: 'Physical', traits: ['water'], baseRank: 3, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 6, sides: 6, heightenDice: 2, text: '6d6 bludgeoning in a 30-foot cone, plus 2d6 per rank. Basic Reflex save.' }),
  spell({ name: 'Haste', traditions: AP, baseRank: 3, ...boon, rangeFeet: 30, fits: lacks('quickened'), text: 'An ally gains one extra action each turn for a minute, for a Strike or a Stride.',
    effect: c => { grant('quickened', 1, 'minute', 'Haste')(c); if (c.targets.includes(c.caster)) c.e.extraAction = true; } }),
  spell({ name: 'Heroism', traditions: D, baseRank: 3, ...boon, fits: lacks('attackStatus'), text: 'An ally in reach gains a +1 status bonus to attack rolls and saves for the battle.',
    effect: c => { grant('attackStatus', 1, 'battle', 'Heroism')(c); grant('saveStatus', 1, 'battle', 'Heroism')(c); for (const t of c.targets) c.e.history.push(`${t.name} · Heroism +1`); } }),
  spell({ name: 'Paralyze', traditions: A, traits: ['mental'], baseRank: 3, incapacitation: true, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: (_e, _a, t) => canParalyze(t.monster?.speciesName ?? '') && t.level('paralyzed') === 0,
    text: 'Will save. A success stuns the foe 1, a failure paralyzes it for a round and a critical failure for 4. Incapacitation.',
    rider: ({ e, caster }, t, save) => {
      const more = { source: caster, name: 'Paralyze' };
      if (save === Success) afflict(e, t, 'stunned', 1, 'minute', more);
      if (save <= Failure) { t.reaction = false; afflict(e, t, 'paralyzed', 1, save === Failure ? 'theirs' : 4, more); }
    } }),
  spell({ name: 'Slow', traditions: AP, baseRank: 3, rangeFeet: 30, ...single, ...none, defense: 'Fortitude',
    text: 'Fortitude save. A success slows the foe 1 for a round, a failure for a minute, and a critical failure slows it 2.', rider: byDegree('slowed', [[2, 'minute'], [1, 'minute'], [1, 'theirs']], 'Slow') }),
  spell({ name: 'Vampiric Feast', traditions: AD, kind: 'Void', baseRank: 3, rangeFeet: 5, ...single, defense: 'Fortitude', dice: 6, sides: 6, heightenDice: 2,
    text: '6d6 void by touch, plus 2d6 per rank. Basic Fortitude save. You gain half the damage as temporary HP.',
    after: ({ e, caster, dealt }) => grantTempHp(e, caster, Math.trunc(dealt / 2)) }),
];

// --- Rank 4 -------------------------------------------------------------------------------------

const RANK_4: SpellSpec[] = [
  spell({ name: 'Fly', traditions: ADP, baseRank: 4, ...boon, fits: lacks('flying'), text: 'An ally in reach flies for the battle: difficult terrain no longer slows them.', effect: grant('flying', 1, 'battle', 'Fly') }),
  spell({ name: 'Hydraulic Torrent', traditions: P, kind: 'Physical', traits: ['water'], baseRank: 4, rangeFeet: 60, area: 'Line', areaFeet: 60, defense: 'Fortitude', dice: 8, sides: 6, heightenDice: 2,
    text: '8d6 bludgeoning in a 60-foot line, plus 2d6 per rank. Basic Fortitude save; a failure also pushes 5 feet, or 10 on a critical failure.', rider: shove(1, 2) }),
  spell({ name: 'Mountain Resilience', traditions: AP, baseRank: 4, ...boon, fits: (_e, _a, t) => t.level('resistPhysical') < 5, text: 'An ally in reach resists 5 physical damage for the battle.',
    effect: c => { grant('resistPhysical', 5, 'battle', 'Mountain Resilience')(c); for (const t of c.targets) c.e.history.push(`${t.name} · Mountain Resilience`); } }),
  spell({ name: 'Holy Cascade', traditions: D, kind: 'Physical', traits: ['water'], baseRank: 4, rangeFeet: 500, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 3, sides: 6, heightenDice: 1,
    text: '3d6 bludgeoning in a 20-foot burst, plus 1d6 per rank. Basic Reflex save. Few foes here are unholy, so the extra spirit damage is left out.' }),
  spell({ name: 'Ice Storm', traditions: AP, kind: 'Physical', extraKind: 'Cold', step: 2, baseRank: 4, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 2, sides: 8, heightenDice: 1, extraDice: 2, extraSides: 8, extraHeightenDice: 1, sustain: () => {},
    text: '2d8 bludgeoning and 2d8 cold in a 20-foot burst. Basic Reflex save. While you Sustain it the area is difficult terrain, and creatures that end their turn there take 2 cold.',
    after: ({ e, caster, at, spec, up }) => layZone(e, { name: 'Ice Storm', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5, rank: 2 + up,
      hazard: (battle, unit, zone) => { inside(battle, unit, 'Ice Storm'); damage(battle, unit, adjust(battle, unit, 'Cold', zone.rank), false, false); } }) }),
  spell({ name: 'Vampiric Maiden', traditions: AD, kind: 'Physical', extraKind: 'Void', baseRank: 4, rangeFeet: 30, ...single, defense: 'Fortitude', dice: 4, sides: 4, heightenDice: 1, extraDice: 4, extraSides: 4, extraHeightenDice: 1,
    text: '4d4 piercing and 4d4 void, plus 1d4 each per rank. Fortitude save; a failure also immobilizes for a round. You gain about half the damage as temporary HP.',
    after: ({ e, caster, dealt }) => grantTempHp(e, caster, Math.trunc(dealt / 2)),
    rider: ({ e, caster }, t, save) => {
      if (save <= Failure) afflict(e, t, 'immobilized', 1, 'theirs', { source: caster, name: 'Vampiric Maiden', dc: caster.spellDc });
    } }),
  spell({ name: 'Whispers of the Void', traditions: D, step: 2, baseRank: 4, rangeFeet: 60, area: 'Burst', areaFeet: 10, ...none, defense: 'Fortitude',
    text: 'Fortitude save in a 10-foot burst. A success leaves 2d8 persistent void damage. A failure leaves 4d8 and drains 1, or 2 on a critical failure.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      burn(e, t, 'Void', save === Success ? 2 + up : 4 + 2 * up, 8);
      if (save <= Failure) drain(e, t, save === CriticalFailure ? 2 : 1, caster, 'Whispers of the Void');
    } }),
  spell({ name: 'Bestial Curse', traditions: AP, baseRank: 4, rangeFeet: 5, ...single, ...none, defense: 'Fortitude', fits: (_e, _a, t) => !isAnimal(t.monster?.speciesName ?? '') && t.level('clumsy') === 0,
    text: 'Fortitude save by touch. A success makes the foe clumsy 1 for a round, a failure for the rest of the battle.', rider: byDegree('clumsy', [[1, 'battle'], [1, 'battle'], [1, 1]], 'Bestial Curse') }),
];

// --- Rank 5 -------------------------------------------------------------------------------------

const RANK_5: SpellSpec[] = [
  spell({ name: 'Toxic Cloud', traditions: AP, baseRank: 5, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'A 20-foot burst of poisonous fog for a minute that conceals like Mist and drifts 10 feet away from you each round. Creatures that start their turn in it take 6d8 poison with a basic Fortitude save.',
    effect: ({ e, caster, at, spec, up }) => layZone(e, { name: 'Toxic Cloud', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, hides: true, rank: 6 + up, dc: caster.spellDc, when: 'start', center: at, drift: 10, radius: spec.areaFeet,
      hazard: (battle, unit, zone) => {
        inside(battle, unit, 'Toxic Cloud');
        const amount = battle.roll(8, zone.rank), save = resist(battle, unit, 'fort', zone.dc);
        damage(battle, unit, adjust(battle, unit, 'Poison', basicSave(amount, save)), false, save === CriticalFailure);
      } }) }),
  spell({ name: 'Wave of Despair', traditions: A, traits: ['mental'], baseRank: 5, rangeFeet: 30, area: 'Cone', areaFeet: 30, ...none, defense: 'Will',
    text: 'Will save in a 30-foot cone. A success costs reactions and slows 1 for a round, a failure for a minute. The rules allow another save each turn against the slowing.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Wave of Despair' };
      t.reaction = false;
      afflict(e, t, 'noReactions', 1, save === Success ? 1 : 'minute', more);
      if (save === CriticalFailure) afflict(e, t, 'slowed', 1, 'minute', more);
      else afflict(e, t, 'sobbing', caster.spellDc, save === Success ? 'theirs' : 'minute', more);
    } }),
  spell({ name: 'Blister', traditions: AP, baseRank: 5, rangeFeet: 60, ...single, ...none, defense: 'Fortitude', fits: (_, a, t) => !t.from('blistered', a),
    text: 'Fortitude save. The foe grows one, two or four blisters. Spend an action to pop one for 7d6 acid in a 15-foot cone, with a basic Fortitude save.',
    rider: byDegree('blistered', [[4, 'minute'], [2, 'minute'], [1, 'minute']], 'Blister') }),
  spell({ name: 'Corrosive Muck', traditions: AP, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 10, ...none, defense: 'None',
    text: 'Two 10-foot pools of acid for a minute: greater difficult terrain, and 8d6 acid with a basic Reflex save to creatures that start their turn there. The second pool lands on the next group of foes.',
    effect: ({ e, caster, at, spec }) => {
      const foes = e.order.filter(u => u.hostile && u.hp > 0 && u.at.feet(caster.at) <= spec.rangeFeet && u.at.feet(at) > spec.areaFeet && e.board.lineOfEffect(caster.at, u.at));
      const squares = new Set([at, ...foes.slice(0, 1).map(u => u.at)].flatMap(c => burst(e, c, spec.areaFeet)));
      layZone(e, { name: 'Corrosive Muck', squares: [...squares], owner: caster.id, turns: 10, rough: 10, dc: caster.spellDc, when: 'start',
        hazard: (battle, unit, zone) => {
          inside(battle, unit, 'Corrosive Muck');
          const amount = battle.roll(6, 8), save = resist(battle, unit, 'reflex', zone.dc);
          damage(battle, unit, adjust(battle, unit, 'Acid', basicSave(amount, save)), false, save === CriticalFailure);
          if (save === CriticalFailure && unit.hp > 0) burn(battle, unit, 'Acid', 1, 6);
        } });
    } }),
  spell({ name: 'Grisly Growths', traditions: AP, kind: 'Physical', baseRank: 5, rangeFeet: 60, ...single, defense: 'Fortitude', dice: 10, sides: 6, heightenDice: 2,
    text: '10d6 piercing, plus 2d6 per rank. Basic Fortitude save. Unless it critically succeeds, other foes within 30 feet must succeed at a Will save or be sickened 1.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      for (const u of e.order.filter(o => o.hostile && o.hp > 0 && o.at.feet(t.at) <= 30)) {
        inside(e, u, 'Grisly Growths');
        const will = resist(e, u, 'will', caster.spellDc);
        if (will <= Failure) afflict(e, u, 'sickened', will === CriticalFailure ? 2 : 1, 'minute', { source: caster, name: 'Grisly Growths' });
      }
    } }),
  spell({ name: 'Lightning Storm', traditions: P, kind: 'Electricity', step: 2, baseRank: 5, actions: 3, rangeFeet: 120, ...single, defense: 'Reflex', dice: 4, sides: 12, heightenDice: 1, sustainAims: true, sustainFeet: 20,
    text: '4d12 electricity to one foe under the cloud, with a basic Reflex save. Sustain the spell to call another bolt on any foe within 20 feet of the first.',
    sustain: c => strikeArea(c, 'Electricity', 4 + c.up, 12, 'reflex') }),
  spell({ name: 'Howling Blizzard', traditions: AP, kind: 'Cold', traits: ['air'], baseRank: 5, variableActions: true, rangeFeet: 60, area: 'Cone', areaFeet: 60, defense: 'Reflex', dice: 10, sides: 6, heightenDice: 2,
    byCost: { 2: {}, 3: { rangeFeet: 500, area: 'Burst', areaFeet: 30 } },
    text: '10d6 cold, plus 2d6 per rank, with a basic Reflex save. Two actions make a 60-foot cone and three a 30-foot burst. The area is difficult terrain until your next turn.',
    after: ({ e, caster, at, spec }) => layZone(e, { name: 'Howling Blizzard', squares: spec.area === 'Burst' ? burst(e, at, spec.areaFeet) : e.board.cells().filter(c => c !== caster.at && c.feet(at) <= 15), owner: caster.id, turns: 1, rough: 5 }) }),
  spell({ name: 'Invoke Spirits', traditions: AD, kind: 'Mental', extraKind: 'Void', step: 2, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 10, defense: 'Will', dice: 2, sides: 4, heightenDice: 1, extraDice: 2, extraSides: 4, extraHeightenDice: 1, sustainAims: true, sustainFeet: 30,
    text: '2d4 mental and 2d4 void in a 10-foot burst. Basic Will save; a critical failure frightens 2 and sends the foe running for a round. Sustain the spell to move the spirits up to 30 feet and hit again.',
    rider: ({ e, caster }, t, save) => {
      if (save !== CriticalFailure) return;
      frighten(e, t, 2);
      afflict(e, t, 'fleeing', 1, 'theirs', { source: caster, name: 'Invoke Spirits' });
    },
    sustain: c => strikeArea(c, 'Mental', 4 + 2 * c.up, 4, 'will', (t, save) => { if (save === CriticalFailure) frighten(c.e, t, 2); }) }),
  spell({ name: 'Slither', traditions: A, kind: 'Physical', baseRank: 5, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 0, sides: 0,
    text: 'Shadow snakes fill a 20-foot burst for a minute. A failed Reflex save, now or at the end of a turn there, deals 3d6 piercing and 1d6 persistent poison and grabs the creature.',
    rider: ({ e, caster }, t, save) => snakebite(e, t, save, caster.id, caster.spellDc),
    after: ({ e, caster, at, spec }) => layZone(e, { name: 'Slither', squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, dc: caster.spellDc,
      hazard: (battle, unit, zone) => { inside(battle, unit, 'Slither'); snakebite(battle, unit, resist(battle, unit, 'reflex', zone.dc), zone.owner, zone.dc); } }) }),
  spell({ name: 'Spiritual Guardian', traditions: D, kind: 'Spirit', baseRank: 5, rangeFeet: 120, ...single, defense: 'SpellAttack', dice: 3, sides: 8, sustainAims: true, sustain: repeatAttack,
    text: 'A ghostly guardian attacks a foe within 120 feet for 3d8. Sustain the spell to attack again. Its option to shield an ally is left out.' }),
];

/** Every spell except the Druid's order spells. */
export const GRIMOIRE: SpellSpec[] = [...CANTRIPS, ...Object.values(SPELLS), ...RANK_1, ...RANK_2, ...RANK_3, ...RANK_4, ...RANK_5];

// --- Shared resolutions -------------------------------------------------------------------------

/** Vines and webs: a Reflex save at the start of the turn. */
function entangle(e: Encounter, unit: Combatant, zone: { name: string; dc: number; owner: number }): void {
  inside(e, unit, zone.name);
  const save = resist(e, unit, 'reflex', zone.dc), source = e.order.find(u => u.id === zone.owner);
  if (save > Failure) return;
  const more = { source, name: zone.name, dc: zone.dc };
  afflict(e, unit, 'speedPenalty', 10, 'theirs', more);
  if (save === CriticalFailure) afflict(e, unit, 'immobilized', 1, 'theirs', more);
}

function snakebite(e: Encounter, unit: Combatant, save: Degree, owner: number, dc: number): void {
  if (save > Failure) return;
  damage(e, unit, e.roll(6, 3) * (save === CriticalFailure ? 2 : 1), true, false);
  if (unit.hp <= 0) return;
  burn(e, unit, 'Poison', 1, 6);
  afflict(e, unit, 'grabbed', 1, 'minute', { source: e.order.find(u => u.id === owner), name: 'Slither', dc });
}

/** A sustained spell attacks one foe again. */
function repeatAttack(c: Cast): void {
  const { e, caster, spec, up, targets } = c;
  for (const t of targets) {
    const degree = e.check(e.roll(20), caster.spellDc - 10 + caster.level('attackStatus') - 5 * Math.min(2, e.attacks), t.ac);
    e.attacks++;
    if (degree < Success) continue;
    const crit = degree === CriticalSuccess;
    damage(e, t, adjust(e, t, spec.kind, e.roll(spec.sides, spec.dice + up * spec.heightenDice) * (crit ? 2 : 1)), false, crit);
  }
}

/** A sustained spell damages the creatures in its area again. */
function strikeArea(c: Cast, kind: DamageKind, dice: number, sides: number, which: 'fort' | 'reflex' | 'will', then?: (t: Combatant, save: Degree) => void): void {
  const { e, caster, targets } = c;
  const amount = e.roll(sides, dice);
  for (const t of targets) {
    const save = resist(e, t, which, caster.spellDc);
    damage(e, t, adjust(e, t, kind, basicSave(amount, save)), false, save === CriticalFailure);
    if (t.hp > 0) then?.(t, save);
  }
}

/** Move a creature towards a square, stopping at obstacles. */
function drag(e: Encounter, t: Combatant, to: Square, steps: number): void {
  const from = t.at, taken = new Set(e.order.filter(u => u !== t && (!u.hostile || u.hp > 0)).map(u => u.at));
  const best = [...e.board.moves(t.at, steps * 5, false, taken, new Set(), true).keys()].sort((p, q) => p.feet(to) - q.feet(to) || p.feet(from) - q.feet(from))[0];
  if (!best || best === from || best.feet(to) >= from.feet(to)) return;
  t.at = best;
  e.history.push(`${t.name} · Pulled ${from.feet(best)} ft`);
}
