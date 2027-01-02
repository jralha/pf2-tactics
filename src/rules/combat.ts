import { afflictionEnfeebled, afflictionOnHit, petrified } from './afflictions';
import { criticalDice, forcefulDamage, runeEffects, specialize, specializes, traitBonus, unnerve, unnervedPenalty, volleyPenalty, heldWeapon, offhandProfile, wielded } from './arms';
import { attackPenalty, Degree, stack } from './checks';
import { clericAcBonus, clericExtraWeaponDamage, clericMitigateDamage, clericModifyAttack, clericOnAllyDown, clericOnAttackResolved, clericResistsDisruption, clericWeaponSides } from './cleric';
import { aid } from './aid';
import { animistResistsDisruption, misfortune, treeShelter } from './animist';
import { sinkTo } from './bard';
import type { Combatant } from './combatant';
import { screened, twirled } from './commander';
import { type DamageKind, resolveDefense } from './defenses';
import { delayed, flameBarrier, type HeldBlow, resistanceLoss } from './domainSpells';
import { druidOnStruck } from './druid';
import { type Condition, cure, ignite, stir } from './effects';
import type { Encounter } from './encounter';
import { fighterAttackMod, fighterDamage, fighterDefend, fighterMitigateDamage, fighterOnAttack, fighterShields } from './fighter';
import { aimOf, RESISTED, type Weapon } from './gear';
import type { Square } from './grid';
import { guardianIsAttritionLockedOut, guardianMitigateDamage, guardianOnAttackRolled, guardianOnPreAttack, guardianWeaponSides } from './guardian';
import { attackBonus, type Blow, braced, classDamage, classMitigate, classPenalty, classSides, classSpecializes, defended, guarded, hasClassOpening, onAttacked, onHarmed, onSettled, seesClearly, settledAttack, steadied } from './hooks';
import { impulseDefense, kineticistAttackMod, kineticistFlanks, kineticistGuard, kineticistHides, kineticistMitigateDamage, kineticistOnStruck, kineticistShelter, kineticistWeaponDamage } from './kineticist';
import { investigatorAfterAttack, investigatorAttackMod, investigatorExtraWeaponDamage, investigatorTargetAcMod } from './investigator';
import { magusCascadeDamage, magusCritical, magusEmergencyTarge, magusIgnoresCover, magusIsMarked, magusMitigateDamage, magusModifyAttack, magusOnAttackResolved, shieldBlock } from './magus';
import { tripped } from './maneuvers';
import { hiddenFrom, notices, reveal } from './stealth';
import { debris } from './schools';
import { boilingBlood, seesThrough, swatProjectile } from './monsters';
import { canSneak, rogueAttackMod, rogueDamage, rogueDefend, rogueFoils, rogueOnAttack, rogueSeesOpening } from './rogue';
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
  // A foe pushed onto a downed hero who then got up shares the square; aim at the other side.
  const found = e.order.filter(u => u.at === at && when(u)), target = found.find(u => u.hostile !== e.active.hostile) ?? found[0];
  if (!target) throw new ActionLost();
  return target;
}

/** Whether a hero's weapon reaches a creature, within this many range increments for a ranged one. */
export const canStrike = (e: Encounter, a: Combatant, t: Combatant, increments = 1): boolean =>
  a.rangeIncrement > 0 ? a.at.feet(t.at) <= a.rangeIncrement * (a.weapon?.short ? 1 : increments) && e.board.lineOfEffect(a.at, t.at) : a.at.inReach(t.at, a.reach);

/** AC bonus from cover. Nearby walls protect the side facing the source. */
export function coverBonus(e: Encounter, from: Square, target: Combatant, ranged: boolean, area = false): number {
  const cover = fullCover(e, from, target, ranged, area);
  return magusIsMarked(e, target) ? Math.trunc(cover / 2) : cover;
}

function fullCover(e: Encounter, from: Square, target: Combatant, ranged: boolean, area: boolean): number {
  return Math.max(debris(e, target), plainCover(e, from, target, ranged, area));
}

