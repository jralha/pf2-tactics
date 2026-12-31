import { afflictionEnfeebled } from './afflictions';
import { clericExtraWeaponDamage } from './cleric';
import { investigatorAttackMod, investigatorTargetAcMod } from './investigator';
import { chassisFor } from './chassis';
import { attackPenalty, Degree, resolveCheck } from './checks';
import { attackDie, damage, type Hit, isOffGuard, type PreAttack, provoke, seesTarget, spendAim, targetAt as livingAt } from './combat';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import { fighterAfterBlock } from './fighter';
import { sq, type Square, type Travel } from './grid';
import { ActionLost, type EnemyAttack, type Option } from './types';
import { boilingBlood } from './monsters';
import { reacts } from './reactions';

const LEAP_FEET = 10;
const FIST_DIE_SIDES = 4;
const SHIELD_STRIKE_DIE_SIDES = 6;
const PROUD_NAIL_SECOND_DIE_LEVEL = 10;
const EXPERT_ATHLETICS_LEVEL = 3;
const MASTER_ATHLETICS_LEVEL = 7;
const ARMOR_POTENCY_LEVEL = 5;
const SHIELD_ITEM_BONUS_LEVEL_1 = 4;
const SHIELD_ITEM_BONUS_LEVEL_2 = 10;
const DIE_LADDER = [4, 6, 8, 10, 12];

const COVERING_STANCE = 'Covering Stance';
const HAMPERING_STANCE = 'Hampering Stance';

/** Everything the Guardian's feats track during a battle. Combatants are stored by id. */
export class GuardianState {
  stance: string | null = null;
  chargeId: number | null = null;
  coveringAllyId: number | null = null;
  /** Only one flourish action is allowed each turn. */
  flourishUsed = false;
  tempHp = 0;
  armoredCourageUsed = false;
  toughCookieUsed = false;
  shoulderCheckTargetId: number | null = null;
  shoulderCheckUntilEndOfNextTurn = false;
  shoulderCheckCarryOver = false;
  lockedDownTargetId: number | null = null;
  bellyFlopTargetId: number | null = null;
  /** Taunted foes, oldest first. */
  tauntedIds: number[] = [];
  /** Foes that attacked someone else while taunted. */
  readonly tauntIgnoredIds = new Set<number>();
  readonly stupefied = new Map<number, number>();
  readonly stunned = new Map<number, number>();
  readonly disarmedPenalty = new Map<number, number>();
  readonly disarmedDroppedIds = new Set<number>();
  readonly attritionLockoutIds = new Set<number>();
  readonly stompOffGuardIds = new Set<number>();
  readonly clumsy = new Map<number, number>();
}

// Status

/** Temporary Hit Points from Armored Courage or Tough Cookie. */
export const guardianTempHp = (e: Encounter): number => e.guardian.tempHp;

/** The active stance, or null when there is none or the Guardian is down. */
export function guardianStance(e: Encounter): string | null {
  return livingGuardian(e) ? e.guardian.stance : null;
}

/** The ally protected by the Bodyguard feat, or null without the feat. */
export function guardianCharge(e: Encounter): Combatant | null {
  const guard = findGuardian(e);
  if (!guard || !guard.has('Bodyguard')) return null;
  const { chargeId } = e.guardian;
  if (chargeId !== null) return e.order.find(u => u.id === chargeId) ?? null;
  const charge = e.order
    .filter(u => !u.hostile && u !== guard)
    .sort((a, b) => a.maxHp - b.maxHp || a.id - b.id)[0] ?? null;
  e.guardian.chargeId = charge?.id ?? null;
  return charge;
}

/** The adjacent ally receiving lesser cover (+1 AC) from Covering Stance. */
export function guardianCoveredAlly(e: Encounter): Combatant | null {
  const guard = livingGuardian(e);
  const { stance, coveringAllyId } = e.guardian;
  if (!guard || stance !== COVERING_STANCE || coveringAllyId === null) return null;
  return e.order.find(u => u.id === coveringAllyId && u.hp > 0 && guard.at.feet(u.at) <= 5) ?? null;
}

/** Stupefied value from Shield Wallop. It lowers spell attacks and save DCs. */
export const guardianStupefied = (e: Encounter, unit: Combatant): number => e.guardian.stupefied.get(unit.id) ?? 0;

/** Stunned value from Ring Their Bell, spent when the creature's turn starts. */
export const guardianStunnedValue = (e: Encounter, unit: Combatant): number => e.guardian.stunned.get(unit.id) ?? 0;

/** Whether Lock Down keeps a creature inside the Guardian's reach. */
export function guardianIsLockedDown(e: Encounter, unit: Combatant): boolean {
  return e.guardian.lockedDownTargetId === unit.id && livingGuardian(e) !== undefined;
}

/** Whether a creature is pinned under the Guardian's Belly Flop. */
export function guardianIsImmobilized(e: Encounter, unit: Combatant): boolean {
  return e.guardian.bellyFlopTargetId === unit.id && livingGuardian(e)?.prone === true;
}

/** Weapon attack penalty (0 or 2) from Disarming Intercept. */
export const guardianDisarmedPenalty = (e: Encounter, unit: Combatant): number => e.guardian.disarmedPenalty.get(unit.id) ?? 0;

/** Whether Shielded Attrition stops a creature reacting to the movement of the Guardian's allies. */
export const guardianIsAttritionLockedOut = (e: Encounter, unit: Combatant): boolean => e.guardian.attritionLockoutIds.has(unit.id);

/** Whether Sure-Footed protects a combatant's AC from clumsy. */
export const guardianIgnoresClumsyAc = (unit: Combatant): boolean => unit.name === 'Guardian' && unit.has('Sure-Footed');

/** Set a combatant's clumsy value. Zero or less removes it. */
export function setGuardianClumsy(e: Encounter, unit: Combatant, value: number): void {
  if (value <= 0) e.guardian.clumsy.delete(unit.id);
  else e.guardian.clumsy.set(unit.id, value);
}

/** AC lost to clumsy, as a positive number. */
export function guardianEffectiveClumsyAcPenalty(e: Encounter, unit: Combatant): number {
  const clumsy = e.guardian.clumsy.get(unit.id) ?? 0;
  if (clumsy <= 0) return 0;
  return guardianIgnoresClumsyAc(unit) ? 0 : clumsy;
}

// Statistics

const chassis = (e: Encounter) => chassisFor('Guardian', e.level);

const findGuardian = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Guardian');

function livingGuardian(e: Encounter): Combatant | undefined {
  const guard = findGuardian(e);
  return guard && guard.hp > 0 ? guard : undefined;
}

function stepDie(sides: number, steps: number): number {
  const index = DIE_LADDER.indexOf(sides);
  if (index < 0) return sides;
  return DIE_LADDER[Math.min(DIE_LADDER.length - 1, Math.max(0, index + steps))];
}

