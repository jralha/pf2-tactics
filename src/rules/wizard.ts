import { reveal } from './stealth';
import { attackPenalty, basicSave, Degree } from './checks';
import { attackDie, type AttackRoll, adjust, coverBonus, damage, isOffGuard, provoke, seesTarget, spellTargetsForArc, spendAim, targetAt } from './combat';
import type { Combatant } from './combatant';
import { type DamageKind, spellKind } from './defenses';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { focusPool } from './hooks';
import { atCost, costsOf } from './spec';
import { getPrepared, isAreaSpell, optionName, performSpell, type PreparedEntry, spellAims, spellNamed, SPELLS, type SpellSpec } from './spells';
import type { Option } from './types';
import { reacts } from './reactions';
import { inCurriculum } from './schools';
import { staffOf } from './theses';

const MAX_FOCUS_POOL = 3;
const BASE_FOCUS_POOL = 1;
const FORCE_BOLT_RANGE_FEET = 30;
const TELEKINETIC_PROJECTILE_RANGE_FEET = 30;
const TELEKINETIC_PROJECTILE_DIE_SIDES = 6;
const SHIELD_AC_BONUS = 1;
const SHIELD_BASE_HARDNESS = 5;
const ARRAY_RANGE_FEET = 30;
const ARRAY_BURST_FEET = 5;
const ARRAY_BONUS = 1;
const ARRAY_MAX_ROUNDS = 10;
const STEADY_SPELLCASTING_DC = 15;
const ENERGY_ABSORPTION_BASE_RESISTANCE = 15;
const ENERGY_ABSORPTION_HEIGHTEN_BONUS = 5;
const ENERGY_ABSORPTION_BASE_RANK = 4;
const BOND_CONSERVATION_MIN_RANK = 3;
const BOND_CONSERVATION_RANK_STEP = 2;
const KNOWLEDGE_PENALTY = 1;
const CONVINCING_ILLUSION_RANGE_FEET = 30;
const CONVINCING_ILLUSION_EXPERT_PROFICIENCY = 4;
const EXPLOSIVE_ARRIVAL_EMANATION_FEET = 10;
const EXPLOSIVE_ARRIVAL_DIE_SIDES = 4;
const SCROLL_ADEPT_MIN_LEVEL = 10;
const SCROLL_ADEPT_HIGH_RANK = 3;
const SCROLL_ADEPT_LOW_RANK = 2;

/** Spells whose damage energy resistance reduces, and Overwhelming Energy can pierce. */
const ENERGY = new Set<DamageKind>(['Fire', 'Cold', 'Acid', 'Electricity', 'Sonic']);
const isEnergy = (spell: SpellSpec): boolean => spell.chromaticRay || ENERGY.has(spell.kind);
/** Spells that Nonlethal Spell cannot shape. */
const NEVER_NONLETHAL_SPELLS = new Set(['Vision of Death', 'Fear']);

const BATTLE_MAGIC = 'Battle Magic', UNIFIED = 'Unified Magical Theory';

/** The Wizard's feat state for one encounter. */
export class WizardState {
  initialized = false;
  focus = 0;
  maxFocus = 0;
  familiarFocusUsed = false;
  /** Focus Points an ally holds beyond their own through Shared Focus, and who has had one. */
  shared: { name: string; own: number } | null = null;
  readonly sharedWith = new Set<string>();
  shieldActive = false;
  shieldBroken = false;
  /** Wizard spellshape waiting for the next action. */
  shape = '';
  shapeSetThisAction = false;
  activeCastOverwhelming = false;
  activeCastNonlethal = false;
  lastSpellSubtle = false;
  /** The current reaction trigger is not a spell, so Steady Spellcasting does not apply. */
  provokingNonSpell = false;
  ablationThisTurn = 0;
  ablationNextTurn = 0;
  arrayCenter: Square | null = null;
  arrayTurns = 0;
  arrayRoundsElapsed = 0;
  arraySustainedThisTurn = false;
  drainUsed = false;
  /** Ranks a student of Unified Magical Theory has already drained the bonded item for. */
  readonly drainedRanks = new Set<number>();
  /** This drain comes from Bond Conservation. */
  drainConserved = false;
  drainActive = false;
  drainMaxRank = 0;
  linkedFocusUsed = false;
  lastActionWasBondedCast = false;
  bondedCastThisAction = false;
  lastBondedRank = 0;
  conservedMaxRank = 0;
  conservedTurns = 0;
  splitSlotUsed = false;
  scrollHighUsed = false;
  scrollLowUsed = false;
  /** Interdisciplinary Incantation: the casters already copied, and the spell learned until the end of the Wizard's next turn. */
  readonly overheard = new Set<string>();
  echo: { name: string; rank: number } | null = null;
  /** Charges spent from a Staff Nexus staff. */
  chargesSpent = 0;
  /** Slotted spells already cast, which Drain Bonded Item can repeat. */
  readonly castHistory: { spell: SpellSpec; rank: number }[] = [];
  readonly knowledgeDefPenaltyIds = new Set<number>();
  readonly knowledgeAtkPenaltyIds = new Set<number>();
  readonly nonlethalKnockoutIds = new Set<number>();
  readonly targetMagicSaveStatusBonus = new Map<number, number>();
  readonly targetEnergyResistance = new Map<number, number>();
}

/** Remaining Focus Points for Arcane School focus spells. */
export function wizardFocusPoints(e: Encounter): number {
  ensureInit(e);
  return e.wizard.focus;
}

/** Maximum Focus Points for this encounter. */
export function wizardMaxFocusPoints(e: Encounter): number {
  ensureInit(e);
  return e.wizard.maxFocus;
}

/** Energy resistance from Energy Ablation, or 0 when inactive. */
export const wizardEnergyAblationResistance = (e: Encounter): number => e.wizard.ablationThisTurn;

