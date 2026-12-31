import { attackPenalty, Degree } from './checks';
import { damage, provoke, targetAt } from './combat';
import type { Combatant } from './combatant';
import { sizeOf } from './defenses';
import { afflict, cure, frighten } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { investigatorAllySkillMod } from './investigator';
import { pushAway } from './spells';
import type { EnemyAttack, Option } from './types';
import { creatureKnowledgeDc } from './wizard';

type Skill = 'Acrobatics' | 'Athletics' | 'Deception' | 'Intimidation' | 'Recall Knowledge' | 'Stealth';
const ATTRIBUTE: Record<Skill, 'str' | 'dex' | 'int' | 'cha'> = {
  Acrobatics: 'dex', Athletics: 'str', Deception: 'cha', Intimidation: 'cha', 'Recall Knowledge': 'int', Stealth: 'dex',
};
/** Skills each build raises first. The rest stay trained. */
const SPECIALTIES: Record<string, Skill[]> = {
  Fighter: ['Athletics'], Thief: ['Acrobatics', 'Stealth'], Scoundrel: ['Deception', 'Acrobatics'], Ruffian: ['Athletics', 'Intimidation'], Mastermind: ['Recall Knowledge', 'Stealth'], Druid: [],
};

export const isSpecialty = (a: Combatant, skill: Skill): boolean => (SPECIALTIES[a.name] ?? SPECIALTIES[a.subclass] ?? []).includes(skill);

/** A skill modifier: attribute, level and proficiency, with penalties. */
export function skillMod(e: Encounter, a: Combatant, skill: Skill): number {
  const early = a.name === 'Rogue' ? 2 : 3;
  const proficiency = !isSpecialty(a, skill) ? 2 : e.level >= 7 ? 6 : e.level >= early ? 4 : 2;
  const attribute = ATTRIBUTE[skill];
  const weak = attribute === 'str' ? a.level('enfeebled') : attribute === 'dex' ? a.level('clumsy') : a.level('stupefied');
  return a[attribute] + e.level + proficiency - Math.max(a.shaken, weak);
}
export const perceptionDc = (t: Combatant): number => 10 + (t.monster?.perception ?? 0) - t.shaken;

/** Statistics of a Strike with the weapon in the other hand. It shares the main weapon's runes. */
export function offhandProfile(a: Combatant): EnemyAttack {
  const weapon = a.offhand!;
  return { name: weapon.name, attackBonus: a.attack, dice: a.dice, sides: weapon.sides, bonus: a.bonus, damageType: 'Physical', reach: weapon.reach, rangeIncrement: 0, isAgile: weapon.agile, actionCost: 1, effect: null };
}

const canGrip = (a: Combatant, trait: 'trip' | 'shove'): boolean => a.freeHand || (a.weapon?.[trait] ?? false);
const manoeuvrable = (t: Combatant): boolean => sizeOf(t.monster?.speciesName ?? '') <= 1;

/** Basic skill actions for the Fighter and the Rogue. */
export function* maneuverOptions(e: Encounter): Generator<Option> {
  const a = e.active;
  if (a.name !== 'Fighter' && a.name !== 'Rogue') return;
  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const reachable = foes.filter(u => a.at.inReach(u.at, a.rangeIncrement > 0 ? 5 : a.reach));
  if (a.name === 'Fighter' || isSpecialty(a, 'Athletics')) {
    if (canGrip(a, 'trip')) yield { name: 'Trip', cost: 1, targets: reachable.filter(u => !u.prone && manoeuvrable(u)).map(u => u.at) };
    if (canGrip(a, 'shove')) yield { name: 'Shove', cost: 1, targets: reachable.filter(manoeuvrable).map(u => u.at) };
  }
  if (a.name !== 'Rogue') return;
  yield { name: 'Feint', cost: 1, targets: a.rangeIncrement > 0 ? [] : reachable.map(u => u.at) };
  yield { name: 'Tumble Through', cost: 1, targets: a.prone ? [] : foes.filter(u => farSide(e, a, u)).map(u => u.at) };
  if (a.subclass === 'Mastermind' || a.has('Analyze Weakness'))
    yield { name: 'Recall Knowledge', cost: 1, targets: foes.filter(u => !e.rogue.puzzledIds.has(u.id)).map(u => u.at) };
}

/** Resolve a basic skill action. Returns false for anything else. */
export function maneuver(e: Encounter, name: string, at: Square): boolean {
  const a = e.active;
  switch (name) {
    case 'Escape': escape(e, a); return true;
    case 'Free Step': e.freeStep = false; a.at = at; e.history.push(`${a.name} · Step 5 ft`); return true;
    case 'Trip': case 'Shove': {
      if (a.name === 'Guardian') return false;
      const t = targetAt(e, at);
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      const degree = athletics(e, a, t, name);
      if (name === 'Trip') tripped(e, a, t, degree); else shoved(e, a, t, degree);
      if (name === 'Shove' && degree >= Degree.Success) e.recent = { id: t.id, dealt: 0, sneak: false, melee: true, crit: false, felled: false, natural: '', shoved: true };
      return true;
    }
    case 'Feint': feint(e, a, targetAt(e, at)); return true;
    case 'Tumble Through': tumble(e, a, targetAt(e, at)); return true;
    case 'Recall Knowledge':
      if (a.name !== 'Rogue') return false;
      e.history.push(`${a.name} · Recall Knowledge → ${targetAt(e, at).name}`);
      recall(e, a, targetAt(e, at));
      return true;
    default: return false;
  }
}

