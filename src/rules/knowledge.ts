import { Degree } from './checks';
import type { Combatant } from './combatant';
import { isNatural } from './defenses';
import { afflict } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { investigatorOnRecall, investigatorRecallBonus } from './investigator';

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

/** Heroes are trained in the skill a creature calls for, and some classes train further. */
function proficiency(e: Encounter, a: Combatant, natural: boolean): number {
  const early = a.subclass === 'Mastermind' ? 2 : 3;
  const scholar = a.name === 'Investigator' || a.name === 'Wizard' || a.subclass === 'Mastermind' || (a.name === 'Druid' && natural);
  return !scholar ? 2 : e.level >= 7 ? 6 : e.level >= early ? 4 : 2;
}

/** Nature uses Wisdom. Arcana and Society use Intelligence. */
export function knowledgeMod(e: Encounter, a: Combatant, t: Combatant, bonus = 0): number {
  const natural = isNatural(t.monster?.speciesName ?? ''), attribute = natural ? Math.max(a.int, a.wis) : a.int;
  const circumstance = Math.max(bonus, a.name === 'Magus' && e.magus.tomeRaised ? 1 : 0, a.has('Familiar') ? 1 : 0, a.name === 'Investigator' ? investigatorRecallBonus(e, t) : 0);
  return attribute + e.level + proficiency(e, a, natural) + circumstance - Math.max(a.shaken, a.level('stupefied'), a.name === 'Investigator' && e.investigator.stupefiedRounds > 0 ? 1 : 0);
}

/** Recall Knowledge about a creature. Success reveals its AC and saves to the whole party. */
export function recall(e: Encounter, a: Combatant, t: Combatant, bonus = 0, whileDevising = false): Degree {
  const key = keyOf(a, t), tries = e.studies.get(key) ?? 0;
  let degree = e.check(e.roll(20), knowledgeMod(e, a, t, bonus), creatureKnowledgeDc(t.monster!.level) + HARDER[Math.min(3, tries)]);
  if (degree === Degree.CriticalFailure && a.has('Eliminate Red Herrings')) {
    degree = Degree.Failure;
    e.history.push('Investigator · Eliminate Red Herrings · CriticalFailure → Failure');
  }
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
  return degree;
}
