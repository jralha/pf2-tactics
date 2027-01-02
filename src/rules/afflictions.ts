import { hiddenFrom } from './stealth';
import { Degree, stack } from './checks';
import { countered, looksAway, versed } from './bard';
import { clericDivineRebuttal } from './cleric';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import { settleSave } from './saves';
import { resolveDefense } from './defenses';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { guardianStupefied, guardianTauntSavePenalty } from './guardian';
import { classSaved, saveBonus, saveGuard } from './hooks';
import { investigatorSaveMod } from './investigator';
import { magusOnSave, magusSaveBonus } from './magus';
import type { EnemyAttack, Option } from './types';
import { wizardEnemyDcPenalty, wizardSaveBonus } from './wizard';

// Monster Core stats from Archives of Nethys:
// - Medusa (Monster Core pg. 230, https://2e.aonprd.com/Monsters.aspx?ID=3096):
//   Petrifying Gaze (30 ft visual arcane aura, DC 25 Fort, slowed 1 for 1 minute),
//   Focus Gaze (1 action, 30 ft visual arcane incapacitation, DC 25 Fort; petrified permanently if already slowed),
//   Serpent Venom (DC 25 Fort, max 6 rounds; Stage 1: 1d6 poison + enfeebled 1; Stage 2: 2d6 poison + enfeebled 2).
// - Wyvern (Monster Core pg. 131, https://2e.aonprd.com/Monsters.aspx?ID=2961):
//   Wyvern Venom (DC 22 Fort, max 6 rounds; Stage 1: 2d6 poison; Stage 2: 3d6 poison; Stage 3: 4d6 poison).
// - Avert Gaze (Player Core):
//   1 action, +2 circumstance bonus to saves vs visual abilities until start of next turn.
const GAZE_DEFAULT_DC = 25;
const GAZE_RANGE_FEET = 30;
const GAZE_SLOWED_ROUNDS = 10;
const AVERT_GAZE_BONUS = 2;
const RAISED_SYMBOL_BONUS = 2;
const POISON_MAX_ROUNDS = 6;

interface PoisonStage { dice: number; sides: number; enfeebled: number }

interface PoisonSpec { name: string; defaultDc: number; maxRounds: number; stages: PoisonStage[] }

interface ActivePoison {
  readonly spec: PoisonSpec;
  readonly dc: number;
  readonly sourceId: number;
  /** Current stage, counted from 1. */
  stage: number;
  roundsRemaining: number;
}

const SERPENT_VENOM: PoisonSpec = {
  name: 'Serpent Venom', defaultDc: 25, maxRounds: POISON_MAX_ROUNDS,
  stages: [
    { dice: 1, sides: 6, enfeebled: 1 },
    { dice: 2, sides: 6, enfeebled: 2 },
  ],
};

const WYVERN_VENOM: PoisonSpec = {
  name: 'Wyvern Venom', defaultDc: 22, maxRounds: POISON_MAX_ROUNDS,
  stages: [
    { dice: 2, sides: 6, enfeebled: 0 },
    { dice: 3, sides: 6, enfeebled: 0 },
    { dice: 4, sides: 6, enfeebled: 0 },
  ],
};

/** Poisons and gaze effects in play, keyed by combatant id. */
export class AfflictionState {
  readonly activePoisons = new Map<number, ActivePoison[]>();
  readonly gazeSlowedRounds = new Map<number, number>();
  readonly petrifiedIds = new Set<number>();
  readonly avertGaze = new Set<number>();
  /** Heroes temporarily immune to each medusa's Focus Gaze. */
  readonly focusGazeImmune = new Map<number, Set<number>>();
  readonly focusGazeUsedThisTurn = new Set<number>();
}

/** Whether a combatant takes no part in the battle: petrified for good by a medusa's gaze, or out of time for a while. */
export function petrified(e: Encounter, unit: Combatant): boolean {
  return e.afflictions.petrifiedIds.has(unit.id) || unit.level('stasis') > 0;
}

