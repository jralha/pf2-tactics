import { chassisFor } from './chassis';
import { attackPenalty, Degree, signed, stack } from './checks';
import { adjust, attack, damage, targetAt as livingAt } from './combat';
import type { Combatant } from './combatant';
import { resolveDefense } from './defenses';
import type { Encounter } from './encounter';
import { sq, type Square } from './grid';
import type { EnemyAttack, Option } from './types';

const NOBODY = -1;
const STRATAGEM_RANGE_FEET = 100;
const RECALL_SUCCESS_LIMIT = 3;

/** Circumstance bonus for one ally against one foe. It lasts for one roll unless `allTurn` is set. */
interface ConnectBuff { bonus: number; allTurn: boolean }

interface Save { name: 'Fort' | 'Reflex' | 'Will'; value: number }

/** Investigator feat state. Sets and maps are keyed by combatant id, usually the foe's. */
export class InvestigatorState {
  readonly leads = new Set<number>();
  readonly freeStratagemTargets = new Set<number>();
  personOfInterestUsed = false;
  suspectUsed = false;
  lastStratagemTargetId = NOBODY;
  defensiveStratagemTargetId = NOBODY;
  /** Foe to the ally it is off-guard to. */
  readonly sharedOffGuard = new Map<number, number>();
  readonly bleedDice = new Map<number, number>();
  readonly persistentFire = new Map<number, number>();
  readonly assessedTargets = new Set<number>();
  readonly knownLowestSave = new Map<number, string>();
  readonly recallLocked = new Set<number>();
  readonly recallSuccessCount = new Map<number, number>();
  readonly falseIntelPenalty = new Map<number, number>();
  /** Foe to the allies who still have the Known Weaknesses bonus. */
  readonly knownWeaknessAttackBonus = new Map<number, Set<number>>();
  readonly thoroughResearchSelf = new Set<number>();
  /** Foe to the allies who still have the Thorough Research bonus. */
  readonly thoroughResearchAllies = new Map<number, Set<number>>();
  readonly connectedAllies = new Set<number>();
  readonly connectedFoes = new Set<number>();
  /** Keyed by connectKey(ally, foe). */
  readonly connectDotsBuffs = new Map<string, ConnectBuff>();
  stupefiedRounds = 0;
  predictivePurchaseUsed = false;
  lastDemoralizeTargetId = NOBODY;
  lastDemoralizeFailed = false;
  readonly justOneMoreThingImmune = new Set<number>();
  clueAllSaveActive = false;
  clueAllSaveSourceId = NOBODY;
  clueAllSkillActive = false;
  clueAllSkillTargetId = NOBODY;
  currentStrikeBludgeoning = false;
}

const connectKey = (ally: Combatant, foe: Combatant) => `${ally.id}:${foe.id}`;

/** Lowest save discovered by Strategic Assessment or Recall Knowledge, or null if not yet known. */
export function investigatorKnownLowestSave(e: Encounter, target: Combatant): string | null {
  return e.investigator.knownLowestSave.get(target.id) ?? null;
}

/** Persistent bleed d6s on a target from Scalpel's Point. */
export function investigatorBleedDice(e: Encounter, target: Combatant): number {
  return e.investigator.bleedDice.get(target.id) ?? 0;
}

/** Flat check DC against a concealed (5) or hidden (11) foe, after Blind-Fight (Player Core pg. 145). */
export function investigatorConcealmentDc(_e: Encounter, attacker: Combatant, baseDc: number): number {
  if (baseDc <= 0) return 0;
  if (!attacker.has('Blind-Fight')) return baseDc;
  if (baseDc <= 5) return 0;
  return baseDc === 11 ? 5 : baseDc;
}

/** Whether Blind-Fight stops a defender being off-guard to hidden attackers. */
export function investigatorIgnoresHiddenOffGuard(_e: Encounter, defender: Combatant): boolean {
  return defender.has('Blind-Fight');
}

/** Roll a targeting flat check. Nothing is rolled when Blind-Fight removes the check. */
export function investigatorAttemptFlatCheck(e: Encounter, attacker: Combatant, baseDc: number): boolean {
  const dc = investigatorConcealmentDc(e, attacker, baseDc);
  if (dc <= 0) return true;
  const roll = e.roll(20);
  const pass = roll >= dc;
  e.history.push(`${attacker.name} · flat check d20 ${roll} vs DC ${dc} · ${pass ? 'pass' : 'miss'}`);
  return pass;
}