/** An Athletics check to Trip or Shove. It takes and adds to the multiple attack penalty. */
export function athletics(e: Encounter, a: Combatant, t: Combatant, kind: 'Trip' | 'Shove', attacks = e.attacks): Degree {
  const degree = e.check(e.roll(20), skillMod(e, a, 'Athletics') + attackPenalty(attacks) + investigatorAllySkillMod(e, a, t), 10 + t.save(kind === 'Trip' ? 'reflex' : 'fort'));
  e.attacks++;
  return degree;
}

/** What a Trip does. */
export function tripped(e: Encounter, a: Combatant, t: Combatant, degree: Degree, sides = 6): void {
  if (degree >= Degree.Success) {
    const open = t.prone || t.exposed;
    t.prone = true;
    e.history.push(`${t.name} · Prone`);
    if (degree === Degree.CriticalSuccess) damage(e, t, e.roll(sides), true, false);
    if (a.has('The Harder They Fall') && open && t.hp > 0) damage(e, t, e.roll(6) + (degree === Degree.CriticalSuccess ? e.roll(6, sneakDice(e)) : 0), true, false);
  } else if (degree === Degree.CriticalFailure) fall(e, a);
}
const sneakDice = (e: Encounter): number => (e.level >= 5 ? 2 : 1);

function shoved(e: Encounter, a: Combatant, t: Combatant, degree: Degree): void {
  if (degree >= Degree.Success) push(e, a, t, degree === Degree.CriticalSuccess ? 2 : 1);
  else if (degree === Degree.CriticalFailure) fall(e, a);
}

/** Push a creature away. With Powerful Shove, hitting an obstacle hurts. */
export function push(e: Encounter, a: Combatant, t: Combatant, steps: number): boolean {
  const from = t.at;
  pushAway(e, a.at, t, steps);
  if (a.has('Powerful Shove') && t.at.feet(from) < steps * 5) damage(e, t, Math.max(1, a.str), true, false);
  return t.at !== from;
}

function fall(e: Encounter, a: Combatant): void {
  a.prone = true;
  e.history.push(`${a.name} · Prone`);
}

function escape(e: Encounter, a: Combatant): void {
  const hold = a.effects.filter(x => x.dc > 0 && (x.kind === 'grabbed' || x.kind === 'immobilized')).sort((x, y) => y.dc - x.dc)[0];
  e.history.push(`${a.name} · Escape`);
  const mod = Math.max(a.attack, a.hostile ? a.attack : skillMod(e, a, 'Athletics'), a.hostile ? a.attack : skillMod(e, a, 'Acrobatics')) - a.shaken;
  const degree = e.check(e.roll(20), mod + attackPenalty(e.attacks), hold.dc);
  e.attacks++;
  if (degree < Degree.Success) return;
  // Breaking free also ends the slowing part of the same effect.
  a.effects = a.effects.filter(x => x !== hold && !(x.name === hold.name && x.source === hold.source));
  e.history.push(`${a.name} · Breaks free`);
}