/** A short summary of afflictions and gaze effects, or an empty string when there are none. */
export function afflictionStatus(e: Encounter, unit: Combatant): string {
  if (petrified(e, unit)) return unit.level('stasis') > 0 ? '' : 'Petrified';
  const parts: string[] = [];
  if (!unit.hostile && e.order.some(u => u.hp > 0 && hiddenFrom(u, unit))) parts.push('Hidden');
  if (isGazeSlowed(e, unit)) parts.push('Slowed 1');
  for (const poison of e.afflictions.activePoisons.get(unit.id) ?? []) parts.push(`${poison.spec.name} S${poison.stage}`);
  const enfeebled = afflictionEnfeebled(e, unit);
  if (enfeebled > 0) parts.push(`Enfeebled ${enfeebled}`);
  if (e.afflictions.avertGaze.has(unit.id)) parts.push('Avert Gaze');
  return parts.join(' · ');
}

/** The highest enfeebled value imposed by active poisons. */
export function afflictionEnfeebled(e: Encounter, unit: Combatant): number {
  if (petrified(e, unit) || unit.relieved('enfeebled')) return 0;
  let highest = 0;
  for (const poison of e.afflictions.activePoisons.get(unit.id) ?? [])
    highest = Math.max(highest, poison.spec.stages[poison.stage - 1].enfeebled);
  return highest;
}

/** Expose a victim to the poison carried by an attack, resolving first and repeated exposures. */
export function afflictionOnHit(e: Encounter, attacker: Combatant, victim: Combatant, profile: EnemyAttack | null): void {
  if (!profile?.effect || victim.hp <= 0 || petrified(e, victim)) return;
  const spec = matchPoison(profile.effect);
  if (!spec) return;
  if (isPoisonImmune(victim)) {
    e.history.push(`${victim.name} · immune to ${spec.name}`);
    return;
  }

  const dc = poisonDc(attacker, spec);
  e.history.push(`${victim.name} · ${spec.name} save (DC ${dc})`);
  const degree = rollFortSave(e, victim, attacker, dc, false, false);
  if (degree >= Degree.Success) return;

  const step = degree === Degree.CriticalFailure ? 2 : 1;
  const { activePoisons } = e.afflictions;
  let list = activePoisons.get(victim.id);
  if (!list) activePoisons.set(victim.id, (list = []));
  let poison = list.find(p => p.spec.name === spec.name);
  if (!poison) {
    poison = { spec, dc, sourceId: attacker.id, stage: Math.min(spec.stages.length, step), roundsRemaining: spec.maxRounds };
    list.push(poison);
  } else {
    // Multiple exposures (AoN Rules 363): a failed save raises the stage without extending the maximum duration,
    // and the new stage takes effect at once.
    poison.stage = Math.min(spec.stages.length, poison.stage + step);
  }
  applyPoisonStage(e, victim, poison);
}

/** Expire Avert Gaze and Focus Gaze immunity, then apply slowed 1 from Petrifying Gaze. */
export function afflictionTurnStart(e: Encounter, unit: Combatant): void {
  const state = e.afflictions;
  state.avertGaze.delete(unit.id);
  state.focusGazeImmune.delete(unit.id);
  state.focusGazeUsedThisTurn.delete(unit.id);
  if (petrified(e, unit)) {
    e.actions = 0;
    return;
  }
  if (unit.hp > 0 && isGazeSlowed(e, unit)) {
    e.actions = Math.max(0, e.actions - 1);
    e.history.push(`${unit.name} · Petrifying Gaze · slowed 1 (−1 action)`);
  }
}

