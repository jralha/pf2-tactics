import { uplift } from './bard';
import { Degree } from './checks';
import type { Combatant } from './combatant';
import { isArcane, isNatural } from './defenses';
import { afflict } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { isLucky, onRecalled, skillBonus } from './hooks';
import { practiced, proficiency } from './maneuvers';
import { type Skill, SKILL_ATTRIBUTE } from './skills';
import { warfareRank } from './tactics';
import { investigatorOnRecall, investigatorRecallBonus } from './investigator';
import { factCheck } from './schools';

/** A statistic that stays hidden until the party works it out. */
export type Defense = 'ac' | 'fort' | 'reflex' | 'will';
/** The lowest and highest value a statistic can have, from the rolls seen so far. */
export type Range = [low: number, high: number];

/**
 * What one roll shows about a creature's statistic, in terms of its printed value. The bonuses and penalties
 * in play are known, so they are taken off first. A natural 1 or 20 shifts the result, so it shows nothing.
 */
export function deduce(die: number, mod: number, dc: number, base: number, rolls: boolean): Range | null {
  if (die === 1 || die === 20) return null;
  const margin = die + mod - dc;
  // The margins that share this degree of success.
  const [low, high] = margin >= 10 ? [10, Infinity] : margin >= 0 ? [0, 9] : margin > -10 ? [-9, -1] : [-Infinity, -10];
  // A creature's own modifier moves with the margin; a DC it sets moves against it.
  return rolls ? [base + low - margin, base + high - margin] : [base + margin - high, base + margin - low];
}

/** What to show for a statistic: the number, a range, a bound or ??. */
export function describeRange([low, high]: Range, show: (value: number) => string = String): string {
  if (low === high) return show(low);
  if (low === -Infinity && high === Infinity) return '??';
  return low === -Infinity ? `<${show(high + 1)}` : high === Infinity ? `>${show(low - 1)}` : `${show(low)}–${show(high)}`;
}

/** Recall Knowledge DCs for creature levels 0 to 11. */
const KNOWLEDGE_DCS = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28];
export const creatureKnowledgeDc = (level: number): number => (level < 0 ? 13 : KNOWLEDGE_DCS[level] ?? 30);
/** Each success makes the next question about the same kind of creature harder. */
const HARDER = [0, 2, 5, 10];

const RANGE_FEET = 100;
const keyOf = (a: Combatant, t: Combatant) => `${a.name}:${t.monster!.speciesName}`;

/** Whether a hero gains something from studying a creature the party already knows. */
const studious = (e: Encounter, a: Combatant, t: Combatant): boolean =>
  a.subclass === 'Mastermind' || a.has('Thorough Research') || a.has('Knowledge Is Power') || (a.has('Analyze Weakness') && !e.studies.has(keyOf(a, t)));

/** Whether a hero may still ask about a creature. A failed attempt ends that hero's questions about its kind. */
export const canRecall = (e: Encounter, a: Combatant, t: Combatant): boolean => !e.puzzled.has(keyOf(a, t));

/** Whether a hero has identified this kind of creature. */
export const identified = (e: Encounter, a: Combatant, t: Combatant): boolean => (e.studies.get(keyOf(a, t)) ?? 0) > 0;

/** The creatures worth a Recall Knowledge action. */
export const recallTargets = (e: Encounter, a: Combatant): Square[] =>
  e.order.filter(u => u.hostile && u.hp > 0 && canRecall(e, a, u) && (!e.knows(u) || studious(e, a, u)) && u.at.feet(a.at) <= RANGE_FEET && e.board.lineOfEffect(a.at, u.at)).map(u => u.at);

/** The skill that identifies a creature: Nature for beasts, Arcana for dragons and magical creatures, Society for people. */
export function knowledgeSkill(t: Combatant, a?: Combatant): Skill {
  if (a?.has('Master Monster Hunter')) return 'Nature';
  const species = t.monster?.speciesName ?? '';
  return isNatural(species) ? 'Nature' : isArcane(species) ? 'Arcana' : 'Society';
}

/** A Commander's Warfare Lore, which no armor hinders. */
export function warfareLore(e: Encounter, c: Combatant): { rank: number; mod: number } {
  const rank = warfareRank(e.level);
  return { rank, mod: c.int + e.level + rank * 2 - Math.max(c.shaken, c.level('stupefied')) };
}