/** Whether Devise a Stratagem is a free action against a target. */
export function investigatorIsFreeStratagemTarget(e: Encounter, target: Combatant): boolean {
  return e.investigator.freeStratagemTargets.has(target.id);
}

/** Whether Defensive Stratagem is held against an attacker. */
export function investigatorHasDefensiveStratagem(e: Encounter, attacker: Combatant): boolean {
  return e.investigator.defensiveStratagemTargetId === attacker.id;
}

/** Whether Shared Stratagem makes a target off-guard to an ally. */
export function investigatorHasSharedOffGuard(e: Encounter, ally: Combatant, target: Combatant): boolean {
  return e.investigator.sharedOffGuard.get(target.id) === ally.id;
}

/** Options from Investigator feats, including free ones that remain playable with no actions left. */
export function* investigatorOptions(e: Encounter): Generator<Option> {
  if (e.result !== '') return;
  const a = e.active, inv = e.investigator;
  if (a.name !== 'Investigator' || a.hp <= 0) return;

  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const within = (feet: number, allowed: (u: Combatant) => boolean = () => true) =>
    foes.filter(u => allowed(u) && u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at)).map(u => u.at);
  const inMelee = (allowed: (u: Combatant) => boolean = () => true) =>
    foes.filter(u => allowed(u) && a.at.inReach(u.at, a.reach)).map(u => u.at);

  if (e.forecast === 0 && inv.freeStratagemTargets.size > 0) {
    const targets = within(STRATAGEM_RANGE_FEET, u => inv.freeStratagemTargets.has(u.id));
    if (targets.length > 0) yield { name: 'Devise a Stratagem (Free)', cost: 0, targets };
  }
  if (a.has('Defensive Stratagem') && e.devised && e.devised.hp > 0)
    yield { name: 'Defensive Stratagem', cost: 0, targets: [e.devised.at] };

  if (e.actions < 1) return;

  if (a.has('Eliminate Red Herrings') || a.has('Thorough Research') || a.has('Known Weaknesses')) {
    const targets = within(100, u => !inv.recallLocked.has(u.id) && (inv.recallSuccessCount.get(u.id) ?? 0) < RECALL_SUCCESS_LIMIT);
    if (targets.length > 0) yield { name: 'Recall Knowledge', cost: 1, targets };
  }
  // Takedown Expert: an agile, nonlethal club Strike that can use the stratagem.
  if (a.has('Takedown Expert')) {
    const targets = inMelee(u => !investigatorBlocksStrike(e, a, u));
    if (targets.length > 0) yield { name: 'Takedown Strike', cost: 1, targets };
  }
  // Athletic Strategist: Trip and Shove with the predicted d20 and Intelligence.
  if (a.has('Athletic Strategist')) {
    const trips = inMelee(u => !u.prone);
    if (trips.length > 0) yield { name: 'Strategic Trip', cost: 1, targets: trips };
    const shoves = inMelee();
    if (shoves.length > 0) yield { name: 'Strategic Shove', cost: 1, targets: shoves };
  }
  if (a.has('Person of Interest') && !inv.personOfInterestUsed) {
    const targets = within(100);
    if (targets.length > 0) yield { name: 'Person of Interest', cost: 1, targets };
  }
  if (a.has('Just One More Thing') && inv.lastDemoralizeFailed && inv.lastDemoralizeTargetId >= 0 &&
    !inv.justOneMoreThingImmune.has(inv.lastDemoralizeTargetId)) {
    const previous = e.order.find(u => u.id === inv.lastDemoralizeTargetId && u.hp > 0 && a.at.feet(u.at) <= 30);
    if (previous) yield { name: 'Just One More Thing', cost: 1, targets: [previous.at] };
  }

  if (e.actions < 2) return;

  if (a.has('Connect the Dots') && pickBestAlly(e, a, true)) {
    const targets = within(100, u => !inv.connectedFoes.has(u.id));
    if (targets.length > 0) yield { name: 'Connect the Dots', cost: 2, targets };
  }
  if (a.has('Predictive Purchase') && !inv.predictivePurchaseUsed) {
    yield { name: 'Predictive Purchase: Elixir', cost: 2, targets: [a.at] };
    const targets = within(60, u => !investigatorBlocksStrike(e, a, u));
    if (targets.length > 0) yield { name: 'Predictive Purchase: Bomb', cost: 2, targets };
  }
}

