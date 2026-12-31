import { basicSave, Degree } from './checks';
import { type AttackRoll, attack, attackDie, damage, isOffGuard, provoke, seesTarget, spendAim, targetAt } from './combat';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import type { Square, Travel } from './grid';
import { drain } from './grimoire';
import { getPrepared, type PreparedEntry } from './spells';
import type { EnemyAttack, Option } from './types';
import { boilingBlood } from './monsters';
import { reacts } from './reactions';

const BASE_FOCUS_POOL = 1;
const MAX_FOCUS_POOL = 3;
const HEAL_TWO_ACTION_FLAT_PER_RANK = 8;
const HEALERS_BLESSING_PER_RANK = 2;
const REBUKE_DEATH_RANGE_FEET = 20;
const REBUKE_DEATH_MIN_DICE = 3;
const REBUKE_DEATH_DIE_SIDES = 6;
const THREE_ACTION_HEAL_EMANATION_FEET = 30;
const DIRECTED_CHANNEL_CONE_FEET = 60;
const VOID_WARP_RANGE_FEET = 30;
const DAZE_RANGE_FEET = 60;
const HEALERS_BLESSING_RANGE_FEET = 30;
const HEAL_RANGED_FEET = 30;
const TOUCH_RANGE_FEET = 5;
const DIVINE_INFUSION_DIE_SIDES = 6;
const DIVINE_INFUSION_HIGH_RANK = 5;
const DIVINE_WEAPON_DIE_SIDES = 4;
const EMBLAZON_ENERGY_DIE_SIDES = 4;
const SANCTIFY_ARMAMENT_DICE = 2;
const SANCTIFY_ARMAMENT_DIE_SIDES = 6;
const MARTYR_DIE_SIDES = 8;
const STEADY_SPELLCASTING_DC = 15;
const CAST_DOWN_SPEED_PENALTY_FEET = 10;
const RAPID_RESPONSE_SPEED_BONUS_FEET = 10;
const ZEALOUS_RUSH_ONE_ACTION_FEET = 10;
const DIVINE_REBUTTAL_HIT_BONUS = 2;
const DIVINE_REBUTTAL_CRIT_BONUS = 3;
const SHIELD_OF_FAITH_AC_BONUS = 1;
const RAISE_SHIELD_AC_BONUS = 2;
const HEAVY_ARMOR_TOTAL_BONUS = 6;
const HEAVY_ARMOR_SPEED_PENALTY_FEET = 5;
const MEDIUM_ARMOR_BONUS = 4;
const MEDIUM_ARMOR_DEX_CAP = 1;
const DIE_LADDER = [4, 6, 8, 10, 12];

/** Everything the Cleric's feats track during one battle. */
export class ClericState {
  initialized = false;
  focus = 0;
  /** Surging Focus has been used. */
  surged = false;
  maxFocus = 0;
  emblazonedShield = false;
  shieldHardness = 0;
  shieldMaxHp = 0;
  shieldHp = 0;
  /** Spellshape waiting for the next action. */
  shape = '';
  /** Spellshape applied to the action being resolved. */
  activeShape = '';
  divineWeaponUsedThisTurn = false;
  castigatingBonus = 0;
  tempHp = 0;
  shieldOfFaith = false;
  /** Id of the unit whose weapon carries Sanctify Armament, or -1. */
  sanctifiedUnitId = -1;
  sapLifeAppliedThisAction = false;
  readonly opposedSanctificationIds = new Set<number>();
  readonly undeadIds = new Set<number>();
  /** Highest Healer's Blessing rank on each unit. */
  readonly healersBlessingRank = new Map<number, number>();
  readonly divineInfusionDice = new Map<number, number>();
  /** Units infused on their own turn, so the bonus lasts through their next one. */
  readonly divineInfusionCarryOver = new Set<number>();
  readonly castDownSlowedIds = new Set<number>();
  readonly enfeebledIds = new Set<number>();
  readonly stunnedIds = new Set<number>();
}

/** Remaining Focus Points for domain spells. */
export function clericFocusPoints(e: Encounter): number { ensureInit(e); return e.cleric.focus; }

/** Focus pool: 1, plus 1 each for Domain Initiate and Advanced Domain, to a maximum of 3. */
export function clericMaxFocusPoints(e: Encounter): number { ensureInit(e); return e.cleric.maxFocus; }

/** Temporary Hit Points from Replenishment of War. */
export function clericTempHp(e: Encounter): number { return e.cleric.tempHp; }

/** Whether Shield of Faith currently grants +1 status AC. */
export function clericShieldOfFaithActive(e: Encounter): boolean { return e.cleric.shieldOfFaith; }

/** Spirit damage added to the Cleric's Strikes this turn by Castigating Weapon. */
export function clericCastigatingWeaponBonus(e: Encounter): number { return e.cleric.castigatingBonus; }

/** Whether Emblazon Armament is on the shield rather than the weapon. */
export function clericEmblazonedShield(e: Encounter): boolean { ensureInit(e); return e.cleric.emblazonedShield; }

/** Remaining Hit Points of the emblazoned shield. */
export function clericShieldHp(e: Encounter): number { ensureInit(e); return e.cleric.shieldHp; }

/** Hardness of the emblazoned shield, including +1 from Emblazon Armament. */
export function clericShieldHardness(e: Encounter): number { ensureInit(e); return e.cleric.shieldHardness; }

/** The living unit whose weapon is blessed by Sanctify Armament. */
export function clericSanctifiedUnit(e: Encounter): Combatant | null {
  const id = e.cleric.sanctifiedUnitId;
  return id >= 0 ? e.order.find(u => u.id === id && u.hp > 0) ?? null : null;
}

/** Put Emblazon Armament on the shield (true) or the weapon (false). */
export function setClericEmblazonedShield(e: Encounter, onShield: boolean): void {
  ensureInit(e);
  e.cleric.emblazonedShield = onShield;
}

/** Mark whether a unit has the sanctification opposed to the Cleric's, such as unholy against holy. */
export function setClericOpposedSanctification(e: Encounter, unit: Combatant, opposed: boolean): void {
  if (opposed) e.cleric.opposedSanctificationIds.add(unit.id);
  else e.cleric.opposedSanctificationIds.delete(unit.id);
}

export function clericHasOpposedSanctification(e: Encounter, unit: Combatant): boolean {
  return e.cleric.opposedSanctificationIds.has(unit.id);
}