function athleticsMod(e: Encounter, guard: Combatant): number {
  const proficiency = e.level >= MASTER_ATHLETICS_LEVEL ? 6 : e.level >= EXPERT_ATHLETICS_LEVEL ? 4 : 2;
  return chassis(e).str + e.level + proficiency - guard.shaken;
}

function punishingShoveDamage(e: Encounter, crit: boolean): number {
  const rankBonus = e.level >= MASTER_ATHLETICS_LEVEL ? 6 : e.level >= EXPERT_ATHLETICS_LEVEL ? 2 : 0;
  const base = Math.max(1, chassis(e).str + rankBonus);
  return crit ? base * 2 : base;
}

const armorPotencyBonus = (e: Encounter): number => (e.level >= ARMOR_POTENCY_LEVEL ? 1 : 0);

const shieldItemBonus = (e: Encounter): number =>
  e.level >= SHIELD_ITEM_BONUS_LEVEL_2 ? 2 : e.level >= SHIELD_ITEM_BONUS_LEVEL_1 ? 1 : 0;

const hasUnbrokenShield = (guard: Combatant): boolean => guard.shieldHp > Math.trunc(guard.shieldMax / 2);

// Turn structure

/** The Guardian's feat actions available now. */
export function* guardianOptions(e: Encounter): Generator<Option> {
  const a = e.active;
  const g = e.guardian;
  if (a.name !== 'Guardian' || e.actions <= 0 || e.result) return;

  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const melee = foes.filter(u => a.at.inReach(u.at, a.reach)).map(u => u.at);
  const exposedTauntedMelee = foes
    .filter(u => a.at.inReach(u.at, a.reach) && u.exposed && (u.taunted || g.tauntIgnoredIds.has(u.id)))
    .map(u => u.at);

  // Level 1
  if (a.has('Defensive Advance') && !g.flourishUsed && e.actions >= 2 && hasUnbrokenShield(a) && !a.prone) {
    const targets = [...e.moves().keys()].sort(byPosition);
    if (targets.length > 0) yield { name: 'Defensive Advance', cost: 2, targets };
  }
  if (a.has('Punishing Shove') && melee.length > 0) yield { name: 'Shove', cost: 1, targets: melee };
  if (a.has('Shoulder Check') && melee.length > 0) yield { name: 'Shoulder Check', cost: 1, targets: melee };

  // Level 2
  if (a.has(COVERING_STANCE) && g.stance !== COVERING_STANCE) yield { name: COVERING_STANCE, cost: 1, targets: [a.at] };
  if (a.has(HAMPERING_STANCE) && g.stance !== HAMPERING_STANCE) yield { name: HAMPERING_STANCE, cost: 1, targets: [a.at] };
  if (a.has('Shielding Taunt') && !g.flourishUsed && hasUnbrokenShield(a)) {
    const range = a.build!.tauntRangeFeet;
    const targets = foes.filter(u => u.at.feet(a.at) <= range && e.board.lineOfEffect(a.at, u.at)).map(u => u.at);
    if (targets.length > 0) yield { name: 'Shielding Taunt', cost: 1, targets };
  }
  if (a.has('Taunting Strike') && !g.flourishUsed && melee.length > 0) yield { name: 'Taunting Strike', cost: 1, targets: melee };

  // Level 4
  if (a.has('Armored Courage') && !g.armoredCourageUsed) yield { name: 'Armored Courage', cost: 1, targets: [a.at] };
  if (a.has('Flying Tackle') && !g.flourishUsed && e.actions >= 2 && !a.prone) {
    const targets = foes.filter(foe => bestFlyingTackleSquare(e, a, foe) !== null).map(foe => foe.at);
    if (targets.length > 0) yield { name: 'Flying Tackle', cost: 2, targets };
  }
  if (a.has('Proud Nail') && !g.flourishUsed && exposedTauntedMelee.length > 0)
    yield { name: 'Proud Nail', cost: 1, targets: exposedTauntedMelee };
  if (a.has('Shielded Attrition') && hasUnbrokenShield(a))
    yield { name: 'Shielded Attrition', cost: 1, targets: shieldedAttritionTargets(e, a) };

  // Level 6
  if (a.has('Guarded Advance') && hasUnbrokenShield(a) && !a.prone)
    yield { name: 'Guarded Advance', cost: 1, targets: stepTwiceTargets(e, a) };
  if (a.has('Lock Down') && !g.flourishUsed && g.stance === HAMPERING_STANCE && melee.length > 0)
    yield { name: 'Lock Down', cost: 1, targets: melee };
  if (a.has('Ring Their Bell') && !g.flourishUsed && exposedTauntedMelee.length > 0)
    yield { name: 'Ring Their Bell', cost: 1, targets: exposedTauntedMelee };
  if (a.has('Stomp Ground') && e.actions >= 2 && !a.prone && foes.some(f => a.at.feet(f.at) <= 5))
    yield { name: 'Stomp Ground', cost: 2, targets: [a.at] };

  // Level 8
  if (a.has('Juggernaut Charge') && !g.flourishUsed && e.actions >= 2 && !a.prone) {
    const cells = [...e.moves().keys()];
    const targets = foes
      .filter(foe => a.at.inReach(foe.at, a.reach) || cells.some(cell => cell.inReach(foe.at, a.reach)))
      .map(foe => foe.at);
    if (targets.length > 0) yield { name: 'Juggernaut Charge', cost: 2, targets };
  }
  if (a.has('Shield Wallop') && !g.flourishUsed && hasUnbrokenShield(a) && melee.length > 0)
    yield { name: 'Shield Wallop', cost: 1, targets: melee };

  // Level 10
  if (a.has('Belly Flop') && !a.prone) {
    const targets = foes.filter(u => u.prone && a.at.feet(u.at) <= 5).map(u => u.at);
    if (targets.length > 0) yield { name: 'Belly Flop', cost: 1, targets };
  }
  if (a.has('Momentum Strike') && !g.flourishUsed && e.actions >= 2 && melee.length > 0)
    yield { name: 'Momentum Strike', cost: 2, targets: melee };
  if (a.has('Tough Cookie') && !g.toughCookieUsed && e.actions >= 2 && a.hp <= Math.trunc(a.maxHp / 2))
    yield { name: 'Tough Cookie', cost: 2, targets: [a.at] };
}

/**
 * Resolve a Guardian action whose cost is already paid. Returns false for actions the
 * core resolves, after ending any hold that the action breaks.
 */