/** Resolve an Investigator action. Returns false when the standard rules should handle it. */
export function investigatorAct(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, inv = e.investigator;
  if (a.name !== 'Investigator') return false;
  if (name !== 'Just One More Thing') inv.lastDemoralizeFailed = false;

  const announce = (target: string) => e.history.push(`${a.name} · ${name} → ${target}`);
  const targetAt = () => livingAt(e, at);
  const announceTarget = () => {
    const t = targetAt();
    announce(t.name);
    return t;
  };

  switch (name) {
    case 'Devise a Stratagem':
    case 'Devise a Stratagem (Free)': {
      const t = announceTarget();
      if (a.has('Known Weaknesses')) recallKnowledge(e, a, t, true);
      e.devised = t;
      inv.lastStratagemTargetId = t.id;
      e.forecast = e.roll(20);
      e.history.push(`Predicted d20 · ${e.forecast}`);
      return true;
    }
    case 'Demoralize': {
      if (!a.has('Just One More Thing') && inv.stupefiedRounds === 0) return false;
      const t = announceTarget();
      t.demoralizedBy.add(a.id);
      const degree = demoralize(e, a, t, 0);
      inv.lastDemoralizeTargetId = t.id;
      inv.lastDemoralizeFailed = degree === Degree.Failure;
      return true;
    }
    case 'Defensive Stratagem': {
      const t = e.devised!;
      announce(t.name);
      e.devised = null;
      inv.defensiveStratagemTargetId = t.id;
      e.history.push(`Investigator · Defensive Stratagem · +1 AC & saves vs ${t.name}`);
      return true;
    }
    case 'Recall Knowledge':
      recallKnowledge(e, a, announceTarget(), false);
      return true;
    case 'Takedown Strike': {
      const t = announceTarget();
      const club: EnemyAttack = {
        name: 'Sap', attackBonus: a.attack, dice: a.dice, sides: a.sides, bonus: a.bonus, damageType: 'bludgeoning',
        reach: a.reach, rangeIncrement: 0, isAgile: true, actionCost: 1, effect: null,
      };
      inv.currentStrikeBludgeoning = true;
      try {
        attack(e, t, 'Strike', club);
      } finally {
        inv.currentStrikeBludgeoning = false;
      }
      return true;
    }
    case 'Strategic Trip':
    case 'Strategic Shove':
      athleticManeuver(e, a, announceTarget(), name === 'Strategic Trip');
      return true;
    case 'Person of Interest': {
      const t = announceTarget();
      inv.personOfInterestUsed = true;
      inv.leads.add(t.id);
      inv.freeStratagemTargets.add(t.id);
      e.history.push(`Investigator · Person of Interest · free Devise a Stratagem vs ${t.name}`);
      return true;
    }
    case 'Connect the Dots': {
      const t = targetAt();
      const ally = pickBestAlly(e, a, true)!;
      announce(`${ally.name} vs ${t.name}`);
      connectTheDots(e, a, ally, t);
      return true;
    }
    case 'Predictive Purchase: Elixir': {
      announce(a.name);
      inv.predictivePurchaseUsed = true;
      // Prescient Consumable caps the item at half the character's level:
      // a Lesser Healing Potion (item 3, 2d8+5) at levels 6 to 9, a Lesser Elixir of Life (item 5, 3d6+6) at 10.
      const heal = e.level >= 10 ? e.roll(6, 3) + 6 : e.roll(8, 2) + 5;
      const restored = Math.min(heal, a.maxHp - a.hp);
      a.hp = Math.min(a.maxHp, a.hp + heal);
      e.history.push(`Restored ${restored} HP (${a.hp}/${a.maxHp})`);
      return true;
    }
    case 'Predictive Purchase: Bomb': {
      const t = announceTarget();
      inv.predictivePurchaseUsed = true;
      alchemistsFire(e, a, t);
      return true;
    }
    case 'Just One More Thing': {
      const t = announceTarget();
      inv.justOneMoreThingImmune.add(t.id);
      inv.lastDemoralizeFailed = false;
      const bonus = isLead(e, t) ? investigationBonus(e) * 2 : 0;
      demoralize(e, a, t, bonus);
      if (bonus > 0) e.history.push(`Investigator · Just One More Thing (+${bonus} lead bonus)`);
      return true;
    }
    default:
      return false;
  }
}

/** Whether Defensive Stratagem forbids Striking a target. */
export function investigatorBlocksStrike(e: Encounter, attacker: Combatant, target: Combatant): boolean {
  return attacker.name === 'Investigator' && e.investigator.defensiveStratagemTargetId === target.id;
}

/**
 * Circumstance modifier to an attack from Known Weaknesses, Connect the Dots and false intel, using up one-roll effects.
 * A hostile attack on the Investigator can trigger Suspect of Opportunity.
 */
