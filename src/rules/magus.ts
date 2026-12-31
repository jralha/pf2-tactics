import { chassisFor } from './chassis';
import { attackPenalty, basicSave, Degree, resolveCheck } from './checks';
import { clericExtraWeaponDamage } from './cleric';
import { adjust, attackDie, type AttackRoll, canStrike, coverBonus, damage, isOffGuard, provoke, seesTarget, spellTargetsForArc, spendAim, targetAt } from './combat';
import type { Combatant } from './combatant';
import { afflict } from './effects';
import type { Encounter } from './encounter';
import { canReact, fighterAfterBlock, react } from './fighter';
import { sq, type Square, type Travel } from './grid';
import { investigatorAttackMod, investigatorTargetAcMod } from './investigator';
import { canRecall, recall } from './knowledge';
import type { Option } from './types';
import { boilingBlood, swatProjectile } from './monsters';
import { reacts } from './reactions';

const MAX_FOCUS_POOL = 3;
const BASE_FOCUS_POOL = 1;
const TOME_AC_BONUS = 2;
const SPELL_PARRY_BONUS = 1;
const RECALL_KNOWLEDGE_RANGE_FEET = 100;
const CASCADING_RAY_RANGE_FEET = 120;
const EXPANSIVE_CONE_FEET = 15;
const SPELL_CRASH_EMANATION_FEET = 20;
const BURNING_CASCADE_EMANATION_FEET = 5;
const SPIRIT_SHEATH_REACH_FEET = 10;
const SPIRIT_SHEATH_DIE_SIDES = 6;
const ARCANE_FIST_DIE_SIDES = 6;
const BRAWLING_CRIT_SPEC_MIN_LEVEL = 5;
const COUNTERMEASURE_BASE_RESISTANCE = 5;
const CAPTURE_MAGIC_BONUS = 2;
const RUNIC_IMPRESSION_DIE_SIDES = 6;
const RUNIC_IMPRESSION_PERSIST_SIDES = 10;
const KNOWLEDGE_PENALTY = 1;
const SHIELD_AC_BONUS = 2;
const WEAPON_SPECIALIZATION_LEVEL = 7;
const FORCE_FLING_FEET = 15;
const SECOND_WEAPON_SIDES = 6;
const SHORTBOW_DEADLY_SIDES = 10;
const STAFF_DEADLY_SIDES = 6;
const ROUNDS_PER_MINUTE = 10;
const DEVASTATING_SPLASH_BASE = 2;
const DEVASTATING_SPLASH_HIGH = 3;
const DEVASTATING_SPLASH_HIGH_LEVEL = 9;

/** Magus resources and effects that last beyond one action. */
export class MagusState {
  initialized = false;
  focus = 0;
  maxFocus = 0;
  staffCharges = 0;
  tomeHardness = 0;
  tomeMaxHp = 0;
  tomeHp = 0;
  tomeRaised = false;
  spellParry = false;
  countermeasureTurns = 0;
  runicImpression = false;
  captureBoostTurns = 0;
  rapidRechargeUsed = false;
  familiarFocusUsed = false;
  scrollUsed = false;
  /** Creatures hit by the Spellstrike just made, which Cascading Ray can continue from. */
  readonly lastSpellstrikeHitIds = new Set<number>();
  lastSpellstrikeSquare: Square = sq(0, 0);
  lastSpellstrikeRank = 0;
  lastSpellstrikeSlotted = false;
  lastSpellstrikeMap = 0;
  readonly analyzedIds = new Set<number>();
  readonly burnedCascadeIds = new Set<number>();
  readonly hitThisTurn = new Set<number>();
  readonly slowedIds = new Set<number>();
  readonly knowledgeDefPenaltyIds = new Set<number>();
  readonly knowledgeAtkPenaltyIds = new Set<number>();
  /** Temporary Hit Points from Inexorable Iron. */
  tempHp = 0;
  /** Weapons Twofold Tine has empowered this turn. */
  readonly intensified = new Set<Hand>();
  /** Creatures already attacked this turn, for Force Fling. */
  readonly attackedIds = new Set<number>();
  /** Creature marked by Shooting Star until the Magus's next turn, or -1. */
  markedId = -1;
}

/** Which weapon a Strike uses. Only Twofold Tine has a second one. */
export type Hand = 'main' | 'off';

/** Remaining Focus Points for conflux spells. */
export const magusFocusPoints = (e: Encounter): number => ensureInit(e).focus;

/** Focus Point pool size for this encounter. */
export const magusMaxFocusPoints = (e: Encounter): number => ensureInit(e).maxFocus;

/** Remaining charges on the Fused Staff. */
export const magusStaffCharges = (e: Encounter): number => ensureInit(e).staffCharges;

/** Remaining Hit Points of the Shielded Tome. */
export const magusTomeHp = (e: Encounter): number => ensureInit(e).tomeHp;

export const magusTomeHardness = (e: Encounter): number => ensureInit(e).tomeHardness;

/** Whether Runic Impression's flaming rune is on the weapon. */
export const magusRunicImpressionActive = (e: Encounter): boolean => e.magus.runicImpression;

/** Whether Conjurer's Countermeasure is resisting spell damage. */
export const magusCountermeasureActive = (e: Encounter): boolean => e.magus.countermeasureTurns > 0;

export const magusSpellParryActive = (e: Encounter): boolean => e.magus.spellParry;

/** Capture Magic's bonus to Arcane Cascade damage and non-physical resistance. */
export const magusCaptureBoost = (e: Encounter): number => (e.magus.captureBoostTurns > 0 ? CAPTURE_MAGIC_BONUS : 0);

const magusUnit = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Magus');

/** Set up feat resources the first time they are needed. */
function ensureInit(e: Encounter): MagusState {
  const s = e.magus;
  if (s.initialized) return s;
  s.initialized = true;
  const m = magusUnit(e);
  if (!m) return s;

  let bonusFocus = m.build?.extraFocusPoints ?? 0;
  if (m.has("Conjurer's Countermeasure")) bonusFocus++;
  if (m.has('Runic Impression')) bonusFocus++;
  s.maxFocus = Math.min(MAX_FOCUS_POOL, BASE_FOCUS_POOL + bonusFocus);
  s.focus = s.maxFocus;

  if (m.has('Fused Staff')) s.staffCharges = e.rank;

  if (m.has('Shielded Tome')) {
    s.tomeHardness = e.level >= 10 ? 13 : e.level >= 7 ? 10 : e.level >= 4 ? 8 : 5;
    s.tomeMaxHp = s.tomeHardness * (e.level >= 4 ? 8 : 4);
    s.tomeHp = s.tomeMaxHp;
  }
  return s;
}

const hasFeats = (unit: Combatant): boolean => (unit.build?.selectedFeats.length ?? 0) > 0;

/** The tome still has more than half its Hit Points. */
const tomeIntact = ({ tomeHp, tomeMaxHp }: MagusState): boolean => tomeHp > Math.trunc(tomeMaxHp / 2);

const livingFoes = (e: Encounter): Combatant[] => e.order.filter(u => u.hostile && u.hp > 0);

const staffSpellRank = (e: Encounter): number => Math.max(1, e.rank - 1);

