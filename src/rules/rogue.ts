import { chassisFor, sneakAttackDice } from './chassis';
import { Degree } from './checks';
import { adjust, canStrike, damage, isOffGuard, provoke, strike, type StrikeResult, targetAt } from './combat';
import type { Combatant } from './combatant';
import { afflict, frighten, ignite } from './effects';
import type { Encounter } from './encounter';
import { specialize } from './fighter';
import type { Square } from './grid';
import { approach, athletics, demoralize, offhandProfile, perceptionDc, skillMod, travel, tripped } from './maneuvers';
import type { EnemyAttack, Option } from './types';
import { creatureKnowledgeDc, identified } from './knowledge';
import { reacts } from './reactions';

/** Debilitations that every Rogue knows at level 9, then those a racket feat adds. */
const DEBILITATIONS: Record<string, string> = {
  Weaken: '', Hamper: '',
  'Block Flanking': 'Tactical Debilitations', 'Stop Reactions': 'Tactical Debilitations',
  'Expose Weakness': 'Precise Debilitations', 'Throw Off Balance': 'Precise Debilitations',
  Batter: 'Vicious Debilitations', Unsteady: 'Vicious Debilitations',
  'Break Formation': 'Methodical Debilitations',
};

/** What the Rogue has learned and set up. */
export class RogueState {
  /** The next sneak attack on this creature deals extra damage this turn. */
  analyzedId = -1;
  /** The debilitation the next sneak attack applies. */
  debilitation = 'Weaken';
  poisoned = false;
  poisonsUsed = 0;
  /** The creature Predictable! read, and the bonus against it. */
  read: { id: number; bonus: number; save: boolean } | null = null;
  dodging = false;
  readonly dazzledIds = new Set<number>();
}

const findRogue = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Rogue' && u.hp > 0);

/** Whether an attack can sneak attack: agile, finesse, ranged, or a simple weapon for a Ruffian. */
function canSneak(a: Combatant, ranged: boolean, profile: EnemyAttack | null): boolean {
  return a.name === 'Rogue' && (ranged || profile !== null || a.subclass === 'Ruffian' || (a.weapon?.agile ?? false) || (a.weapon?.finesse ?? false));
}

const FIST = (a: Combatant): EnemyAttack =>
  ({ name: 'Fist', attackBonus: a.attack, dice: a.dice, sides: 4, bonus: a.bonus, damageType: 'bludgeoning', reach: 5, rangeIncrement: 0, isAgile: true, actionCost: 1, effect: null });

export function rogueTurnStart(e: Encounter, unit: Combatant): void {
  if (unit.name === 'Rogue') e.rogue.read = null;
}

export function rogueTurnEnd(e: Encounter, unit: Combatant): void {
  if (unit.name === 'Rogue') e.rogue.analyzedId = -1;
}

/** Actions from the Rogue's feats. */
export function* rogueOptions(e: Encounter): Generator<Option> {
  const a = e.active, r = e.rogue, last = e.recent;
  const foes = e.order.filter(u => u.hostile && u.hp > 0), ranged = a.rangeIncrement > 0;
  const at = (list: Combatant[]) => list.map(u => u.at);
  const melee = ranged ? [] : foes.filter(u => a.at.inReach(u.at, a.reach));
  if (a.has('Twin Feint')) yield { name: 'Twin Feint', cost: 2, targets: a.offhand ? at(melee) : [] };
  if (a.has('Underhanded Assault')) yield { name: 'Underhanded Assault', cost: 2, targets: ranged ? [] : at(foes.filter(u => beside(e, a, u) && approach(e, a, u, sneakFeet(e, a)))) };
  if (a.has('Head Stomp')) yield { name: 'Head Stomp', cost: 1, targets: at(foes.filter(u => u.prone && a.at.inReach(u.at, 5))) };
  if (a.has('Poison Weapon') && !r.poisoned && r.poisonsUsed < e.level) yield { name: 'Poison Weapon', cost: 1, targets: [a.at] };
  if (a.has('Predictable!') && !r.read) yield { name: 'Predictable!', cost: 1, targets: at(foes) };
  if (a.has('Analyze Weakness') && r.analyzedId < 0) yield { name: 'Analyze Weakness', cost: 1, targets: at(foes.filter(u => identified(e, a, u))) };
  if (a.has('Shove Down') && last?.shoved) yield { name: 'Shove Down', cost: 0, targets: at(foes.filter(u => u.id === last.id && !u.prone)) };
  if (a.has('Skirmish Strike') && !e.flourished) yield { name: 'Skirmish Strike', cost: 1, targets: at(foes.filter(u => canStrike(e, a, u, 6))) };
  if (a.has('Twist The Knife') && last?.sneak && last.melee) yield { name: 'Twist The Knife', cost: 1, targets: at(foes.filter(u => u.id === last.id)) };
  if (a.has('Dazzling Display')) yield { name: 'Dazzling Display', cost: 1, targets: foes.some(u => dazzles(e, a, u)) ? [a.at] : [] };
  if (e.level >= 9) for (const [name, feat] of Object.entries(DEBILITATIONS))
    if (name !== r.debilitation && (!feat || a.has(feat))) yield { name: `Debilitate: ${name}`, cost: 0, targets: [a.at] };
}