export function investigatorAttackMod(e: Encounter, attacker: Combatant, target: Combatant, _weapon: boolean, strategic: boolean): number {
  if (attacker.hostile) {
    if (target.name === 'Investigator') trySuspectOfOpportunity(e, target, attacker);
    return 0;
  }
  const inv = e.investigator;
  let weakness = 0;
  const recipients = inv.knownWeaknessAttackBonus.get(target.id);
  if (recipients?.has(attacker.id) && (attacker.name !== 'Investigator' || strategic)) {
    recipients.delete(attacker.id);
    weakness = 1;
  }
  const connect = useConnectBuff(e, attacker, target);
  let falseIntel = 0;
  if (attacker.name === 'Investigator') {
    falseIntel = inv.falseIntelPenalty.get(target.id) ?? 0;
    inv.falseIntelPenalty.delete(target.id);
  }
  return stack(weakness, connect, falseIntel);
}

/** AC change from Defensive Stratagem (+1) and Shared Stratagem (-2 unless the target is already off-guard). */
export function investigatorTargetAcMod(e: Encounter, attacker: Combatant, target: Combatant, alreadyOffGuard: boolean): number {
  const inv = e.investigator;
  let change = 0;
  if (target.name === 'Investigator' && inv.defensiveStratagemTargetId === attacker.id) change++;
  if (!attacker.hostile && inv.sharedOffGuard.get(target.id) === attacker.id) {
    inv.sharedOffGuard.delete(target.id);
    if (!alreadyOffGuard) change -= 2;
  }
  return change;
}

/** Ongoing Strategy: extra damage on weapon Strikes that do not use the stratagem. */
export function investigatorExtraWeaponDamage(e: Encounter, attacker: Combatant, _target: Combatant, strategic: boolean): number {
  if (attacker.hostile || strategic || !attacker.build?.grantsOngoingPrecision) return 0;
  return strategicStrikeDice(e);
}

/**
 * Feats triggered by an attack's result: Certain Stratagem and Exploit Blunder on a miss,
 * Shared Stratagem, Strategic Assessment and Scalpel's Point on a strategic hit.
 */
export function investigatorAfterAttack(
  e: Encounter, attacker: Combatant, target: Combatant, weapon: boolean, strategic: boolean, degree: Degree,
): void {
  const inv = e.investigator;
  if (degree < Degree.Success) {
    if (weapon && strategic && target.hp > 0 && attacker.build?.dealsHalfStrategicStrikeOnMiss) {
      const half = Math.trunc(e.roll(6, strategicStrikeDice(e)) / 2);
      e.history.push(`Investigator · Certain Stratagem · ${half} damage`);
      damage(e, target, half, true, false);
    }
    if (attacker.hostile && target.name === 'Investigator' && target.hp > 0 && target.reaction && !target.prone &&
      target.has('Exploit Blunder') && attacker.id === inv.lastStratagemTargetId) exploitBlunderStep(e, target, attacker);
    return;
  }
  if (!strategic || attacker.hostile) return;

  if (attacker.build?.sharesOffGuardOnStratagem && target.hp > 0) {
    const ally = pickBestAlly(e, attacker, false);
    if (ally) {
      inv.sharedOffGuard.set(target.id, ally.id);
      e.history.push(`Investigator · Shared Stratagem → ${ally.name} (${target.name} off-guard)`);
    }
  }
  if (weapon && attacker.has('Strategic Assessment') && !inv.assessedTargets.has(target.id)) {
    inv.assessedTargets.add(target.id);
    const save = lowestSave(target);
    inv.knownLowestSave.set(target.id, save.name);
    e.history.push(`Investigator · Strategic Assessment → ${target.name} lowest save ${save.name} (${signed(save.value)})`);
  }
  // Scalpel's Point needs a piercing or slashing weapon.
  if (weapon && degree === Degree.CriticalSuccess && !inv.currentStrikeBludgeoning && target.hp > 0) {
    let dice = attacker.build?.persistentBleedDiceOnStratagemCrit ?? 0;
    if (dice === 0 && attacker.has("Scalpel's Point")) dice = 1;
    if (dice > 0 && resolveDefense(target.monster?.speciesName ?? '', 'Bleed', 1) > 0) {
      inv.bleedDice.set(target.id, Math.max(inv.bleedDice.get(target.id) ?? 0, dice));
      e.history.push(`Investigator · Scalpel's Point · ${dice}d6 persistent bleed`);
    }
  }
}

