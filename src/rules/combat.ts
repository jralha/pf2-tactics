import { afflictionEnfeebled, afflictionOnHit, petrified } from './afflictions';
import { attackPenalty, Degree } from './checks';
import { clericAcBonus, clericExtraWeaponDamage, clericMitigateDamage, clericModifyAttack, clericOnAllyDown, clericOnAttackResolved, clericResistsDisruption, clericWeaponSides } from './cleric';
import type { Combatant } from './combatant';
import { type DamageKind, resolveDefense } from './defenses';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { guardianIsAttritionLockedOut, guardianMitigateDamage, guardianOnAttackRolled, guardianOnPreAttack, guardianWeaponSides } from './guardian';
import { investigatorAfterAttack, investigatorAttackMod, investigatorExtraWeaponDamage, investigatorTargetAcMod } from './investigator';
import { magusCascadeDamage, magusCritical, magusEmergencyTarge, magusIgnoresCover, magusIsMarked, magusMitigateDamage, magusModifyAttack, magusOnAttackResolved, shieldBlock } from './magus';
import { ActionLost, type EnemyAttack } from './types';
import { wizardMitigateDamage, wizardModifyAttack, wizardResistsDisruption } from './wizard';

/** Modifiers that class rules may change before an attack roll. */
export interface AttackRoll { mod: number; targetAc: number }

/** Modifiers known before the target's AC is totalled. */
export interface PreAttack { mod: number; acDelta: number }

/** Damage on its way to a target. A Guardian may redirect or reduce it. */
export interface Hit { target: Combatant; amount: number }

/** The living combatant in a square. The action is lost if a reaction has moved or felled it. */
export function targetAt(e: Encounter, at: Square, when: (u: Combatant) => boolean = u => u.hp > 0): Combatant {
  const target = e.order.find(u => u.at === at && when(u));
  if (!target) throw new ActionLost();
  return target;
}

/** Whether a hero's weapon reaches a creature, within this many range increments for a ranged one. */
export const canStrike = (e: Encounter, a: Combatant, t: Combatant, increments = 1): boolean =>
  a.rangeIncrement > 0 ? a.at.feet(t.at) <= a.rangeIncrement * increments && e.board.lineOfEffect(a.at, t.at) : a.at.inReach(t.at, a.reach);

/** AC bonus from cover. Nearby walls protect the side facing the source. */
export function coverBonus(e: Encounter, from: Square, target: Combatant, ranged: boolean, area = false): number {
  const cover = fullCover(e, from, target, ranged, area);
  return magusIsMarked(e, target) ? Math.trunc(cover / 2) : cover;
}

function fullCover(e: Encounter, from: Square, target: Combatant, ranged: boolean, area: boolean): number {
  if (from === target.at) return 0;
  if (target.takingCover && target.prone && ranged && !area) return 4;
  const dx = from.x - target.at.x, dy = from.y - target.at.y;
  if (target.takingCover && [...e.board.walls].some(w =>
    w.feet(target.at) <= 5 && (w.x - target.at.x) * dx + (w.y - target.at.y) * dy > 0)) return 2;
  if (area || from.feet(target.at) <= 5) return 0;
  const shooter = e.order.find(u => u.at === from);
  const occupied = new Set(e.order.filter(u => u.hp > 0 && !(shooter && magusIgnoresCover(shooter, u))).map(u => u.at));
  return e.board.crossesCreature(from, target.at, occupied) ? 1 : 0;
}

/** Apply a creature's immunities, weaknesses and resistances, logging any change. */
export function adjust(e: Encounter, unit: Combatant, kind: DamageKind, amount: number): number {
  if (!unit.monster || amount <= 0) return amount;
  const adjusted = resolveDefense(unit.monster.speciesName, kind, amount);
  if (adjusted !== amount) e.history.push(`${unit.name} · ${kind} ${amount} → ${adjusted}`);
  return adjusted;
}

/** Electric Arc strikes a second creature in range. */
export function spellTargetsForArc(e: Encounter, first: Combatant, arc: boolean): Combatant[] {
  if (!arc) return [first];
  const { at } = e.active;
  const other = e.order.find(u => u.hostile && u.hp > 0 && u !== first && u.at.feet(at) <= 30 + e.reachBonus &&
    e.board.lineOfEffect(at, u.at) && (e.aims === null || e.aims.includes(u.at)));
  return other ? [first, other] : [first];
}

function isFlanked(e: Encounter, a: Combatant, t: Combatant): boolean {
  return e.order.some(u => u !== a && u.hp > 0 && u.hostile === a.hostile && u.at.inReach(t.at, u.reach) &&
    Math.sign(u.at.x - t.at.x) === Math.sign(t.at.x - a.at.x) &&
    Math.sign(u.at.y - t.at.y) === Math.sign(t.at.y - a.at.y));
}

/**
 * Resolve one attack by the active combatant: a weapon Strike, a spell attack or a Spellstrike.
 * `sharedDie` reuses one d20 for abilities that hit several creatures with a single swing.
 * `bonus` is a status bonus from the activity the Strike belongs to.
 */