/** Center of the active Spell Protection Array, or null. */
export const wizardSpellProtectionArrayCenter = (e: Encounter): Square | null => (e.wizard.arrayTurns > 0 ? e.wizard.arrayCenter : null);

/** Whether the Shield cantrip is raised. */
export const wizardShieldActive = (e: Encounter): boolean => e.wizard.shieldActive;

/** Whether Shield Block has broken the Shield cantrip for this encounter. */
export const wizardShieldBroken = (e: Encounter): boolean => e.wizard.shieldBroken;

/** Hardness of the Shield cantrip: 5 at rank 1, and 5 more for every two ranks. */
export const wizardShieldHardness = (e: Encounter): number => SHIELD_BASE_HARDNESS * Math.trunc((e.rank + 1) / 2);

/** Unused temporary scrolls from Scroll Adept. */
export function wizardRemainingScrolls(e: Encounter): number {
  ensureInit(e);
  return (e.wizard.scrollHighUsed ? 0 : 1) + (e.wizard.scrollLowUsed ? 0 : 1);
}

/** Highest spell rank for the extra Drain Bonded Item from Bond Conservation, or 0 when there is none. */
export const wizardConservedBondMaxRank = (e: Encounter): number => (e.wizard.conservedTurns > 0 ? e.wizard.conservedMaxRank : 0);

/** Whether Conceal Spell made the most recent spell subtle. */
export const wizardLastSpellSubtle = (e: Encounter): boolean => e.wizard.lastSpellSubtle;

/** Status bonus to saves against magic for a unit inside the Spell Protection Array. */
export function wizardSpellProtectionArrayBonus(e: Encounter, unit: Combatant): number {
  const { arrayTurns, arrayCenter } = e.wizard;
  if (arrayTurns <= 0 || !arrayCenter) return 0;
  return unit.at.feet(arrayCenter) <= ARRAY_BURST_FEET ? ARRAY_BONUS : 0;
}

/** Whether Nonlethal Spell knocked this unit out. */
export const wizardKnockedOutNonlethally = (e: Encounter, unit: Combatant): boolean => e.wizard.nonlethalKnockoutIds.has(unit.id);

/** Give a unit a status bonus to saves against magic, which Irresistible Magic reduces. */
export function setTargetMagicSaveStatusBonus(e: Encounter, unit: Combatant, statusBonus: number): void {
  if (statusBonus <= 0) e.wizard.targetMagicSaveStatusBonus.delete(unit.id);
  else e.wizard.targetMagicSaveStatusBonus.set(unit.id, statusBonus);
}

/** Give a unit energy resistance, which Overwhelming Energy ignores in part. */
export function setTargetEnergyResistance(e: Encounter, unit: Combatant, resistance: number): void {
  if (resistance <= 0) e.wizard.targetEnergyResistance.delete(unit.id);
  else e.wizard.targetEnergyResistance.set(unit.id, resistance);
}

/**
 * Counterspell reaction (Player Core pg. 186). When an enemy casts a spell the Wizard has prepared,
 * expend that slot on a counteract check. Returns true when the spell is countered.
 */
export function wizardTryCounterspell(e: Encounter, enemyCaster: Combatant, spellName: string, spellRank: number, spellDc: number): boolean {
  ensureInit(e);
  const wizard = findWizard(e);
  if (!wizard || wizard.hp <= 0 || !wizard.reaction || !wizard.has('Counterspell')) return false;

  let match: PreparedEntry | null = null;
  for (const entry of getPrepared(e, wizard)) {
    if (entry.remaining <= 0 || wizard.slots[entry.rank] <= 0) continue;
    if (entry.spell.name.toUpperCase() !== spellName.toUpperCase()) continue;
    if (!match || entry.rank > match.rank) match = entry;
  }
  if (!match) return false;

  wizard.reaction = false;
  match.remaining--;
  wizard.slots[match.rank] = Math.max(0, wizard.slots[match.rank] - 1);

  const mod = wizard.spellDc - 10;
  const degree = e.check(e.roll(20), mod, spellDc);
  const maxCounteredRank = [-Infinity, match.rank - 1, match.rank + 1, match.rank + 3][degree];
  const countered = spellRank <= maxCounteredRank;
  e.history.push(`${wizard.name} · Counterspell (${match.spell.name} R${match.rank} vs ${enemyCaster.name} R${spellRank}) · ${countered ? 'countered' : 'failed'}`);
  return countered;
}

/**
 * Convincing Illusion reaction (Player Core pg. 202). When a creature within 30 feet succeeds, but not
 * critically, at disbelieving an illusion, roll Deception against its Perception DC to turn that into a
 * failure. Returns the disbelief degree to use and whether it was downgraded.
 */
export function wizardTryConvincingIllusion(e: Encounter, viewer: Combatant, disbeliefDegree: Degree): { downgraded: boolean; degree: Degree } {
  ensureInit(e);
  const unchanged = { downgraded: false, degree: disbeliefDegree };
  const wizard = findWizard(e);
  if (!wizard || wizard.hp <= 0 || !wizard.reaction || !wizard.has('Convincing Illusion')) return unchanged;
  if (disbeliefDegree !== Degree.Success) return unchanged;
  if (viewer.at.feet(wizard.at) > CONVINCING_ILLUSION_RANGE_FEET) return unchanged;

  wizard.reaction = false;
  const deceptionMod = wizard.cha + e.level + CONVINCING_ILLUSION_EXPERT_PROFICIENCY - wizard.shaken;
  const perceptionDc = 10 + (viewer.monster?.perception ?? 0) - viewer.shaken;
  if (e.check(e.roll(20), deceptionMod, perceptionDc) >= Degree.Success) {
    e.history.push(`${wizard.name} · Convincing Illusion → ${viewer.name} fails to disbelieve`);
    return { downgraded: true, degree: Degree.Failure };
  }
  e.history.push(`${wizard.name} · Convincing Illusion → ${viewer.name} still disbelieves`);
  return unchanged;
}