/**
 * Saving throw modifier against a source: Defensive Stratagem, Detective's Readiness (shared through Clue In or
 * Clue Them All In), Thorough Research and stupefied. A hostile effect can trigger Suspect of Opportunity.
 */
export function investigatorSaveMod(e: Encounter, saver: Combatant, source: Combatant, isWill = false): number {
  const inv = e.investigator;
  const own = saver.name === 'Investigator';
  if (own && source.hostile) trySuspectOfOpportunity(e, saver, source);
  if (saver.hostile) return 0;

  let bonus = 0;
  if (own) {
    if (inv.defensiveStratagemTargetId === source.id) bonus = 1;
    if (saver.has("Detective's Readiness") && isLead(e, source)) bonus = Math.max(bonus, investigationBonus(e));
    if (inv.thoroughResearchSelf.delete(source.id)) bonus = Math.max(bonus, 1);
  }
  if (inv.thoroughResearchAllies.get(source.id)?.delete(saver.id)) bonus = Math.max(bonus, 1);
  if (!own) bonus = Math.max(bonus, clueInSaveBonus(e, saver, source));
  return bonus - (own && isWill ? stupefiedPenalty(e) : 0);
}

/** Detective's Readiness shared with an ally as a reaction. Clue Them All In extends it to every ally. */
function clueInSaveBonus(e: Encounter, saver: Combatant, source: Combatant): number {
  const inv = e.investigator;
  const investigator = findInvestigator(e);
  if (!investigator || investigator.hp <= 0 || !investigator.has("Detective's Readiness") || !isLead(e, source)) return 0;
  const bonus = investigationBonus(e);
  if (inv.clueAllSaveActive && inv.clueAllSaveSourceId === source.id) return bonus;
  if (!investigator.reaction) return 0;
  investigator.reaction = false;
  if (investigator.has('Clue Them All In')) {
    inv.clueAllSaveActive = true;
    inv.clueAllSaveSourceId = source.id;
    e.history.push(`Investigator · Clue Them All In (Detective's Readiness) → allies +${bonus} save`);
  } else {
    e.history.push(`Investigator · Clue In (Detective's Readiness) → ${saver.name} +${bonus} save`);
  }
  return bonus;
}

/** Circumstance bonus to a hero's skill check against a target, from Connect the Dots and Clue Them All In. */
export function investigatorAllySkillMod(e: Encounter, actor: Combatant, target: Combatant): number {
  if (actor.hostile) return 0;
  const inv = e.investigator;
  const connect = Math.max(0, useConnectBuff(e, actor, target));
  if (actor.name === 'Investigator') return connect;

  const investigator = findInvestigator(e);
  if (!investigator || investigator.hp <= 0 || !investigator.has('Clue Them All In') || !isLead(e, target)) return connect;
  const bonus = investigationBonus(e);
  if (inv.clueAllSkillActive && inv.clueAllSkillTargetId === target.id) return Math.max(connect, bonus);
  if (!investigator.reaction) return connect;
  investigator.reaction = false;
  inv.clueAllSkillActive = true;
  inv.clueAllSkillTargetId = target.id;
  e.history.push(`Investigator · Clue Them All In → allies +${bonus} check vs ${target.name}`);
  return Math.max(connect, bonus);
}

/** End of any turn: persistent bleed and alchemical fire on the active combatant, then the Investigator's timers. */
export function investigatorEndTurnTick(e: Encounter): void {
  const inv = e.investigator;
  const bleed = inv.bleedDice.get(e.active.id) ?? 0;
  if (e.active.hp > 0 && bleed > 0) {
    e.history.push('Persistent bleed');
    damage(e, e.active, e.roll(6, bleed), false, false);
    if (e.roll(20) >= 15) inv.bleedDice.delete(e.active.id);
    if (e.result !== '') return;
  }
  const fire = inv.persistentFire.get(e.active.id) ?? 0;
  if (e.active.hp > 0 && fire > 0) {
    e.history.push('Persistent alchemical fire');
    damage(e, e.active, adjust(e, e.active, 'Fire', fire), false, false);
    if (e.roll(20) >= 15) inv.persistentFire.delete(e.active.id);
    if (e.result !== '') return;
  }
  if (e.active.name === 'Investigator') {
    inv.lastDemoralizeFailed = false;
    if (inv.stupefiedRounds > 0) inv.stupefiedRounds--;
  }
}