function halfSpeedMoves(e: Encounter, a: Combatant): Map<Square, Travel> {
  if (a.held) return new Map();
  return e.board.moves(
    a.at,
    Math.max(5, Math.trunc(a.speed / 2)),
    e.odd,
    new Set(e.order.filter(u => u.hostile === a.hostile && (!u.hostile || u.hp > 0)).map(u => u.at)),
    new Set(e.order.filter(u => u.hostile !== a.hostile && u.hp > 0).map(u => u.at)),
  );
}

/** Whether a creature is marked by Shooting Star, which weakens its cover. */
export const magusIsMarked = (e: Encounter, unit: Combatant): boolean => e.magus.markedId === unit.id;

/** Starlit Span shoots past its own allies in Arcane Cascade. */
export const magusIgnoresCover = (shooter: Combatant, blocker: Combatant): boolean =>
  shooter.cascade && shooter.subclass === 'Starlit Span' && !blocker.hostile;

/** Laughing Shadow is quicker in Arcane Cascade. */
export const magusSpeedBonus = (unit: Combatant): number => (unit.cascade && unit.subclass === 'Laughing Shadow' ? 5 : 0);

/** Resistance to damage from spells in Arcane Cascade. */
export const magusSpellResistance = (e: Encounter, unit: Combatant): number => (unit.cascade ? (e.level >= WEAPON_SPECIALIZATION_LEVEL ? 2 : 1) : 0);

/** Extra Strike damage from Arcane Cascade. */
export function magusCascadeDamage(e: Encounter, a: Combatant, hand: Hand, offGuard: boolean): number {
  if (!a.cascade) return 0;
  const specialized = e.level >= WEAPON_SPECIALIZATION_LEVEL;
  if (a.subclass === 'Laughing Shadow' && offGuard) return specialized ? 5 : 3;
  if (a.subclass === 'Twofold Tine' && e.magus.intensified.has(hand)) return specialized ? 4 : 2;
  return specialized ? 2 : 1;
}

/** Enter the Arcane Cascade stance. */
export function magusEnterCascade(e: Encounter, a: Combatant): void {
  a.cascade = true;
  gainIronTempHp(e, a);
}

function gainIronTempHp(e: Encounter, a: Combatant): void {
  const amount = Math.max(1, Math.trunc(e.level / 2));
  if (a.subclass !== 'Inexorable Iron' || !a.cascade || e.magus.tempHp >= amount) return;
  e.magus.tempHp = amount;
  e.history.push(`${a.name} · Inexorable Iron · ${amount} temporary HP`);
}

/** Extra damage dice and effects of a critical hit with the subclass's weapon. */
export function magusCritical(e: Encounter, a: Combatant, t: Combatant): number {
  if (a.subclass === 'Starlit Span') return e.roll(SHORTBOW_DEADLY_SIDES);
  if (!a.has('Student of the Staff')) return 0;
  pushTargetAway(e, a, t, 2);
  return a.cascade ? e.roll(STAFF_DEADLY_SIDES) : 0;
}

/** Emergency Targe: raise the shield in answer to a hit, when that would change the result. */
export function magusEmergencyTarge(e: Encounter, attacker: Combatant, t: Combatant, die: number, roll: AttackRoll, degree: Degree): Degree {
  if (!attacker.hostile || degree < Degree.Success || !canEmergencyTarge(t)) return degree;
  const better = resolveCheck(die, roll.mod, roll.targetAc + SHIELD_AC_BONUS);
  if (!targeHelps(e, t, attacker.name, degree, better)) return degree;
  return raiseEmergencyTarge(e, t, better);
}

/** Emergency Targe against a spell the Magus failed to resist. */
export function magusEmergencyTargeSave(e: Encounter, t: Combatant, die: number, mod: number, dc: number, degree: Degree): Degree {
  if (degree >= Degree.Success || !canEmergencyTarge(t)) return degree;
  const better = resolveCheck(die, mod + SHIELD_AC_BONUS, dc);
  return reacts(e, t, 'Emergency Targe', `You ${degree === Degree.CriticalFailure ? 'critically failed' : 'failed'} a save. +2 ${better > degree ? `makes it a ${better === Degree.Failure ? 'normal failure' : 'success'}` : 'would not change that'}.`, better > degree) ? raiseEmergencyTarge(e, t, better) : degree;
}

const shieldIntact = (unit: Combatant): boolean => unit.shieldHp > Math.trunc(unit.shieldMax / 2);

const canEmergencyTarge = (t: Combatant): boolean =>
  t.reaction && t.hp > 0 && t.shield < SHIELD_AC_BONUS && shieldIntact(t) && t.has('Emergency Targe');

/** Whether the Magus raises a shield against a hit. */
const targeHelps = (e: Encounter, t: Combatant, attacker: string, before: Degree, after: Degree): boolean =>
  reacts(e, t, 'Emergency Targe', `${attacker} ${before === Degree.CriticalSuccess ? 'critically hits' : 'hits'} you. +2 AC ${after === before ? 'would not change that' : after === Degree.Success ? 'makes it a normal hit' : 'makes it a miss'}.`, after < before);

function raiseEmergencyTarge(e: Encounter, t: Combatant, better: Degree): Degree {
  t.reaction = false;
  t.shield = SHIELD_AC_BONUS;
  e.history.push(`${t.name} · Emergency Targe · ${Degree[better]}`);
  return better;
}

/** Shield Block for a Warpriest or a Sparkling Targe Magus. Returns the damage that gets through. */
export function shieldBlock(e: Encounter, unit: Combatant, amount: number, physical: boolean): number {
  if (amount <= 0 || unit.hostile || unit.name === 'Guardian' || !canReact(e, unit, 'block') || unit.shield < SHIELD_AC_BONUS || !shieldIntact(unit)) return amount;
  if (unit.name === 'Magus' && e.magus.tomeRaised) return amount;
  const magical = !physical;
  if (magical && !(unit.cascade && unit.subclass === 'Sparkling Targe' && e.active.hostile)) return amount;
  if (!reacts(e, unit, 'Shield Block', `${amount} damage to you. Blocks up to ${unit.hardness}.`)) return amount;
  react(e, unit, 'block');
  const through = Math.max(0, amount - unit.hardness - (magical ? magusSpellResistance(e, unit) : 0));
  unit.shieldHp = Math.max(0, unit.shieldHp - through);
  if (!shieldIntact(unit)) unit.shield = 0;
  e.history.push(`${unit.name} · Shield Block · ${unit.shieldHp} HP${unit.shield === 0 ? ' · broken' : ''}`);
  if (unit.has('Dazzling Block') && e.active.hostile) dazzlingBlock(e, unit, e.active);
  fighterAfterBlock(e, unit);
  return through;
}

/** Dazzling Block: a 15-foot cone of light that dazzles or blinds. */
function dazzlingBlock(e: Encounter, a: Combatant, toward: Combatant): void {
  e.history.push(`${a.name} · Dazzling Block`);
  for (const foe of livingFoes(e).filter(u => inCone(e, a, toward.at, u))) {
    const save = e.check(e.roll(20), foe.save('fort'), a.spellDc, foe, 'fort', true);
    if (save === Degree.CriticalSuccess) continue;
    if (save <= Degree.Failure) { foe.blinded = true; foe.exposed = true; }
    foe.dazzled = Math.max(foe.dazzled, save === Degree.Success ? 1 : save === Degree.Failure ? ROUNDS_PER_MINUTE : Infinity);
    e.history.push(`${foe.name} · ${foe.blinded ? 'Blinded' : 'Dazzled'}`);
  }
}