function plainCover(e: Encounter, from: Square, target: Combatant, ranged: boolean, area: boolean): number {
  if (from === target.at) return 0;
  if (target.takingCover && target.prone && ranged && !area) return 4;
  const dx = from.x - target.at.x, dy = from.y - target.at.y;
  if (target.takingCover && [...e.board.barriers()].some(w =>
    w.feet(target.at) <= 5 && (w.x - target.at.x) * dx + (w.y - target.at.y) * dy > 0)) return 2;
  if (target.takingCover && e.board.grass.has(target.at)) return 2;
  if (area || from.feet(target.at) <= 5) return 0;
  const shooter = e.order.find(u => u.at === from);
  // Through Spell passes through creatures, and Phalanx Formation leaves allies a clear line.
  if (shooter && shooter === e.active && e.shape === 'Through Spell') return 0;
  const occupied = new Set(e.order.filter(u => u.hp > 0 && !(shooter && (magusIgnoresCover(shooter, u) || (!shooter.hostile && (u.has('Phalanx Formation') || u.armorRunes.includes('Aim-Aiding')))))).map(u => u.at));
  return e.board.crossesCreature(from, target.at, occupied) ? 1 : 0;
}

const ENERGY = new Set<DamageKind>(['Fire', 'Cold', 'Acid', 'Electricity', 'Sonic']);

const WEAKNESS: Partial<Record<DamageKind, Condition>> = { Fire: 'fireWeakness', Cold: 'coldWeakness', Acid: 'acidWeakness', Sonic: 'sonicWeakness', Electricity: 'shockWeakness', Force: 'forceWeakness', Physical: 'weakness' };

/** Weakness and resistance that spells, feats and runes have given a creature. `guard` is resistance worked out elsewhere, and `loss` is taken off it all. */
function temporaryDefense(unit: Combatant, kind: DamageKind, amount: number, guard: number, loss: number): number {
  const soft = WEAKNESS[kind], weakness = soft ? unit.level(soft) : 0;
  const resistance = Math.max(guard, kind === 'Physical' ? unit.level('resistPhysical') : 0, kind === 'Poison' ? unit.level('resistPoison') : 0,
    kind === 'Fire' ? unit.level('resistFire') : 0, kind === 'Cold' ? unit.level('resistCold') : 0, ENERGY.has(kind) ? unit.level('resistEnergy') : 0, kind === 'Force' ? 0 : unit.level('resistAll'),
    unit.armorRunes.some(r => RESISTED[r.match(/^Energy-Resistant \((.+)\)$/)?.[1] ?? ''] === kind) ? 5 : 0);
  return Math.max(0, amount + weakness - Math.max(0, resistance - loss));
}

/** A creature's own defenses, with its resistance lowered by `loss`. */
function innateDefense(e: Encounter, unit: Combatant, kind: DamageKind, amount: number, loss: number): number {
  const through = (n: number) => impulseDefense(e, unit, kind, n) ?? resolveDefense(unit.monster!.speciesName, kind, n);
  // A huge amount tells resistance from immunity.
  const big = 1e6, most = loss > 0 ? through(big) : 0;
  return most > 0 && most < big ? Math.max(0, amount - Math.max(0, big - most - loss)) : through(amount);
}