/**
 * Explosive Arrival (Player Core pg. 203). A summoned creature's arrival deals 1d4 fire damage per spell
 * rank, with no save, to creatures within 10 feet of its square. Returns true when it triggered.
 */
export function wizardTriggerExplosiveArrival(e: Encounter, summonSquare: Square, spellRank: number): boolean {
  ensureInit(e);
  const wizard = findWizard(e);
  if (!wizard || wizard.hp <= 0 || !wizard.has('Explosive Arrival') || spellRank <= 0) return false;
  if (provokeNonSpell(e, wizard)) return false;

  const amount = e.roll(EXPLOSIVE_ARRIVAL_DIE_SIDES, spellRank);
  e.history.push(`${wizard.name} · Explosive Arrival R${spellRank} → (${summonSquare.x},${summonSquare.y}) (${amount} fire)`);
  const victims = e.order.filter(u => u.hp > 0 && u.at !== summonSquare && u.at.feet(summonSquare) <= EXPLOSIVE_ARRIVAL_EMANATION_FEET);
  for (const target of victims) damage(e, target, applyEnergyResistance(e, wizard, target, amount, true), false, false);
  return true;
}

/** Feat options for the active Wizard. */
export function* wizardOptions(e: Encounter): Generator<Option> {
  ensureInit(e);
  const a = e.active, w = e.wizard;
  if (a.name !== 'Wizard' || e.result !== '') return;

  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const inRange = (feet: number) => foes.filter(u => u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at)).map(u => u.at);

  // Spellshapes do not stack with each other.
  if (e.shape === '' && w.shape === '' && e.actions >= 1) {
    for (const shape of ['Conceal Spell', 'Energy Ablation', 'Nonlethal Spell', 'Overwhelming Energy'])
      if (a.has(shape)) yield { name: shape, cost: 1, targets: [a.at] };
  }

  // Force Bolt is the School of Battle Magic's initial focus spell.
  if (a.subclass === BATTLE_MAGIC && w.focus > 0 && e.actions >= 1) {
    const targets = inRange(FORCE_BOLT_RANGE_FEET + e.reachBonus);
    if (targets.length > 0) yield { name: 'Force Bolt', cost: 1, targets };
  }
  if (a.has('Familiar') && !w.familiarFocusUsed && w.focus < w.maxFocus && e.actions >= 1)
    yield { name: 'Familiar Focus', cost: 1, targets: [a.at] };

  if (a.has('Shared Focus') && e.actions >= 1) {
    const allies = e.order.filter(u => !u.hostile && u !== a && u.hp > 0 && u.at.feet(a.at) <= 30 && !w.sharedWith.has(u.name) && (focusPool(e, u)?.maxFocus ?? 0) > 0);
    yield { name: 'Shared Focus', cost: 1, targets: allies.map(u => u.at) };
  }

  if (a.has('Cantrip Expansion')) {
    const shieldCost = e.castCost(1, 0);
    if (!w.shieldActive && !w.shieldBroken && e.actions >= shieldCost) yield { name: 'Shield', cost: shieldCost, targets: [a.at] };
    const cost = e.castCost(2, 0);
    if (e.actions >= cost) {
      const targets = inRange(TELEKINETIC_PROJECTILE_RANGE_FEET + e.reachBonus);
      if (targets.length > 0) yield { name: 'Telekinetic Projectile', cost, targets };
    }
  }

  if (a.has('Spell Protection Array') && e.actions >= 1) {
    const spots = new Set(e.order.filter(u => !u.hostile && u.hp > 0 && u.at.feet(a.at) <= ARRAY_RANGE_FEET && e.board.lineOfEffect(a.at, u.at)).map(u => u.at));
    if (spots.size > 0) yield { name: 'Spell Protection Array', cost: 1, targets: [...spots] };
    if (w.arrayCenter && w.arrayTurns > 0 && !w.arraySustainedThisTurn && w.arrayRoundsElapsed < ARRAY_MAX_ROUNDS)
      yield { name: 'Sustain Spell Protection Array', cost: 1, targets: [w.arrayCenter] };
  }

  yield* bondOptions(e, a);
  yield* borrowedOptions(e, a);

  // Split Slot: an alternate spell shares one slot, one rank below the highest.
  if (a.has('Split Slot') && e.rank >= 2 && !w.splitSlotUsed) {
    const splitRank = e.rank - 1;
    const entry = splitSlotEntry(e, a, splitRank);
    const cost = e.castCost(2, splitRank);
    if (entry && entry.remaining > 0 && a.slots[splitRank] > 0 && e.actions >= cost) {
      const alternate = splitSlotAlternateSpell(splitRank);
      const targets = spellAims(e, a, alternate);
      if (targets.length > 0) yield { name: `Split: ${optionName(alternate, splitRank, 2)}`, cost, targets };
    }
  }


  // Scroll Adept: two temporary scrolls of different ranks.
  if (a.has('Scroll Adept') && e.level >= SCROLL_ADEPT_MIN_LEVEL) {
    for (const scroll of adeptScrolls()) {
      if (scroll.high ? w.scrollHighUsed : w.scrollLowUsed) continue;
      const cost = e.castCost(2, scroll.rank);
      if (e.actions < cost) continue;
      const targets = spellAims(e, a, scroll.spell);
      if (targets.length > 0) yield { name: scroll.name, cost, targets };
    }
  }
}