/** Whether a creature stands in a 15-foot cone aimed from one square towards another. */
function inCone(e: Encounter, a: Combatant, aim: Square, u: Combatant): boolean {
  const aimX = Math.sign(aim.x - a.at.x), aimY = Math.sign(aim.y - a.at.y), dx = u.at.x - a.at.x, dy = u.at.y - a.at.y;
  return u !== a && a.at.feet(u.at) <= EXPANSIVE_CONE_FEET && e.board.lineOfEffect(a.at, u.at) && dx * aimX + dy * aimY >= Math.abs(dx * aimY - dy * aimX);
}

/** At the start of the Magus's turn, awake or not, end what lasted one round. */
export function magusRoundStart(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Magus') return;
  e.magus.markedId = -1;
  for (const foe of e.order) {
    foe.blinded = false;
    foe.dazzled = Math.max(0, foe.dazzled - 1);
  }
}

/** The conflux spell each hybrid study teaches. */
function* confluxOptions(e: Encounter, a: Combatant, foes: Combatant[]): Generator<Option> {
  if (e.magus.focus <= 0) return;
  const squares = (when: (u: Combatant) => boolean) => foes.filter(when).map(u => u.at);
  const reach = (u: Combatant) => a.at.inReach(u.at, a.reach);
  switch (a.subclass) {
    case 'Inexorable Iron': yield { name: 'Thunderous Strike', cost: 1, targets: squares(reach) }; break;
    case 'Laughing Shadow': yield { name: 'Dimensional Assault', cost: 1, targets: squares(u => assaultSquare(e, a, u) !== null) };
      if (a.has('Dimensional Disappearance')) yield { name: 'Dimensional Disappearance', cost: 1, targets: squares(u => assaultSquare(e, a, u) !== null) };
      break;
    case 'Sparkling Targe': yield { name: 'Shielding Strike', cost: 1, targets: squares(reach) }; break;
    case 'Starlit Span': yield { name: 'Shooting Star', cost: 1, targets: squares(u => canStrike(e, a, u, 6)) }; break;
    case 'Twisting Tree': yield { name: 'Spinning Staff', cost: 1, targets: squares(u => reach(u) && foes.filter(reach).length > 1) }; break;
    case 'Twofold Tine':
      yield { name: 'Force Fling', cost: 1, targets: squares(u => a.at.feet(u.at) <= FORCE_FLING_FEET && e.board.lineOfEffect(a.at, u.at)) };
      break;
  }
}

/** Where Dimensional Assault lands: beside the target, flanking if possible, then as near as possible. */
function assaultSquare(e: Encounter, a: Combatant, t: Combatant): Square | null {
  const range = e.rank >= 5 ? a.speed : Math.trunc(a.speed / 2);
  const taken = new Set(e.order.filter(u => u !== a && (!u.hostile || u.hp > 0)).map(u => u.at));
  const flanks = (c: Square) => e.order.some(u => !u.hostile && u !== a && u.hp > 0 && u.at.inReach(t.at, u.reach) &&
    Math.sign(u.at.x - t.at.x) === Math.sign(t.at.x - c.x) && Math.sign(u.at.y - t.at.y) === Math.sign(t.at.y - c.y));
  return e.board.cells()
    .filter(c => !taken.has(c) && c.feet(a.at) <= range && c.inReach(t.at, a.reach) && e.board.lineOfEffect(a.at, c))
    .sort((p, q) => Number(flanks(q)) - Number(flanks(p)) || p.feet(a.at) - q.feet(a.at))[0] ?? null;
}

function resolveThunderousStrike(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  weaponStrike(e, a, t, { sides: a.sides, map: e.attacks });
  e.attacks++;
  for (const victim of e.order.filter(u => u.hp > 0 && inCone(e, a, t.at, u))) {
    const save = e.check(e.roll(20), victim.save('fort'), a.spellDc, victim, 'fort', true);
    damage(e, victim, basicSave(e.rank + 1, save), false, save === Degree.CriticalFailure);
    if (save === Degree.CriticalFailure && victim.hp > 0) {
      victim.prone = true;
      e.history.push(`${victim.name} · Prone`);
    }
  }
}

function resolveDimensionalAssault(e: Encounter, a: Combatant, t: Combatant, strike = true): void {
  castConflux(e, a);
  a.at = assaultSquare(e, a, t)!;
  if (a.has('Dimensional Disappearance')) afflict(e, a, 'invisible', 1, 'minute', { name: 'Invisibility' });
  if (!strike) return;
  weaponStrike(e, a, t, { sides: a.sides, map: e.attacks });
  e.attacks++;
}

function resolveShieldingStrike(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  if (shieldIntact(a)) a.shield = SHIELD_AC_BONUS;
  weaponStrike(e, a, t, { sides: a.sides, map: e.attacks });
  e.attacks++;
}

/** Shooting Star marks its target before the arrow lands, and unmarks it on a miss. */
function resolveShootingStar(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  e.magus.markedId = t.id;
  const degree = weaponStrike(e, a, t, { sides: a.sides, map: e.attacks });
  e.attacks++;
  if (degree < Degree.Success) e.magus.markedId = -1;
}

function resolveSpinningStaff(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  const second = livingFoes(e).filter(u => u !== t && a.at.inReach(u.at, a.reach)).sort((x, y) => x.hp - y.hp || x.id - y.id)[0];
  for (const target of [t, second]) {
    if (!target || target.hp <= 0) continue;
    weaponStrike(e, a, target, { sides: a.sides, map: e.attacks });
    e.attacks++;
  }
}

function resolveForceFling(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  const eased = !e.magus.attackedIds.has(t.id) && e.attacks > 0 ? (e.attacks === 1 ? 1 : 2) : 0;
  weaponStrike(e, a, t, { sides: a.sides, map: e.attacks, bonus: eased, force: true });
  e.attacks++;
}

/** Recharging Flurry: a Strike with each weapon, then the Spellstrike is ready again. */
function resolveRechargingFlurry(e: Encounter, a: Combatant, t: Combatant): void {
  weaponStrike(e, a, t, { sides: a.sides, map: e.attacks });
  e.attacks++;
  const inReach = livingFoes(e).filter(u => a.at.inReach(u.at, a.reach));
  // A fresh target is easier to hit, so the second blade prefers one.
  const second = inReach.find(u => u !== t && !e.magus.attackedIds.has(u.id)) ?? (t.hp > 0 ? t : inReach[0]);
  if (second) {
    const eased = e.magus.attackedIds.has(second.id) ? 0 : e.attacks === 1 ? 1 : 2;
    weaponStrike(e, a, second, { sides: SECOND_WEAPON_SIDES, map: e.attacks, agile: true, hand: 'off', bonus: eased });
    e.attacks++;
  }
  a.charged = true;
}

/** Spend the highest slot on a Spellstrike with Shocking Grasp, and return the rank with the result. */
function slottedSpellstrike(e: Encounter, a: Combatant, t: Combatant): number {
  const rank = expendHighestSlot(e, a);
  const { degree, crit, map } = spellstrike(e, a, t, a.sides);
  if (degree >= Degree.Success) {
    if (t.hp > 0) damage(e, t, e.roll(12, rank + 1) * (crit ? 2 : 1), false, crit);
    recordSpellstrikeHit(e, t, { rank, slotted: true, map });
  }
  return rank;
}