/** Deception against Perception DC. */
function feint(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Feint → ${t.name}`);
  const degree = e.check(e.roll(20), skillMod(e, a, 'Deception') + investigatorAllySkillMod(e, a, t), perceptionDc(t));
  if (degree === Degree.CriticalFailure) afflict(e, a, 'offGuardMelee', 1, 'end', { source: t, name: 'Feint' });
  if (degree >= Degree.Success) {
    const crit = degree === Degree.CriticalSuccess;
    if (a.subclass === 'Scoundrel') {
      if (crit) afflict(e, t, 'offGuard', 1, 'end', { name: 'Feint' });
      else afflict(e, t, 'offGuardMelee', 1, 'end', { name: 'Feint' });
      if (a.has('Distracting Feint')) afflict(e, t, 'reflexPenalty', 2, 'end', { name: 'Feint' });
    } else if (crit) afflict(e, t, 'offGuardMelee', 1, 'end', { name: 'Feint' });
    else afflict(e, t, 'offGuardMelee', 1, 'turn', { name: 'next attack' });
    // Overextending Feint would replace the usual effect, so it is only worth it for a foe that is off-guard already.
    if (a.has('Overextending Feint')) afflict(e, t, 'duped', 2, 'theirs', { name: crit ? 'Feint' : 'once' });
    e.history.push(`${t.name} · Off-guard to ${a.name}`);
  }
  if (a.subclass === 'Scoundrel') e.freeStep = true;
}

/** The open square directly behind a foe. */
function farSide(e: Encounter, a: Combatant, t: Combatant): Square | undefined {
  if (a.at.feet(t.at) > 5 || e.speedOf(a) < 15) return undefined;
  const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
  return e.board.cells().find(c => c.x === 2 * t.at.x - a.at.x && c.y === 2 * t.at.y - a.at.y && !taken.has(c) && e.board.lineOfEffect(t.at, c));
}

function tumble(e: Encounter, a: Combatant, t: Combatant): void {
  const goal = farSide(e, a, t)!;
  e.history.push(`${a.name} · Tumble Through → ${t.name}`);
  const degree = e.check(e.roll(20), skillMod(e, a, 'Acrobatics'), 10 + t.save('reflex'));
  if (provoke(e, a, false) || degree < Degree.Success) return;
  a.at = goal;
  e.history.push(`${a.name} · Stride 15 ft`);
  if (a.has('Tumble Behind (Rogue)')) afflict(e, t, 'offGuardTo', 1, 'turn', { name: 'next attack' });
}

/** Learn about a creature. Later attempts on the same one are harder, and a failure ends them. */
export function recall(e: Encounter, a: Combatant, t: Combatant, bonus = 0): Degree {
  const { studies, puzzledIds, knownIds } = e.rogue;
  const tries = studies.get(t.id) ?? 0;
  studies.set(t.id, tries + 1);
  const degree = e.check(e.roll(20), skillMod(e, a, 'Recall Knowledge') + bonus, creatureKnowledgeDc(t.monster?.level ?? 0) + [0, 2, 5, 10][Math.min(3, tries)]);
  if (degree < Degree.Success) { puzzledIds.add(t.id); return degree; }
  if (tries >= 3) puzzledIds.add(t.id);
  knownIds.add(t.id);
  const lowest = t.fort <= t.reflex && t.fort <= t.will ? 'Fortitude' : t.reflex <= t.will ? 'Reflex' : 'Will';
  e.history.push(`Recall Knowledge · ${t.name} AC ${t.ac}, lowest save ${lowest}`);
  if (a.subclass === 'Mastermind') afflict(e, t, 'offGuardTo', 1, degree === Degree.CriticalSuccess ? 'minute' : 'start', { name: 'Mastermind' });
  return degree;
}

/** An Intimidation check to Demoralize, with a bonus or on several foes at once. */
export function demoralize(e: Encounter, a: Combatant, t: Combatant, bonus = 0, die = e.roll(20)): void {
  t.demoralizedBy.add(a.id);
  frighten(e, t, e.check(die, skillMod(e, a, 'Intimidation') + bonus + investigatorAllySkillMod(e, a, t), 10 + t.save('will')) - 1);
}

/** Squares a hero can Step to. */
export function stepSquares(e: Encounter, a: Combatant): Square[] {
  if (a.prone) return [];
  return [...e.moves()].filter(([cell, travel]) => travel.feet === 5 && a.at.feet(cell) === 5 && !e.board.rough.has(cell) && !e.board.mire.has(cell)).map(([cell]) => cell);
}

/** The nearest square within a distance from which a hero reaches a foe. Undefined when there is none. */
export function approach(e: Encounter, a: Combatant, t: Combatant, feet: number, reach = a.reach): Square | undefined {
  if (a.at.inReach(t.at, reach)) return a.at;
  if (a.prone || a.level('immobilized') > 0 || a.level('grabbed') > 0) return undefined;
  const allies = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at)), foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return [...e.board.moves(a.at, feet, e.odd, allies, foes)].filter(([cell]) => cell.inReach(t.at, reach)).sort(([, m], [, n]) => m.feet - n.feet)[0]?.[0];
}

/** Move as part of an activity. Returns false when a reaction stops the hero. */
export function travel(e: Encounter, a: Combatant, to: Square, safe = false): boolean {
  if (to === a.at) return true;
  if (!safe && provoke(e, a, false)) return false;
  const feet = a.at.feet(to);
  a.at = to;
  e.history.push(`${a.name} · Stride ${feet} ft`);
  return a.hp > 0;
}

/** Move a creature to the open square nearest it where the most allies of the mover can reach it. */
export function reposition(e: Encounter, a: Combatant, t: Combatant, steps: number): void {
  const taken = new Set(e.order.filter(u => u !== t && (!u.hostile || u.hp > 0)).map(u => u.at));
  const threat = (at: Square) => e.order.filter(u => !u.hostile && u.hp > 0 && at.inReach(at === u.at ? at : u.at, u.reach)).length;
  const best = e.board.cells().filter(c => !taken.has(c) && c.feet(t.at) <= steps * 5 && c.inReach(a.at, a.reach) && e.board.lineOfEffect(t.at, c))
    .sort((p, q) => threat(q) - threat(p) || p.feet(t.at) - q.feet(t.at))[0];
  if (!best || best === t.at) return;
  e.history.push(`${t.name} · Pushed ${best.feet(t.at)} ft`);
  t.at = best;
}

/** End the hold a hero has on a foe that has left their reach. */
export function dropHolds(e: Encounter): void {
  for (const u of e.order) for (const x of u.effects.filter(y => y.name === 'Combat Grab' || y.name === 'Snagging Strike')) {
    const holder = e.order.find(o => o.id === x.source);
    if (!holder || holder.hp <= 0 || !holder.at.inReach(u.at, 5)) cure(u, x.kind, holder);
  }
}