export function guardianAct(e: Encounter, name: string, at: Square): boolean {
  const a = e.active;
  const g = e.guardian;
  if (a.name !== 'Guardian') return false;
  switch (name) {
    case 'Stride': case 'Crawl': case 'Step': releaseHolds(g); return false;
    case 'Stand': g.bellyFlopTargetId = null; return false;
    case 'Strike': g.lockedDownTargetId = null; return false;
    case 'Taunt': {
      const target = livingAt(e, at);
      e.history.push(`${a.name} · Taunt → ${target.name}`);
      applyTaunt(e, a, target);
      return true;
    }
    case 'Defensive Advance': defensiveAdvance(e, a, at); return true;
    case 'Shove': punishingShove(e, a, at); return true;
    case 'Shoulder Check': shoulderCheck(e, a, at); return true;
    case COVERING_STANCE:
      g.stance = COVERING_STANCE;
      refreshCoveringAlly(e, a);
      e.history.push(`${a.name} · Covering Stance`);
      return true;
    case HAMPERING_STANCE:
      g.stance = HAMPERING_STANCE;
      g.coveringAllyId = null;
      e.history.push(`${a.name} · Hampering Stance`);
      return true;
    case 'Shielding Taunt': shieldingTaunt(e, a, at); return true;
    case 'Taunting Strike': tauntingStrike(e, a, at); return true;
    case 'Armored Courage': armoredCourage(e, a); return true;
    case 'Flying Tackle': flyingTackle(e, a, at); return true;
    case 'Proud Nail': proudNail(e, a, at); return true;
    case 'Shielded Attrition': shieldedAttrition(e, a, at); return true;
    case 'Guarded Advance': guardedAdvance(e, a, at); return true;
    case 'Lock Down': lockDown(e, a, at); return true;
    case 'Ring Their Bell': ringTheirBell(e, a, at); return true;
    case 'Stomp Ground': stompGround(e, a); return true;
    case 'Juggernaut Charge': juggernautCharge(e, a, at); return true;
    case 'Shield Wallop': shieldWallop(e, a, at); return true;
    case 'Belly Flop': bellyFlop(e, a, at); return true;
    case 'Momentum Strike': momentumStrike(e, a, at); return true;
    case 'Tough Cookie': toughCookie(e, a); return true;
    default: return false;
  }
}

/** End effects that last until the end of the Guardian's turn, and choose the covered ally. */
export function guardianOnTurnEnd(e: Encounter, ending: Combatant): void {
  if (ending.name !== 'Guardian') return;
  const g = e.guardian;
  g.stompOffGuardIds.clear();
  if (g.shoulderCheckTargetId !== null) {
    if (g.shoulderCheckUntilEndOfNextTurn && !g.shoulderCheckCarryOver) {
      g.shoulderCheckCarryOver = true;
    } else {
      g.shoulderCheckTargetId = null;
      g.shoulderCheckUntilEndOfNextTurn = false;
      g.shoulderCheckCarryOver = false;
    }
  }
  if (ending.hp > 0 && g.stance === COVERING_STANCE) refreshCoveringAlly(e, ending);
}

/** Reset the Guardian's per-turn effects, or make a stunned or disarmed foe lose actions. */
export function guardianOnTurnStart(e: Encounter, starting: Combatant): void {
  const g = e.guardian;
  if (starting.name === 'Guardian') {
    g.flourishUsed = false;
    g.lockedDownTargetId = null;
    g.attritionLockoutIds.clear();
    g.stupefied.clear();
    g.tauntedIds = [];
    if (starting.hp <= 0) {
      g.stance = null;
      g.coveringAllyId = null;
      g.bellyFlopTargetId = null;
    } else if (g.stance === COVERING_STANCE) {
      g.coveringAllyId = null;
    }
    return;
  }
  if (!starting.hostile) return;

  g.tauntIgnoredIds.delete(starting.id);
  const stunned = guardianStunnedValue(e, starting);
  g.stunned.delete(starting.id);
  if (stunned > 0) {
    const lost = Math.min(e.actions, stunned);
    e.actions -= lost;
    e.history.push(`${starting.name} · Stunned ${stunned} (−${lost} actions)`);
  }
  g.disarmedPenalty.delete(starting.id);
  if (g.disarmedDroppedIds.delete(starting.id) && e.actions > 0) {
    e.actions--;
    e.history.push(`${starting.name} · retrieves disarmed weapon`);
  }
}

// Movement and attack hooks

/**
 * Legal movement for a combatant. Belly Flop stops a foe, Hampering Stance makes the squares
 * around the Guardian difficult terrain for foes, and Lock Down keeps a foe within reach.
 */
export function guardianMoves(
  e: Encounter, unit: Combatant, speed: number, odd: boolean, allies: Set<Square>, foes: Set<Square>, light: boolean | ((at: Square) => boolean) = false,
): Map<Square, Travel> {
  const { board } = e;
  const guard = livingGuardian(e);
  if (!unit.hostile || !guard) return board.moves(unit.at, speed, odd, allies, foes, light);
  if (guardianIsImmobilized(e, unit)) return new Map();

  const addedRough = e.guardian.stance === HAMPERING_STANCE
    ? neighbours(guard.at).filter(cell => inBounds(e, cell) && !board.rough.has(cell))
    : [];
  for (const cell of addedRough) board.rough.add(cell);
  let moves: Map<Square, Travel>;
  try {
    moves = board.moves(unit.at, speed, odd, allies, foes, light);
  } finally {
    for (const cell of addedRough) board.rough.delete(cell);
  }
  if (e.guardian.lockedDownTargetId !== unit.id) return moves;
  return new Map([...moves].filter(([cell]) => guard.at.inReach(cell, guard.reach)));
}

/** Reactive Strike when a foe moves or stands within the Guardian's reach. */
export function guardianOnAfterMove(e: Encounter, mover: Combatant, from: Square): void {
  if (!mover.hostile || mover.hp <= 0) return;
  const guard = livingGuardian(e);
  if (!guard || !guard.reaction || !guard.has('Reactive Strike')) return;
  if (!guard.at.inReach(from, guard.reach) || !reacts(e, guard, 'Reactive Strike', `${mover.name} moved within reach.`)) return;
  reactiveStrike(e, guard, mover);
}

/**
 * Apply the Guardian's modifiers before an attack roll. Returns false when a Reactive Strike
 * defeats the attacker first.
 */
export function guardianOnPreAttack(
  e: Encounter, attacker: Combatant, target: Combatant, weapon: boolean, ranged: boolean, flank: boolean, pre: PreAttack,
): boolean {
  const g = e.guardian;
  const guard = findGuardian(e);

  // Ranged attacks made within the Guardian's reach provoke a Reactive Strike.
  if (attacker.hostile && ranged && guard && guard.hp > 0 && guard.reaction &&
    guard.has('Reactive Strike') && guard.at.inReach(attacker.at, guard.reach) && reacts(e, guard, 'Reactive Strike', `${attacker.name} is about to shoot within reach.`)) {
    reactiveStrike(e, guard, attacker);
    if (attacker.hp <= 0) return false;
  }

  // Bodyguard raises the taunt penalty to -2 against the Guardian's charge.
  if (attacker.taunted && target.name !== 'Guardian') {
    g.tauntIgnoredIds.add(attacker.id);
    if (guard && guard.hp > 0 && guard.has('Bodyguard') && target === guardianCharge(e)) pre.mod--;
  }

  if (weapon) pre.mod -= guardianDisarmedPenalty(e, attacker);
  else pre.mod -= guardianStupefied(e, attacker);

  // Off-guard does not stack with other sources of off-guard.
  if (!target.prone && !target.exposed && !flank && isOffGuardTo(e, attacker, target, weapon && !ranged)) pre.acDelta -= 2;

  pre.acDelta -= guardianEffectiveClumsyAcPenalty(e, target);

  // Circumstance bonuses do not stack, so only the best one counts.
  let bestCircumstance = target.shield;
  if (guard && guard.hp > 0 && !target.hostile && target !== guard) {
    if (g.stance === COVERING_STANCE && g.coveringAllyId === target.id && guard.at.feet(target.at) <= 5)
      bestCircumstance = Math.max(bestCircumstance, 1);
    if (attacker.hostile && weapon && ranged && guard.has('Shield From Arrows') &&
      guard.reaction && guard.shield > 0 && !guard.exposed && !guard.prone && guard.at.feet(target.at) <= 5 &&
      reacts(e, guard, 'Shield From Arrows', `${attacker.name} shoots at ${target.name}. Gives them +4 AC.`, bestCircumstance < 4)) {
      guard.reaction = false;
      bestCircumstance = Math.max(bestCircumstance, 4);
      e.history.push(`Guardian · Shield From Arrows → ${target.name} (+4 AC)`);
    }
  }
  pre.acDelta += bestCircumstance - target.shield;
  return true;
}