/** Meteoric Spellstrike: a slotted shot that scorches everyone between bow and target. */
function resolveMeteoricSpellstrike(e: Encounter, a: Combatant, t: Combatant): void {
  const between = e.order.filter(u => u.hp > 0 && u !== a && u !== t && e.board.crossesCreature(a.at, t.at, new Set([u.at])));
  const rank = slottedSpellstrike(e, a, t);
  for (const victim of between) damage(e, victim, rank * 2, false, false);
}

/** Split Spellstrike: one Strike with each weapon at different foes, each carrying Electric Arc. */
function resolveSplitSpellstrike(e: Encounter, a: Combatant, t: Combatant): void {
  const second = livingFoes(e).filter(u => u !== t && a.at.inReach(u.at, a.reach)).sort((x, y) => x.hp - y.hp || x.id - y.id)[0];
  a.charged = false;
  e.canCascade = true;
  const map = e.attacks;
  for (const [target, hand] of [[t, 'main'], [second, 'off']] as const) {
    if (!target || target.hp <= 0) continue;
    const off = hand === 'off';
    const degree = weaponStrike(e, a, target, { sides: off ? SECOND_WEAPON_SIDES : a.sides, map: e.attacks, agile: off, hand });
    e.attacks++;
    if (degree < Degree.Success) continue;
    const crit = degree === Degree.CriticalSuccess;
    if (target.hp > 0) damage(e, target, e.roll(4, e.rank + 1) * (crit ? 2 : 1), false, crit);
    recordSpellstrikeHit(e, target, { rank: e.rank, slotted: false, map }, target !== t);
  }
}

/** Actions from the active Magus's hybrid study and feats. */
export function* magusOptions(e: Encounter): Generator<Option> {
  const s = ensureInit(e);
  const a = e.active;
  if (a.name !== 'Magus') return;

  const foes = livingFoes(e);
  yield* confluxOptions(e, a, foes);
  if (a.subclass === 'Twofold Tine')
    yield { name: 'Second Weapon Strike', cost: 1, targets: foes.filter(u => a.at.inReach(u.at, a.reach)).map(u => u.at) };
  if (!hasFeats(a)) return;
  const squares = (when: (u: Combatant) => boolean) => foes.filter(when).map(u => u.at);
  const inRange = (feet: number) => squares(u => u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at));
  const inReach = (u: Combatant) => a.at.inReach(u.at, a.reach);
  const melee = squares(inReach);
  const hasSlot = a.slots.some(n => n > 0);
  const canSpellstrike = a.charged && e.actions >= 2;
  const strikeable = squares(u => canStrike(e, a, u));

  // Level 1 feats
  if (a.has('Arcane Fists')) yield { name: 'Arcane Fist', cost: 1, targets: melee };

  if (a.has('Familiar') && !s.familiarFocusUsed && s.focus < s.maxFocus)
    yield { name: 'Familiar Focus', cost: 1, targets: [a.at] };

  if (a.has("Magus's Analysis")) {
    const targets = squares(u => !s.analyzedIds.has(u.id) && canRecall(e, a, u) && u.at.feet(a.at) <= RECALL_KNOWLEDGE_RANGE_FEET);
    if (targets.length > 0) yield { name: "Magus's Analysis", cost: 1, targets };
  }

  if (a.has('Raise a Tome') && a.shield < TOME_AC_BONUS && (!a.has('Shielded Tome') || tomeIntact(s)))
    yield { name: 'Raise a Tome', cost: 1, targets: [a.at] };

  // Level 2 feats
  if (a.has('Cantrip Expansion') && e.actions >= 2) {
    yield { name: 'Electric Arc', cost: 2, targets: inRange(30) };
    yield { name: 'Frostbite', cost: 2, targets: inRange(60) };
  }

  if (a.has('Expansive Spellstrike') && canSpellstrike) yield { name: 'Expansive Spellstrike', cost: 2, targets: strikeable };

  if (a.has('Force Fang') && s.focus > 0) yield { name: 'Force Fang', cost: 1, targets: melee };

  if (a.has('Spell Parry') && !s.spellParry && a.shield === 0) yield { name: 'Spell Parry', cost: 1, targets: [a.at] };

  if (a.has('Spirit Sheath') && canSpellstrike)
    yield { name: 'Spirit Sheath Spellstrike', cost: 2, targets: squares(u => a.at.inReach(u.at, SPIRIT_SHEATH_REACH_FEET)) };

  // Level 4 feats
  if (a.has('Recharging Flurry') && !a.charged && e.actions >= 2) yield { name: 'Recharging Flurry', cost: 2, targets: melee };
  if (a.has('Running Recharge') && !a.charged) {
    const targets = [...halfSpeedMoves(e, a).keys()];
    if (targets.length > 0) yield { name: 'Running Recharge', cost: 1, targets };
  }

  if (a.has("Striker's Scroll") && canSpellstrike && !s.scrollUsed) yield { name: "Striker's Scroll", cost: 2, targets: strikeable };

  if (a.has('Devastating Spellstrike') && canSpellstrike) yield { name: 'Devastating Spellstrike', cost: 2, targets: melee };

  if (a.has('Distracting Spellstrike') && canSpellstrike) yield { name: 'Distracting Spellstrike', cost: 2, targets: melee };

  // Level 6 feats
  if (a.has("Conjurer's Countermeasure") && s.focus > 0)
    yield { name: "Conjurer's Countermeasure", cost: 1, targets: [a.at] };


  if (a.has('Spell Crash') && canSpellstrike && hasSlot && inRange(SPELL_CRASH_EMANATION_FEET).length > 0)
    yield { name: 'Spell Crash', cost: 2, targets: [a.at] };

  // Level 8 feats
  if (a.has('Fused Staff')) {
    if (canSpellstrike && s.staffCharges >= staffSpellRank(e)) yield { name: 'Staff Spellstrike', cost: 2, targets: strikeable };
    if (s.staffCharges >= 1) yield { name: 'Staff Barrage', cost: 1, targets: inRange(120) };
  }

  if (a.has('Runic Impression') && s.focus > 0 && !s.runicImpression)
    yield { name: 'Runic Impression', cost: 1, targets: [a.at] };

  if (a.has('Spell Swipe') && a.charged && e.actions >= 3) {
    const targets = squares(u => inReach(u) && foes.some(v => v !== u && inReach(v) && u.at.feet(v.at) <= 5));
    if (targets.length > 0) yield { name: 'Spell Swipe', cost: 3, targets };
  }

  if (a.has('Standby Spell') && canSpellstrike && hasSlot) yield { name: 'Standby Spellstrike', cost: 2, targets: strikeable };

  // Level 10 feats
  if (a.has('Lunging Spellstrike') && canSpellstrike && hasSlot) {
    const lunge = a.reach + 5 * a.slots.findLastIndex(n => n > 0);
    yield { name: 'Lunging Spellstrike', cost: 2, targets: squares(u => a.at.feet(u.at) <= lunge && e.board.lineOfEffect(a.at, u.at)) };
  }
  if (a.has('Meteoric Spellstrike') && canSpellstrike && hasSlot) yield { name: 'Meteoric Spellstrike', cost: 2, targets: strikeable };
  if (a.has('Split Spellstrike') && canSpellstrike) yield { name: 'Split Spellstrike', cost: 2, targets: melee.length > 1 ? melee : [] };
  if (a.has('Cascading Ray') && s.lastSpellstrikeHitIds.size > 0) {
    const targets = squares(u => !s.lastSpellstrikeHitIds.has(u.id) &&
      u.at.feet(s.lastSpellstrikeSquare) <= CASCADING_RAY_RANGE_FEET);
    if (targets.length > 0) yield { name: 'Cascading Ray', cost: 1, targets };
  }

  if (a.has('Rapid Recharge') && !a.charged && !s.rapidRechargeUsed)
    yield { name: 'Rapid Recharge', cost: 0, targets: [a.at] };
}