/** Bardic Lore covers every subject. Before level 15 it goes no further than training. */
const bardicLore = (e: Encounter, a: Combatant): number => (a.has('Bardic Lore') ? e.level + 2 : 0);

/** A hero's modifier to Recall Knowledge about a creature. */
export function knowledgeMod(e: Encounter, a: Combatant, t: Combatant, bonus = 0): number {
  const skill = knowledgeSkill(t, a);
  const circumstance = Math.max(bonus, skillBonus(e, a, t, 'Recall Knowledge'), a.name === 'Magus' && e.magus.tomeRaised ? 1 : 0, a.has('Familiar') ? 1 : 0, a.name === 'Investigator' ? investigatorRecallBonus(e, t) : 0);
  const usual = a[SKILL_ATTRIBUTE[skill]] + proficiency(e, a, skill) + (a.skillItem[skill] ?? 0) + circumstance -
    Math.max(a.shaken, a.level('stupefied'), a.name === 'Investigator' && e.investigator.stupefiedRounds > 0 ? 1 : 0);
  // From level 3 a Commander can size up almost any creature.
  if (a.name === 'Commander' && e.level >= 3) return Math.max(usual, warfareLore(e, a).mod + circumstance);
  return a.has('Bardic Lore') ? Math.max(usual, a.int + bardicLore(e, a) + circumstance - Math.max(a.shaken, a.level('stupefied'))) : usual;
}

function recallDie(e: Encounter, a: Combatant): number {
  const first = e.roll(20);
  if (!isLucky(e, a)) return first;
  const die = Math.max(first, e.roll(20));
  e.history.push(`${a.name} · Second look · keeps ${die}`);
  return die;
}

/** Recall Knowledge about a creature. Success reveals its AC and saves to the whole party. */
export function recall(e: Encounter, a: Combatant, t: Combatant, bonus = 0, whileDevising = false, fixed = false): Degree {
  const key = keyOf(a, t), tries = e.studies.get(key) ?? 0;
  const dc = creatureKnowledgeDc(t.monster!.level) + HARDER[Math.min(3, tries)];
  // Automatic Knowledge uses 10 plus proficiency instead of a roll, and so does Assured Knowledge when that is enough.
  const sure = Math.max(proficiency(e, a, knowledgeSkill(t, a)), bardicLore(e, a));
  if (a.has('Assured Knowledge') && 10 + sure >= dc) fixed = true;
  const help = fixed ? 0 : uplift(e, a);
  let degree = fixed ? e.check(10, sure, dc) : practiced(e, a, knowledgeSkill(t, a), recallDie(e, a), knowledgeMod(e, a, t, Math.max(bonus, help)) + Math.min(0, help), dc);
  if (degree === Degree.CriticalFailure && a.has('Eliminate Red Herrings')) {
    degree = Degree.Failure;
    e.history.push('Investigator · Eliminate Red Herrings · CriticalFailure → Failure');
  }
  const skill = knowledgeSkill(t);
  if (degree < Degree.Success && factCheck(e, a, skill, w => (w.ranks[skill] ?? 0) > 0, w => e.check(e.roll(20), knowledgeMod(e, w, t), dc))) degree = Degree.Success;
  if (degree < Degree.Success) e.puzzled.add(key);
  else {
    e.studies.set(key, tries + 1);
    if (tries >= 3) e.puzzled.add(key);
    if (!e.knows(t)) e.identify(t);
    if (a.subclass === 'Mastermind') afflict(e, t, 'offGuardTo', 1, degree === Degree.CriticalSuccess ? 'minute' : 'start', { name: 'Mastermind' });
    if (degree === Degree.CriticalSuccess && a.has('Knowledge Is Power') && (a.name === 'Magus' || a.name === 'Wizard')) {
      const state = a.name === 'Magus' ? e.magus : e.wizard;
      state.knowledgeDefPenaltyIds.add(t.id);
      state.knowledgeAtkPenaltyIds.add(t.id);
      e.history.push(`${a.name} · Knowledge Is Power → ${t.name} (−1)`);
    }
  }
  if (a.name === 'Investigator') investigatorOnRecall(e, a, t, degree, whileDevising);
  onRecalled(e, a, t, degree);
  return degree;
}