/**
 * React to an attack roll and return the final degree. Reactive Shield can turn a melee hit
 * into a miss, and the Guardian's next melee attack uses up Shoulder Check's off-guard.
 */
export function guardianOnAttackRolled(
  e: Encounter, attacker: Combatant, target: Combatant, weapon: boolean, ranged: boolean,
  die: number, mod: number, targetAc: number, degree: Degree,
): Degree {
  if (attacker.hostile && weapon && !ranged && target.name === 'Guardian' && degree >= Degree.Success &&
    target.has('Reactive Shield') && target.reaction && target.shield === 0 && hasUnbrokenShield(target) && shieldHelps(e, attacker, target, resolveCheck(die, mod, targetAc + 2), degree)) {
    target.reaction = false;
    target.shield = 2;
    degree = resolveCheck(die, mod, targetAc + 2);
    e.history.push(`Guardian · Reactive Shield · ${Degree[degree]}`);
  }
  if (attacker.name === 'Guardian' && weapon && !ranged) spendShoulderCheck(e, target);
  return degree;
}

/** Whether the Guardian raises a shield against a hit. */
function shieldHelps(e: Encounter, attacker: Combatant, target: Combatant, after: Degree, before: Degree): boolean {
  const change = after === before ? 'would not change that' : after === Degree.Success ? 'makes it a normal hit' : 'makes it a miss';
  return reacts(e, target, 'Reactive Shield', `${attacker.name} ${before === Degree.CriticalSuccess ? 'critically hits' : 'hits'} you. +2 AC ${change}.`, after < before);
}

/** Weapon damage die for an attack. Shield Warfare steps up the Guardian's die. */
export function guardianWeaponSides(_: Encounter, attacker: Combatant, profile: EnemyAttack | null): number {
  if (profile) return profile.sides;
  const steps = attacker.build?.weaponDieSteps ?? 0;
  return attacker.name === 'Guardian' && steps > 0 ? stepDie(attacker.sides, steps) : attacker.sides;
}

/** Redirect damage to the Guardian with Intercept Attack, then apply armor, Shield Block and temporary HP. */
export function guardianMitigateDamage(e: Encounter, hit: Hit, physical: boolean): void {
  if (hit.amount <= 0 || hit.target.hostile) return;
  const guard = findGuardian(e);
  if (!guard) return;
  interceptAttack(e, guard, hit, physical);
  if (hit.target !== guard) return;

  const g = e.guardian;
  if (physical) {
    hit.amount = Math.max(0, hit.amount - 1 - Math.trunc(e.level / 2));
    if (hit.amount > 0 && guard.reaction && guard.shield > 0 && reacts(e, guard, 'Shield Block', `${hit.amount} damage to you. Blocks up to ${guard.hardness}.`)) shieldBlock(e, guard, hit);
  }
  if (hit.amount > 0 && g.tempHp > 0) {
    const absorbed = Math.min(g.tempHp, hit.amount);
    g.tempHp -= absorbed;
    hit.amount -= absorbed;
    e.history.push(`Guardian temp HP absorbed ${absorbed} (${g.tempHp} left)`);
  }
}

/** Take a hit meant for an ally within 10 feet, stepping next to them if needed. */
function interceptAttack(e: Encounter, guard: Combatant, hit: Hit, physical: boolean): void {
  const g = e.guardian;
  const threat = e.active;
  const ally = hit.target;
  const canIntercept = physical || (threat.hostile && guard.build?.interceptsEnergyDamage === true);
  if (!canIntercept || threat === guard || guard === ally || guard.hp <= 0 || !guard.reaction || guard.at.feet(ally.at) > 10) return;
  let step: Square | undefined;
  if (guard.at.feet(ally.at) > 5) {
    if (guard.held) return;
    const occupied = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
    step = [...e.board.moves(guard.at, 5, false, new Set(), occupied).keys()].find(p => p.feet(ally.at) <= 5);
    if (!step) return;
  }
  if (!reacts(e, guard, 'Intercept Attack', `${hit.amount} damage to ${ally.name}, who has ${ally.hp} HP. Take it yourself, less your armor.`)) return;
  if (step) {
    guard.at = step;
    releaseHolds(g);
  }
  hit.target = guard;
  guard.reaction = false;
  e.history.push(physical ? 'Guardian · Intercept Attack' : 'Guardian · Energy Interceptor');

  const movedAlly = guard.has('Get Behind Me!') && moveAllyAway(e, ally, guard, threat, 10, 'Guardian · Get Behind Me!');
  if (!movedAlly && g.stance === COVERING_STANCE && g.coveringAllyId === ally.id)
    moveAllyAway(e, ally, guard, threat, 5, 'Covering Stance · free Step', true);
  if (physical && guard.has('Disarming Intercept') && threat.hostile && threat.hp > 0 && guard.at.feet(threat.at) <= 5)
    freeDisarm(e, guard, threat);
}

function shieldBlock(e: Encounter, guard: Combatant, hit: Hit): void {
  const threat = e.active;
  guard.reaction = false;
  hit.amount = Math.max(0, hit.amount - guard.hardness);
  guard.shieldHp = Math.max(0, guard.shieldHp - hit.amount);
  if (!hasUnbrokenShield(guard)) guard.shield = 0;
  e.history.push(`Shield Block · ${guard.shieldHp} HP${guard.shield === 0 ? ' · broken' : ''}`);
  if (guard.has('Repositioning Block') && threat.hostile && threat.hp > 0 && guard.at.feet(threat.at) <= 5)
    freeReposition(e, guard, threat);
  fighterAfterBlock(e, guard);
}