/** Resolve an action from a Magus feat. Returns false when the basic rules should handle it. */
export function magusAct(e: Encounter, name: string, at: Square): boolean {
  const s = ensureInit(e);
  const a = e.active;
  if (a.name !== 'Magus') return false;

  // Cascading Ray must directly follow the Spellstrike, so any other action loses it.
  const last: SpellstrikeRecord = { rank: s.lastSpellstrikeRank, slotted: s.lastSpellstrikeSlotted, map: s.lastSpellstrikeMap };
  s.lastSpellstrikeHitIds.clear();
  if (CASTING_ACTIONS.has(name) && provoke(e, a, true)) {
    if (/Spellstrike|Scroll|Swipe|Crash/.test(name)) a.charged = false;
    return true;
  }

  switch (name) {
    case 'Arcane Cascade':
      if (!a.has('Burning Cascade')) return false;
      e.history.push(`${a.name} · Arcane Cascade → ${a.name}`);
      magusEnterCascade(e, a);
      triggerBurningCascade(e, a);
      return true;

    case 'Familiar Focus':
      s.familiarFocusUsed = true;
      s.focus = Math.min(s.maxFocus, s.focus + 1);
      e.history.push(`${a.name} · Familiar Focus · Focus ${s.focus}/${s.maxFocus}`);
      return true;

    case 'Raise a Tome':
      a.shield = Math.max(a.shield, TOME_AC_BONUS);
      s.tomeRaised = true;
      e.history.push(`${a.name} · Raise a Tome · AC ${a.ac}`);
      return true;

    case 'Spell Parry':
      a.shield = Math.max(a.shield, SPELL_PARRY_BONUS);
      s.spellParry = true;
      e.history.push(`${a.name} · Spell Parry · AC ${a.ac}`);
      return true;

    case 'Running Recharge': {
      const travel = halfSpeedMoves(e, a).get(at)!;
      a.at = at;
      e.odd = travel.odd;
      a.charged = true;
      e.history.push(`${a.name} · Running Recharge ${travel.feet} ft`);
      return true;
    }

    case "Conjurer's Countermeasure":
      castConflux(e, a);
      s.countermeasureTurns = 2;
      e.history.push(`${a.name} · Conjurer's Countermeasure · resist ${countermeasureResistance(e)}`);
      return true;

    case 'Runic Impression':
      castConflux(e, a);
      s.runicImpression = true;
      e.history.push(`${a.name} · Runic Impression · flaming`);
      return true;

    case 'Spell Crash':
      resolveSpellCrash(e, a);
      return true;

    case 'Spell Swipe': {
      const t1 = targetAt(e, at);
      const t2 = livingFoes(e).find(u => u !== t1 && a.at.inReach(u.at, a.reach) && t1.at.feet(u.at) <= 5)!;
      e.history.push(`${a.name} · Spell Swipe → ${t1.name}, ${t2.name}`);
      resolveSpellSwipe(e, a, t1, t2);
      return true;
    }

    case 'Rapid Recharge':
      s.rapidRechargeUsed = true;
      a.charged = true;
      e.history.push(`${a.name} · Rapid Recharge`);
      return true;

    default: {
      const resolve = TARGETED_ACTIONS[name];
      if (!resolve) return false;
      const t = targetAt(e, at);
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      resolve(e, a, t, last);
      return true;
    }
  }
}

/** The Spellstrike a Cascading Ray continues from. */
interface SpellstrikeRecord { rank: number; slotted: boolean; map: number }

/** Actions aimed at one creature. */
const TARGETED_ACTIONS: Partial<Record<string, (e: Encounter, a: Combatant, t: Combatant, last: SpellstrikeRecord) => void>> = {
  'Arcane Fist': resolveArcaneFist,
  "Magus's Analysis": magusAnalysis,
  'Electric Arc': (e, a, t) => resolveCantrip(e, a, t, true),
  Frostbite: (e, a, t) => resolveCantrip(e, a, t, false),
  'Force Fang': resolveForceFang,
  'Expansive Spellstrike': resolveExpansiveSpellstrike,
  'Spirit Sheath Spellstrike': (e, a, t) => resolveVariantSpellstrike(e, a, t, SPIRIT_SHEATH_DIE_SIDES, false, false),
  "Striker's Scroll": resolveStrikersScroll,
  'Devastating Spellstrike': (e, a, t) => resolveVariantSpellstrike(e, a, t, a.sides, false, true),
  'Distracting Spellstrike': resolveDistractingSpellstrike,
  'Staff Spellstrike': resolveStaffSpellstrike,
  'Staff Barrage': resolveStaffBarrage,
  'Standby Spellstrike': (e, a, t) => { slottedSpellstrike(e, a, t); },
  'Cascading Ray': resolveCascadingRay,
  'Thunderous Strike': resolveThunderousStrike,
  'Dimensional Assault': (e, a, t) => resolveDimensionalAssault(e, a, t),
  'Dimensional Disappearance': (e, a, t) => resolveDimensionalAssault(e, a, t, false),
  'Recharging Flurry': resolveRechargingFlurry,
  'Shielding Strike': resolveShieldingStrike,
  'Shooting Star': resolveShootingStar,
  'Spinning Staff': resolveSpinningStaff,
  'Force Fling': resolveForceFling,
  'Second Weapon Strike': (e, a, t) => {
    weaponStrike(e, a, t, { sides: SECOND_WEAPON_SIDES, map: e.attacks, agile: true, hand: 'off' });
    e.attacks++;
  },
  'Lunging Spellstrike': (e, a, t) => { slottedSpellstrike(e, a, t); },
  'Meteoric Spellstrike': resolveMeteoricSpellstrike,
  'Split Spellstrike': resolveSplitSpellstrike,
};

/** Feat actions that cast a spell with gestures, which provoke like the basic ones. */
const CASTING_ACTIONS = new Set(['Electric Arc', 'Frostbite', 'Expansive Spellstrike', 'Spirit Sheath Spellstrike', "Striker's Scroll",
  'Devastating Spellstrike', 'Distracting Spellstrike', 'Spell Crash', 'Staff Spellstrike', 'Staff Barrage', 'Spell Swipe', 'Standby Spellstrike',
  'Lunging Spellstrike', 'Meteoric Spellstrike', 'Split Spellstrike']);

/** Count down durations when a turn ends. */
export function magusOnTurnEnd(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Magus') return;
  const s = e.magus;
  s.lastSpellstrikeHitIds.clear();
  s.hitThisTurn.clear();
  s.attackedIds.clear();
  s.intensified.clear();
  if (s.captureBoostTurns > 0) s.captureBoostTurns--;
  // Arcane Cascade sustains the countermeasure.
  if (s.countermeasureTurns > 0 && !unit.cascade) s.countermeasureTurns--;
}