const beside = (e: Encounter, a: Combatant, foe: Combatant): boolean => e.order.some(u => !u.hostile && u !== a && u.hp > 0 && u.at.feet(foe.at) <= 5);
const sneakFeet = (e: Encounter, a: Combatant): number => Math.trunc(e.speedOf(a) / 10) * 5;
const dazzles = (e: Encounter, a: Combatant, u: Combatant): boolean => !e.rogue.dazzledIds.has(u.id) && u.at.feet(a.at) <= 30 && e.board.lineOfEffect(a.at, u.at);

const OWN_ACTIONS = new Set(['Twin Feint', 'Underhanded Assault', 'Head Stomp', 'Poison Weapon', 'Predictable!', 'Analyze Weakness', 'Shove Down', 'Skirmish Strike', 'Twist The Knife', 'Dazzling Display']);

/** Resolve a Rogue feat action. Returns false for anything else. */
export function rogueAct(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, r = e.rogue;
  if (name.startsWith('Debilitate: ')) {
    r.debilitation = name.slice('Debilitate: '.length);
    e.history.push(`${a.name} · ${name}`);
    return true;
  }
  if (!OWN_ACTIONS.has(name)) return false;
  if (name === 'Poison Weapon') {
    e.history.push(`${a.name} · Poison Weapon`);
    if (provoke(e, a, true)) return true;
    r.poisoned = true;
    r.poisonsUsed++;
    return true;
  }
  if (name === 'Dazzling Display') {
    e.history.push(`${a.name} · Dazzling Display`);
    const bonus = e.previous && (e.previous.crit || e.previous.felled) ? 1 : 0;
    for (const u of e.order.filter(x => x.hostile && x.hp > 0 && dazzles(e, a, x))) { r.dazzledIds.add(u.id); demoralize(e, a, u, bonus); }
    return true;
  }
  const t = targetAt(e, at);
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  switch (name) {
    case 'Twin Feint': {
      const first = strike(e, t, 'Strike');
      if (t.hp <= 0) break;
      const second = strike(e, t, 'Strike', { profile: offhandProfile(a), offGuard: true });
      if (!a.has('Twin Distraction') || t.hp <= 0 || first.dealt <= 0 || second.dealt <= 0) break;
      const save = e.check(e.roll(20), t.save('will'), a.classDc - a.shaken, t, 'will', true);
      if (save < Degree.Success) afflict(e, t, 'stupefied', 1, 'end', { name });
      break;
    }
    case 'Underhanded Assault': {
      const goal = approach(e, a, t, sneakFeet(e, a));
      if (!goal) break;
      const degree = e.check(e.roll(20), skillMod(e, a, 'Stealth') - 2, perceptionDc(t));
      // Sneaking is still movement, so it can provoke.
      if (travel(e, a, goal) && degree >= Degree.Success && t.hp > 0) strike(e, t, 'Strike', { offGuard: true });
      break;
    }
    case 'Head Stomp': {
      const { degree } = strike(e, t, 'Strike', { profile: FIST(a) });
      if (degree < Degree.Success) break;
      afflict(e, t, 'stupefied', degree === Degree.CriticalSuccess ? 2 : 1, 'end', { name });
      afflict(e, t, 'offGuard', 1, 'end', { name });
      break;
    }
    case 'Predictable!': {
      const { perception } = chassisFor(a.name, e.level, a.subclass);
      const degree = e.check(e.roll(20), perception - a.shaken, creatureKnowledgeDc(t.monster?.level ?? e.level) + 2);
      r.read = { id: t.id, bonus: [-1, 0, 1, 2][degree], save: true };
      if (r.read.bonus !== 0) e.history.push(`${a.name} · ${r.read.bonus > 0 ? '+' : ''}${r.read.bonus} AC against ${t.name}`);
      break;
    }
    case 'Analyze Weakness': r.analyzedId = t.id; break;
    case 'Shove Down': tripped(e, a, t, athletics(e, a, t, 'Trip')); break;
    case 'Skirmish Strike':
      e.flourished = true;
      strike(e, t, 'Strike');
      e.freeStep = true;
      break;
    case 'Twist The Knife': ignite(e, t, { kind: 'Bleed', dice: 0, sides: 0, flat: sneakAttackDice(e.level) }); break;
  }
  return true;
}