/** Reflex bonus against areas for an ally next to the Guardian, from Area Armor. */
export function guardianAllyAreaReflexBonus(e: Encounter, target: Combatant): number {
  if (target.hostile) return 0;
  const guard = livingGuardian(e);
  if (!guard || guard === target || !guard.build) return 0;
  const bonus = guard.build.adjacentAllyReflexAuraBonus;
  return bonus <= 0 || guard.at.feet(target.at) > 5 ? 0 : bonus;
}

/**
 * Save DC penalty when a taunted foe uses an area ability that leaves out the Guardian.
 * It is 2 when Bodyguard's charge is among the targets, otherwise 1.
 */
export function guardianTauntSavePenalty(e: Encounter, attacker: Combatant, targets: readonly Combatant[]): number {
  e.guardian.tauntIgnoredIds.add(attacker.id);
  const charge = livingGuardian(e) ? guardianCharge(e) : null;
  return charge && targets.includes(charge) ? 2 : 1;
}

// Feat actions

function defensiveAdvance(e: Encounter, a: Combatant, at: Square): void {
  e.guardian.flourishUsed = true;
  if (hasUnbrokenShield(a)) a.shield = 2;
  if (provoke(e, a, false)) return;
  const travel = e.moves().get(at);
  if (!travel) throw new ActionLost();
  a.at = at;
  e.odd = travel.odd;
  releaseHolds(e.guardian);
  e.history.push(`${a.name} · Defensive Advance ${travel.feet} ft`);

  const target = e.order
    .filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, a.reach))
    .sort((t, u) => t.hp - u.hp || a.at.feet(t.at) - a.at.feet(u.at) || t.id - u.id)[0];
  if (!target) return;
  e.history.push(`${a.name} · Defensive Advance Strike → ${target.name}`);
  meleeStrike(e, a, target, guardianWeaponSides(e, a, null));
}

function punishingShove(e: Encounter, a: Combatant, at: Square): void {
  const t = livingAt(e, at);
  e.history.push(`${a.name} · Shove → ${t.name}`);
  const mod = athleticsMod(e, a) + attackPenalty(e.attacks);
  e.attacks++;
  const degree = e.check(e.roll(20), mod, 10 + t.save('fort'), t, 'fort');
  if (degree >= Degree.Success) {
    const crit = degree === Degree.CriticalSuccess;
    pushTarget(e, a, t, crit ? 10 : 5, false);
    const amount = punishingShoveDamage(e, crit);
    e.history.push(`Punishing Shove · ${amount} bludgeoning`);
    damage(e, t, amount, true, crit);
  } else if (degree === Degree.CriticalFailure) {
    a.prone = true;
    e.history.push(`${a.name} falls prone`);
  }
}

function shoulderCheck(e: Encounter, a: Combatant, at: Square): void {
  const g = e.guardian;
  const t = livingAt(e, at);
  g.lockedDownTargetId = null;
  e.history.push(`${a.name} · Shoulder Check → ${t.name}`);
  const { degree } = meleeStrike(e, a, t, FIST_DIE_SIDES, { agile: true });
  if (degree < Degree.Success || t.hp <= 0) return;
  g.shoulderCheckTargetId = t.id;
  g.shoulderCheckUntilEndOfNextTurn = degree === Degree.CriticalSuccess;
  g.shoulderCheckCarryOver = false;
  e.history.push(g.shoulderCheckUntilEndOfNextTurn
    ? `${t.name} · off-guard to ${a.name} until end of next turn`
    : `${t.name} · off-guard to ${a.name}'s next melee attack`);
}

function shieldingTaunt(e: Encounter, a: Combatant, at: Square): void {
  e.guardian.flourishUsed = true;
  const t = livingAt(e, at);
  if (hasUnbrokenShield(a)) a.shield = 2;
  e.history.push(`${a.name} · Shielding Taunt → ${t.name}`);
  applyTaunt(e, a, t);
}

function tauntingStrike(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  e.history.push(`${a.name} · Taunting Strike → ${t.name}`);
  meleeStrike(e, a, t, guardianWeaponSides(e, a, null));
  if (t.hp > 0) applyTaunt(e, a, t);
}

function armoredCourage(e: Encounter, a: Combatant): void {
  const g = e.guardian;
  g.armoredCourageUsed = true;
  g.tempHp = Math.max(g.tempHp, e.level);
  a.frightened = Math.max(0, a.frightened - 1);
  e.history.push(`${a.name} · Armored Courage · ${g.tempHp} temp HP`);
}

function flyingTackle(e: Encounter, a: Combatant, at: Square): void {
  e.guardian.flourishUsed = true;
  if (provoke(e, a, false)) return;
  const t = livingAt(e, at);
  const land = bestFlyingTackleSquare(e, a, t);
  if (land && land !== a.at) {
    a.at = land;
    e.odd = false;
    releaseHolds(e.guardian);
  }
  e.history.push(`${a.name} · Flying Tackle → ${t.name}`);
  const mod = athleticsMod(e, a) + attackPenalty(e.attacks);
  e.attacks++;
  let degree = e.check(e.roll(20), mod, 10 + t.save('reflex'), t, 'reflex');
  if (degree === Degree.Success) {
    degree = Degree.CriticalSuccess;
    e.history.push('Flying Tackle upgrades Success to CriticalSuccess');
  }
  if (degree === Degree.CriticalSuccess) {
    t.prone = true;
    damage(e, t, e.roll(6), true, false);
  } else if (degree === Degree.CriticalFailure) {
    a.prone = true;
    e.history.push(`${a.name} falls prone`);
  }
}

function proudNail(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  const extraDice = e.level >= PROUD_NAIL_SECOND_DIE_LEVEL ? 2 : 1;
  e.history.push(`${a.name} · Proud Nail → ${t.name} (+${extraDice}d)`);
  meleeStrike(e, a, t, guardianWeaponSides(e, a, null), { extraDice });
}

/** Raise the shield and move up to half Speed. Foes along the way cannot react to allies' movement. */
function shieldedAttrition(e: Encounter, a: Combatant, at: Square): void {
  const g = e.guardian;
  if (hasUnbrokenShield(a)) a.shield = 2;
  const from = a.at;
  const middle = sq(Math.trunc((from.x + at.x) / 2), Math.trunc((from.y + at.y) / 2));
  let lockedCount = 0;
  for (const foe of e.order) {
    if (!foe.hostile || foe.hp <= 0 || g.attritionLockoutIds.has(foe.id)) continue;
    if (![from, at, middle].some(cell => foe.at.inReach(cell, foe.reach))) continue;
    g.attritionLockoutIds.add(foe.id);
    lockedCount++;
  }
  if (at !== a.at) {
    if (provoke(e, a, false)) return;
    const travel = halfSpeedMoves(e, a).get(at);
    if (!travel) throw new ActionLost();
    a.at = at;
    e.odd = travel.odd;
    releaseHolds(g);
  }
  e.history.push(`${a.name} · Shielded Attrition (${lockedCount} reactions locked)`);
}

function guardedAdvance(e: Encounter, a: Combatant, at: Square): void {
  if (hasUnbrokenShield(a)) a.shield = 2;
  if (at !== a.at) {
    a.at = at;
    releaseHolds(e.guardian);
  }
  e.history.push(`${a.name} · Guarded Advance`);
}