/** Drain Bonded Item, the repeat casts it allows, and Bond Conservation. */
function* bondOptions(e: Encounter, a: Combatant): Generator<Option> {
  const w = e.wizard;
  if (!w.drainActive && canStartDrain(e)) yield { name: 'Drain Bonded Item', cost: 0, targets: [a.at] };
  if (w.drainActive) {
    for (const { spell, rank } of w.castHistory) {
      if (!canRepeat(e, rank)) continue;
      for (const n of costsOf(spell)) {
        const cost = e.castCost(n, rank);
        if (cost > e.actions) continue;
        const targets = spellAims(e, a, atCost(spell, n, rank));
        if (targets.length > 0) yield { name: `Bonded: ${optionName(spell, rank, n)}`, cost, targets };
      }
    }
  }
  if (a.has('Bond Conservation') && w.lastActionWasBondedCast && w.lastBondedRank >= BOND_CONSERVATION_MIN_RANK && e.actions >= 1)
    yield { name: 'Bond Conservation', cost: 1, targets: [a.at] };
}

/** Resolve a Wizard feat action. Returns false to fall through to the basic actions. */
export function wizardAct(e: Encounter, name: string, at: Square): boolean {
  ensureInit(e);
  const a = e.active, w = e.wizard;
  if (a.name !== 'Wizard') return false;

  switch (name) {
    case 'Conceal Spell':
    case 'Energy Ablation':
      primeSpellshape(e, a, name);
      return true;

    case 'Nonlethal Spell':
    case 'Overwhelming Energy':
      if (!provokeNonSpell(e, a)) primeSpellshape(e, a, name);
      return true;

    case 'Shared Focus': {
      const t = targetAt(e, at, u => !u.hostile), pool = focusPool(e, t)!;
      w.shared = { name: t.name, own: pool.focus };
      w.sharedWith.add(t.name);
      pool.focus++;
      e.history.push(`${a.name} · Shared Focus → ${t.name}`);
      return true;
    }

    case 'Force Bolt': {
      w.focus--;
      if (provoke(e, a, true)) return true;
      const t = targetAt(e, at);
      e.history.push(`${a.name} · Force Bolt → ${t.name}`);
      applyActiveSpellshape(e, a, e.rank, { energy: true, overwhelming: false, nonlethal: true });
      if (a.has('Bespell Strikes')) e.imbueSides = 6;
      const dice = Math.trunc((e.rank + 1) / 2);
      damage(e, t, e.roll(4, dice) + dice, false, false);
      wizardAfterSpellDamage(e, a, t);
      return true;
    }

    case 'Familiar Focus':
      w.familiarFocusUsed = true;
      w.focus = Math.min(w.maxFocus, w.focus + 1);
      e.history.push(`${a.name} · Familiar Focus · Focus ${w.focus}/${w.maxFocus}`);
      return true;

    case 'Shield':
      w.shieldActive = true;
      a.shield = Math.max(a.shield, SHIELD_AC_BONUS);
      applyActiveSpellshape(e, a, e.rank, { energy: false, overwhelming: false, nonlethal: false });
      e.history.push(`${a.name} · Shield · AC ${a.ac} (Hardness ${wizardShieldHardness(e)})`);
      return true;

    case 'Telekinetic Projectile':
      if (!provoke(e, a, true)) castTelekineticProjectile(e, a, targetAt(e, at));
      return true;

    case 'Electric Arc':
    case 'Frostbite':
      if (!provoke(e, a, true)) castSaveCantrip(e, a, targetAt(e, at), name);
      return true;

    case 'Spell Protection Array':
      if (provokeNonSpell(e, a)) return true;
      w.arrayCenter = at;
      w.arrayTurns = 2;
      w.arrayRoundsElapsed = 1;
      w.arraySustainedThisTurn = true;
      e.history.push(`${a.name} · Spell Protection Array → (${at.x},${at.y}) (+1 status vs magic)`);
      return true;

    case 'Sustain Spell Protection Array':
      w.arrayTurns = 2;
      w.arrayRoundsElapsed++;
      w.arraySustainedThisTurn = true;
      e.history.push(`${a.name} · Sustain Spell Protection Array`);
      return true;

    case 'Drain Bonded Item':
      w.drainActive = true;
      w.drainConserved = conserves(e);
      if (w.drainConserved) {
        w.drainMaxRank = w.conservedMaxRank;
        w.conservedMaxRank = 0;
        w.conservedTurns = 0;
        e.history.push(`${a.name} · Drain Bonded Item (Conserved ≤ R${w.drainMaxRank})`);
      } else {
        w.drainUsed = true;
        w.drainMaxRank = Infinity;
        e.history.push(`${a.name} · Drain Bonded Item`);
      }
      return true;

    case 'Bond Conservation':
      if (provokeNonSpell(e, a)) return true;
      w.conservedMaxRank = w.lastBondedRank - BOND_CONSERVATION_RANK_STEP;
      w.conservedTurns = 2;
      w.lastActionWasBondedCast = false;
      e.history.push(`${a.name} · Bond Conservation (extra Drain ≤ R${w.conservedMaxRank})`);
      return true;

  }

  if (name.startsWith('Bonded: ')) return castBonded(e, a, name, at);
  if (name.startsWith('Split: ')) return castSplitSlot(e, a, name, at);
  if (name.startsWith('Scroll: ')) return castScroll(e, a, name, at);
  if (name.startsWith('Echo: ') || name.startsWith('Staff: ')) return castBorrowed(e, a, name, at);
  return false;
}

function primeSpellshape(e: Encounter, a: Combatant, name: string): void {
  e.wizard.shape = name;
  e.wizard.shapeSetThisAction = true;
  e.history.push(`${a.name} · ${name}`);
}