/** Mark whether a unit is undead: Heal damages it and living-only effects skip it. */
export function setClericUndead(e: Encounter, unit: Combatant, undead: boolean): void {
  if (undead) e.cleric.undeadIds.add(unit.id);
  else e.cleric.undeadIds.delete(unit.id);
}

export function clericIsUndead(e: Encounter, unit: Combatant): boolean {
  return e.cleric.undeadIds.has(unit.id);
}

/** Extra Hit Points a unit regains from each healing spell through Healer's Blessing. */
export function clericHealersBlessingBonus(e: Encounter, unit: Combatant): number {
  return (e.cleric.healersBlessingRank.get(unit.id) ?? 0) * HEALERS_BLESSING_PER_RANK;
}

/** Extra d6s of vitality damage on a unit's melee Strikes from Divine Infusion. */
export function clericDivineInfusionDice(e: Encounter, unit: Combatant): number {
  return e.cleric.divineInfusionDice.get(unit.id) ?? 0;
}

/** Whether a unit has Cast Down's 10-foot Speed penalty. */
export function clericIsCastDownSlowed(e: Encounter, unit: Combatant): boolean {
  return e.cleric.castDownSlowedIds.has(unit.id);
}

/** Whether a unit is enfeebled 1 from Void Warp. */
export function clericIsEnfeebled(e: Encounter, unit: Combatant): boolean {
  return e.cleric.enfeebledIds.has(unit.id);
}

/** Whether a unit will lose an action on its next turn to Daze. */
export function clericIsStunned(e: Encounter, unit: Combatant): boolean {
  return e.cleric.stunnedIds.has(unit.id);
}

/** AC on top of the Cleric's own: Shield of Faith, and heavy armor from Warpriest's Armor. */
export function clericAcBonus(e: Encounter, unit: Combatant): number {
  if (unit.name !== 'Cleric' || !unit.build || unit.build.selectedFeats.length === 0) return 0;
  let bonus = 0;
  if (e.cleric.shieldOfFaith) bonus += SHIELD_OF_FAITH_AC_BONUS;
  if (unit.has("Warpriest's Armor")) bonus += Math.max(0, HEAVY_ARMOR_TOTAL_BONUS - MEDIUM_ARMOR_BONUS - Math.min(unit.dex, MEDIUM_ARMOR_DEX_CAP));
  return bonus;
}

const clericUnit = (e: Encounter) => e.order.find(u => !u.hostile && u.name === 'Cleric');

/** Set up the focus pool and emblazoned shield the first time they are needed. */
function ensureInit(e: Encounter): void {
  const s = e.cleric;
  if (s.initialized) return;
  s.initialized = true;
  const c = clericUnit(e);
  if (!c) return;

  const bonusFocus = (c.build?.extraFocusPoints ?? 0) + (c.has('Advanced Domain') ? 1 : 0);
  s.maxFocus = Math.min(MAX_FOCUS_POOL, BASE_FOCUS_POOL + bonusFocus);
  s.focus = s.maxFocus;

  if (c.has('Emblazon Armament')) {
    const { level } = e;
    const baseHardness = level >= 10 ? 13 : level >= 7 ? 10 : level >= 4 ? 8 : 5;
    s.shieldHardness = baseHardness + 1;
    s.shieldMaxHp = baseHardness * (level >= 4 ? 8 : 4);
    s.shieldHp = s.shieldMaxHp;
    s.emblazonedShield = c.has('Raise Symbol');
  }
}

function shieldUsable(e: Encounter): boolean {
  const s = e.cleric;
  return s.shieldMaxHp > 0 && s.shieldHp > Math.trunc(s.shieldMaxHp / 2);
}

function stepDie(sides: number, steps: number): number {
  const index = DIE_LADDER.indexOf(sides);
  if (index < 0) return sides;
  return DIE_LADDER[Math.min(DIE_LADDER.length - 1, Math.max(0, index + steps))];
}

/** Heal harms undead, and with Divine Castigation also foes of the opposed sanctification. */
function canDamageWithHeal(e: Encounter, cleric: Combatant, foe: Combatant): boolean {
  return foe.hostile && foe.hp > 0 &&
    (clericIsUndead(e, foe) || (cleric.has('Divine Castigation') && clericHasOpposedSanctification(e, foe)));
}

/** The highest-rank Harm still prepared. */
function findPreparedHarm(e: Encounter, cleric: Combatant): PreparedEntry | null {
  let best: PreparedEntry | null = null;
  for (const entry of getPrepared(e, cleric))
    if (entry.spell.name === 'Harm' && entry.remaining > 0 && cleric.slots[entry.rank] > 0 && (best === null || entry.rank > best.rank))
      best = entry;
  return best;
}

const canBeHealed = (u: Combatant) => !u.hostile && u.hp < u.maxHp && u.dying < 4;

/** Dying allies first, then the lowest Hit Points. */
const byNeed = (x: Combatant, y: Combatant) =>
  Number(y.dying > 0) - Number(x.dying > 0) || x.hp - y.hp || x.id - y.id;

function inCone(origin: Square, aim: Square, candidate: Square, feet: number): boolean {
  if (candidate === origin || origin.feet(candidate) > feet) return false;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, cx = candidate.x - origin.x, cy = candidate.y - origin.y;
  const dot = dx * cx + dy * cy;
  return dot > 0 && dot >= Math.abs(dx * cy - dy * cx);
}