export function attack(e: Encounter, t: Combatant, name: string, profile: EnemyAttack | null = null, sharedDie: number | null = null, bonus = 0): Degree {
  const a = e.active;
  const imbued = name === 'Spellstrike';
  const weapon = name === 'Strike' || imbued;
  const strategic = e.devised === t && weapon;
  let mod = weapon ? a.toHit : a.dc - 10 - a.frightened;
  const shot = weapon && profile === null && a.rangeIncrement > 0;
  const ranged = shot || (profile !== null && profile.rangeIncrement > 0) || (!weapon && (name !== 'Ignition' || a.at.feet(t.at) > 5));
  if (profile) {
    mod += profile.attackBonus - a.attack + a.battleCry;
    if (ranged) mod -= 2 * Math.max(0, Math.trunc((a.at.feet(t.at) - 1) / profile.rangeIncrement));
  }
  mod += bonus;
  if (shot) mod -= 2 * Math.trunc((a.at.feet(t.at) - 1) / a.rangeIncrement);
  if (strategic) mod += a.int - a.dex;
  if (a.taunted && t.name !== 'Guardian') { mod--; a.exposed = true; }
  mod += attackPenalty(e.attacks, profile?.isAgile === true);
  const weakened = weapon && !ranged ? afflictionEnfeebled(e, a) : 0;
  if (a.name === 'Guardian' || a.name === 'Magus') mod -= Math.max(0, weakened - a.frightened);
  const prior = e.attacks;
  e.attacks += imbued ? 2 : 1;
  if (imbued) a.charged = false;
  if (!seesTarget(e, a)) return Degree.Failure;
  const flank = weapon && !ranged && !t.prone && !t.exposed && isFlanked(e, a, t);

  const pre: PreAttack = { mod, acDelta: 0 };
  if (!guardianOnPreAttack(e, a, t, weapon, ranged, flank, pre)) return Degree.CriticalFailure;
  const { acDelta } = pre;
  const roll: AttackRoll = { mod: pre.mod + investigatorAttackMod(e, a, t, weapon, strategic), targetAc: 0 };
  roll.targetAc = t.ac - (flank ? 2 : 0) + acDelta +
    investigatorTargetAcMod(e, a, t, flank || t.prone || t.exposed || acDelta < 0);
  const existing = t.shield + Math.max(0, acDelta);
  roll.targetAc += Math.max(0, coverBonus(e, a.at, t, ranged) - existing);
  magusModifyAttack(e, a, t, roll);
  clericModifyAttack(e, a, t, roll);
  wizardModifyAttack(e, a, t, roll);
  const die = strategic ? e.forecast : sharedDie ?? e.roll(20);
  let degree = e.check(die, roll.mod, roll.targetAc);
  degree = magusEmergencyTarge(e, a, t, die, roll, degree);
  degree = guardianOnAttackRolled(e, a, t, weapon, ranged, die, roll.mod, roll.targetAc, degree);
  if (strategic) e.devised = null;
  if (degree < Degree.Success) {
    investigatorAfterAttack(e, a, t, weapon, strategic, degree);
    clericOnAttackResolved(e, a, t, weapon, degree);
    return degree;
  }
  const crit = degree === Degree.CriticalSuccess;
  const multiplier = crit ? 2 : 1;
  if (weapon) resolveWeaponDamage(e, a, t, profile, { ranged, strategic, weakened, crit, multiplier, offGuard: flank || t.prone || t.exposed || acDelta < 0 });
  if ((!weapon || imbued) && t.hp > 0) {
    const fire = imbued || name === 'Ignition';
    const sides = fire && a.at.feet(t.at) <= 5 ? 6 : 4;
    damage(e, t, adjust(e, t, fire ? 'Fire' : 'Other', e.roll(sides, e.rank + 1) * multiplier), false, crit);
    if (crit && fire && t.hp > 0 && resolveDefense(t.monster?.speciesName ?? '', 'Fire', 1) > 0 &&
      e.rank * (sides + 1) > t.fireDice * (t.fireSides + 1)) {
      t.fireDice = e.rank;
      t.fireSides = sides;
    }
  }
  magusOnAttackResolved(e, a, t, name, degree, prior);
  investigatorAfterAttack(e, a, t, weapon, strategic, degree);
  clericOnAttackResolved(e, a, t, weapon, degree);
  return degree;
}

/** A dazzled or blinded creature needs a flat check to hit anything. */
function seesTarget(e: Encounter, a: Combatant): boolean {
  if (!a.blinded && a.dazzled <= 0) return true;
  const dc = a.blinded ? 11 : 5, die = e.roll(20);
  e.history.push(`${a.name} · ${a.blinded ? 'Blinded' : 'Dazzled'} · flat check ${die} vs DC ${dc} · ${die >= dc ? 'sees' : 'misses'}`);
  return die >= dc;
}

interface Swing { ranged: boolean; strategic: boolean; weakened: number; crit: boolean; multiplier: number; offGuard: boolean }