function castTelekineticProjectile(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Telekinetic Projectile → ${t.name}`);
  applyActiveSpellshape(e, a, e.rank, { energy: false, overwhelming: false, nonlethal: true });
  const mod = a.spellDc - 10 + attackPenalty(e.attacks);
  e.attacks++;
  reveal(e, a);
  if (!seesTarget(e, a, t)) return;
  const cover = Math.max(0, coverBonus(e, a.at, t, true) - t.shield), open = !t.prone && !t.exposed && isOffGuard(e, a, t, false) ? 2 : 0;
  const targetAc = t.ac + wizardSpellAttackAcMod(e, a, t) + cover - open;
  const degree = e.check(attackDie(e, a), mod, targetAc, t);
  spendAim(a);
  if (degree < Degree.Success) return;
  const crit = degree === Degree.CriticalSuccess;
  damage(e, t, e.roll(TELEKINETIC_PROJECTILE_DIE_SIDES, e.rank + 1) * (crit ? 2 : 1), true, crit);
  wizardAfterSpellDamage(e, a, t);
}

function castSaveCantrip(e: Encounter, a: Combatant, t: Combatant, name: string): void {
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  applyActiveSpellshape(e, a, e.rank, { energy: true, overwhelming: true, nonlethal: true });
  const arc = name === 'Electric Arc';
  const targets = spellTargetsForArc(e, t, arc);
  const amount = e.roll(4, e.rank + 1);
  for (const victim of targets) {
    const saveMod = victim.save(arc ? 'reflex' : 'fort') + wizardTargetSaveMod(e, a, victim);
    const save = e.check(e.roll(20), saveMod, a.spellDc, victim, arc ? 'reflex' : 'fort', true);
    const dealt = applyEnergyResistance(e, a, victim, basicSave(amount, save), true);
    damage(e, victim, adjust(e, victim, spellKind(name), dealt), false, save === Degree.CriticalFailure);
    wizardAfterSpellDamage(e, a, victim);
  }
}

/** Repeat a spell through Drain Bonded Item, without spending a slot. */
function castBonded(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const w = e.wizard;
  const match = matchCastHistory(e, name.slice('Bonded: '.length));
  if (!match) return false;
  w.drainActive = false;
  if (!w.drainConserved) w.drainedRanks.add(match.rank);
  if (provoke(e, a, true)) return true;

  announceSpell(e, a, name, match.spell, at);
  resolveSpell(e, a, match.spell, match.rank, match.cost, at, false);
  w.lastActionWasBondedCast = true;
  w.bondedCastThisAction = true;
  w.lastBondedRank = match.rank;

  if (a.has('Linked Focus') && !w.linkedFocusUsed && inCurriculum(a.subclass, match.spell.name) && w.focus < w.maxFocus) {
    w.linkedFocusUsed = true;
    w.focus++;
    e.history.push(`${a.name} · Linked Focus · Focus ${w.focus}/${w.maxFocus}`);
  }
  return true;
}

function castSplitSlot(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const splitRank = e.rank - 1;
  const entry = splitSlotEntry(e, a, splitRank);
  const alternate = splitSlotAlternateSpell(splitRank);
  if (!entry || entry.remaining <= 0 || a.slots[splitRank] <= 0 || name !== `Split: ${optionName(alternate, splitRank, 2)}`) return false;

  e.wizard.splitSlotUsed = true;
  entry.remaining--;
  a.slots[splitRank] = Math.max(0, a.slots[splitRank] - 1);
  if (provoke(e, a, true)) return true;
  announceSpell(e, a, name, alternate, at);
  resolveSpell(e, a, alternate, splitRank, 2, at, true);
  return true;
}

function castScroll(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const w = e.wizard;
  const scroll = adeptScrolls().find(s => s.name === name && !(s.high ? w.scrollHighUsed : w.scrollLowUsed));
  if (!scroll) return false;

  if (scroll.high) w.scrollHighUsed = true;
  else w.scrollLowUsed = true;
  if (provoke(e, a, true)) return true;
  announceSpell(e, a, name, scroll.spell, at);
  resolveSpell(e, a, scroll.spell, scroll.rank, 2, at, false);
  return true;
}

/** Log a spell. An area spell is aimed at a square, so it names no creature. */
function announceSpell(e: Encounter, a: Combatant, name: string, spell: SpellSpec, at: Square): void {
  const target = isAreaSpell(spell) || spell.aim === 'space' ? '' : ` → ${targetAt(e, at).name}`;
  e.history.push(`${a.name} · ${name}${target}`);
}

/** The spell a bonded item, split slot, scroll, staff or overheard option casts. */
export function wizardSpellFor(e: Encounter, name: string): { spell: SpellSpec; rank: number; cost: number } | null {
  if (name.startsWith('Bonded: ')) return matchCastHistory(e, name.slice('Bonded: '.length));
  if (name.startsWith('Echo: ') || name.startsWith('Staff: ')) return borrowed(e, e.active).find(b => b.name === name) ?? null;
  const rank = e.rank - 1;
  if (name.startsWith('Split: ')) return { spell: splitSlotAlternateSpell(rank), rank, cost: 2 };
  const scroll = adeptScrolls().find(s => s.name === name);
  return scroll ? { spell: scroll.spell, rank: scroll.rank, cost: 2 } : null;
}

/** The two scrolls Scroll Adept prepares. */
function adeptScrolls(): { name: string; spell: SpellSpec; rank: number; high: boolean }[] {
  const scroll = (spell: SpellSpec, rank: number, high: boolean) => ({ name: `Scroll: ${optionName(spell, rank, 2)}`, spell, rank, high });
  return [scroll(SPELLS.Fireball, SCROLL_ADEPT_HIGH_RANK, true), scroll(SPELLS.BlazingBolt, SCROLL_ADEPT_LOW_RANK, false)];
}

/** Whether a Wizard spellshape is waiting for the next action. */
export const wizardHasActiveShape = (e: Encounter): boolean => e.wizard.shape !== '';

/** A basic spellshape (Reach, Widen or Quickened) replaces any pending Wizard one. */
export function wizardOnBaseSpellshape(e: Encounter): void {
  if (e.active.name !== 'Wizard') return;
  const w = e.wizard;
  w.shape = '';
  w.shapeSetThisAction = false;
  w.lastActionWasBondedCast = false;
  w.bondedCastThisAction = false;
}

/** After each action, expire the pending spellshape and the chance to use Bond Conservation. */
export function wizardAfterAction(e: Encounter): void {
  if (e.active.name !== 'Wizard') return;
  const w = e.wizard;
  if (w.shapeSetThisAction) {
    w.shapeSetThisAction = false;
  } else {
    w.shape = '';
    w.activeCastOverwhelming = false;
    w.activeCastNonlethal = false;
  }
  if (w.bondedCastThisAction) w.bondedCastThisAction = false;
  else w.lastActionWasBondedCast = false;
}

/** Remember a prepared spell for Drain Bonded Item and apply the pending Wizard spellshape. */
export function wizardOnPreparedCast(e: Encounter, caster: Combatant, spell: SpellSpec, rank: number): void {
  if (caster.name !== 'Wizard') return;
  onSpellCast(e, caster, spell, rank, true);
}

/** Apply the pending Wizard spellshape to a cantrip. The bonded item only repeats spells from slots. */
export function wizardOnCantrip(e: Encounter, caster: Combatant, spell: SpellSpec, rank: number): void {
  if (caster.name === 'Wizard') onSpellCast(e, caster, spell, rank, false);
}

/** Knowledge Is Power: AC change for the Wizard's next spell attack against this creature. Uses it up. */
export function wizardSpellAttackAcMod(e: Encounter, caster: Combatant, victim: Combatant): number {
  if (caster.name !== 'Wizard') return 0;
  return e.wizard.knowledgeDefPenaltyIds.delete(victim.id) ? -KNOWLEDGE_PENALTY : 0;
}

/**
 * Save modifier for a creature targeted by the Wizard's spell: the Knowledge Is Power penalty, which this
 * uses up, plus its status bonus against magic, which Irresistible Magic reduces by 1.
 */
export function wizardTargetSaveMod(e: Encounter, caster: Combatant, victim: Combatant): number {
  if (caster.name !== 'Wizard') return 0;
  const penalty = e.wizard.knowledgeDefPenaltyIds.delete(victim.id) ? -KNOWLEDGE_PENALTY : 0;
  let statusBonus = Math.max(e.wizard.targetMagicSaveStatusBonus.get(victim.id) ?? 0, wizardSpellProtectionArrayBonus(e, victim));
  if (statusBonus > 0 && caster.has('Irresistible Magic')) statusBonus = Math.max(0, statusBonus - 1);
  return penalty + statusBonus;
}

/** Reduce spell damage by the target's energy resistance, allowing for Overwhelming Energy (Player Core pg. 133). */
export function wizardAdjustSpellDamage(e: Encounter, caster: Combatant, target: Combatant, spell: SpellSpec, amount: number): number {
  return applyEnergyResistance(e, caster, target, amount, isEnergy(spell));
}

/** Record a knockout by a nonlethal spell. */
export function wizardAfterSpellDamage(e: Encounter, caster: Combatant, victim: Combatant): void {
  if (caster.name === 'Wizard' && e.wizard.activeCastNonlethal && victim.hp === 0) e.wizard.nonlethalKnockoutIds.add(victim.id);
}

/** Knowledge Is Power penalties on attack rolls by or against the Wizard. Each is used up by one attack. */
export function wizardModifyAttack(e: Encounter, attacker: Combatant, target: Combatant, roll: AttackRoll): void {
  if (attacker.name === 'Wizard' && e.wizard.knowledgeDefPenaltyIds.delete(target.id)) roll.targetAc -= KNOWLEDGE_PENALTY;
  else if (target.name === 'Wizard' && e.wizard.knowledgeAtkPenaltyIds.delete(attacker.id)) roll.mod -= KNOWLEDGE_PENALTY;
}

/** Knowledge Is Power: amount to subtract from an enemy's save DC against the Wizard. Uses it up. */
export function wizardEnemyDcPenalty(e: Encounter, attacker: Combatant, target: Combatant): number {
  return target.name === 'Wizard' && e.wizard.knowledgeAtkPenaltyIds.delete(attacker.id) ? KNOWLEDGE_PENALTY : 0;
}

/** Status bonus to a save against magic from Spell Protection Array. */
export const wizardSaveBonus = (e: Encounter, unit: Combatant, isMagic: boolean): number => (isMagic ? Math.max(0, wizardSpellProtectionArrayBonus(e, unit) - unit.level('saveStatus')) : 0);

/**
 * Steady Spellcasting (Player Core pg. 103): a DC 15 flat check when a reaction would disrupt a spell.
 * Returns true when the spell is kept.
 */
export function wizardResistsDisruption(e: Encounter, actor: Combatant, isManipulate: boolean): boolean {
  if (!isManipulate || e.wizard.provokingNonSpell || !actor.has('Steady Spellcasting')) return false;
  const flat = e.roll(20);
  const kept = flat >= STEADY_SPELLCASTING_DC;
  e.history.push(`${actor.name} · Steady Spellcasting (d20 ${flat} vs DC ${STEADY_SPELLCASTING_DC}) · ${kept ? 'not disrupted' : 'disrupted'}`);
  return kept;
}

/**
 * Reduce damage to the Wizard and return the rest. Energy damage meets the better of Energy Ablation and the
 * Energy Absorption reaction. The Shield cantrip can then block any damage dealt on an enemy's turn.
 */
export function wizardMitigateDamage(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  if (target.name !== 'Wizard' || amount <= 0) return amount;
  ensureInit(e);
  const w = e.wizard;

  if (!physical) {
    const ablation = w.ablationThisTurn;
    let absorption = 0;
    // Energy Absorption answers an enemy's effect, not persistent damage on the Wizard's own turn.
    if (e.active.hostile && target.subclass === BATTLE_MAGIC && target.has('Advanced School Spell') && target.reaction && w.focus > 0) {
      const candidate = ENERGY_ABSORPTION_BASE_RESISTANCE + ENERGY_ABSORPTION_HEIGHTEN_BONUS * Math.max(0, e.rank - ENERGY_ABSORPTION_BASE_RANK);
      if (candidate > ablation && amount > ablation && reacts(e, target, 'Energy Absorption', `${amount} energy damage to you. Resists up to ${candidate} for a Focus Point.`)) {
        target.reaction = false;
        w.focus--;
        absorption = candidate;
      }
    }
    const resistance = Math.max(ablation, absorption);
    if (resistance > 0) {
      const prevented = Math.min(amount, resistance);
      amount -= prevented;
      if (absorption >= ablation && absorption > 0)
        e.history.push(`${target.name} · Energy Absorption · resisted ${prevented} (Focus ${w.focus}/${w.maxFocus})`);
      else
        e.history.push(`${target.name} · Energy Ablation · resisted ${prevented}`);
    }
  }

  if (amount > 0 && e.active.hostile && w.shieldActive && !w.shieldBroken && target.reaction &&
    reacts(e, target, 'Shield Block', `${amount} damage to you. Blocks up to ${wizardShieldHardness(e)}, and breaks the shield.`)) {
    target.reaction = false;
    const hardness = wizardShieldHardness(e);
    const blocked = Math.min(amount, hardness);
    amount -= blocked;
    w.shieldActive = false;
    w.shieldBroken = true;
    if (target.shield === SHIELD_AC_BONUS) target.shield = 0;
    e.history.push(`${target.name} · Shield Block (Hardness ${hardness}) · blocked ${blocked} · shield broken`);
  }
  return amount;
}

/** Advance durations that end with the Wizard's turn. */
export function wizardOnTurnEnd(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Wizard') return;
  const w = e.wizard;
  w.shape = '';
  w.shapeSetThisAction = false;
  w.activeCastOverwhelming = false;
  w.activeCastNonlethal = false;
  w.drainActive = false;
  w.lastActionWasBondedCast = false;
  w.bondedCastThisAction = false;
  w.arraySustainedThisTurn = false;

  w.ablationThisTurn = w.ablationNextTurn;
  w.ablationNextTurn = 0;

  if (w.arrayTurns > 0 && --w.arrayTurns === 0) w.arrayCenter = null;
  if (w.conservedTurns > 0 && --w.conservedTurns === 0) w.conservedMaxRank = 0;
}

/** Lower the Shield cantrip, and end the array if the Wizard is down. */
export function wizardOnTurnStart(e: Encounter, unit: Combatant): void {
  ensureInit(e);
  if (unit.name !== 'Wizard') return;
  const w = e.wizard;
  w.shieldActive = false;
  if (w.shared) {
    // The temporary point is spent first, and lost if it was not.
    const friend = e.order.find(u => u.name === w.shared!.name), pool = friend && focusPool(e, friend);
    if (pool) pool.focus = Math.min(pool.focus, w.shared.own);
    w.shared = null;
  }
  if (unit.hp <= 0) {
    w.arrayTurns = 0;
    w.arrayCenter = null;
  }
}

const findWizard = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Wizard');

/** Set up the focus pool and scrolls from the Wizard's build, once. */
function ensureInit(e: Encounter): void {
  const w = e.wizard;
  if (w.initialized) return;
  w.initialized = true;
  const wizard = findWizard(e);
  if (!wizard) return;

  let bonusFocus = wizard.build?.extraFocusPoints ?? 0;
  if (wizard.has('Advanced School Spell')) bonusFocus++;
  w.maxFocus = Math.min(MAX_FOCUS_POOL, BASE_FOCUS_POOL + bonusFocus);
  w.focus = w.maxFocus;

  if (!wizard.has('Scroll Adept') || e.level < SCROLL_ADEPT_MIN_LEVEL) {
    w.scrollHighUsed = true;
    w.scrollLowUsed = true;
  }
}

/** Provoke with a manipulate action that is not a spell. */
function provokeNonSpell(e: Encounter, actor: Combatant): boolean {
  e.wizard.provokingNonSpell = true;
  try { return provoke(e, actor, true); } finally { e.wizard.provokingNonSpell = false; }
}

/** Whether Bond Conservation has left an extra use of the bonded item, which goes first because it does not last. */
const conserves = ({ wizard: w }: Encounter): boolean => w.conservedTurns > 0 && w.conservedMaxRank > 0 && w.castHistory.some(c => c.rank <= w.conservedMaxRank);

/** The bonded item works once a battle, or once for each rank of spell with Unified Magical Theory. */
function canStartDrain(e: Encounter): boolean {
  const w = e.wizard, unified = e.active.subclass === UNIFIED;
  return conserves(e) || w.castHistory.some(c => (unified ? !w.drainedRanks.has(c.rank) : !w.drainUsed));
}

/** Whether the drained item can repeat a spell of this rank. */
const canRepeat = (e: Encounter, rank: number): boolean =>
  rank <= e.wizard.drainMaxRank && (e.wizard.drainConserved || e.active.subclass !== UNIFIED || !e.wizard.drainedRanks.has(rank));

interface Borrowed { name: string; spell: SpellSpec; rank: number; cost: number }

/** Spells from outside the Wizard's own slots: one overheard from another caster, and the one in a Staff Nexus staff. */
function borrowed(e: Encounter, a: Combatant): Borrowed[] {
  const { echo, chargesSpent } = e.wizard, list: Borrowed[] = [];
  const add = (from: string, spec: SpellSpec, rank: number) => { for (const n of costsOf(spec)) list.push({ name: `${from}: ${optionName(spec, rank, n)}`, spell: atCost(spec, n, rank), rank, cost: n }); };
  if (echo && a.slots[echo.rank] > 0 && spareEntry(e, a, echo.rank)) add('Echo', spellNamed(echo.name)!, echo.rank);
  const staff = a.weapon?.name === 'Staff' ? staffOf(a.name, e.level, e.builds.Wizard).staff : null;
  if (staff && staff.charge.reduce((sum, rank) => sum + rank, 0) > chargesSpent) add('Staff', spellNamed(staff.spell)!, 1);
  return list;
}

/** The slot an overheard spell uses up: the last one prepared at its rank. */
const spareEntry = (e: Encounter, a: Combatant, rank: number): PreparedEntry | undefined => getPrepared(e, a).filter(p => p.rank === rank && p.remaining > 0).at(-1);

function* borrowedOptions(e: Encounter, a: Combatant): Generator<Option> {
  for (const { name, spell, rank, cost: n } of borrowed(e, a)) {
    const cost = e.castCost(n, rank), targets = cost <= e.actions ? spellAims(e, a, spell) : [];
    if (targets.length > 0) yield { name, cost, targets };
  }
}

function castBorrowed(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const match = borrowed(e, a).find(b => b.name === name), w = e.wizard;
  if (!match) return false;
  const echoed = name.startsWith('Echo: ');
  if (echoed) {
    spareEntry(e, a, match.rank)!.remaining--;
    a.slots[match.rank]--;
    w.echo = null;
  } else w.chargesSpent++;
  if (!match.spell.traits.includes('verbal') && provoke(e, a, true)) return true;
  announceSpell(e, a, name, match.spell, at);
  resolveSpell(e, a, match.spell, match.rank, match.cost, at, echoed);
  return true;
}

function onSpellCast(e: Encounter, caster: Combatant, spell: SpellSpec, rank: number, recordForBond: boolean): void {
  const { castHistory } = e.wizard;
  if (recordForBond && !castHistory.some(c => c.spell.name === spell.name && c.rank === rank)) castHistory.push({ spell, rank });
  const overwhelming = isEnergy(spell);
  applyActiveSpellshape(e, caster, rank, {
    energy: overwhelming || spell.name === 'Force Barrage',
    overwhelming,
    nonlethal: !NEVER_NONLETHAL_SPELLS.has(spell.name),
  });
}

/** Which Wizard spellshapes can affect a spell. */
interface SpellshapeFit { energy: boolean; overwhelming: boolean; nonlethal: boolean }

function applyActiveSpellshape(e: Encounter, caster: Combatant, spellRank: number, fit: SpellshapeFit): void {
  const w = e.wizard;
  w.lastSpellSubtle = false;
  w.activeCastOverwhelming = false;
  w.activeCastNonlethal = false;
  if (caster.name !== 'Wizard') return;

  switch (w.shape) {
    case 'Conceal Spell':
      w.lastSpellSubtle = true;
      e.history.push(`${caster.name} · Conceal Spell · subtle`);
      break;
    case 'Energy Ablation':
      if (!fit.energy || spellRank <= 0) break;
      w.ablationThisTurn = Math.max(w.ablationThisTurn, spellRank);
      w.ablationNextTurn = Math.max(w.ablationNextTurn, spellRank);
      e.history.push(`${caster.name} · Energy Ablation · resist ${spellRank}`);
      break;
    case 'Nonlethal Spell':
      if (!fit.nonlethal) break;
      w.activeCastNonlethal = true;
      e.history.push(`${caster.name} · Nonlethal Spell · nonlethal`);
      break;
    case 'Overwhelming Energy':
      if (fit.overwhelming) w.activeCastOverwhelming = true;
      break;
  }
}

/** Resolve a spell cast from the bonded item, a split slot or a scroll. */
function resolveSpell(e: Encounter, a: Combatant, baseSpell: SpellSpec, rank: number, cost: number, at: Square, recordForBond: boolean): void {
  onSpellCast(e, a, baseSpell, rank, recordForBond);
  if (a.has('Bespell Strikes')) e.imbueSides = 6;
  performSpell(e, a, baseSpell, rank, cost, at);
}

function matchCastHistory(e: Encounter, name: string): { spell: SpellSpec; rank: number; cost: number } | null {
  for (const { spell, rank } of e.wizard.castHistory) {
    if (!canRepeat(e, rank)) continue;
    for (const cost of costsOf(spell)) if (name === optionName(spell, rank, cost)) return { spell: atCost(spell, cost, rank), rank, cost };
  }
  return null;
}

const splitSlotEntry = (e: Encounter, a: Combatant, splitRank: number): PreparedEntry | undefined =>
  getPrepared(e, a).filter(p => p.rank === splitRank && p.remaining > 0).at(-1);

function splitSlotAlternateSpell(splitRank: number): SpellSpec {
  switch (splitRank) {
    case 3: return SPELLS.BlazingBolt;
    case 4: return SPELLS.LightningBolt;
    default: return SPELLS.Thunderstrike;
  }
}

function applyEnergyResistance(e: Encounter, caster: Combatant, target: Combatant, amount: number, resistible: boolean): number {
  if (amount <= 0 || !resistible) return amount;
  const resistance = e.wizard.targetEnergyResistance.get(target.id) ?? 0;
  if (resistance <= 0) return amount;

  if (caster.name === 'Wizard' && e.wizard.activeCastOverwhelming) {
    const ignored = Math.min(resistance, e.level);
    e.history.push(`${caster.name} · Overwhelming Energy · ignored ${ignored} resistance`);
    return Math.max(0, amount - (resistance - ignored));
  }
  const prevented = Math.min(amount, resistance);
  e.history.push(`${target.name} · resisted ${prevented}`);
  return amount - prevented;
}