/** Actions granted by the Cleric's feats. */
export function* clericOptions(e: Encounter): Generator<Option> {
  ensureInit(e);
  const a = e.active;
  const s = e.cleric;
  if (a.name !== 'Cleric' || e.actions <= 0 || e.result !== '' || !a.build) return;

  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const allies = e.order.filter(u => !u.hostile && u.hp > 0);
  const injuredAllies = e.order.filter(canBeHealed);
  const meleeFoes = foes.filter(u => a.at.inReach(u.at, a.reach));
  const melee = meleeFoes.map(u => u.at);
  const inRange = (u: Combatant, feet: number) => u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at);

  if (e.shape === '' && s.shape === '') {
    if (a.has('Divine Infusion') && a.font > 0 && injuredAllies.length > 0)
      yield { name: 'Divine Infusion', cost: 1, targets: [a.at] };
    if (a.has('Cast Down') && (findPreparedHarm(e, a) !== null || (a.font > 0 && foes.some(f => canDamageWithHeal(e, a, f)))))
      yield { name: 'Cast Down', cost: 1, targets: [a.at] };
    if (a.has('Martyr') && a.font > 0 && a.hp > 0 && injuredAllies.some(u => u !== a))
      yield { name: 'Martyr', cost: 1, targets: [a.at] };
  }

  if (a.has('Divine Castigation') && a.font > 0) {
    const castigable = (feet: number) => foes.filter(u => canDamageWithHeal(e, a, u) && inRange(u, feet)).map(u => u.at);
    const touch = castigable(Math.max(TOUCH_RANGE_FEET, e.reachBonus));
    if (touch.length > 0) yield { name: 'Heal Castigation (1)', cost: 1, targets: touch };
    if (e.actions >= 2) {
      const ranged = castigable(HEAL_RANGED_FEET + e.reachBonus);
      if (ranged.length > 0) yield { name: 'Heal Castigation (2)', cost: 2, targets: ranged };
    }
  }

  // The later domain feats also unlock the initial domain spell, which a cloistered cleric already has.
  if ((a.has('Domain Initiate') || a.has('Advanced Domain') || a.has('Shield of Faith')) && s.focus > 0) {
    const targets = allies.filter(u => !clericIsUndead(e, u) && inRange(u, HEALERS_BLESSING_RANGE_FEET + e.reachBonus)).map(u => u.at);
    if (targets.length > 0) yield { name: "Healer's Blessing", cost: 1, targets };
  }

  if (a.has('Cantrip Expansion') && e.actions >= 2) {
    const warp = foes.filter(u => !clericIsUndead(e, u) && inRange(u, VOID_WARP_RANGE_FEET + e.reachBonus)).map(u => u.at);
    if (warp.length > 0) yield { name: 'Void Warp', cost: 2, targets: warp };
    const daze = foes.filter(u => inRange(u, DAZE_RANGE_FEET + e.reachBonus)).map(u => u.at);
    if (daze.length > 0) yield { name: 'Daze', cost: 2, targets: daze };
  }

  if (a.has('Channel Smite') && e.actions >= 2 && melee.length > 0) {
    if (findPreparedHarm(e, a) !== null) {
      const targets = meleeFoes
        .filter(u => !clericIsUndead(e, u) || (a.has('Divine Castigation') && clericHasOpposedSanctification(e, u))).map(u => u.at);
      if (targets.length > 0) yield { name: 'Channel Smite (Harm)', cost: 2, targets };
    }
    if (a.font > 0) {
      const targets = meleeFoes.filter(u => canDamageWithHeal(e, a, u)).map(u => u.at);
      if (targets.length > 0) yield { name: 'Channel Smite (Heal)', cost: 2, targets };
    }
  }

  if (a.font > 0 && e.actions >= 3) {
    const affected = (u: Combatant, feet: number) => inRange(u, feet) && (canBeHealed(u) || canDamageWithHeal(e, a, u));
    if (e.order.some(u => affected(u, THREE_ACTION_HEAL_EMANATION_FEET)))
      yield { name: 'Heal (3-Action)', cost: 3, targets: [a.at] };
    if (a.has('Directed Channel')) {
      const aims = [...new Set(e.order.filter(u => u !== a && affected(u, DIRECTED_CHANNEL_CONE_FEET)).map(u => u.at))];
      if (aims.length > 0) yield { name: 'Directed Channel Heal', cost: 3, targets: aims };
    }
  }

  if (a.has('Restorative Strike') && a.font > 0 && e.actions >= 2 && melee.length > 0)
    yield { name: 'Restorative Strike', cost: 2, targets: melee };

  if (a.has('Advanced Domain') && s.focus > 0) {
    const targets = injuredAllies.filter(u => !clericIsUndead(e, u) && inRange(u, REBUKE_DEATH_RANGE_FEET)).map(u => u.at);
    if (targets.length > 0)
      for (let cost = 1; cost <= Math.min(3, e.actions); cost++) yield { name: `Rebuke Death (${cost})`, cost, targets };
  }

  if (a.has('Sanctify Armament')) {
    const targets = allies.filter(u => u.at.feet(a.at) <= TOUCH_RANGE_FEET).map(u => u.at);
    if (targets.length > 0) yield { name: 'Sanctify Armament', cost: 1, targets };
  }

  // Magic Hands only improves the ten-minute Treat Wounds activity, so it has no combat action.
}

/** Resolve a Cleric feat action. Returns false to let the basic rules handle it. */
export function clericAct(e: Encounter, name: string, at: Square): boolean {
  ensureInit(e);
  const a = e.active;
  const s = e.cleric;
  if (a.name !== 'Cleric' || !a.build) return false;

  s.sapLifeAppliedThisAction = false;

  if (name === 'Divine Infusion' || name === 'Cast Down' || name === 'Martyr') {
    s.shape = name;
    s.activeShape = '';
    e.history.push(`${a.name} · ${name}`);
    return true;
  }

  // Any other action uses up the pending spellshape. A basic spellshape chosen afterwards replaces it.
  s.activeShape = e.shape === '' ? s.shape : '';
  s.shape = '';

  switch (name) {
    case 'Raise Symbol':
      if (!a.has('Emblazon Armament') || !s.emblazonedShield) return false;
      a.raisedSymbol = true;
      if (shieldUsable(e)) a.shield = Math.max(a.shield, RAISE_SHIELD_AC_BONUS);
      e.history.push(a.shield >= RAISE_SHIELD_AC_BONUS
        ? `${a.name} · Raise Symbol (shield raised · AC ${a.ac})`
        : `${a.name} · Raise Symbol`);
      return true;
    case 'Heal': case 'Heal touch': return tryResolveSingleHeal(e, a, name, at);
    case 'Heal Castigation (1)': case 'Heal Castigation (2)': healCastigation(e, a, name, at); return true;
    case "Healer's Blessing": healersBlessing(e, a, at); return true;
    case 'Void Warp': voidWarp(e, a, at); return true;
    case 'Daze': daze(e, a, at); return true;
    case 'Channel Smite (Harm)': channelSmiteHarm(e, a, at); return true;
    case 'Channel Smite (Heal)': channelSmiteHeal(e, a, at); return true;
    case 'Heal (3-Action)': healThreeAction(e, a); return true;
    case 'Directed Channel Heal': directedChannelHeal(e, a, at); return true;
    case 'Restorative Strike': restorativeStrike(e, a, at); return true;
    case 'Rebuke Death (1)': rebukeDeath(e, a, at, 1); return true;
    case 'Rebuke Death (2)': rebukeDeath(e, a, at, 2); return true;
    case 'Rebuke Death (3)': rebukeDeath(e, a, at, 3); return true;
    case 'Sanctify Armament': sanctifyArmament(e, a, at); return true;
    default: return false;
  }
}