function resolveWeaponDamage(e: Encounter, a: Combatant, t: Combatant, profile: EnemyAttack | null, swing: Swing): void {
  const { ranged, strategic, weakened, crit, multiplier, offGuard } = swing;
  const sides = clericWeaponSides(e, a, guardianWeaponSides(e, a, profile), profile);
  let hit = e.roll(sides, profile?.dice ?? a.dice) + (profile?.bonus ?? a.bonus) +
    a.battleCry + magusCascadeDamage(e, a, 'main', offGuard);
  const pack = a.ability('Pack Attack');
  if (pack && e.order.filter(u => u.hostile && u !== a && u.hp > 0 && u.at.inReach(t.at, u.reach)).length >= 2)
    hit += e.roll(pack.sides, pack.dice);
  if (strategic) hit += e.roll(6, Math.trunc((e.level + 3) / 4));
  hit += clericExtraWeaponDamage(e, a, t, ranged);
  hit += investigatorExtraWeaponDamage(e, a, t, strategic);
  if (a.heroic) hit++;
  if (e.imbueSides > 0) hit += e.roll(e.imbueSides);
  damage(e, t, Math.max(1, hit - weakened) * multiplier + (crit && !profile ? magusCritical(e, a, t) : 0), true, crit);
  if (profile) afflictionOnHit(e, a, t, profile);
  if (crit && a.ability('Draconic Momentum')) a.nextBreath = e.round;
  const effect = profile?.effect;
  if (t.hp <= 0 || !effect) return;
  if (effect.includes('Knockdown') && !t.prone && e.actions > 0) {
    e.actions--;
    t.prone = true;
    e.history.push(`${a.name} · Knockdown → ${t.name}`);
  }
  if (effect.includes('2d6 fire')) damage(e, t, e.roll(6, 2) * multiplier, false, crit);
  if (effect.includes('1d6 cold')) damage(e, t, e.roll(6) * multiplier, false, crit);
}

/** Deal damage, applying class reductions, Ferocity and the dying rules. */
export function damage(e: Encounter, unit: Combatant, amount: number, physical: boolean, crit: boolean): void {
  if (amount <= 0 || petrified(e, unit)) return;
  if (physical) amount = adjust(e, unit, 'Physical', amount);
  const hit: Hit = { target: unit, amount };
  guardianMitigateDamage(e, hit, physical);
  const { target } = hit;
  amount = shieldBlock(e, target, hit.amount, physical);
  amount = magusMitigateDamage(e, target, amount, physical);
  amount = clericMitigateDamage(e, target, amount, physical);
  amount = wizardMitigateDamage(e, target, amount, physical);
  target.hp = Math.max(0, target.hp - amount);
  if (target.hp === 0 && target.reaction && target.wounded < 3 && target.ability('Ferocity')) {
    target.reaction = false;
    target.hp = 1;
    target.wounded++;
    e.history.push(`${target.name} · Ferocity`);
  }
  e.history.push(`${target.name} −${amount} HP · ${target.hp}/${target.maxHp}`);
  if (target.hp > 0 || target.hostile) return;
  target.dying = Math.min(4, target.wounded + (crit ? 2 : 1));
  target.prone = true;
  target.coverSquare = null;
  target.reaction = false;
  clericOnAllyDown(e, target);
  if (target === e.active) { e.actions = 0; return; }
  // A downed hero moves to act just before the combatant that dropped them.
  const attacker = e.active;
  e.order.splice(e.order.indexOf(target), 1);
  e.index = e.order.indexOf(attacker);
  e.order.splice(e.index++, 0, target);
}

/** Reactive Strikes by enemies. Returns true when the triggering action is lost. */
export function provoke(e: Encounter, actor: Combatant, manipulate: boolean): boolean {
  const threats = e.order.filter(u => u.hostile && u.hp > 0 && u.reaction &&
    u.ability('Attack of Opportunity') && u.at.inReach(actor.at, u.reach));
  for (const foe of threats) {
    if (!manipulate && actor.name !== 'Guardian' && guardianIsAttritionLockedOut(e, foe)) continue;
    foe.reaction = false;
    const defies = foe.taunted && actor.name !== 'Guardian';
    if (defies) foe.exposed = true;
    e.history.push(`${foe.name} · Reactive Strike`);
    const degree = e.check(e.roll(20), foe.toHit + foe.battleCry - (defies ? 1 : 0), actor.ac + clericAcBonus(e, actor));
    if (degree < Degree.Success) continue;
    const critical = degree === Degree.CriticalSuccess;
    damage(e, actor, (e.roll(foe.sides, foe.dice) + foe.bonus + foe.battleCry) * (critical ? 2 : 1), true, critical);
    if (actor.hp === 0) return true;
    if (critical && manipulate) {
      if (clericResistsDisruption(e, actor) || (actor.name === 'Wizard' && wizardResistsDisruption(e, actor, true))) continue;
      e.history.push('Manipulate action disrupted');
      return true;
    }
  }
  return false;
}