/** Surprise Attack on creatures that have not acted yet, and Dread Striker. */
export function rogueSeesOpening(e: Encounter, a: Combatant, t: Combatant): boolean {
  if (a.name !== 'Rogue') return false;
  return (e.round === 1 && e.order.indexOf(t) > e.index) || (a.has('Dread Striker') && t.frightened > 0);
}

/** Deny Advantage: creatures of the Rogue's level or lower cannot flank them. */
export const rogueFoils = (e: Encounter, a: Combatant, t: Combatant): boolean => t.name === 'Rogue' && e.level >= 3 && a.hostile && (a.monster?.level ?? 0) <= e.level;

/** A foe that fell for Overextending Feint strikes wide of the Rogue. */
export function rogueAttackMod(_e: Encounter, a: Combatant, t: Combatant): number {
  if (!a.hostile || !a.from('duped', t)) return 0;
  a.effects = a.effects.filter(x => !(x.kind === 'duped' && x.name === 'once'));
  return -2;
}

/** Circumstance bonus to AC from Predictable! and Nimble Dodge. */
export function rogueDefend(e: Encounter, a: Combatant, t: Combatant): number {
  if (t.name !== 'Rogue' || !a.hostile) return 0;
  const known = e.rogue.read?.id === a.id ? e.rogue.read.bonus : 0;
  if (known >= 2 || !t.reaction || !t.has('Nimble Dodge')) return known;
  if (!reacts(e, t, 'Nimble Dodge', `${a.name} attacks you. Gives +2 AC.`)) return known;
  t.reaction = false;
  e.rogue.dodging = true;
  e.history.push(`${t.name} · Nimble Dodge`);
  return 2;
}

/** Bonus to a Reflex save from Predictable! and Nimble Roll, beyond what already applies. */
export function rogueSaveBonus(e: Encounter, target: Combatant, circumstance: number): number {
  if (target.name !== 'Rogue') return 0;
  let bonus = 0;
  if (e.rogue.read?.id === e.active.id && e.rogue.read.save) { bonus = e.rogue.read.bonus; e.rogue.read.save = false; }
  if (bonus < 2 && target.reaction && target.has('Nimble Roll') && reacts(e, target, 'Nimble Roll', `You are about to make a Reflex save. Gives +2.`, circumstance < 2)) {
    target.reaction = false;
    bonus = 2;
    e.history.push(`${target.name} · Nimble Roll`);
  }
  return Math.max(0, bonus - circumstance);
}

/** Sneak attack, and the extra damage that builds on it. */
export function rogueDamage(e: Encounter, a: Combatant, t: Combatant, { profile, ranged, offGuard }: { profile: EnemyAttack | null; ranged: boolean; offGuard: boolean }, result: StrikeResult): number {
  if (!canSneak(a, ranged, profile)) return 0;
  const weak = t.from('precisionWeakness', a) ? e.roll(6, 2) : 0;
  if (!offGuard) return weak + (a.has('Sly Striker') ? e.roll(6) : 0);
  result.sneak = true;
  let extra = e.roll(6, sneakAttackDice(e.level));
  if (e.rogue.analyzedId === t.id) { e.rogue.analyzedId = -1; extra += e.roll(6, 2); }
  return weak + extra;
}

/** What follows a Strike by the Rogue, on the Rogue, or beside the Rogue. */
export function rogueOnAttack(e: Encounter, a: Combatant, t: Combatant, melee: boolean, degree: Degree, profile: EnemyAttack | null, result: StrikeResult): void {
  if (t.name === 'Rogue' && a.hostile) evade(e, a, t, degree, profile);
  if (a.name === 'Rogue') followUp(e, a, t, melee, degree, profile, result);
  else if (!a.hostile && melee && degree >= Degree.Success && t.hostile && t.hp > 0) {
    const r = findRogue(e);
    if (!r || !r.reaction || !r.has('Opportune Backstab') || r.rangeIncrement > 0 || !r.at.inReach(t.at, r.reach)) return;
    if (!reacts(e, r, 'Opportune Backstab', `${a.name} hit ${t.name}. Strike it too.`)) return;
    r.reaction = false;
    e.history.push(`${r.name} · Opportune Backstab → ${t.name}`);
    strike(e, t, 'Strike', { by: r });
  }
}