/** Deadly Simplicity raises the favored weapon's damage die, from d6 to d8. */
export function clericWeaponSides(_e: Encounter, attacker: Combatant, currentSides: number, profile: EnemyAttack | null): number {
  if (profile !== null || attacker.name !== 'Cleric') return currentSides;
  const steps = attacker.build?.weaponDieSteps ?? 0;
  return steps > 0 ? stepDie(currentSides, steps) : currentSides;
}

/** Apply the Cleric's AC bonuses, and the attack penalty of a foe enfeebled by Void Warp. */
export function clericModifyAttack(e: Encounter, attacker: Combatant, target: Combatant, roll: AttackRoll): void {
  roll.targetAc += clericAcBonus(e, target);
  // Enfeebled and frightened are both status penalties, so they do not stack.
  if (attacker.hostile && clericIsEnfeebled(e, attacker) && attacker.frightened === 0) roll.mod -= 1;
}

/** Weapon damage from Cleric feats, added before a critical hit doubles it. */
export function clericExtraWeaponDamage(e: Encounter, attacker: Combatant, target: Combatant, ranged: boolean): number {
  ensureInit(e);
  const s = e.cleric;
  if (attacker.hostile) return !ranged && clericIsEnfeebled(e, attacker) ? -1 : 0;

  let bonus = 0;
  if (attacker.name === 'Cleric' && attacker.build && attacker.build.selectedFeats.length > 0) {
    const emblazonedWeapon = attacker.has('Emblazon Armament') && !s.emblazonedShield;
    // A status bonus, so it does not stack with Heroic Recovery's.
    if (emblazonedWeapon && !attacker.heroic) bonus += 1;
    if (emblazonedWeapon && attacker.has('Emblazon Energy')) bonus += e.roll(EMBLAZON_ENERGY_DIE_SIDES);
    // Divine Weapon deals 2d4 to the opposed sanctification. The first d4 is the imbued die.
    if (e.imbueSides === DIVINE_WEAPON_DIE_SIDES && attacker.has('Divine Weapon') && clericHasOpposedSanctification(e, target))
      bonus += e.roll(DIVINE_WEAPON_DIE_SIDES);
    bonus += s.castigatingBonus;
  }

  const infusionDice = clericDivineInfusionDice(e, attacker);
  if (!ranged && infusionDice > 0) bonus += e.roll(DIVINE_INFUSION_DIE_SIDES, infusionDice);
  if (s.sanctifiedUnitId === attacker.id && clericHasOpposedSanctification(e, target))
    bonus += e.roll(SANCTIFY_ARMAMENT_DIE_SIDES, SANCTIFY_ARMAMENT_DICE);
  return bonus;
}

/** Replenishment of War: temporary Hit Points when the Cleric hits with a weapon. */
export function clericOnAttackResolved(e: Encounter, attacker: Combatant, _target: Combatant, weapon: boolean, degree: Degree): void {
  if (!weapon || attacker.name !== 'Cleric' || degree < Degree.Success || attacker.hp <= 0) return;
  const { build } = attacker;
  if (!attacker.has('Replenishment of War') && !((build?.tempHpOnFavoredHit ?? 0) > 0)) return;

  const half = Math.trunc(e.level / 2);
  const grant = degree === Degree.CriticalSuccess
    ? Math.max(e.level, build?.tempHpOnFavoredCrit ?? e.level)
    : Math.max(half, build?.tempHpOnFavoredHit ?? half);
  if (grant > e.cleric.tempHp) {
    e.cleric.tempHp = grant;
    e.history.push(`${attacker.name} · Replenishment of War (+${grant} temp HP)`);
  }
}

/** Reduce damage to the Cleric with the emblazoned shield, then with temporary Hit Points. */
export function clericMitigateDamage(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  if (amount <= 0 || target.name !== 'Cleric' || !target.build || target.build.selectedFeats.length === 0) return amount;
  ensureInit(e);
  const s = e.cleric;

  const canBlock = physical || target.has('Emblazon Energy');
  if (canBlock && target.has('Emblazon Armament') && s.emblazonedShield &&
    target.shield >= RAISE_SHIELD_AC_BONUS && target.reaction && shieldUsable(e) &&
    reacts(e, target, 'Shield Block', `${amount} damage to you. Blocks up to ${s.shieldHardness}.`)) {
    target.reaction = false;
    amount = Math.max(0, amount - s.shieldHardness);
    s.shieldHp = Math.max(0, s.shieldHp - amount);
    if (!shieldUsable(e)) target.shield = 0;
    e.history.push(`Emblazoned Shield Block · ${s.shieldHp} HP${target.shield === 0 ? ' · broken' : ''}`);
  }

  if (amount > 0 && s.tempHp > 0) {
    const absorbed = Math.min(s.tempHp, amount);
    s.tempHp -= absorbed;
    amount -= absorbed;
    e.history.push(`Cleric temp HP absorbed ${absorbed} (${s.tempHp} left)`);
  }
  return amount;
}

/** Everywhere a hero could Stride with this much Speed. */
function strideMoves(e: Encounter, unit: Combatant, feet: number, odd: boolean): Map<Square, Travel> {
  if (unit.held) return new Map();
  const allies = new Set(e.order.filter(u => !u.hostile && u !== unit).map(u => u.at));
  const foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return e.board.moves(unit.at, feet, odd, allies, foes);
}

/** Fixed order for squares that are otherwise equally good. */
const isBefore = (p: Square, q: Square) => p.x < q.x || (p.x === q.x && p.y < q.y);