/** Clear everything that lasts until the start of the Investigator's next turn. */
export function investigatorStartTurn(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Investigator') return;
  const inv = e.investigator;
  inv.defensiveStratagemTargetId = NOBODY;
  inv.lastStratagemTargetId = NOBODY;
  inv.sharedOffGuard.clear();
  inv.knownWeaknessAttackBonus.clear();
  inv.connectDotsBuffs.clear();
  inv.clueAllSaveActive = false;
  inv.clueAllSaveSourceId = NOBODY;
  inv.clueAllSkillActive = false;
  inv.clueAllSkillTargetId = NOBODY;
}

/** Circumstance bonus from Pursue a Lead. */
function investigationBonus(e: Encounter): number { return e.level >= 9 ? 2 : 1; }

function stupefiedPenalty(e: Encounter): number { return e.investigator.stupefiedRounds > 0 ? 1 : 0; }

function strategicStrikeDice(e: Encounter): number { return Math.trunc((e.level + 3) / 4); }

function findInvestigator(e: Encounter): Combatant | undefined {
  return e.order.find(u => !u.hostile && u.name === 'Investigator');
}

/** The Connect the Dots bonus for this roll. A one-roll bonus is used up. */
function useConnectBuff(e: Encounter, actor: Combatant, target: Combatant): number {
  const key = connectKey(actor, target);
  const buff = e.investigator.connectDotsBuffs.get(key);
  if (!buff) return 0;
  if (!buff.allTurn) e.investigator.connectDotsBuffs.delete(key);
  return buff.bonus;
}

/** Roll to Demoralize and apply frightened. */
function demoralize(e: Encounter, a: Combatant, t: Combatant, bonus: number): Degree {
  const mod = a.cha + e.level + 2 - a.frightened - stupefiedPenalty(e) + bonus;
  const degree = e.check(e.roll(20), mod, 10 + t.will - t.frightened);
  t.frightened = Math.max(t.frightened, degree - 1);
  return degree;
}

/** The highest-level enemy, with the lowest id breaking ties, is a lead from the start. */
function primaryLeadId(e: Encounter): number {
  let best: Combatant | null = null;
  let bestLevel = -Infinity;
  for (const u of e.order) {
    if (!u.hostile) continue;
    const level = u.monster?.level ?? 0;
    if (!best || level > bestLevel || (level === bestLevel && u.id < best.id)) {
      best = u;
      bestLevel = level;
    }
  }
  return best?.id ?? NOBODY;
}

function isLead(e: Encounter, foe: Combatant): boolean {
  return foe.hostile && (e.investigator.leads.has(foe.id) || foe.id === primaryLeadId(e));
}

/** Level-based DCs from level 0 to 12. */
const LEVEL_DCS = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30];

function levelDc(level: number): number {
  if (level < 0) return 13;
  return LEVEL_DCS[level] ?? 14 + level + Math.trunc(level / 3);
}

function lowestSave({ fort, reflex, will }: Combatant): Save {
  if (fort <= reflex && fort <= will) return { name: 'Fort', value: fort };
  return reflex <= will ? { name: 'Reflex', value: reflex } : { name: 'Will', value: will };
}

function highestSave({ fort, reflex, will }: Combatant): Save {
  if (fort >= reflex && fort >= will) return { name: 'Fort', value: fort };
  return reflex >= will ? { name: 'Reflex', value: reflex } : { name: 'Will', value: will };
}

/** The next living ally in initiative order, choosing the Wizard only when nobody else is available. */
function pickBestAlly(e: Encounter, investigator: Combatant, excludeConnected: boolean): Combatant | null {
  const start = e.order.indexOf(investigator);
  let wizard: Combatant | null = null;
  for (let offset = 1; offset < e.order.length; offset++) {
    const u = e.order[(start + offset) % e.order.length];
    if (u.hostile || u.hp <= 0 || (excludeConnected && e.investigator.connectedAllies.has(u.id))) continue;
    if (u.name !== 'Wizard') return u;
    wizard ??= u;
  }
  return wizard;
}

/** Suspect of Opportunity: once per battle, a foe that targets the Investigator becomes a lead. */
function trySuspectOfOpportunity(e: Encounter, investigator: Combatant, attacker: Combatant): void {
  const inv = e.investigator;
  if (investigator.hp <= 0 || !investigator.reaction || inv.suspectUsed) return;
  if (!investigator.has('Suspect of Opportunity') || inv.freeStratagemTargets.has(attacker.id)) return;
  investigator.reaction = false;
  inv.suspectUsed = true;
  inv.leads.add(attacker.id);
  inv.freeStratagemTargets.add(attacker.id);
  e.history.push(`Investigator · Suspect of Opportunity → ${attacker.name} (free Devise a Stratagem)`);
}