function lockDown(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  e.history.push(`${a.name} · Lock Down → ${t.name}`);
  const { degree, dealt } = meleeStrike(e, a, t, guardianWeaponSides(e, a, null));
  if (degree < Degree.Success || dealt <= 0 || t.hp <= 0) return;
  e.guardian.lockedDownTargetId = t.id;
  e.history.push(`${t.name} · locked down inside ${a.name}'s reach`);
}

function ringTheirBell(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  e.history.push(`${a.name} · Ring Their Bell → ${t.name}`);
  const { degree, dealt } = meleeStrike(e, a, t, FIST_DIE_SIDES, { agile: true });
  if (degree < Degree.Success || dealt <= 0 || t.hp <= 0) return;
  let save = e.check(e.roll(20), t.save('fort'), chassis(e).classDc - a.shaken, t, 'fort', true);
  // Incapacitation: a foe of higher level than the Guardian improves its save by one step.
  if (t.monster && t.monster.level > e.level && save < Degree.CriticalSuccess) {
    save++;
    e.history.push(`Incapacitation upgrades ${t.name}'s save to ${Degree[save]}`);
  }
  const stunned = Degree.CriticalSuccess - save;
  if (stunned <= 0) return;
  e.guardian.stunned.set(t.id, Math.max(guardianStunnedValue(e, t), stunned));
  e.history.push(`${t.name} · Stunned ${stunned}`);
}

/** Everyone next to the Guardian, allies included, saves or loses their footing. */
function stompGround(e: Encounter, a: Combatant): void {
  e.history.push(`${a.name} · Stomp Ground`);
  const dc = chassis(e).classDc - a.shaken;
  const victims = e.order.filter(u => u !== a && u.hp > 0 && a.at.feet(u.at) <= 5).sort((t, u) => t.id - u.id);
  for (const victim of victims) {
    const mod = victim.save('reflex') + guardianAllyAreaReflexBonus(e, victim);
    const save = e.check(e.roll(20), mod, dc, victim, 'reflex', true);
    if (save === Degree.CriticalSuccess) continue;
    if (save === Degree.Success) {
      e.guardian.stompOffGuardIds.add(victim.id);
      e.history.push(`${victim.name} · off-guard until end of turn`);
      continue;
    }
    victim.prone = true;
    e.history.push(`${victim.name} · knocked prone`);
    if (save === Degree.CriticalFailure) damage(e, victim, e.roll(6), true, false);
  }
}

/** Stride to a foe and Strike it. On a hit, Stride again and drag it along. */
function juggernautCharge(e: Encounter, a: Combatant, at: Square): void {
  e.guardian.flourishUsed = true;
  let t = livingAt(e, at);
  const start = a.at;
  if (!a.at.inReach(t.at, a.reach)) {
    if (provoke(e, a, false)) return;
    t = livingAt(e, at);
    const approach = bestApproach(e, a, t);
    if (approach) {
      a.at = approach.cell;
      e.odd = approach.travel.odd;
    }
  }
  releaseHolds(e.guardian);

  e.history.push(`${a.name} · Juggernaut Charge → ${t.name}`);
  const { degree, dealt } = meleeStrike(e, a, t, guardianWeaponSides(e, a, null));
  if (degree < Degree.Success || dealt <= 0 || t.hp <= 0) return;
  let dirX = Math.sign(t.at.x - start.x), dirY = Math.sign(t.at.y - start.y);
  if (dirX === 0 && dirY === 0) {
    dirX = Math.sign(t.at.x - a.at.x);
    dirY = Math.sign(t.at.y - a.at.y);
  }
  const drag = findDragDestination(e, a, t, dirX, dirY);
  if (!drag) return;
  a.at = drag.guard;
  t.at = drag.target;
  e.history.push(`Juggernaut Charge · dragged ${t.name} to (${t.at.x},${t.at.y})`);
}

function shieldWallop(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  const sides = stepDie(SHIELD_STRIKE_DIE_SIDES, a.build?.weaponDieSteps ?? 0);
  e.history.push(`${a.name} · Shield Wallop → ${t.name}`);
  const { degree, dealt } = meleeStrike(e, a, t, sides);
  if (degree < Degree.Success || dealt <= 0 || t.hp <= 0) return;
  const value = degree === Degree.CriticalSuccess ? 2 : 1;
  e.guardian.stupefied.set(t.id, Math.max(guardianStupefied(e, t), value));
  e.history.push(`${t.name} · Stupefied ${value}`);
}

function bellyFlop(e: Encounter, a: Combatant, at: Square): void {
  const t = livingAt(e, at);
  a.prone = true;
  e.guardian.lockedDownTargetId = null;
  e.history.push(`${a.name} · Belly Flop → ${t.name}`);
  const { degree } = meleeStrike(e, a, t, FIST_DIE_SIDES, { agile: true, ignoreProne: true });
  if (degree < Degree.Success || t.hp <= 0) return;
  e.guardian.bellyFlopTargetId = t.id;
  e.history.push(`${t.name} · immobilized by Belly Flop`);
}

function momentumStrike(e: Encounter, a: Combatant, at: Square): void {
  const t = beginFlourishStrike(e, at);
  e.history.push(`${a.name} · Momentum Strike → ${t.name}`);
  const { degree, dealt } = meleeStrike(e, a, t, guardianWeaponSides(e, a, null));
  if (degree < Degree.Success || dealt <= 0 || t.hp <= 0) return;
  pushTarget(e, a, t, degree === Degree.CriticalSuccess ? 10 : 5, true);
}

function toughCookie(e: Encounter, a: Combatant): void {
  const g = e.guardian;
  g.toughCookieUsed = true;
  g.tempHp = Math.max(g.tempHp, Math.trunc(a.maxHp / 2));
  e.history.push(`${a.name} · Tough Cookie · ${g.tempHp} temp HP`);
}

// Shared resolution

/** Leaving the square, or being moved, ends Lock Down and Belly Flop. */
function releaseHolds(g: GuardianState): void {
  g.lockedDownTargetId = null;
  g.bellyFlopTargetId = null;
}

/** Spend the turn's flourish, end Lock Down and find the target of a flourish Strike. */
function beginFlourishStrike(e: Encounter, at: Square): Combatant {
  e.guardian.flourishUsed = true;
  e.guardian.lockedDownTargetId = null;
  return livingAt(e, at);
}