/** Rapid Response: when an ally drops, the Cleric spends a reaction to Stride towards them with +10 feet of Speed. */
export function clericOnAllyDown(e: Encounter, downedAlly: Combatant): void {
  if (downedAlly.hostile) return;
  const cleric = clericUnit(e);
  const s = e.cleric;
  if (cleric && cleric !== downedAlly && cleric.hp > 0 && cleric.has('Surging Focus') && !s.surged && s.focus < s.maxFocus && e.board.lineOfEffect(cleric.at, downedAlly.at)) {
    s.surged = true;
    s.focus++;
    e.history.push(`${cleric.name} · Surging Focus · Focus ${s.focus}/${s.maxFocus}`);
  }
  if (!cleric || cleric === downedAlly || cleric.hp <= 0 || !cleric.reaction || cleric.prone) return;
  if (!cleric.has('Rapid Response')) return;

  let bestDist = cleric.at.feet(downedAlly.at);
  if (bestDist <= TOUCH_RANGE_FEET) return;

  const speed = Math.max(5, cleric.speed + RAPID_RESPONSE_SPEED_BONUS_FEET - clericSpeedPenalty(e, cleric));
  let best: Square | null = null;
  let bestTravel = Infinity;
  for (const [cell, { feet }] of strideMoves(e, cleric, speed, false)) {
    const dist = cell.feet(downedAlly.at);
    if (dist < bestDist || (dist === bestDist && best !== null && (feet < bestTravel || (feet === bestTravel && isBefore(cell, best))))) {
      best = cell;
      bestDist = dist;
      bestTravel = feet;
    }
  }

  if (best === null || !reacts(e, cleric, 'Rapid Response', `${downedAlly.name} is down. Stride ${bestTravel} feet towards them.`)) return;
  cleric.reaction = false;
  cleric.at = best;
  e.history.push(`${cleric.name} · Rapid Response → ${downedAlly.name} (${bestTravel} ft)`);
}

/** Steady Spellcasting: a DC 15 flat check to keep a spell that a reaction would disrupt. */
export function clericResistsDisruption(e: Encounter, actor: Combatant): boolean {
  if (actor.name !== 'Cleric' || !actor.build?.grantsSteadySpellcasting) return false;
  const flat = e.roll(20);
  const maintained = flat >= STEADY_SPELLCASTING_DC;
  e.history.push(`${actor.name} · Steady Spellcasting · d20 ${flat} vs ${STEADY_SPELLCASTING_DC} · ${maintained ? 'maintained' : 'disrupted'}`);
  return maintained;
}

/**
 * Divine Rebuttal: Strike a foe in reach that forces allies to save against magic.
 * Returns the circumstance bonus to those saves: 2 on a hit, 3 on a critical hit.
 */
export function clericDivineRebuttal(e: Encounter, source: Combatant, targets: readonly Combatant[]): number {
  const cleric = clericUnit(e);
  if (!cleric || cleric.hp <= 0 || !cleric.reaction || !cleric.has('Divine Rebuttal')) return 0;
  if (!source.hostile || source.hp <= 0 || !cleric.at.inReach(source.at, cleric.reach)) return 0;
  if (!targets.some(u => !u.hostile && u !== cleric && u.hp > 0)) return 0;

  if (!reacts(e, cleric, 'Divine Rebuttal', `${source.name} targets your allies with magic. Strike it to help their saves.`)) return 0;
  cleric.reaction = false;
  e.history.push(`${cleric.name} · Divine Rebuttal → ${source.name}`);
  const degree = favoredWeaponStrike(e, cleric, source);
  if (degree < Degree.Success) return 0;

  const bonus = degree === Degree.CriticalSuccess ? DIVINE_REBUTTAL_CRIT_BONUS : DIVINE_REBUTTAL_HIT_BONUS;
  e.history.push(`${cleric.name} · Divine Rebuttal · allies +${bonus} save`);
  return bonus;
}

/** Effects that follow damage from the Cleric's Harm: Sap Life, Cast Down and Castigating Weapon. */
export function clericOnSaveSpellDamage(e: Encounter, caster: Combatant, spellName: string, rank: number, victim: Combatant, dealt: number, save: Degree): void {
  if (caster.name !== 'Cleric' || spellName !== 'Harm' || dealt <= 0) return;
  const s = e.cleric;
  if (!s.sapLifeAppliedThisAction && (caster.build?.sapLifeHealPerRank ?? 0) > 0 && !clericIsUndead(e, victim) && canSapLife(e, caster)) {
    s.sapLifeAppliedThisAction = true;
    sapLife(e, caster, rank);
  }
  if (s.activeShape === 'Cast Down' && victim.hp > 0) applyCastDown(e, victim, save);
  if (canCastigate(e, caster, victim)) triggerCastigatingWeapon(e, caster, rank);
  if (save === Degree.CriticalFailure && caster.has('Void Siphon') && victim.hp > 0 && !clericIsUndead(e, victim)) drain(e, victim, 1, caster, 'Void Siphon');
}

/** Speed lost to Cast Down (10 feet) and to heavy armor from Warpriest's Armor (5 feet). */
export function clericSpeedPenalty(e: Encounter, unit: Combatant): number {
  return (clericIsCastDownSlowed(e, unit) ? CAST_DOWN_SPEED_PENALTY_FEET : 0) +
    (unit.name === 'Cleric' && unit.has("Warpriest's Armor") ? HEAVY_ARMOR_SPEED_PENALTY_FEET : 0);
}

/** End effects that last until the end of a turn. */
export function clericOnTurnEnd(e: Encounter, ending: Combatant): void {
  const s = e.cleric;
  if (ending.name === 'Cleric') {
    s.shape = '';
    s.activeShape = '';
    s.divineWeaponUsedThisTurn = false;
    s.castigatingBonus = 0;
    s.sapLifeAppliedThisAction = false;
  }
  if (s.divineInfusionDice.has(ending.id) && !s.divineInfusionCarryOver.delete(ending.id))
    s.divineInfusionDice.delete(ending.id);
}

/** End effects that last until the Cleric's next turn, and apply stunned 1 from Daze. */
export function clericOnTurnStart(e: Encounter, starting: Combatant): void {
  ensureInit(e);
  const s = e.cleric;
  if (starting.name === 'Cleric') {
    s.shieldOfFaith = false;
    s.sanctifiedUnitId = -1;
    s.tempHp = 0;
    s.enfeebledIds.clear();
    return;
  }
  if (starting.hostile && s.stunnedIds.delete(starting.id)) {
    e.actions = Math.max(0, e.actions - 1);
    e.history.push(`${starting.name} · Stunned 1 (−1 action)`);
  }
}