/** Progress poisons, count down the gaze's slowed condition, then roll saves against opposing gaze auras. */
export function afflictionTurnEnd(e: Encounter, unit: Combatant): void {
  const stopped = () => e.result !== '' || unit.hp <= 0 || petrified(e, unit);
  if (stopped()) return;
  const { activePoisons, gazeSlowedRounds } = e.afflictions;

  const poisons = activePoisons.get(unit.id);
  if (poisons && poisons.length > 0) {
    for (const poison of [...poisons]) {
      if (stopped()) break;
      progressPoison(e, unit, poisons, poison);
    }
    if (poisons.length === 0) activePoisons.delete(unit.id);
  }
  if (stopped()) return;

  const slowRounds = gazeSlowedRounds.get(unit.id);
  if (slowRounds !== undefined) {
    if (slowRounds <= 1) {
      gazeSlowedRounds.delete(unit.id);
      e.history.push(`${unit.name} · Petrifying Gaze slowed ended`);
    } else {
      gazeSlowedRounds.set(unit.id, slowRounds - 1);
    }
  }

  for (const source of [...e.order]) {
    if (stopped()) break;
    gazeAura(e, source, unit);
  }
}

/** One round of a poison: it expires, is cured, or moves to a new stage and deals that stage's damage. */
function progressPoison(e: Encounter, unit: Combatant, poisons: ActivePoison[], poison: ActivePoison): void {
  const { spec } = poison;
  const remove = () => {
    const index = poisons.indexOf(poison);
    if (index >= 0) poisons.splice(index, 1);
  };
  poison.roundsRemaining--;
  if (poison.roundsRemaining <= 0) {
    remove();
    e.history.push(`${unit.name} · ${spec.name} expired`);
    return;
  }

  const source = e.order.find(u => u.id === poison.sourceId && u.hp > 0) ?? null;
  e.history.push(`${unit.name} · ${spec.name} stage ${poison.stage} save (DC ${poison.dc})`);
  const degree = rollFortSave(e, unit, source, poison.dc, false, false);
  const nextStage = Math.min(spec.stages.length, poison.stage + [2, 1, -1, -2][degree]);
  if (nextStage <= 0) {
    remove();
    e.history.push(`${unit.name} · ${spec.name} cured`);
    return;
  }
  poison.stage = nextStage;
  applyPoisonStage(e, unit, poison);
}

/** A new save against the first poison affecting a creature. It can only help. */
export function treatPoison(e: Encounter, unit: Combatant): void {
  const poisons = e.afflictions.activePoisons.get(unit.id), poison = poisons?.[0];
  if (!poisons || !poison) return;
  e.history.push(`${unit.name} · ${poison.spec.name} save (DC ${poison.dc})`);
  const degree = rollFortSave(e, unit, null, poison.dc, false, false);
  poison.stage -= Math.max(0, degree - 1);
  if (poison.stage > 0) return;
  e.history.push(`${unit.name} · ${poison.spec.name} cured`);
  if (poisons.length === 1) e.afflictions.activePoisons.delete(unit.id); else poisons.shift();
}

/** A counteract check against the first poison affecting a creature. One from a creature far above the party resists more. */
export function counteractPoison(e: Encounter, unit: Combatant, mod: number): void {
  const poisons = e.afflictions.activePoisons.get(unit.id), poison = poisons?.[0];
  if (!poisons || !poison) return;
  const rank = Math.ceil((e.order.find(u => u.id === poison.sourceId)?.monster?.level ?? e.level) / 2);
  e.history.push(`${unit.name} · Counteracts ${poison.spec.name}`);
  const reach = [-Infinity, -1, 1, 3][e.check(e.roll(20), mod, poison.dc)];
  if (rank - e.rank > reach) return;
  e.history.push(`${unit.name} · ${poison.spec.name} cured`);
  if (poisons.length === 1) e.afflictions.activePoisons.delete(unit.id); else poisons.shift();
}

/** A medusa's passive gaze: a visual aura that slows opponents ending their turn in range and line of effect. */
function gazeAura(e: Encounter, source: Combatant, unit: Combatant): void {
  if (source.hostile === unit.hostile || source.hp <= 0 || petrified(e, source)) return;
  const gaze = source.ability('Petrifying Gaze');
  if (!gaze) return;
  const rangeFeet = gaze.areaFeet > 0 ? gaze.areaFeet : GAZE_RANGE_FEET;
  if (source.at.feet(unit.at) > rangeFeet || !e.board.lineOfEffect(source.at, unit.at)) return;

  const baseDc = gaze.saveDc > 0 ? gaze.saveDc : GAZE_DEFAULT_DC;
  const dc = baseDc - source.shaken - guardianStupefied(e, source) - wizardEnemyDcPenalty(e, source, unit);
  e.history.push(`${source.name} · Petrifying Gaze aura → ${unit.name} (DC ${dc})`);
  const degree = rollFortSave(e, unit, source, dc, true, true);
  magusOnSave(e, unit, degree);
  if (degree > Degree.Failure || looksAway(e, unit, source, degree, false)) return;
  gazed(e, unit, false);
}