/** Taunt a foe. Group Taunt also takes the nearest foes, up to its limit. */
function applyTaunt(e: Encounter, guard: Combatant, primary: Combatant): void {
  const g = e.guardian;
  const limit = guard.build?.maxTauntedTargets ?? 1;
  if (limit <= 1) {
    g.tauntedIds = [primary.id];
  } else {
    if (!g.tauntedIds.includes(primary.id)) g.tauntedIds.push(primary.id);
    const range = guard.build!.tauntRangeFeet;
    const extras = e.order
      .filter(u => u.hostile && u.hp > 0 && !g.tauntedIds.includes(u.id) && u.at.feet(guard.at) <= range)
      .sort((t, u) => t.at.feet(guard.at) - u.at.feet(guard.at) || t.id - u.id);
    for (const extra of extras) {
      if (g.tauntedIds.length >= limit) break;
      g.tauntedIds.push(extra.id);
    }
    while (g.tauntedIds.length > limit) g.tauntedIds.shift();
  }
  for (const unit of e.order) unit.taunted = unit.hostile && unit.hp > 0 && g.tauntedIds.includes(unit.id);
  if (limit > 1 && g.tauntedIds.length > 1) {
    const names = e.order.filter(u => g.tauntedIds.includes(u.id)).map(u => u.name).join(', ');
    e.history.push(`Group Taunt · ${names}`);
  }
}

/** Covering Stance protects the adjacent ally with the fewest Hit Points. */
function refreshCoveringAlly(e: Encounter, guard: Combatant): void {
  const ally = e.order
    .filter(u => !u.hostile && u !== guard && u.hp > 0 && guard.at.feet(u.at) <= 5)
    .sort((t, u) => t.hp - u.hp || t.id - u.id)[0];
  e.guardian.coveringAllyId = ally?.id ?? null;
}

/** Off-guard from Stomp Ground (to everyone) or Shoulder Check (to the Guardian's melee attacks). */
function isOffGuardTo(e: Encounter, attacker: Combatant, target: Combatant, melee: boolean): boolean {
  return e.guardian.stompOffGuardIds.has(target.id) ||
    (melee && attacker.name === 'Guardian' && e.guardian.shoulderCheckTargetId === target.id);
}

/** An ordinary hit with Shoulder Check only lasts for one melee attack. */
function spendShoulderCheck(e: Encounter, target: Combatant): void {
  const g = e.guardian;
  if (g.shoulderCheckTargetId === target.id && !g.shoulderCheckUntilEndOfNextTurn) g.shoulderCheckTargetId = null;
}

interface StrikeOptions { extraDice?: number; agile?: boolean; ignoreProne?: boolean; applyMap?: boolean }

/** Resolve a melee Strike made as part of a feat. `dealt` is the damage before the target's defenses. */
function meleeStrike(
  e: Encounter, attacker: Combatant, target: Combatant, sides: number, options: StrikeOptions = {},
): { degree: Degree; dealt: number } {
  const { extraDice = 0, agile = false, ignoreProne = false, applyMap = true } = options;
  let mod = (ignoreProne ? attacker.attack - attacker.frightened : attacker.toHit) + investigatorAttackMod(e, attacker, target, true, false) -
    Math.max(0, afflictionEnfeebled(e, attacker) - attacker.shaken);
  if (applyMap) {
    mod += attackPenalty(e.attacks, agile);
    e.attacks++;
  }
  if (!seesTarget(e, attacker, target)) return { degree: Degree.Failure, dealt: 0 };
  const offGuard = !target.prone && !target.exposed && (isOffGuard(e, attacker, target, true) || isOffGuardTo(e, attacker, target, true));
  const targetAc = target.ac - (offGuard ? 2 : 0) - guardianEffectiveClumsyAcPenalty(e, target) +
    investigatorTargetAcMod(e, attacker, target, offGuard || target.prone || target.exposed);

  const degree = e.check(attackDie(e, attacker), mod, targetAc, target);
  spendAim(attacker);
  if (attacker.name === 'Guardian') spendShoulderCheck(e, target);
  if (degree < Degree.Success) return { degree, dealt: 0 };

  const crit = degree === Degree.CriticalSuccess;
  const hit = e.roll(sides, attacker.dice + extraDice) + attacker.bonus + (attacker.heroic ? 1 : 0) + attacker.level('damageStatus') + clericExtraWeaponDamage(e, attacker, target, false);
  const dealt = Math.max(1, hit) * (crit ? 2 : 1);
  damage(e, target, dealt, true, crit);
  if (crit) boilingBlood(e, attacker, target);
  return { degree, dealt };
}

function reactiveStrike(e: Encounter, guard: Combatant, foe: Combatant): void {
  guard.reaction = false;
  e.history.push(`Guardian · Reactive Strike → ${foe.name}`);
  meleeStrike(e, guard, foe, guardianWeaponSides(e, guard, null), { applyMap: false });
}

/** Disarming Intercept: a free Disarm against the attacker. */
function freeDisarm(e: Encounter, guard: Combatant, attacker: Combatant): void {
  const g = e.guardian;
  const mod = athleticsMod(e, guard) + armorPotencyBonus(e);
  const dc = 10 + attacker.save('reflex');
  e.history.push(`Guardian · Disarming Intercept → ${attacker.name}`);
  switch (e.check(e.roll(20), mod, dc, attacker, 'reflex')) {
    case Degree.CriticalSuccess:
      g.disarmedPenalty.set(attacker.id, 2);
      g.disarmedDroppedIds.add(attacker.id);
      e.history.push(`${attacker.name} · weapon knocked free`);
      break;
    case Degree.Success:
      g.disarmedPenalty.set(attacker.id, 2);
      e.history.push(`${attacker.name} · disarmed (−2 attacks)`);
      break;
    case Degree.CriticalFailure:
      guard.exposed = true;
      e.history.push(`${guard.name} · off-guard from Disarm critical failure`);
      break;
  }
}

/** Repositioning Block: a free Reposition that moves the attacker as far from allies as possible. */
function freeReposition(e: Encounter, guard: Combatant, attacker: Combatant): void {
  const mod = athleticsMod(e, guard) + shieldItemBonus(e);
  const dc = 10 + attacker.save('fort');
  e.history.push(`Guardian · Repositioning Block → ${attacker.name}`);
  const degree = e.check(e.roll(20), mod, dc, attacker, 'fort');
  if (degree < Degree.Success) return;

  const maxFeet = degree === Degree.CriticalSuccess ? 10 : 5;
  const allies = e.order.filter(u => !u.hostile && u !== guard && u.hp > 0);
  const distance = (cell: Square) =>
    allies.length === 0 ? cell.feet(guard.at) : Math.min(...allies.map(ally => cell.feet(ally.at)));
  const best = openCells(e, attacker)
    .filter(cell => attacker.at.feet(cell) <= maxFeet && guard.at.inReach(cell, Math.max(guard.reach, maxFeet)))
    .sort((p, q) => distance(q) - distance(p) || byPosition(p, q))[0];
  if (!best) return;
  attacker.at = best;
  e.history.push(`${attacker.name} · repositioned to (${best.x},${best.y})`);
}