/** Single-target Heal when a feat changes it. Returns false when the basic Heal is enough. */
function tryResolveSingleHeal(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const s = e.cleric;
  const build = a.build!;
  const twoActions = name === 'Heal';
  const injured = (u: Combatant) => !u.hostile && u.dying < 4;
  let t = targetAt(e, at, injured);
  const needsCustom = s.activeShape === 'Divine Infusion' || s.activeShape === 'Martyr' ||
    s.healersBlessingRank.has(t.id) ||
    (t === a && a.has('Zealous Rush') && a.reaction) ||
    (t !== a && build.communalHealPerRank > 0 && a.hp >= a.maxHp);
  if (!needsCustom) return false;
  a.font--;
  if (provoke(e, a, true)) return true;
  t = targetAt(e, at, injured);

  e.history.push(`${a.name} · ${name} → ${t.name}`);
  const healRank = e.rank;
  let amount = e.roll(build.healDieSides, healRank) + (twoActions ? healRank * HEAL_TWO_ACTION_FLAT_PER_RANK : 0);

  const blessing = clericHealersBlessingBonus(e, t);
  if (blessing > 0) {
    amount += blessing;
    e.history.push(`Healer's Blessing +${blessing} HP`);
  }

  if (s.activeShape === 'Martyr' && t !== a && a.hp > 0) {
    const lost = Math.min(e.roll(MARTYR_DIE_SIDES, healRank), a.hp);
    a.hp -= lost;
    amount += lost;
    e.history.push(`${a.name} · Martyr −${lost} HP · ${a.hp}/${a.maxHp}`);
    if (a.hp === 0) {
      a.dying = Math.min(4, a.wounded + 1);
      a.prone = true;
      a.reaction = false;
      e.actions = 0;
    }
  }

  applyVitalityHeal(e, t, amount);
  if (e.shape === 'Heroic Recovery' && t !== a) { t.heroic = true; t.prone = false; }

  if (s.activeShape === 'Divine Infusion' && t.hp > 0) {
    const dice = healRank >= DIVINE_INFUSION_HIGH_RANK ? 2 : 1;
    s.divineInfusionDice.set(t.id, Math.max(clericDivineInfusionDice(e, t), dice));
    if (t === a) s.divineInfusionCarryOver.add(t.id);
    e.history.push(`${t.name} · Divine Infusion (+${dice}d6 melee vitality)`);
  }

  tryGrantDivineWeapon(e, a);
  if (t !== a && build.communalHealPerRank > 0) communalHealing(e, a, t, healRank * build.communalHealPerRank, twoActions);
  if (t === a && a.hp > 0) tryZealousRush(e, a, twoActions ? 2 : 1);
  return true;
}

/** Communal Healing restores the caster, or another injured ally in range when the caster has no need of it. */
function communalHealing(e: Encounter, a: Combatant, t: Combatant, communal: number, twoActions: boolean): void {
  if (a.hp > 0 && a.hp < a.maxHp) {
    const restored = Math.min(communal, a.maxHp - a.hp);
    a.hp = Math.min(a.maxHp, a.hp + communal);
    e.history.push(`${a.name} · Communal Healing +${restored} HP`);
    return;
  }
  const range = twoActions ? HEAL_RANGED_FEET + e.reachBonus : Math.max(TOUCH_RANGE_FEET, e.reachBonus);
  const secondary = e.order.filter(u => canBeHealed(u) && u !== t && u !== a && u.at.feet(a.at) <= range).sort(byNeed)[0];
  if (secondary) applyVitalityHeal(e, secondary, communal, true, `${secondary.name} · Communal Healing`);
}

/** A basic Fortitude save against the Cleric's DC. */
const fortitudeSave = (e: Encounter, a: Combatant, t: Combatant) =>
  e.check(e.roll(20), t.save('fort'), a.spellDc, t, 'fort', true);

function healCastigation(e: Encounter, a: Combatant, name: string, at: Square): void {
  a.font--;
  if (provoke(e, a, true)) return;
  const t = targetAt(e, at);
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  const spellRank = e.rank;
  const rolled = e.roll(a.build!.healDieSides, spellRank);
  const save = fortitudeSave(e, a, t);
  const dealt = basicSave(rolled, save);
  damage(e, t, dealt, false, save === Degree.CriticalFailure);
  if (dealt > 0) {
    if (e.cleric.activeShape === 'Cast Down' && t.hp > 0) applyCastDown(e, t, save);
    if (canCastigate(e, a, t)) triggerCastigatingWeapon(e, a, spellRank);
  }
  tryGrantDivineWeapon(e, a);
}

/** Healer's Blessing has no manipulate trait, so it does not provoke. */
function healersBlessing(e: Encounter, a: Combatant, at: Square): void {
  const s = e.cleric;
  const t = targetAt(e, at);
  s.focus--;
  s.healersBlessingRank.set(t.id, Math.max(s.healersBlessingRank.get(t.id) ?? 0, e.rank));
  e.history.push(`${a.name} · Healer's Blessing → ${t.name} (+${clericHealersBlessingBonus(e, t)} HP on heal)`);
  applyShieldOfFaith(e, a);
  if (t === a) tryZealousRush(e, a, 1);
}

function voidWarp(e: Encounter, a: Combatant, at: Square): void {
  if (provoke(e, a, true)) return;
  const t = targetAt(e, at);
  e.history.push(`${a.name} · Void Warp → ${t.name}`);
  const rolled = e.roll(4, e.rank + 1);
  const save = fortitudeSave(e, a, t);
  damage(e, t, basicSave(rolled, save), false, save === Degree.CriticalFailure);
  if (save === Degree.CriticalFailure && t.hp > 0) {
    e.cleric.enfeebledIds.add(t.id);
    e.history.push(`${t.name} · Enfeebled 1`);
  }
}

function daze(e: Encounter, a: Combatant, at: Square): void {
  if (provoke(e, a, true)) return;
  const t = targetAt(e, at);
  e.history.push(`${a.name} · Daze → ${t.name}`);
  const rolled = e.roll(6, Math.trunc((e.rank + 1) / 2));
  const save = e.check(e.roll(20), t.save('will'), a.spellDc, t, 'will', true);
  damage(e, t, basicSave(rolled, save), false, save === Degree.CriticalFailure);
  if (save === Degree.CriticalFailure && t.hp > 0) {
    e.cleric.stunnedIds.add(t.id);
    e.history.push(`${t.name} · Stunned 1`);
  }
}