/** What a medusa's gaze does to whoever fails their save. A focused one turns a hero who is already slowed to stone. */
export function gazed(e: Encounter, hero: Combatant, focused: boolean): void {
  const state = e.afflictions;
  if (focused && isGazeSlowed(e, hero)) {
    state.petrifiedIds.add(hero.id);
    state.gazeSlowedRounds.delete(hero.id);
    state.avertGaze.delete(hero.id);
    hero.reaction = false;
    e.history.push(`${hero.name} · Petrified permanently`);
    return;
  }
  state.gazeSlowedRounds.set(hero.id, GAZE_SLOWED_ROUNDS);
  e.history.push(`${hero.name} · ${focused ? 'Focus' : 'Petrifying'} Gaze · slowed 1 (1 min)`);
}

/**
 * A medusa's one-action Focus Gaze. Heroes already slowed by the gaze come first, because failure petrifies them.
 * Each target is then immune until the start of the medusa's next turn.
 */
export function tryFocusGaze(e: Encounter, heroes: Combatant[]): boolean {
  const medusa = e.active;
  if (e.result !== '' || e.actions < 1 || medusa.hp <= 0 || petrified(e, medusa)) return false;
  const focus = medusa.ability('Focus Gaze');
  if (!focus) return false;

  const state = e.afflictions;
  const rangeFeet = focus.areaFeet > 0 ? focus.areaFeet : GAZE_RANGE_FEET;
  let immune = state.focusGazeImmune.get(medusa.id);
  const eligible = heroes.filter(hero => hero.hp > 0 && !petrified(e, hero) && !immune?.has(hero.id) &&
    medusa.at.feet(hero.at) <= rangeFeet && e.board.lineOfEffect(medusa.at, hero.at));
  let target = eligible.find(hero => isGazeSlowed(e, hero));
  // Gaze at an unslowed hero at most once per turn, so the medusa still uses her Strikes.
  if (!target && !state.focusGazeUsedThisTurn.has(medusa.id)) target = eligible[0];
  if (!target) return false;

  e.actions--;
  state.focusGazeUsedThisTurn.add(medusa.id);
  if (!immune) state.focusGazeImmune.set(medusa.id, (immune = new Set()));
  immune.add(target.id);

  e.history.push(`${medusa.name} · Focus Gaze → ${target.name}`);
  const defiesTaunt = medusa.taunted && target.name !== 'Guardian';
  if (defiesTaunt) medusa.exposed = true;
  const tauntPenalty = defiesTaunt ? guardianTauntSavePenalty(e, medusa, [target]) : 0;
  const baseDc = focus.saveDc > 0 ? focus.saveDc : GAZE_DEFAULT_DC;
  const dc = baseDc - medusa.shaken - guardianStupefied(e, medusa) - tauntPenalty - wizardEnemyDcPenalty(e, medusa, target);

  let degree = rollFortSave(e, target, medusa, dc, true, true);
  // Incapacitation: a target of higher level than the medusa improves its save by one degree.
  const medusaLevel = medusa.monster?.level ?? e.level;
  const targetLevel = target.monster?.level ?? e.level;
  if (targetLevel > medusaLevel && degree < Degree.CriticalSuccess) {
    degree++;
    e.history.push(`${target.name} · Incapacitation → ${Degree[degree]}`);
  }
  magusOnSave(e, target, degree);
  if (degree <= Degree.Failure && !looksAway(e, target, medusa, degree, true)) gazed(e, target, true);
  return true;
}