/** End the Magus's defenses at the start of their turn, and slow enemies hit by a brawling critical. */
export function magusOnTurnStart(e: Encounter, unit: Combatant): void {
  const s = ensureInit(e);
  if (unit.name === 'Magus') {
    s.spellParry = false;
    s.tomeRaised = false;
    gainIronTempHp(e, unit);
    return;
  }
  if (unit.hostile && s.slowedIds.delete(unit.id)) {
    e.actions = Math.max(0, e.actions - 1);
    e.history.push(`${unit.name} · slowed 1`);
  }
}

/** Reactive Strike before an enemy in reach moves. Returns true if it falls. */
export const magusBeforeEnemyMove = (e: Encounter, mover: Combatant): boolean => tryReactiveStrike(e, mover, 'move');

/** Reactive Strike before an enemy in reach makes a ranged Strike. Returns true if it falls. */
export const magusBeforeEnemyRanged = (e: Encounter, attacker: Combatant): boolean => tryReactiveStrike(e, attacker, 'shoot');

/** Apply the Knowledge Is Power penalties to an attack by or against the Magus. */
export function magusModifyAttack(e: Encounter, attacker: Combatant, target: Combatant, roll: AttackRoll): void {
  if (attacker.name === 'Magus') {
    roll.targetAc -= consumeKnowledgeDefPenalty(e, target);
    noteStrike(e, attacker, target, 'main');
  } else if (target.name === 'Magus' && e.magus.knowledgeAtkPenaltyIds.delete(attacker.id)) roll.mod -= KNOWLEDGE_PENALTY;
}

/** Apply on-hit effects after a basic attack, and note a Spellstrike for Cascading Ray. */
export function magusOnAttackResolved(e: Encounter, attacker: Combatant, target: Combatant, name: string, degree: Degree, preAttacks: number): void {
  if (attacker.name !== 'Magus' || degree < Degree.Success) return;
  if (name === 'Strike' || name === 'Spellstrike') {
    e.magus.hitThisTurn.add(target.id);
    applyWeaponRiders(e, attacker, target, degree === Degree.CriticalSuccess);
  }
  if (name === 'Spellstrike') recordSpellstrikeHit(e, target, { rank: e.rank, slotted: false, map: preAttacks });
}

/** Block physical damage with the Shielded Tome, or resist other damage. Returns the remaining damage. */
export function magusMitigateDamage(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  if (target.name !== 'Magus' || amount <= 0) return amount;
  const s = ensureInit(e);
  amount = resistDamage(e, s, target, amount, physical);
  if (amount <= 0 || s.tempHp <= 0) return amount;
  const absorbed = Math.min(s.tempHp, amount);
  s.tempHp -= absorbed;
  e.history.push(`${target.name} temp HP absorbed ${absorbed} (${s.tempHp} left)`);
  return amount - absorbed;
}

function resistDamage(e: Encounter, s: MagusState, target: Combatant, amount: number, physical: boolean): number {

  if (physical) {
    if (!target.has('Shielded Tome') || !s.tomeRaised || target.shield < TOME_AC_BONUS || !target.reaction || !tomeIntact(s))
      return amount;
    if (!reacts(e, target, 'Shielded Tome', `${amount} damage to you. Blocks up to ${s.tomeHardness}.`)) return amount;
    target.reaction = false;
    // The Magus and the tome each take what gets past its Hardness.
    const remaining = Math.max(0, amount - s.tomeHardness);
    s.tomeHp = Math.max(0, s.tomeHp - remaining);
    if (!tomeIntact(s)) {
      target.shield = 0;
      s.tomeRaised = false;
    }
    e.history.push(`Shielded Tome Block · ${s.tomeHp} HP${target.shield === 0 ? ' · broken' : ''}`);
    return remaining;
  }

  let resist = 0;
  if (s.countermeasureTurns > 0) resist += countermeasureResistance(e);
  if (s.captureBoostTurns > 0) resist += CAPTURE_MAGIC_BONUS;
  if (resist === 0) return amount;
  const prevented = Math.min(amount, resist);
  e.history.push(`${target.name} · resisted ${prevented}`);
  return amount - prevented;
}

/** Bonus to saves against enemy magic, from Spell Parry or a Sparkling Targe's raised shield. */
export function magusSaveBonus(e: Encounter, unit: Combatant): number {
  if (unit.name !== 'Magus') return 0;
  return Math.max(e.magus.spellParry ? SPELL_PARRY_BONUS : 0, unit.cascade && unit.subclass === 'Sparkling Targe' ? unit.shield : 0);
}

/** After a successful save, recharge with Spell Retaliation and react with Capture Magic. */
export function magusOnSave(e: Encounter, unit: Combatant, degree: Degree): void {
  if (unit.name !== 'Magus' || unit.hp <= 0 || degree < Degree.Success) return;
  const s = ensureInit(e);

  if (unit.has('Spell Retaliation') && !unit.charged) {
    unit.charged = true;
    e.history.push(`${unit.name} · Spell Retaliation · recharged`);
  }

  if (!unit.has('Capture Magic') || !unit.reaction) return;
  if (!reacts(e, unit, 'Capture Magic', `You resisted the magic. ${unit.cascade ? 'Strengthens' : 'Enters'} Arcane Cascade.`)) return;
  unit.reaction = false;
  if (unit.cascade) {
    s.captureBoostTurns = 1;
    e.history.push(`${unit.name} · Capture Magic · +${CAPTURE_MAGIC_BONUS} Cascade`);
    return;
  }
  magusEnterCascade(e, unit);
  e.history.push(`${unit.name} · Capture Magic · Arcane Cascade`);
  if (unit.has('Burning Cascade')) triggerBurningCascade(e, unit);
}

/** Spend a Focus Point on a conflux spell, which also recharges Spellstrike. */
function castConflux(e: Encounter, a: Combatant): void {
  e.magus.focus--;
  a.charged = true;
  e.canCascade = true;
}

const countermeasureResistance = (e: Encounter): number =>
  COUNTERMEASURE_BASE_RESISTANCE * (1 + Math.max(0, Math.trunc((e.rank - 3) / 3)));

/** The penalty lasts until the first attack against the target or save by it. */
const consumeKnowledgeDefPenalty = (e: Encounter, target: Combatant): number =>
  e.magus.knowledgeDefPenaltyIds.delete(target.id) ? KNOWLEDGE_PENALTY : 0;


interface StrikeSpec {
  sides: number;
  /** Attacks already made this turn. */
  map: number;
  agile?: boolean;
  /** The target is off-guard even without flanking. */
  offGuard?: boolean;
  hand?: Hand;
  bonus?: number;
  /** Deals force damage instead of physical. */
  force?: boolean;
}

/** Track who was attacked, and let Twofold Tine empower the other weapon. */
function noteStrike(e: Encounter, a: Combatant, t: Combatant, hand: Hand): void {
  e.magus.attackedIds.add(t.id);
  if (a.cascade && a.subclass === 'Twofold Tine') e.magus.intensified.add(hand === 'main' ? 'off' : 'main');
}