function channelSmiteHarm(e: Encounter, a: Combatant, at: Square): void {
  const build = a.build!;
  const harm = findPreparedHarm(e, a)!;
  const t = targetAt(e, at);
  harm.remaining--;
  a.slots[harm.rank] = Math.max(0, a.slots[harm.rank] - 1);
  e.history.push(`${a.name} · Channel Smite (Harm R${harm.rank}) → ${t.name}`);

  const degree = attack(e, t, 'Strike');
  if (degree < Degree.Success || t.hp <= 0) return;

  const crit = degree === Degree.CriticalSuccess;
  const amount = e.roll(build.harmDieSides, harm.rank) * (crit ? 2 : 1);
  const living = !clericIsUndead(e, t);
  const opposedSpirit = a.has('Divine Castigation') && clericHasOpposedSanctification(e, t);
  if (living || opposedSpirit) {
    damage(e, t, amount, false, crit);
    if (living && build.sapLifeHealPerRank > 0 && canSapLife(e, a)) sapLife(e, a, harm.rank);
    if (opposedSpirit && a.has('Castigating Weapon')) triggerCastigatingWeapon(e, a, harm.rank);
  }
  tryGrantDivineWeapon(e, a);
}

function channelSmiteHeal(e: Encounter, a: Combatant, at: Square): void {
  const t = targetAt(e, at);
  const spellRank = e.rank;
  a.font--;
  e.history.push(`${a.name} · Channel Smite (Heal R${spellRank}) → ${t.name}`);

  const degree = attack(e, t, 'Strike');
  if (degree < Degree.Success || t.hp <= 0) return;

  if (canDamageWithHeal(e, a, t)) {
    const crit = degree === Degree.CriticalSuccess;
    damage(e, t, e.roll(a.build!.healDieSides, spellRank) * (crit ? 2 : 1), false, crit);
    if (canCastigate(e, a, t)) triggerCastigatingWeapon(e, a, spellRank);
  }
  tryGrantDivineWeapon(e, a);
}

const inAreaHeal = (u: Combatant) => u.hp > 0 || (!u.hostile && u.dying < 4);

function healThreeAction(e: Encounter, a: Combatant): void {
  a.font--;
  if (provoke(e, a, true)) return;
  const spellRank = e.rank;
  const amount = e.roll(a.build!.healDieSides, spellRank);
  e.history.push(`${a.name} · Heal (3-Action) · 30 ft emanation`);
  const creatures = e.order.filter(u => u.at.feet(a.at) <= THREE_ACTION_HEAL_EMANATION_FEET && e.board.lineOfEffect(a.at, u.at) && inAreaHeal(u));
  resolveAreaHeal(e, a, creatures, spellRank, amount);
}

function directedChannelHeal(e: Encounter, a: Combatant, at: Square): void {
  a.font--;
  if (provoke(e, a, true)) return;
  const spellRank = e.rank;
  const amount = e.roll(a.build!.healDieSides, spellRank);
  e.history.push(`${a.name} · Directed Channel Heal · 60 ft cone`);
  const creatures = e.order.filter(u => u !== a && inCone(a.at, at, u.at, DIRECTED_CHANNEL_CONE_FEET) && e.board.lineOfEffect(a.at, u.at) && inAreaHeal(u));
  resolveAreaHeal(e, a, creatures, spellRank, amount);
}

/** Area Heal restores living creatures on both sides, unless Selective Energy excludes them. */
function resolveAreaHeal(e: Encounter, a: Combatant, creatures: Combatant[], spellRank: number, rolled: number): void {
  let exclusionsLeft = a.build?.selectiveEnergyExclusions ?? 0;
  let castigated = false;
  for (const unit of creatures) {
    if (!unit.hostile) {
      if (!clericIsUndead(e, unit) && canBeHealed(unit)) applyVitalityHeal(e, unit, rolled + clericHealersBlessingBonus(e, unit));
    } else if (canDamageWithHeal(e, a, unit)) {
      const save = fortitudeSave(e, a, unit);
      const dealt = basicSave(rolled, save);
      damage(e, unit, dealt, false, save === Degree.CriticalFailure);
      if (dealt > 0 && a.has('Divine Castigation') && clericHasOpposedSanctification(e, unit)) castigated = true;
    } else if (!clericIsUndead(e, unit) && unit.hp > 0 && unit.hp < unit.maxHp) {
      if (exclusionsLeft > 0) {
        exclusionsLeft--;
        e.history.push(`Selective Energy · excluded ${unit.name}`);
      } else {
        const restored = Math.min(rolled, unit.maxHp - unit.hp);
        unit.hp = Math.min(unit.maxHp, unit.hp + rolled);
        e.history.push(`${unit.name} +${restored} HP`);
      }
    }
  }
  if (castigated && a.has('Castigating Weapon')) triggerCastigatingWeapon(e, a, spellRank);
  tryGrantDivineWeapon(e, a);
}

/** Restorative Strike: heal yourself, Strike, and heal a nearby ally on a hit. Its Heal does not provoke. */
function restorativeStrike(e: Encounter, a: Combatant, at: Square): void {
  const t = targetAt(e, at);
  const spellRank = e.rank;
  a.font--;
  e.history.push(`${a.name} · Restorative Strike → ${t.name}`);

  const baseHeal = e.roll(a.build!.healDieSides, spellRank);
  applyVitalityHeal(e, a, baseHeal + clericHealersBlessingBonus(e, a));
  tryGrantDivineWeapon(e, a);

  // The +1 is a status bonus, so it does not stack with Heroic Recovery's.
  const degree = attack(e, t, 'Strike', null, null, a.heroic ? 0 : 1);
  if (degree < Degree.Success) return;

  const ally = e.order
    .filter(u => canBeHealed(u) && u !== a && !clericIsUndead(e, u) &&
      (u.at.feet(t.at) <= TOUCH_RANGE_FEET || u.at.feet(a.at) <= TOUCH_RANGE_FEET))
    .sort(byNeed)[0];
  if (ally) applyVitalityHeal(e, ally, baseHeal + clericHealersBlessingBonus(e, ally), true, `${ally.name} · Restorative Strike`);
}