/** Nimble Strike and Sidestep. */
function evade(e: Encounter, a: Combatant, t: Combatant, degree: Degree, profile: EnemyAttack | null): void {
  const { rogue } = e;
  if (rogue.dodging) {
    rogue.dodging = false;
    if (t.hp > 0 && a.hp > 0 && t.has('Nimble Strike') && t.rangeIncrement === 0 && t.at.inReach(a.at, t.reach)) {
      e.history.push(`${t.name} · Nimble Strike → ${a.name}`);
      strike(e, a, 'Strike', { by: t });
      if (a.hp <= 0 && a === e.active) e.actions = 0;
    }
    return;
  }
  if (degree >= Degree.Success || !profile || !t.reaction || !t.has('Sidestep')) return;
  const other = e.order.find(u => u.hostile && u !== a && u.hp > 0 && u.at.feet(t.at) <= 5 && (profile.rangeIncrement > 0 || a.at.inReach(u.at, profile.reach)));
  if (!other || !reacts(e, t, 'Sidestep', `${a.name} missed you. Turns the attack onto ${other.name}.`)) return;
  t.reaction = false;
  e.history.push(`${t.name} · Sidestep → ${other.name}`);
  const again = e.check(e.roll(20), profile.attackBonus - a.shaken, other.ac, other);
  if (again >= Degree.Success) damage(e, other, (e.roll(profile.sides, profile.dice) + profile.bonus) * (again === Degree.CriticalSuccess ? 2 : 1), true, false);
}

function followUp(e: Encounter, a: Combatant, t: Combatant, melee: boolean, degree: Degree, profile: EnemyAttack | null, result: StrikeResult): void {
  const r = e.rogue;
  if (r.poisoned && !(degree === Degree.CriticalFailure && a.has('Improved Poison Weapon'))) {
    if (degree >= Degree.Success || degree === Degree.CriticalFailure) r.poisoned = false;
    if (degree >= Degree.Success && t.hp > 0) damage(e, t, adjust(e, t, 'Poison', e.roll(4, a.has('Improved Poison Weapon') ? 2 : 1)), false, false);
  }
  if (degree < Degree.Success) return;
  const crit = degree === Degree.CriticalSuccess;
  if (t.hp <= 0) { menace(e, a); return; }
  if (crit && e.level >= 5 && result.offGuard && canSneak(a, !melee, profile)) {
    const weapon = profile?.name === a.offhand?.name ? a.offhand : profile ? null : a.weapon;
    if (weapon) specialize(e, a, t, weapon);
  }
  if (crit && result.dealt > 0 && t.hp > 0) {
    if (a.has('Brutal Beating')) frighten(e, t, 1);
    if (a.has('Unbalancing Blow')) afflict(e, t, 'offGuardTo', 1, 'end', { source: a, name: 'Unbalancing Blow' });
  }
  if (e.level >= 9 && result.offGuard && result.dealt > 0 && t.hp > 0) debilitate(e, a, t);
}

/** Debilitating Strike. A new debilitation replaces the old one. */
function debilitate(e: Encounter, a: Combatant, t: Combatant): void {
  const name = 'Debilitating Strike', { debilitation } = e.rogue;
  t.effects = t.effects.filter(x => x.name !== name);
  const give = (...args: [Parameters<typeof afflict>[2], number]) => afflict(e, t, ...args, 'end', { source: a, name });
  e.history.push(`${a.name} · ${name} · ${debilitation}`);
  switch (debilitation) {
    case 'Hamper': give('speedPenalty', 10); break;
    case 'Block Flanking': case 'Break Formation': give('noFlanking', 1); break;
    case 'Stop Reactions': t.reaction = false; give('noReactions', 1); break;
    case 'Expose Weakness': give('precisionWeakness', 2); break;
    case 'Throw Off Balance': give('offGuard', 1); break;
    case 'Batter': give('weakness', 5); break;
    case 'Unsteady': give('clumsy', 1); break;
    default: give('enfeebled', 1);
  }
}

/** You're Next: Demoralize the nearest foe after felling one. */
function menace(e: Encounter, a: Combatant): void {
  if (!a.reaction || !a.has("You're Next")) return;
  const next = e.order.filter(u => u.hostile && u.hp > 0 && !u.demoralizedBy.has(a.id) && u.at.feet(a.at) <= 60).sort((x, y) => x.at.feet(a.at) - y.at.feet(a.at))[0];
  if (!next || !reacts(e, a, "You're Next", `You felled a foe. Demoralize ${next.name} with +2.`)) return;
  a.reaction = false;
  e.history.push(`${a.name} · You're Next → ${next.name}`);
  demoralize(e, a, next, 2);
}

/** Whether a foe is open to the Rogue's sneak attack, for the interface. */
export const sneakReady = (e: Encounter, a: Combatant, t: Combatant): boolean => a.name === 'Rogue' && isOffGuard(e, a, t, a.rangeIncrement === 0);