/** Make a Strike as part of a feat, with weapon damage and on-hit effects. */
function weaponStrike(e: Encounter, a: Combatant, t: Combatant, spec: StrikeSpec): Degree {
  const { sides, map, agile = false, offGuard = false, hand = 'main', bonus = 0, force = false } = spec;
  const ranged = a.rangeIncrement > 0 && a.at.feet(t.at) > a.reach;
  const mod = a.toHit + bonus + attackPenalty(map, agile) - (ranged ? 2 * Math.trunc((a.at.feet(t.at) - 1) / a.rangeIncrement) : 0) + investigatorAttackMod(e, a, t, true, false);
  // Prone and exposed targets already have the penalty in their AC.
  const penalized = offGuard ? !t.prone && !t.exposed : !t.prone && !t.exposed && isOffGuard(e, a, t, !ranged);
  noteStrike(e, a, t, hand);
  if (!seesTarget(e, a, t)) return Degree.Failure;
  const targetAc = t.ac + (ranged ? Math.max(coverBonus(e, a.at, t, true), swatProjectile(e, t)) : 0) - (penalized ? 2 : 0) - consumeKnowledgeDefPenalty(e, t) +
    investigatorTargetAcMod(e, a, t, penalized || t.prone || t.exposed);

  const degree = e.check(attackDie(e, a), mod, targetAc, t);
  spendAim(a);
  if (degree < Degree.Success) return degree;

  const crit = degree === Degree.CriticalSuccess;
  const hit = e.roll(sides, a.dice) + a.bonus + magusCascadeDamage(e, a, hand, penalized || t.prone || t.exposed) +
    (a.heroic ? 1 : 0) + a.level('damageStatus') + clericExtraWeaponDamage(e, a, t, ranged);
  damage(e, t, Math.max(1, hit) * (crit ? 2 : 1) + (crit ? magusCritical(e, a, t) : 0), !force, crit);
  e.magus.hitThisTurn.add(t.id);
  applyWeaponRiders(e, a, t, crit);
  if (crit && !ranged) boilingBlood(e, a, t);
  return degree;
}

/** The Strike of a Spellstrike. It uses the charge and counts as two attacks. */
function spellstrike(e: Encounter, a: Combatant, t: Combatant, sides: number, offGuard = false): { degree: Degree; crit: boolean; map: number } {
  const map = e.attacks;
  a.charged = false;
  e.canCascade = true;
  const degree = weaponStrike(e, a, t, { sides, map, offGuard });
  e.attacks = map + 2;
  return { degree, crit: degree === Degree.CriticalSuccess, map };
}

function applyWeaponRiders(e: Encounter, a: Combatant, t: Combatant, crit: boolean): void {
  const s = e.magus;
  const multiplier = crit ? 2 : 1;
  if (a.cascade && s.captureBoostTurns > 0 && t.hp > 0) damage(e, t, CAPTURE_MAGIC_BONUS * multiplier, false, crit);

  if (s.runicImpression && t.hp > 0) {
    damage(e, t, adjust(e, t, 'Fire', e.roll(RUNIC_IMPRESSION_DIE_SIDES) * multiplier), false, crit);
    if (crit) applyPersistentFire(t, 1, RUNIC_IMPRESSION_PERSIST_SIDES);
  }
}

/** Set a surviving target alight, keeping the stronger of two persistent effects. */
function applyPersistentFire(t: Combatant, dice: number, sides: number): void {
  if (t.hp <= 0 || dice * (sides + 1) <= t.fireDice * (t.fireSides + 1)) return;
  t.fireDice = dice;
  t.fireSides = sides;
}

/** Deliver Ignition through a Spellstrike that hit. It burns hotter within 5 feet. */
function deliverIgnition(e: Encounter, a: Combatant, t: Combatant, crit: boolean): void {
  if (t.hp <= 0) return;
  const sides = a.at.feet(t.at) <= 5 ? 6 : 4;
  damage(e, t, adjust(e, t, 'Fire', e.roll(sides, e.rank + 1) * (crit ? 2 : 1)), false, crit);
  if (crit) applyPersistentFire(t, e.rank, sides);
}

/** Note a Spellstrike hit for Cascading Ray. `append` keeps the other creatures hit by the same action. */
function recordSpellstrikeHit(e: Encounter, target: Combatant, { rank, slotted, map }: SpellstrikeRecord, append = false): void {
  const s = e.magus;
  if (!append) s.lastSpellstrikeHitIds.clear();
  s.lastSpellstrikeHitIds.add(target.id);
  s.lastSpellstrikeSquare = target.at;
  s.lastSpellstrikeRank = rank;
  s.lastSpellstrikeSlotted = slotted;
  s.lastSpellstrikeMap = map;
}

/** Entering Arcane Cascade burns adjacent enemies, each once per encounter. */
function triggerBurningCascade(e: Encounter, a: Combatant): void {
  const { burnedCascadeIds } = e.magus;
  const amount = a.build?.burningCascadeDamage ?? (e.level >= 7 ? 2 : 1);
  const targets = livingFoes(e).filter(u => u.at.feet(a.at) <= BURNING_CASCADE_EMANATION_FEET && !burnedCascadeIds.has(u.id));
  for (const foe of targets) burnedCascadeIds.add(foe.id);
  for (const foe of targets) {
    e.history.push(`${a.name} · Burning Cascade → ${foe.name}`);
    damage(e, foe, adjust(e, foe, 'Fire', amount), false, false);
  }
}

function resolveArcaneFist(e: Encounter, a: Combatant, t: Combatant): void {
  const degree = weaponStrike(e, a, t, { sides: ARCANE_FIST_DIE_SIDES, map: e.attacks, agile: true });
  e.attacks++;
  if (degree !== Degree.CriticalSuccess || e.level < BRAWLING_CRIT_SPEC_MIN_LEVEL || t.hp <= 0) return;

  const classDc = chassisFor('Magus', e.level).classDc - a.shaken;
  const save = e.check(e.roll(20), t.save('fort'), classDc, t, 'fort', true);
  if (save <= Degree.Failure) {
    e.magus.slowedIds.add(t.id);
    e.history.push(`${t.name} · brawling crit · slowed 1`);
  }
}

/** Magus's Analysis: Recall Knowledge, with a bonus against a creature hit this turn, and recharge on a success. */
function magusAnalysis(e: Encounter, a: Combatant, t: Combatant): void {
  const s = e.magus;
  s.analyzedIds.add(t.id);
  if (recall(e, a, t, s.hitThisTurn.has(t.id) ? 1 : 0) < Degree.Success || a.charged) return;
  a.charged = true;
  e.history.push(`${a.name} · Spellstrike recharged`);
}

function resolveCantrip(e: Encounter, a: Combatant, t: Combatant, arc: boolean): void {
  e.canCascade = true;
  const targets = spellTargetsForArc(e, t, arc);
  const amount = e.roll(4, e.rank + 1);
  for (const victim of targets) resolveBasicSave(e, a, victim, amount, arc ? 'reflex' : 'fort');
}

/** A target's basic save against already rolled spell damage. */
function resolveBasicSave(e: Encounter, a: Combatant, victim: Combatant, amount: number, which: 'fort' | 'reflex'): void {
  const penalty = consumeKnowledgeDefPenalty(e, victim);
  const save = e.check(e.roll(20), victim[which] - victim.shaken - penalty, a.spellDc, victim, which, true);
  damage(e, victim, basicSave(amount, save), false, save === Degree.CriticalFailure);
}

function resolveForceFang(e: Encounter, a: Combatant, t: Combatant): void {
  castConflux(e, a);
  const dice = Math.trunc((e.rank + 1) / 2);
  damage(e, t, e.roll(4, dice) + dice, false, false);
}

function resolveDistractingSpellstrike(e: Encounter, a: Combatant, t: Combatant): void {
  const perceptionDc = 10 + (t.monster?.perception ?? 0) - t.shaken;
  const feint = e.check(e.roll(20), a.cha + e.level + 2 - a.shaken + magusCascadeDamage(e, a, 'main', false), perceptionDc);
  if (feint === Degree.CriticalSuccess) t.exposed = true;
  resolveVariantSpellstrike(e, a, t, a.sides, feint >= Degree.Success, false);
}