/** Move an ally further from a threat, preferring squares near the Guardian. Returns false if they cannot move. */
function moveAllyAway(
  e: Encounter, ally: Combatant, guard: Combatant, threat: Combatant, maxFeet: number, label: string, avoidRough = false,
): boolean {
  if (ally.held) return false;
  const best = openCells(e, ally)
    .filter(cell => !(avoidRough && e.board.rough.has(cell)) && ally.at.feet(cell) <= maxFeet &&
      cell.feet(threat.at) > ally.at.feet(threat.at))
    .sort((p, q) => q.feet(threat.at) - p.feet(threat.at) || p.feet(guard.at) - q.feet(guard.at) || byPosition(p, q))[0];
  if (!best) return false;
  ally.at = best;
  e.history.push(`${label} · ${ally.name} → (${best.x},${best.y})`);
  return true;
}

/** Push a creature directly away. With `collide`, Momentum Strike hurts a creature in the way. */
function pushTarget(e: Encounter, pusher: Combatant, target: Combatant, maxFeet: number, collide: boolean): void {
  const { walls } = e.board;
  const dx = Math.sign(target.at.x - pusher.at.x), dy = Math.sign(target.at.y - pusher.at.y);
  if (dx === 0 && dy === 0) return;
  for (let step = 0; step < Math.trunc(maxFeet / 5); step++) {
    const next = sq(target.at.x + dx, target.at.y + dy);
    if (!inBounds(e, next) || walls.has(next) || cutsCorner(e, target.at, next)) return;
    const blocker = e.order.find(u => u !== target && u.hp > 0 && u.at === next);
    if (blocker) {
      if (collide && blocker !== pusher) {
        const amount = Math.max(1, 2 * chassis(e).str);
        e.history.push(`Momentum Strike collision → ${blocker.name} (${amount} bludgeoning)`);
        damage(e, blocker, amount, true, false);
      }
      return;
    }
    if (e.order.some(u => u !== target && !u.hostile && u.at === next)) return;
    target.at = next;
  }
}

// Geometry

const byPosition = (p: Square, q: Square): number => p.x - q.x || p.y - q.y;

function inBounds(e: Encounter, p: Square): boolean {
  return p.x >= 0 && p.y >= 0 && p.x < e.board.width && p.y < e.board.depth;
}

function isOpen(e: Encounter, p: Square, occupied: ReadonlySet<Square>): boolean {
  return inBounds(e, p) && !e.board.walls.has(p) && !occupied.has(p);
}

/** Whether a diagonal step passes the corner of a wall. */
function cutsCorner(e: Encounter, from: Square, to: Square): boolean {
  const { walls } = e.board;
  return from.x !== to.x && from.y !== to.y && (walls.has(sq(to.x, from.y)) || walls.has(sq(from.x, to.y)));
}

/** The eight squares around a centre, column by column. Some may be off the board. */
function neighbours(centre: Square): Square[] {
  const result: Square[] = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      if (dx !== 0 || dy !== 0) result.push(sq(centre.x + dx, centre.y + dy));
  return result;
}

/** Squares held by anyone but `ignore`. Downed heroes keep their square, defeated creatures do not. */
function occupiedSquares(e: Encounter, ignore: Combatant): Set<Square> {
  return new Set(e.order.filter(u => u !== ignore && (u.hp > 0 || !u.hostile)).map(u => u.at));
}

/** Every free square a creature could be moved to, excluding its own. */
function openCells(e: Encounter, mover: Combatant): Square[] {
  const occupied = occupiedSquares(e, mover);
  return e.board.cells().filter(cell => cell !== mover.at && !occupied.has(cell));
}

function halfSpeedMoves(e: Encounter, a: Combatant): Map<Square, Travel> {
  if (a.prone || a.held) return new Map();
  const halfSpeed = Math.max(5, Math.trunc(Math.trunc(a.speed / 2) / 5) * 5);
  const allies = new Set(e.order.filter(u => !u.hostile).map(u => u.at));
  const foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return e.board.moves(a.at, halfSpeed, e.odd, allies, foes);
}

function shieldedAttritionTargets(e: Encounter, a: Combatant): Square[] {
  return [...new Set([a.at, ...halfSpeedMoves(e, a).keys()])].sort(byPosition);
}

function stepTwiceTargets(e: Encounter, a: Combatant): Square[] {
  if (a.held) return [a.at];
  const occupied = occupiedSquares(e, a);
  const steps = (from: Square) => neighbours(from)
    .filter(next => isOpen(e, next, occupied) && !e.board.rough.has(next) && !cutsCorner(e, from, next));
  const first = steps(a.at);
  return [...new Set([a.at, ...first, ...first.flatMap(steps)])].sort(byPosition);
}

/** The nearest landing square next to a foe, after a Stride and a Leap. */
function bestFlyingTackleSquare(e: Encounter, a: Combatant, foe: Combatant): Square | null {
  const occupied = occupiedSquares(e, a);
  const takeoffs = [a.at, ...e.moves().keys()];
  return neighbours(foe.at)
    .filter(land => (land === a.at || (!a.held && isOpen(e, land, occupied))) && takeoffs.some(from => from.feet(land) <= LEAP_FEET))
    .sort((p, q) => a.at.feet(p) - a.at.feet(q) || byPosition(p, q))[0] ?? null;
}

/** The cheapest square to reach from which the Guardian can Strike a foe. */
function bestApproach(e: Encounter, a: Combatant, foe: Combatant): { cell: Square; travel: Travel } | null {
  const best = [...e.moves()]
    .filter(([cell]) => cell.inReach(foe.at, a.reach))
    .sort(([p, m], [q, n]) => m.feet - n.feet || byPosition(p, q))[0];
  return best ? { cell: best[0], travel: best[1] } : null;
}

/** Where a Juggernaut Charge ends: as far as possible in the charge direction, with room for both. */
function findDragDestination(
  e: Encounter, guard: Combatant, target: Combatant, dirX: number, dirY: number,
): { guard: Square; target: Square } | null {
  if (guard.held) return null;
  const allies = new Set(e.order.filter(u => !u.hostile && u !== guard).map(u => u.at));
  const otherFoes = new Set(e.order.filter(u => u.hostile && u !== target && u.hp > 0).map(u => u.at));
  const blocked = new Set(e.order.filter(u => u !== guard && u !== target && (u.hp > 0 || !u.hostile)).map(u => u.at));
  const relX = target.at.x - guard.at.x, relY = target.at.y - guard.at.y;

  let best: { guard: Square; target: Square } | null = null;
  let bestScore = 0;
  for (const [cell, travel] of e.board.moves(guard.at, guard.speed, e.odd, allies, otherFoes)) {
    if (blocked.has(cell)) continue;
    let dragged: Square | undefined = sq(cell.x + relX, cell.y + relY);
    if (!isOpen(e, dragged, blocked) || dragged === cell) dragged = neighbours(cell).find(p => isOpen(e, p, blocked));
    if (!dragged) continue;
    const progress = (cell.x - guard.at.x) * dirX + (cell.y - guard.at.y) * dirY;
    const score = progress * 100 + travel.feet;
    if (best === null || score > bestScore || (score === bestScore && byPosition(cell, best.guard) < 0)) {
      best = { guard: cell, target: dragged };
      bestScore = score;
    }
  }
  return best;
}