/** Exploit Blunder: Step to the square farthest from the attacker, with the lowest x and then y breaking ties. */
function exploitBlunderStep(e: Encounter, investigator: Combatant, attacker: Combatant): void {
  let best: Square | null = null;
  let bestFeet = -1;
  for (const cell of e.board.moves(investigator.at, 5, false, new Set(), occupiedExcept(e, investigator)).keys()) {
    const feet = cell.feet(attacker.at);
    if (!best || feet > bestFeet || (feet === bestFeet && (cell.x < best.x || (cell.x === best.x && cell.y < best.y)))) {
      best = cell;
      bestFeet = feet;
    }
  }
  if (!best) return;
  investigator.at = best;
  investigator.reaction = false;
  e.history.push(`Investigator · Exploit Blunder · Step (${best.x},${best.y})`);
}

function occupiedExcept(e: Encounter, mover: Combatant): Set<Square> {
  return new Set(e.order.filter(u => u.hp > 0 && u !== mover).map(u => u.at));
}

function livingHeroIds(e: Encounter): Set<number> {
  return new Set(e.order.filter(u => !u.hostile && u.hp > 0).map(u => u.id));
}

function recallKnowledge(e: Encounter, a: Combatant, target: Combatant, fromKnownWeaknesses: boolean): void {
  const inv = e.investigator;
  if (inv.recallLocked.has(target.id)) return;
  const successes = inv.recallSuccessCount.get(target.id) ?? 0;
  if (successes >= RECALL_SUCCESS_LIMIT) return;

  const dc = levelDc(target.monster?.level ?? e.level) + [0, 2, 5][successes];
  const proficiency = e.level >= 7 ? 6 : e.level >= 3 ? 4 : 2;
  const leadBonus = isLead(e, target) ? investigationBonus(e) : 0;
  const mod = a.int + e.level + proficiency + leadBonus - a.frightened - stupefiedPenalty(e);
  let degree = e.check(e.roll(20), mod, dc);
  if (degree === Degree.CriticalFailure && a.has('Eliminate Red Herrings')) {
    degree = Degree.Failure;
    e.history.push('Investigator · Eliminate Red Herrings · CriticalFailure → Failure');
  }
  if (degree < Degree.Success) {
    inv.recallLocked.add(target.id);
    if (degree === Degree.CriticalFailure) {
      inv.falseIntelPenalty.set(target.id, -1);
      e.history.push(`Recall Knowledge · false intel (-1 next attack vs ${target.name})`);
    }
    return;
  }

  inv.recallSuccessCount.set(target.id, successes + 1);
  const low = lowestSave(target);
  inv.knownLowestSave.set(target.id, low.name);
  e.history.push(`Recall Knowledge · ${target.name} AC ${target.ac}, lowest save ${low.name} (${signed(low.value)})`);

  const critical = degree === Degree.CriticalSuccess;
  if (a.has('Thorough Research')) {
    const high = highestSave(target);
    const abilities = target.monster?.abilities.length ?? 0;
    e.history.push(`Investigator · Thorough Research · highest save ${high.name} (${signed(high.value)}), ${abilities} abilities`);
    if (critical) inv.thoroughResearchAllies.set(target.id, livingHeroIds(e));
    else inv.thoroughResearchSelf.add(target.id);
    e.history.push(`Investigator · Thorough Research · ${critical ? 'allies ' : ''}+1 next save vs ${target.name}`);
  }
  if (fromKnownWeaknesses && critical) {
    inv.knownWeaknessAttackBonus.set(target.id, livingHeroIds(e));
    e.history.push(`Investigator · Known Weaknesses · allies +1 next attack vs ${target.name}`);
  }
}

function athleticManeuver(e: Encounter, a: Combatant, target: Combatant, isTrip: boolean): void {
  const strategic = e.devised === target;
  const attribute = strategic ? a.int : chassisFor('Investigator', e.level).str;
  const mod = e.level + 2 + attribute - a.frightened + attackPenalty(e.attacks) + investigatorAttackMod(e, a, target, false, strategic);
  e.attacks++;
  const dc = 10 + (isTrip ? target.reflex : target.fort) - target.frightened;
  const degree = e.check(strategic ? e.forecast : e.roll(20), mod, dc);
  if (strategic) e.devised = null;

  if (degree === Degree.CriticalFailure) {
    a.prone = true;
    e.history.push(`${a.name} fell prone`);
  } else if (degree >= Degree.Success) {
    const critical = degree === Degree.CriticalSuccess;
    if (isTrip) {
      target.prone = true;
      if (critical) damage(e, target, e.roll(6), true, false);
      e.history.push(`${target.name} tripped prone${critical ? ' (crit +1d6)' : ''}`);
    } else {
      shove(e, a, target, critical ? 10 : 5);
    }
  }
  investigatorAfterAttack(e, a, target, false, strategic, degree);
}