/** Apply a creature's immunities, weaknesses and resistances, logging any change. */
export function adjust(e: Encounter, unit: Combatant, kind: DamageKind, amount: number): number {
  if (amount <= 0) return amount;
  const loss = resistanceLoss(e, unit), innate = unit.monster ? innateDefense(e, unit, kind, amount, loss) : amount;
  let guard = kineticistGuard(e, unit, kind);
  if (kind === 'Fire') guard = Math.max(guard, flameBarrier(e, unit, innate));
  const adjusted = innate > 0 && (guard > 0 || unit.effects.length > 0 || unit.armorRunes.length > 0) ? temporaryDefense(unit, kind, innate, guard, loss) : innate;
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

export function isFlanked(e: Encounter, a: Combatant, t: Combatant): boolean {
  if (rogueFoils(e, a, t) || a.level('noFlanking') > 0) return false;
  const gang = (u: Combatant) => !a.hostile && (a.has('Gang Up') || u.has('Gang Up'));
  return kineticistFlanks(e, a, t) || e.order.some(u => u !== a && u.hp > 0 && u.level('stasis') === 0 && u.hostile === a.hostile && u.level('noFlanking') === 0 && u.at.inReach(t.at, u.reach) &&
    (gang(u) || (Math.sign(u.at.x - t.at.x) === Math.sign(t.at.x - a.at.x) &&
    Math.sign(u.at.y - t.at.y) === Math.sign(t.at.y - a.at.y))));
}

/** Whether a creature is off-guard against one attacker. */
export const isOffGuard = (e: Encounter, a: Combatant, t: Combatant, melee: boolean): boolean =>
  t.prone || t.exposed || (melee && isFlanked(e, a, t)) || hasOpening(e, a, t, melee);

/** Off-guard to this attacker alone. */
const hasOpening = (e: Encounter, a: Combatant, t: Combatant, melee: boolean): boolean =>
  t.from('offGuardTo', a) || (melee && t.from('offGuardMelee', a)) || a.level('invisible') > 0 || rogueSeesOpening(e, a, t) || hasClassOpening(e, a, t, melee);

/** An attack roll's die. Sure Strike rolls twice and keeps the better result. */
export function attackDie(e: Encounter, a: Combatant, first = e.roll(20)): number {
  first = misfortune(e, a, first);
  if (a.level('sureStrike') === 0) return first;
  const die = Math.max(first, e.roll(20));
  cure(a, 'sureStrike');
  e.history.push(`${a.name} · Sure Strike · keeps ${die}`);
  return die;
}

/** Attacking ends what an attack uses up. */
export function spendAim(a: Combatant): void {
  cure(a, 'guided');
  cure(a, 'invisible', undefined, 'Invisibility');
}

/** How a Strike differs from a plain attack by the active combatant. */
export interface StrikeOptions {
  /** Who attacks, when it is a reaction. */
  by?: Combatant;
  profile?: EnemyAttack | null;
  /** One d20 shared by several targets. */
  die?: number | null;
  bonus?: number;
  /** A fixed multiple attack penalty instead of the running one. */
  penalty?: number;
  /** How many attacks this counts as. Reactions count as none. */
  counts?: number;
  extraDice?: number;
  extraDamage?: number;
  offGuard?: boolean;
  /** Return the damage instead of dealing it, to combine two hits. */
  hold?: boolean;
  /** One damage roll shared by several targets. */
  damageRoll?: { amount: number | null };
  /** The weapon deals force damage. */
  force?: boolean;
  /** The hit was delayed, so the attacker's own turn is over. */
  late?: boolean;
  /** Ignores concealment, and the cover that creatures in the way give. */
  keen?: boolean;
  pastCover?: boolean;
}

/** What a Strike did. */
export interface StrikeResult {
  degree: Degree; dealt: number; offGuard: boolean; sneak: boolean;
  /** The attack roll's total, and what the weapon's own dice came to. */
  total: number; dice: number;
}

/** The last hit or Shove this turn, for actions that build on it. */
export interface Recent {
  id: number; dealt: number; sneak: boolean; melee: boolean; crit: boolean; felled: boolean; shoved: boolean;
  /** Damage type of an unarmed Strike, or empty for a weapon. */
  natural: string;
}

/** Resolve one attack by the active combatant: a weapon Strike, a spell attack or a Spellstrike. */
export const attack = (e: Encounter, t: Combatant, name: string, profile: EnemyAttack | null = null, die: number | null = null, bonus = 0): Degree =>
  strike(e, t, name, { profile, die, bonus }).degree;

/** Shooting far: −2 for each range increment after the first. */
function rangePenalty(e: Encounter, a: Combatant, t: Combatant, increment: number): number {
  const past = Math.max(0, Math.trunc((a.at.feet(t.at) - 1) / increment));
  return past === 1 && steadied(e, a, t) ? 0 : 2 * past;
}

/** The profile of the weapon in the other hand, while the current action uses that one. */
export const gripped = (e: Encounter, a: Combatant): EnemyAttack | null => (e.grip === 'off' && a === e.active && a.offhand ? offhandProfile(a) : null);

/** Resolve one attack with any changes its activity makes. */
export function strike(e: Encounter, t: Combatant, name: string, options: StrikeOptions = {}): StrikeResult {
  const { die: sharedDie = null, bonus = 0 } = options;
  const a = options.by ?? e.active, own = a === e.active;
  const result: StrikeResult = { degree: Degree.CriticalFailure, dealt: 0, offGuard: false, sneak: false, total: 0, dice: 0 };
  const done = (degree: Degree) => { result.degree = degree; return result; };
  // A hero struck down partway through an activity stops attacking.
  if (a.hp <= 0 || t.level('stasis') > 0) return done(Degree.Failure);
  const imbued = name === 'Spellstrike';
  const weapon = name === 'Strike' || imbued;
  const profile = options.profile ?? (weapon && own ? gripped(e, a) : null);
  const arms = weapon ? wielded(a, profile) : null;
  // Devise a Stratagem fixes the die of any Strike, but only a light or ranged weapon makes use of the plan.
  const strategic = own && a.name === 'Investigator' && e.devised === t && weapon, clever = strategic && (!arms || arms.agile || arms.finesse || arms.rangeIncrement > 0);
  let mod = weapon ? a.toHit : a.spellDc - 10;
  const shot = weapon && profile === null && a.rangeIncrement > 0;
  const ranged = shot || (profile !== null && profile.rangeIncrement > 0) || (!weapon && (name !== 'Ignition' || a.at.feet(t.at) > 5));
  if (profile) {
    mod += profile.attackBonus - a.attack + a.battleCry;
    if (ranged) mod -= rangePenalty(e, a, t, profile.rangeIncrement);
  }
  mod += bonus;
  if (shot) mod -= rangePenalty(e, a, t, a.rangeIncrement);
  if (clever) mod += a.int - (arms ? aimOf(arms, a) : a.swing);
  if (arms && ranged) mod -= volleyPenalty(a, t, arms);
  if (a.hostile && weapon) mod -= unnervedPenalty(a, t, !ranged) + (a.level('disarmed') > 0 && profile !== null && profile.name === heldWeapon(a)?.name ? 2 : 0);
  if (a.taunted && t.name !== 'Guardian') { mod--; a.exposed = true; }
  const agile = profile ? profile.isAgile : weapon && a.agile, usual = own ? attackPenalty(e.attacks, agile, a.has('Agile Grace')) : 0;
  mod += options.penalty ?? (usual < 0 && !a.hostile ? classPenalty(e, a, t, agile, usual) : usual);
  const weakened = weapon && !ranged ? afflictionEnfeebled(e, a) : 0;
  if (a.name === 'Guardian' || a.name === 'Magus') mod -= Math.max(0, weakened - a.shaken);
  const prior = e.attacks;
  e.attacks += options.counts ?? (own ? (imbued ? 2 : 1) : 0);
  if (imbued) a.charged = false;
  if (!seesTarget(e, a, t, options.keen || arms?.seeking, ranged)) return done(Degree.Failure);
  const melee = !ranged, helped = own && !a.hostile ? aid(e, a, t) : 0;
  const flank = !t.prone && !t.exposed && (options.offGuard === true || (weapon && melee && isFlanked(e, a, t)) || hasOpening(e, a, t, melee));

  const blow: Blow = { weapon, ranged, profile, own };
  const pre: PreAttack = { mod, acDelta: 0 };
  if (!guardianOnPreAttack(e, a, t, weapon, ranged, flank, pre)) return done(Degree.CriticalFailure);
  const { acDelta } = pre;
  const roll: AttackRoll = { mod: pre.mod + stack(investigatorAttackMod(e, a, t, weapon, strategic), fighterAttackMod(e, a, t), arms && own ? traitBonus(e, arms, t) : 0, attackBonus(e, a, t, blow), helped), targetAc: 0 };
  roll.targetAc = t.ac - (flank ? 2 : 0) + acDelta +
    investigatorTargetAcMod(e, a, t, flank || t.prone || t.exposed || acDelta < 0);
  let circumstance = Math.max(t.shield, t.level('acCircumstance')) + Math.max(0, acDelta);
  const cover = coverBonus(e, a.at, t, ranged);
  const defence = Math.max(arms?.seeking || (options.pastCover && cover === 1) ? 0 : cover, weapon && ranged ? swatProjectile(e, t) : 0, weapon ? rogueDefend(e, a, t) : 0, weapon ? fighterDefend(e, a, t, ranged, flank || t.prone || t.exposed) : 0, defended(e, a, t, { ...blow, offGuard: flank || t.prone || t.exposed }));
  roll.targetAc += Math.max(0, defence - circumstance);
  circumstance = Math.max(circumstance, defence);
  roll.targetAc += Math.max(0, Math.max(t.from('warded', a) ? t.level('warded') : 0, guarded(e, a, t, blow)) - statusAc(e, t));
  if (a.from('cowed', t)) roll.mod -= Math.max(0, 1 - a.shaken);
  roll.mod += rogueAttackMod(e, a, t) + (weapon ? kineticistAttackMod(e, a, t, ranged, profile) : 0);
  magusModifyAttack(e, a, t, roll, handOf(a, profile));
  clericModifyAttack(e, a, t, roll);
  wizardModifyAttack(e, a, t, roll);
  const die = attackDie(e, a, strategic ? e.forecast : sharedDie ?? undefined);
  let degree = e.check(die, roll.mod, roll.targetAc, t);
  degree = magusEmergencyTarge(e, a, t, die, roll, degree);
  if (weapon) degree = fighterShields(e, a, t, melee, { die, mod: roll.mod, ac: roll.targetAc, circumstance }, degree);
  degree = guardianOnAttackRolled(e, a, t, weapon, ranged, die, roll.mod, roll.targetAc, degree);
  degree = settledAttack(e, a, t, blow, degree);
  if (strategic) e.devised = null;
  result.total = die + roll.mod;
  const offGuard = result.offGuard = flank || t.prone || t.exposed || acDelta < 0;
  blow.offGuard = offGuard;
  blow.crit = degree === Degree.CriticalSuccess;
  spendAim(a);
  reveal(e, a);
  t.effects = t.effects.filter(x => !(x.name === NEXT_ATTACK && (x.kind === 'assisted' ? x.source !== a.id : x.source === a.id)));
  const pastSwings = arms && own ? forcefulDamage(e, arms, profile?.dice ?? a.dice) : 0;
  if (arms && own) e.swings.push({ weapon: arms.name, target: t.id, hit: degree >= Degree.Success });
  if (degree < Degree.Success) {
    investigatorAfterAttack(e, a, t, weapon, clever, degree);
    clericOnAttackResolved(e, a, t, weapon, degree);
    if (weapon) { fighterOnAttack(e, a, t, melee, degree); rogueOnAttack(e, a, t, melee, degree, profile, result); }
    onAttacked(e, a, t, blow, degree, 0);
    return done(degree);
  }
  const crit = degree === Degree.CriticalSuccess;
  const multiplier = crit ? 2 : 1;
  const later = weapon && a.hostile && delayed(e, a, t, { profile, ranged, crit, offGuard, weakened });
  if (weapon && !later) resolveWeaponDamage(e, a, t, profile, { ranged, strategic: clever, weakened, crit, multiplier, offGuard, own, arms, forceful: pastSwings, blow }, options, result);
  if (arms && t.hp > 0) runeEffects(e, a, t, arms, crit);
  if (weapon && melee) unnerve(e, a, t);
  if ((!weapon || imbued) && t.hp > 0) {
    const fire = imbued || name === 'Ignition';
    const sides = fire && a.at.feet(t.at) <= 5 ? 6 : 4;
    damage(e, t, adjust(e, t, fire ? 'Fire' : 'Other', (e.roll(sides, e.rank + 1) + a.level('inspired')) * multiplier), false, crit);
    if (crit && fire && t.hp > 0 && resolveDefense(t.monster?.speciesName ?? '', 'Fire', 1) > 0 &&
      e.rank * (sides + 1) > t.fireDice * (t.fireSides + 1)) {
      t.fireDice = e.rank;
      t.fireSides = sides;
    }
  }
  if (arms && crit && !options.force && (specializes(e, a, arms, offGuard && canSneak(a, ranged, profile)) || classSpecializes(e, a, t, arms))) specialize(e, a, t, arms, result);
  if (own && weapon && t.hp <= 0 && a.armorRunes.includes('Advancing')) e.advance = true;
  if (own && weapon) e.recent = { id: t.id, dealt: result.dealt, sneak: result.sneak, melee, crit, felled: t.hp <= 0, shoved: false, natural: a.form || profile ? profile?.damageType ?? '' : '' };
  magusOnAttackResolved(e, a, t, name, degree, prior);
  investigatorAfterAttack(e, a, t, weapon, clever, degree);
  clericOnAttackResolved(e, a, t, weapon, degree);
  if (weapon) { fighterOnAttack(e, a, t, melee, degree); rogueOnAttack(e, a, t, melee, degree, profile, result); druidOnStruck(e, a, t, melee, degree); kineticistOnStruck(e, a, t, melee, profile, result.dealt); }
  if (melee && crit) boilingBlood(e, a, t);
  onAttacked(e, a, t, blow, degree, result.dealt);
  // A delayed hit does nothing more for now.
  return done(later ? Degree.Failure : degree);
}

/** Deal the damage of a hit that was put off, with everything that comes with it. */
export function landBlow(e: Encounter, a: Combatant, t: Combatant, { profile, ranged, crit, offGuard, weakened }: HeldBlow): void {
  if (t.hp <= 0) {
    // Damage brings a hero who is already down closer to death.
    t.dying = sinkTo(e, t, (t.dying || t.wounded) + (crit ? 2 : 1));
    e.history.push(`${t.name} · Dying ${t.dying}`);
    return;
  }
  const blow: Blow = { weapon: true, ranged, profile, own: false, offGuard, crit };
  resolveWeaponDamage(e, a, t, profile, { ranged, strategic: false, weakened, crit, multiplier: crit ? 2 : 1, offGuard, own: false, arms: null, forceful: 0, blow }, { late: true }, { degree: Degree.Success, dealt: 0, offGuard, sneak: false, total: 0, dice: 0 });
}

/** Marks an effect that the next attack uses up. */
export const NEXT_ATTACK = 'next attack';

/** Whether mist, magic or wind conceals a creature from another. */
const veiled = (e: Encounter, a: Combatant, t: Combatant): boolean =>
  t.level('revealed') === 0 && (t.level('concealed') > 0 || kineticistHides(e, a, t) || e.zones.some(z => z.hides && !seesThrough(a, z.name) && (z.squares.includes(t.at) || z.squares.includes(a.at))));
/** Concealed for any reason, including the watcher's own eyes. */
export const concealedFrom = (e: Encounter, watcher: Combatant, t: Combatant): boolean =>
  veiled(e, watcher, t) || t.level('invisible') > 0 || watcher.blinded || watcher.level('blinded') > 0 || watcher.dazzled > 0 || watcher.level('dazzled') > 0;

/** A dazzled or blinded creature needs a flat check to hit anything. */
export function seesTarget(e: Encounter, a: Combatant, t: Combatant, clear = false, ranged = false): boolean {
  const blind = a.blinded || a.level('blinded') > 0, hidden = t.level('invisible') > 0 || hiddenFrom(a, t), murky = (veiled(e, a, t) || (ranged && twirled(e, t))) && !seesClearly(e, a, t);
  if (!blind && !hidden && !murky && a.dazzled <= 0 && a.level('dazzled') <= 0) return true;
  if (a.level('sureStrike') > 0 || (clear && !blind && !hidden)) return true;
  const keen = a.has('Blind-Fight') && !blind;
  if (keen && !hidden) return true;
  const reason = blind ? 'Blinded' : hidden ? 'Target unseen' : murky ? 'Target concealed' : 'Dazzled';
  // Starlit Eyes makes the check easier for ranged Strikes, more so in Arcane Cascade.
  const starlit = a.has('Starlit Eyes') && !blind && (hidden || murky) ? (a.cascade ? 2 : 1) : 0;
  const dc = (!keen && (blind || hidden) ? 11 : 5) - starlit, die = e.roll(20);
  e.history.push(`${a.name} · ${reason} · flat check ${die} vs DC ${dc} · ${die >= dc ? 'sees' : 'misses'}`);
  return die >= dc;
}

interface Swing { ranged: boolean; strategic: boolean; weakened: number; crit: boolean; multiplier: number; offGuard: boolean; own: boolean; arms: Weapon | null; forceful: number; blow: Blow }

function resolveWeaponDamage(e: Encounter, a: Combatant, t: Combatant, profile: EnemyAttack | null, swing: Swing, options: StrikeOptions, result: StrikeResult): void {
  const { ranged, strategic, weakened, crit, multiplier, offGuard, own, arms } = swing;
  const usual = classSides(e, a, swing.blow, clericWeaponSides(e, a, guardianWeaponSides(e, a, profile), profile)), sides = crit && arms?.fatal ? Math.max(usual, arms.fatal) : usual;
  const shared = options.damageRoll;
  const rolled = result.dice = shared?.amount ?? e.roll(sides, (profile?.dice ?? a.dice) + (options.extraDice ?? 0));
  let hit = rolled + (profile?.bonus ?? a.bonus) + swing.forceful +
    a.battleCry + magusCascadeDamage(e, a, handOf(a, profile), offGuard);
  const pack = a.ability('Pack Attack');
  if (pack && e.order.filter(u => u.hostile && u !== a && u.hp > 0 && u.at.inReach(t.at, u.reach)).length >= 2)
    hit += e.roll(pack.sides, pack.dice);
  if (strategic) hit += e.roll(6, Math.trunc((e.level + 3) / 4));
  hit += clericExtraWeaponDamage(e, a, t, ranged);
  if (!arms || arms.agile || arms.finesse || ranged) hit += investigatorExtraWeaponDamage(e, a, t, strategic);
  if (shared && shared.amount === null) shared.amount = rolled;
  if (a.heroic) hit++;
  if (own && e.imbueSides > 0) hit += e.roll(e.imbueSides);
  hit += (options.extraDamage ?? 0) + a.level('damageStatus') + fighterDamage(e, a, t, ranged) + rogueDamage(e, a, t, { profile, ranged, offGuard }, result) + classDamage(e, a, t, swing.blow);
  const sapped = Math.max(weakened, ranged ? 0 : a.level('enfeebled'), a.from('cowed', t) ? 1 : 0);
  const total = Math.max(1, hit - sapped) * multiplier + (crit && arms ? criticalDice(e, arms) : 0) + (crit && arms && arms === a.weapon ? magusCritical(e, a, t) : 0);
  result.dealt = total;
  if (options.hold) return;
  const before = t.hp + t.tempHp;
  const energy = (profile ? energyOf(profile.damageType) : undefined) ?? arms?.kind ?? undefined;
  if (a.hostile) e.kineticist.blow = { by: a.id, profile };
  if (options.force) damage(e, t, adjust(e, t, 'Force', total), false, crit);
  else if (energy) damage(e, t, adjust(e, t, energy, total), false, crit);
  else damage(e, t, total, true, crit);
  e.kineticist.blow = null;
  if (!a.hostile) kineticistWeaponDamage(e, a, t, crit);
  result.dealt = Math.max(0, before - t.hp - t.tempHp);
  if (profile) afflictionOnHit(e, a, t, profile);
  if (crit && a.ability('Draconic Momentum')) a.nextBreath = e.round;
  const effect = profile?.effect;
  if (t.hp <= 0 || !effect) return;
  if (effect.includes('Knockdown') && !t.prone && e.actions > 0 && !options.late) {
    e.actions--;
    e.history.push(`${a.name} · Knockdown → ${t.name}`);
    tripped(e, a, t, e.check(e.roll(20), (a.monster?.athletics ?? 0) - Math.max(a.shaken, a.level('enfeebled')), 10 + t.save('reflex') + braced(e, t)));
  }
  extraDamage(e, t, effect, multiplier, crit);
}

/** Which hand a Magus strikes with. */
export const handOf = (a: Combatant, profile: EnemyAttack | null): 'main' | 'off' => (profile?.weapon !== undefined && profile.weapon === a.offhand ? 'off' : 'main');

/** The energy type of a Strike that deals no physical damage. */
const energyOf = (type: string): DamageKind | undefined => [...ENERGY].find(kind => kind.toLowerCase() === type.toLowerCase());

/** Damage a Strike adds on a hit, such as "plus 3d6 cold" or "plus 1d8 persistent fire". */
function extraDamage(e: Encounter, t: Combatant, effect: string, multiplier: number, crit: boolean): void {
  for (const [, dice, sides, type] of effect.matchAll(/(\d)d(\d+) (fire|cold|poison|electricity)/g))
    damage(e, t, adjust(e, t, type === 'fire' ? 'Fire' : type === 'cold' ? 'Cold' : type === 'electricity' ? 'Electricity' : 'Poison', e.roll(Number(sides), Number(dice)) * multiplier), false, crit);
  const bleed = effect.match(/(?:(\d)d(\d)|(\d)) persistent (bleed|fire|poison)/);
  if (bleed) ignite(e, t, { kind: bleed[4] === 'fire' ? 'Fire' : bleed[4] === 'poison' ? 'Poison' : 'Bleed', dice: Number(bleed[1] ?? 0) * multiplier, sides: Number(bleed[2] ?? 0), flat: Number(bleed[3] ?? 0) * multiplier });
}

/** Deal damage, applying class reductions, Ferocity and the dying rules. */
export function damage(e: Encounter, unit: Combatant, amount: number, physical: boolean, crit: boolean): void {
  const hit = deal(e, unit, amount, physical, crit);
  if (!hit) return;
  if (hit.amount > 0) onHarmed(e, hit.target, hit.amount);
  onSettled(e, hit.target);
}

/** Take the damage. Returns who took it in the end, and how much. */
function deal(e: Encounter, unit: Combatant, amount: number, physical: boolean, crit: boolean): Hit | undefined {
  if (amount <= 0 || petrified(e, unit)) return;
  if (physical) amount = adjust(e, unit, 'Physical', amount);
  amount = treeShelter(e, unit, kineticistShelter(e, unit, amount));
  if (amount <= 0) return;
  const hit: Hit = { target: unit, amount };
  guardianMitigateDamage(e, hit, physical);
  const { target } = hit;
  amount = shieldBlock(e, target, hit.amount, physical);
  amount = magusMitigateDamage(e, target, amount, physical);
  amount = clericMitigateDamage(e, target, amount, physical);
  amount = wizardMitigateDamage(e, target, amount, physical);
  amount = fighterMitigateDamage(e, target, amount, physical);
  amount = kineticistMitigateDamage(e, target, amount, crit);
  amount = classMitigate(e, target, amount, physical);
  if (target.tempHp > 0 && amount > 0) {
    const absorbed = Math.min(target.tempHp, amount);
    target.tempHp -= absorbed;
    amount -= absorbed;
    e.history.push(`${target.name} · ${absorbed} absorbed by temporary HP`);
  }
  target.hp = Math.max(0, target.hp - amount);
  if (target.hp === 0 && target.reaction && target.wounded < 3 && target.ability('Ferocity')) {
    target.reaction = false;
    target.hp = 1;
    target.wounded++;
    e.history.push(`${target.name} · Ferocity`);
  }
  e.history.push(`${target.name} −${amount} HP${e.hpLeft(target)}`);
  if (target.hp > 0 && target.effects.length > 0) stir(e, target);
  const taken: Hit = { target, amount };
  if (target.hp > 0 || target.hostile) return taken;
  target.dying = sinkTo(e, target, target.wounded + (crit ? 2 : 1));
  target.prone = true;
  target.coverSquare = null;
  target.form = null;
  target.tempHp = 0;
  target.reaction = false;
  clericOnAllyDown(e, target);
  if (target === e.active) { e.actions = 0; return taken; }
  // A downed hero moves to act just before the combatant that dropped them.
  const attacker = e.active;
  e.order.splice(e.order.indexOf(target), 1);
  e.index = e.order.indexOf(attacker);
  e.order.splice(e.index++, 0, target);
  return taken;
}

/** The status bonus to AC a creature has against every attack. */
const statusAc = (e: Encounter, u: Combatant): number => Math.max(u.level('acStatus'), u.name === 'Cleric' && e.cleric.shieldOfFaith ? 1 : 0);

/** Reactive Strikes by enemies. `moving` is whether movement set them off, and `handling` a manipulate action that is no spell. Returns true when the triggering action is lost. */
export function provoke(e: Encounter, actor: Combatant, manipulate: boolean, sneaking = false, moving = false, handling = false): boolean {
  if (!moving && !handling && screened(e, actor)) return false;
  const threats = e.order.filter(u => u.hostile && u.hp > 0 && u.reaction && u.ability('Reactive Strike') && !u.from('charmed', actor) && notices(u, actor, sneaking));
  for (const foe of threats) {
    // The first melee Strike that reaches. A dragon only reacts with its jaws.
    const weapon = foe.monster!.attacks.find(s => s.reach > 0 && foe.at.inReach(actor.at, s.reach) && (!foe.ability('Draconic Frenzy') || s.name === 'Jaws'));
    if (!weapon) continue;
    if (!manipulate && actor.name !== 'Guardian' && guardianIsAttritionLockedOut(e, foe)) continue;
    foe.reaction = false;
    const defies = foe.taunted && actor.name !== 'Guardian';
    if (defies) foe.exposed = true;
    e.history.push(`${foe.name} · Reactive Strike`);
    const blow: Blow = { weapon: true, ranged: false, profile: weapon, own: false, moving }, before = actor.hp + actor.tempHp;
    const mod = foe.toHit + weapon.attackBonus - foe.attack + foe.battleCry - (defies ? 1 : 0) - (foe.from('cowed', actor) ? Math.max(0, 1 - foe.shaken) : 0);
    const wary = Math.max(0, defended(e, foe, actor, blow) - Math.max(actor.shield, actor.level('acCircumstance')));
    const die = misfortune(e, foe, e.roll(20));
    const degree = settledAttack(e, foe, actor, blow, e.check(die, mod, actor.ac + clericAcBonus(e, actor) + wary + Math.max(0, guarded(e, foe, actor, blow) - statusAc(e, actor))));
    const critical = blow.crit = degree === Degree.CriticalSuccess;
    if (degree < Degree.Success || delayed(e, foe, actor, { profile: weapon, ranged: false, crit: critical, offGuard: false, weakened: 0 })) { onAttacked(e, foe, actor, blow, degree, 0); continue; }
    e.kineticist.blow = { by: foe.id, profile: weapon };
    damage(e, actor, (e.roll(weapon.sides, weapon.dice) + weapon.bonus + foe.battleCry) * (critical ? 2 : 1), true, critical);
    e.kineticist.blow = null;
    if (critical && foe.ability('Draconic Momentum')) foe.nextBreath = e.round;
    if (weapon.effect && actor.hp > 0) { extraDamage(e, actor, weapon.effect, critical ? 2 : 1, critical); afflictionOnHit(e, foe, actor, weapon); }
    onAttacked(e, foe, actor, blow, degree, Math.max(0, before - actor.hp - actor.tempHp));
    if (actor.hp === 0) return true;
    if (critical && manipulate) {
      if (clericResistsDisruption(e, actor) || ((actor.name === 'Wizard' || actor.name === 'Druid' || actor.name === 'Bard') && wizardResistsDisruption(e, actor, true)) || animistResistsDisruption(e, actor)) continue;
      e.history.push('Manipulate action disrupted');
      return true;
    }
  }
  return false;
}