/** Avert Gaze, offered while an opponent with a gaze is active. */
export function* afflictionOptions(e: Encounter): Generator<Option> {
  if (e.result !== '' || e.actions < 1) return;
  const a = e.active;
  if (a.hostile || a.hp <= 0 || petrified(e, a) || e.afflictions.avertGaze.has(a.id)) return;
  const threatened = e.order.some(u => u.hostile !== a.hostile && u.hp > 0 && !petrified(e, u) && hasVisualGaze(u));
  if (threatened) yield { name: 'Avert Gaze', cost: 1, targets: [a.at] };
}

/** Resolve Avert Gaze. Returns false for any other action. */
export function afflictionAct(e: Encounter, name: string, at: Square): boolean {
  if (name !== 'Avert Gaze') return false;
  const a = e.active;
  if (a.hostile || a.hp <= 0 || petrified(e, a) || at !== a.at) return false;
  e.afflictions.avertGaze.add(a.id);
  e.history.push(`${a.name} · Avert Gaze (+${AVERT_GAZE_BONUS} vs visual)`);
  return true;
}

function matchPoison(effect: string): PoisonSpec | undefined {
  const text = effect.toLowerCase();
  return [SERPENT_VENOM, WYVERN_VENOM].find(spec => text.includes(spec.name.toLowerCase()));
}

function poisonDc(attacker: Combatant, spec: PoisonSpec): number {
  const abilityDc = attacker.ability(spec.name)?.saveDc ?? 0;
  return abilityDc > 0 ? abilityDc : spec.defaultDc;
}

function isPoisonImmune(unit: Combatant): boolean {
  return unit.monster !== undefined && resolveDefense(unit.monster.speciesName, 'Poison', 1) === 0;
}

function hasVisualGaze(unit: Combatant): boolean {
  return unit.ability('Petrifying Gaze') !== undefined || unit.ability('Focus Gaze') !== undefined;
}

function isGazeSlowed(e: Encounter, unit: Combatant): boolean {
  return (e.afflictions.gazeSlowedRounds.get(unit.id) ?? 0) > 0;
}

function rollFortSave(e: Encounter, target: Combatant, source: Combatant | null, dc: number, isVisual: boolean, isMagic: boolean): Degree {
  // These hooks can spend reactions, write to the log and roll dice, so their order matters.
  const avert = isVisual && e.afflictions.avertGaze.has(target.id) ? AVERT_GAZE_BONUS : 0;
  // Shield your Eyes also softens the worst result.
  const shielded = isVisual && target.shield > 0 && target.has('Shield your Eyes');
  const symbol = target.raisedSymbol ? RAISED_SYMBOL_BONUS : 0;
  const magus = isMagic ? magusSaveBonus(e, target) : 0;
  const rebuttal = isMagic && source ? clericDivineRebuttal(e, source, [target]) : 0;
  const investigator = source ? investigatorSaveMod(e, target, source) : 0;
  const circumstance = stack(avert, saveGuard(e, target, 'fort'), isVisual ? versed(e, target) : 0, shielded ? 2 : 0, symbol, magus, rebuttal, investigator);
  const status = isMagic ? wizardSaveBonus(e, target, true) : 0;
  const against = { poison: !isMagic && !isVisual };
  const mod = target.save('fort') + circumstance + status + saveBonus(e, target, against);
  const degree = classSaved(e, target, against, settleSave(e, target, 'fort', e.check(e.roll(20), mod, dc)));
  const settled = shielded && degree === Degree.CriticalFailure ? Degree.Failure : degree;
  return isVisual ? countered(e, target, 'visual', dc, settled) : settled;
}

function applyPoisonStage(e: Encounter, victim: Combatant, poison: ActivePoison): void {
  const { dice, sides, enfeebled } = poison.spec.stages[poison.stage - 1];
  const amount = adjust(e, victim, 'Poison', e.roll(sides, dice));
  const rider = enfeebled > 0 ? `, enfeebled ${enfeebled}` : '';
  e.history.push(`${victim.name} · ${poison.spec.name} stage ${poison.stage} (${amount} poison${rider})`);
  damage(e, victim, amount, false, false);
}