/** Push a target straight away until it is blocked or has moved `maxFeet`. */
function shove(e: Encounter, a: Combatant, target: Combatant, maxFeet: number): void {
  const dx = Math.sign(target.at.x - a.at.x), dy = Math.sign(target.at.y - a.at.y);
  const diagonal = dx !== 0 && dy !== 0;
  let odd = false;
  let moved = 0;
  for (;;) {
    const cost = diagonal && odd ? 10 : 5;
    if (moved + cost > maxFeet) break;
    const next = sq(target.at.x + dx, target.at.y + dy);
    if (!e.board.moves(target.at, 10, false, new Set(), occupiedExcept(e, target)).has(next)) break;
    target.at = next;
    moved += cost;
    odd = odd !== diagonal;
  }
  e.history.push(`${target.name} shoved ${moved} ft`);
}

function connectTheDots(e: Encounter, a: Combatant, ally: Combatant, target: Combatant): void {
  const inv = e.investigator;
  inv.connectedAllies.add(ally.id);
  inv.connectedFoes.add(target.id);
  const perception = chassisFor('Investigator', e.level).perception - a.frightened - stupefiedPenalty(e);
  const degree = e.check(e.roll(20), perception, 10 + target.will - target.frightened);
  if (degree >= Degree.Success) {
    const bonus = investigationBonus(e);
    const allTurn = degree === Degree.CriticalSuccess;
    inv.connectDotsBuffs.set(connectKey(ally, target), { bonus, allTurn });
    e.history.push(`Investigator · Connect the Dots · ${ally.name} +${bonus} ${allTurn ? 'all Strikes/checks' : 'next Strike/check'} vs ${target.name}`);
  } else if (degree === Degree.CriticalFailure) {
    inv.stupefiedRounds = Math.max(inv.stupefiedRounds, 2);
    e.history.push('Investigator · Connect the Dots · stupefied 1 until end of next turn');
  }
}

/** Throw a Moderate Alchemist's Fire: 2d8 fire, persistent fire and 2 splash damage. */
function alchemistsFire(e: Encounter, a: Combatant, target: Combatant): void {
  const inv = e.investigator;
  const strategic = e.devised === target;
  // The bomb's +1 item bonus replaces the +2 weapon potency included in the attack modifier at level 10.
  const itemAdjustment = e.level >= 10 ? -1 : 0;
  const rangePenalty = 2 * Math.max(0, Math.trunc((a.at.feet(target.at) - 1) / 20));
  const mod = a.toHit + itemAdjustment + (strategic ? a.int - a.dex : 0) - rangePenalty +
    investigatorAttackMod(e, a, target, true, strategic) + attackPenalty(e.attacks);
  e.attacks++;
  const acChange = investigatorTargetAcMod(e, a, target, target.prone || target.exposed);
  const degree = e.check(strategic ? e.forecast : e.roll(20), mod, target.ac + acChange);
  if (strategic) e.devised = null;

  if (degree >= Degree.Success) {
    const critical = degree === Degree.CriticalSuccess;
    const base = e.roll(8, 2) + (strategic ? e.roll(6, strategicStrikeDice(e)) : 0) +
      investigatorExtraWeaponDamage(e, a, target, strategic);
    damage(e, target, adjust(e, target, 'Fire', base * (critical ? 2 : 1)), false, critical);
    if (target.hp > 0 && resolveDefense(target.monster?.speciesName ?? '', 'Fire', 1) > 0)
      inv.persistentFire.set(target.id, Math.max(inv.persistentFire.get(target.id) ?? 0, critical ? 4 : 2));
  }
  if (degree >= Degree.Failure)
    for (const victim of e.order.filter(u => u.hp > 0 && u.at.feet(target.at) <= 5)) damage(e, victim, adjust(e, victim, 'Fire', 2), false, false);

  // The bomb is not a piercing or slashing weapon.
  inv.currentStrikeBludgeoning = true;
  try {
    investigatorAfterAttack(e, a, target, true, strategic, degree);
  } finally {
    inv.currentStrikeBludgeoning = false;
  }
}