/** Rebuke Death heals one ally per action spent, without increasing wounded. */
function rebukeDeath(e: Encounter, a: Combatant, at: Square, actionsSpent: number): void {
  e.cleric.focus--;
  if (provoke(e, a, true)) return;
  const dice = Math.max(REBUKE_DEATH_MIN_DICE, e.rank - 1);
  const rolled = e.roll(REBUKE_DEATH_DIE_SIDES, dice);
  e.history.push(`${a.name} · Rebuke Death (${actionsSpent}) · ${dice}d6`);

  const primary = targetAt(e, at, u => !u.hostile && u.dying < 4);
  const extras = e.order
    .filter(u => canBeHealed(u) && u !== primary && !clericIsUndead(e, u) && u.at.feet(a.at) <= REBUKE_DEATH_RANGE_FEET)
    .sort(byNeed).slice(0, actionsSpent - 1);
  const targets = [primary, ...extras];
  for (const ally of targets) applyVitalityHeal(e, ally, rolled + clericHealersBlessingBonus(e, ally), false);

  applyShieldOfFaith(e, a);
  if (targets.length === 1 && primary === a) tryZealousRush(e, a, actionsSpent);
}

function sanctifyArmament(e: Encounter, a: Combatant, at: Square): void {
  const t = e.order.find(u => u.at === at && !u.hostile && u.hp > 0)!;
  e.cleric.sanctifiedUnitId = t.id;
  e.history.push(`${a.name} · Sanctify Armament → ${t.name} (+2d6 spirit vs opposed)`);
}

function applyVitalityHeal(e: Encounter, target: Combatant, amount: number, increaseWounded = true, logPrefix: string | null = null): void {
  if (target.dying > 0) {
    target.dying = 0;
    if (increaseWounded) target.wounded++;
  }
  const restored = Math.min(amount, target.maxHp - target.hp);
  target.hp = Math.min(target.maxHp, target.hp + amount);
  e.history.push(logPrefix === null ? `Restored ${restored} HP` : `${logPrefix} +${restored} HP`);
}

/** Divine Weapon: the first spell each turn adds a d4 to the Cleric's weapon. */
function tryGrantDivineWeapon(e: Encounter, a: Combatant): void {
  if (!a.has('Divine Weapon') || e.cleric.divineWeaponUsedThisTurn) return;
  e.cleric.divineWeaponUsedThisTurn = true;
  e.imbueSides = DIVINE_WEAPON_DIE_SIDES;
}

function applyShieldOfFaith(e: Encounter, a: Combatant): void {
  if (!a.has('Shield of Faith')) return;
  e.cleric.shieldOfFaith = true;
  e.history.push(`${a.name} · Shield of Faith (+1 status AC)`);
}

function applyCastDown(e: Encounter, victim: Combatant, save: Degree): void {
  victim.prone = true;
  if (save === Degree.CriticalFailure) {
    e.cleric.castDownSlowedIds.add(victim.id);
    e.history.push(`${victim.name} · Cast Down · Prone, −10 ft Speed`);
  } else {
    e.history.push(`${victim.name} · Cast Down · Prone`);
  }
}

const canSapLife = (e: Encounter, caster: Combatant) => !clericIsUndead(e, caster) && caster.hp > 0;

function sapLife(e: Encounter, caster: Combatant, rank: number): void {
  const heal = rank * caster.build!.sapLifeHealPerRank;
  const restored = Math.min(heal, caster.maxHp - caster.hp);
  caster.hp = Math.min(caster.maxHp, caster.hp + heal);
  e.history.push(`${caster.name} · Sap Life +${restored} HP`);
}

const canCastigate = (e: Encounter, a: Combatant, victim: Combatant) =>
  a.has('Castigating Weapon') && a.has('Divine Castigation') && clericHasOpposedSanctification(e, victim);

function triggerCastigatingWeapon(e: Encounter, a: Combatant, spellRank: number): void {
  if (spellRank <= e.cleric.castigatingBonus) return;
  e.cleric.castigatingBonus = spellRank;
  e.history.push(`${a.name} · Castigating Weapon (+${spellRank} spirit damage)`);
}

/** Zealous Rush: after a spell on yourself, spend a reaction to Stride towards the nearest foe. */
function tryZealousRush(e: Encounter, a: Combatant, spellActions: number): void {
  if (!a.has('Zealous Rush') || !a.reaction || a.prone || a.hp <= 0) return;
  const nearestFoe = e.order.filter(u => u.hostile && u.hp > 0)
    .sort((x, y) => a.at.feet(x.at) - a.at.feet(y.at) || x.id - y.id)[0];
  if (!nearestFoe) return;

  let bestDist = a.at.feet(nearestFoe.at);
  if (bestDist <= TOUCH_RANGE_FEET) return;

  const fullSpeed = Math.max(5, a.speed + (a.heroic ? 5 : 0) - clericSpeedPenalty(e, a));
  const maxFeet = spellActions >= 2 ? fullSpeed : Math.min(ZEALOUS_RUSH_ONE_ACTION_FEET, fullSpeed);
  let best: Square | null = null;
  let bestTravel: Travel = { feet: 0, odd: false };
  for (const [cell, travel] of strideMoves(e, a, maxFeet, e.odd)) {
    const dist = cell.feet(nearestFoe.at);
    if (dist < bestDist || (dist === bestDist && best !== null &&
      (travel.feet < bestTravel.feet || (travel.feet === bestTravel.feet && isBefore(cell, best))))) {
      best = cell;
      bestDist = dist;
      bestTravel = travel;
    }
  }

  if (best === null || !reacts(e, a, 'Zealous Rush', `Stride ${bestTravel.feet} feet towards ${nearestFoe.name}.`)) return;
  a.reaction = false;
  a.at = best;
  e.odd = bestTravel.odd;
  e.history.push(`${a.name} · Zealous Rush · Stride ${bestTravel.feet} ft`);
}

/** One melee Strike with the deity's favored weapon on another creature's turn. */
function favoredWeaponStrike(e: Encounter, a: Combatant, t: Combatant): Degree {
  if (!seesTarget(e, a, t)) return Degree.Failure;
  const degree = e.check(attackDie(e, a), a.toHit, t.ac - (!t.prone && !t.exposed && isOffGuard(e, a, t, true) ? 2 : 0), t);
  spendAim(a);
  if (degree < Degree.Success) return degree;

  const crit = degree === Degree.CriticalSuccess;
  let hit = e.roll(clericWeaponSides(e, a, a.sides, null), a.dice) + a.bonus;
  if (a.heroic) hit++;
  if (e.imbueSides > 0) hit += e.roll(e.imbueSides);
  hit += a.level('damageStatus') + clericExtraWeaponDamage(e, a, t, false);
  damage(e, t, Math.max(1, hit) * (crit ? 2 : 1), true, crit);
  clericOnAttackResolved(e, a, t, true, degree);
  if (crit) boilingBlood(e, a, t);
  return degree;
}