function resolveStaffBarrage(e: Encounter, _a: Combatant, t: Combatant): void {
  e.magus.staffCharges--;
  e.canCascade = true;
  damage(e, t, e.roll(4) + 1, false, false);
}

/** Spend a slot of the highest rank left and return that rank. Sustaining Steel heals from it. */
function expendHighestSlot(e: Encounter, a: Combatant): number {
  const rank = a.slots.findLastIndex(n => n > 0);
  a.slots[rank]--;
  if (a.has('Sustaining Steel') && a.hp > 0 && a.hp < a.maxHp) {
    const healed = Math.min(a.cascade ? rank * 2 : rank, a.maxHp - a.hp);
    a.hp += healed;
    e.history.push(`${a.name} · Sustaining Steel +${healed} HP`);
  }
  return rank;
}

/** A Spellstrike with a 15-foot cone spell, which every enemy in the area saves against. */
function resolveExpansiveSpellstrike(e: Encounter, a: Combatant, t: Combatant): void {
  const { degree, map } = spellstrike(e, a, t, a.sides);
  // Only a critical failure on the Strike disrupts the area spell.
  if (degree === Degree.CriticalFailure) return;

  const slotted = a.slots.some(n => n > 0);
  const rank = slotted ? expendHighestSlot(e, a) : e.rank;
  const amount = slotted ? e.roll(6, rank * 2) : e.roll(4, e.rank + 1);

  for (const victim of livingFoes(e).filter(u => u === t || inCone(e, a, t.at, u))) resolveBasicSave(e, a, victim, amount, 'reflex');

  if (degree >= Degree.Success) recordSpellstrikeHit(e, t, { rank, slotted, map });
}

/** A Spellstrike with Ignition, optionally against an off-guard target or splashing its neighbours. */
function resolveVariantSpellstrike(e: Encounter, a: Combatant, t: Combatant, sides: number, offGuard: boolean, splash: boolean): void {
  const { degree, crit, map } = spellstrike(e, a, t, sides, offGuard);
  if (degree < Degree.Success) return;

  deliverIgnition(e, a, t, crit);

  if (splash) {
    const amount = (e.level >= DEVASTATING_SPLASH_HIGH_LEVEL ? DEVASTATING_SPLASH_HIGH : DEVASTATING_SPLASH_BASE) + magusCascadeDamage(e, a, 'main', false);
    for (const foe of livingFoes(e).filter(u => u !== t && u.at.feet(t.at) <= 5)) damage(e, foe, amount, false, false);
  }

  recordSpellstrikeHit(e, t, { rank: e.rank, slotted: false, map });
}

/** A Spellstrike with a scroll of Hydraulic Push at the highest rank: 3d6, plus 2d6 per rank above 1. */
function resolveStrikersScroll(e: Encounter, a: Combatant, t: Combatant): void {
  e.magus.scrollUsed = true;
  const { degree, crit } = spellstrike(e, a, t, a.sides);
  if (degree < Degree.Success) return;

  if (t.hp > 0) damage(e, t, e.roll(6, 2 * e.rank + 1) * (crit ? 2 : 1), false, crit);
  if (t.hp > 0) pushTargetAway(e, a, t, crit ? 2 : 1);
}

/** Push a target in a straight line until something blocks it. */
function pushTargetAway(e: Encounter, source: Combatant, target: Combatant, squares: number): void {
  const dx = Math.sign(target.at.x - source.at.x);
  const dy = Math.sign(target.at.y - source.at.y);
  if (dx === 0 && dy === 0) return;

  const occupied = new Set(e.order.filter(u => u !== target && u.hp > 0).map(u => u.at));
  let moved = 0;
  while (moved < squares) {
    const next = sq(target.at.x + dx, target.at.y + dy);
    if (!e.board.moves(target.at, 10, false, new Set(), occupied).has(next)) break;
    target.at = next;
    moved++;
  }
  if (moved > 0) e.history.push(`${target.name} pushed ${moved * 5} ft`);
}

function resolveSpellCrash(e: Encounter, a: Combatant): void {
  a.charged = false;
  e.canCascade = true;
  const rank = expendHighestSlot(e, a);
  const amount = e.roll(10, rank);
  e.history.push(`${a.name} · Spell Crash (rank ${rank})`);
  for (const victim of livingFoes(e).filter(u => u.at.feet(a.at) <= SPELL_CRASH_EMANATION_FEET))
    resolveBasicSave(e, a, victim, amount, 'reflex');
}

/** A Spellstrike with Blazing Bolt from the staff: 2d6 fire per spell rank. */
function resolveStaffSpellstrike(e: Encounter, a: Combatant, t: Combatant): void {
  const rank = staffSpellRank(e);
  e.magus.staffCharges -= rank;
  const { degree, crit, map } = spellstrike(e, a, t, a.sides);
  if (degree < Degree.Success) return;

  if (t.hp > 0) damage(e, t, adjust(e, t, 'Fire', e.roll(6, rank * 2) * (crit ? 2 : 1)), false, crit);
  recordSpellstrikeHit(e, t, { rank, slotted: true, map });
}

/** Strike two adjacent enemies at the same penalty, then deliver Ignition to each one hit. */
function resolveSpellSwipe(e: Encounter, a: Combatant, t1: Combatant, t2: Combatant): void {
  const map = e.attacks;
  a.charged = false;
  e.canCascade = true;
  const first = weaponStrike(e, a, t1, { sides: a.sides, map });
  const second = weaponStrike(e, a, t2, { sides: a.sides, map });
  e.attacks = map + 2;

  for (const [target, degree] of [[t1, first], [t2, second]] as const) {
    if (degree < Degree.Success) continue;
    deliverIgnition(e, a, target, degree === Degree.CriticalSuccess);
    recordSpellstrikeHit(e, target, { rank: e.rank, slotted: false, map }, true);
  }
}

/** A spell attack that carries the last Spellstrike's spell to a new target, at that Strike's penalty. */
function resolveCascadingRay(e: Encounter, a: Combatant, t: Combatant, last: SpellstrikeRecord): void {
  const mod = a.spellDc - 10 + attackPenalty(last.map);
  const targetAc = t.ac - consumeKnowledgeDefPenalty(e, t);
  e.attacks++;

  const degree = e.check(e.roll(20), mod, targetAc, t);
  if (degree < Degree.Success) return;
  const crit = degree === Degree.CriticalSuccess;
  damage(e, t, e.roll(last.slotted ? 8 : 4, last.rank) * (crit ? 2 : 1), false, crit);
}

function tryReactiveStrike(e: Encounter, trigger: Combatant, cause: 'move' | 'shoot'): boolean {
  ensureInit(e);
  const m = magusUnit(e);
  if (!m || m.hp <= 0 || !m.reaction || !m.has('Reactive Strike') || !m.at.inReach(trigger.at, m.reach)) return false;

  if (!reacts(e, m, 'Reactive Strike', `${trigger.name} is about to ${cause} within reach.`)) return false;
  m.reaction = false;
  e.history.push(`${m.name} · Reactive Strike → ${trigger.name}`);
  weaponStrike(e, m, trigger, { sides: m.sides, map: 0 });
  return trigger.hp <= 0;
}
