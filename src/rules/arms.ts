import { Degree } from './checks';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import type { DamageKind } from './defenses';
import { afflict, type Condition, cure, frighten, ignite } from './effects';
import type { Encounter } from './encounter';
import { aimOf, driveOf, VULNERABLE, type Weapon, WEAPON_RUNES } from './gear';
import { push } from './maneuvers';
import type { EnemyAttack } from './types';

/** A weapon attack made this turn, for traits that look back at earlier ones. */
export interface Swing { weapon: string; target: number; hit: boolean }

/** The hero's weapon behind a Strike. Null for unarmed attacks, battle forms and creatures. */
export const wielded = (a: Combatant, profile: EnemyAttack | null): Weapon | null => (a.hostile ? null : profile ? profile.weapon ?? null : a.weapon);

/** The item bonus to attack rolls from automatic bonus progression. GM Core pg. 83. */
export const weaponPotency = (level: number): number => (level >= 16 ? 3 : level >= 10 ? 2 : level >= 2 ? 1 : 0);

/** Statistics of a Strike with the main weapon, for attacks that change it. */
export const mainProfile = (a: Combatant): EnemyAttack => ({
  name: a.weapon?.name ?? 'Fist', attackBonus: a.attack, dice: a.dice, sides: a.sides, bonus: a.bonus, damageType: 'Physical', reach: a.reach, rangeIncrement: a.rangeIncrement,
  isAgile: a.agile, actionCost: 1, effect: null, weapon: a.weapon ?? undefined,
});

/** Statistics of a Strike with any weapon or unarmed attack. It shares the main weapon's training and runes. */
export function profileFor(a: Combatant, weapon: Weapon): EnemyAttack {
  const main = a.weapon ?? weapon;
  return {
    name: weapon.name, attackBonus: a.attack - aimOf(main, a) + aimOf(weapon, a), dice: a.dice, sides: weapon.sides, bonus: a.bonus - driveOf(main, a) + driveOf(weapon, a), damageType: 'Physical',
    reach: weapon.rangeIncrement > 0 ? 0 : weapon.reach + a.level('longReach'), rangeIncrement: weapon.rangeIncrement, isAgile: weapon.agile, actionCost: 1, effect: null, weapon,
  };
}

/** Statistics of a Strike with the weapon in the other hand. It shares the main weapon's runes. */
export function offhandProfile(a: Combatant): EnemyAttack {
  const weapon = a.offhand!;
  return {
    name: weapon.name, attackBonus: a.attack + a.offhandAttack - a.mainAttack, dice: a.dice, sides: weapon.sides, bonus: a.offhandBonus, damageType: 'Physical',
    reach: weapon.reach + a.level('longReach'), rangeIncrement: 0, isAgile: weapon.agile, actionCost: 1, effect: null, weapon,
  };
}

/** The other weapon a hero can Strike with instead of the main one, or null when there is nothing to choose. */
export function otherWeapon(a: Combatant): Weapon | null {
  const { weapon, offhand } = a;
  return !a.hostile && offhand && weapon && (offhand.name !== weapon.name || a.subclass === 'Twofold Tine') ? offhand : null;
}

/** Statistics of a weapon when thrown. Dexterity aims it and Strength drives it. */
export function thrownProfile(a: Combatant, offhand: boolean): EnemyAttack {
  const held = offhand ? offhandProfile(a) : mainProfile(a), weapon = held.weapon!;
  const swing = weapon.finesse ? Math.max(a.str, a.dex) : a.str, driven = a.subclass === 'Thief' && weapon.finesse ? swing : a.str;
  return { ...held, attackBonus: held.attackBonus - swing + a.dex, bonus: held.bonus - driven + a.str, reach: 0, rangeIncrement: weapon.thrown * a.farther };
}

/** Circumstance bonus to an attack from the sweep and backswing traits. */
export function traitBonus(e: Encounter, w: Weapon, t: Combatant): number {
  const before = e.swings.filter(s => s.weapon === w.name);
  return (w.sweep && before.some(s => s.target !== t.id)) || (w.backswing && before.at(-1)?.hit === false) ? 1 : 0;
}

/** A longbow is awkward to aim at close range. */
export const volleyPenalty = (a: Combatant, t: Combatant, w: Weapon): number => (w.volley > 0 && a.at.feet(t.at) <= w.volley ? 2 : 0);

/** Extra damage from repeated swings of a forceful weapon. */
export function forcefulDamage(e: Encounter, w: Weapon, dice: number): number {
  return w.forceful ? dice * Math.min(2, e.swings.filter(s => s.weapon === w.name).length) : 0;
}

/** Dice that only a critical hit adds. They are not doubled. */
export const criticalDice = (e: Encounter, w: Weapon): number => (w.deadly > 0 ? e.roll(w.deadly) : 0) + (w.fatal > 0 ? e.roll(w.fatal) : 0);

/** The property runes that work on a weapon. */
export const runesOn = (a: Combatant, w: Weapon): string[] => (w.plain ? [] : a.weaponRunes.filter(name => WEAPON_RUNES.find(r => r.name === name)?.fits(w)));

/** Runes that add dice of one damage type to every hit. */
const RUNE_DICE: Record<string, [kind: DamageKind, sides: number]> = {
  Astral: ['Spirit', 6], Corrosive: ['Acid', 6], Decaying: ['Void', 4], Flaming: ['Fire', 6], Frost: ['Cold', 6], Shock: ['Electricity', 6], Thundering: ['Sonic', 6], Impactful: ['Force', 6],
};
const WEAKNESS: Partial<Record<DamageKind, Condition>> = { Acid: 'acidWeakness', Cold: 'coldWeakness', Electricity: 'shockWeakness', Fire: 'fireWeakness', Sonic: 'sonicWeakness' };

/** What the property runes on a weapon do when it hits. */
export function runeEffects(e: Encounter, a: Combatant, t: Combatant, w: Weapon, crit: boolean): void {
  for (const rune of runesOn(a, w)) {
    if (t.hp <= 0) return;
    const [kind, sides] = RUNE_DICE[rune] ?? [];
    if (kind && sides) {
      const amount = e.roll(sides) * (crit ? 2 : 1);
      e.history.push(`${a.name} · ${rune} rune`);
      damage(e, t, adjust(e, t, kind, amount), false, crit);
      if (rune === 'Shock' && crit) arc(e, t, amount);
    }
    if (rune === 'Wounding') ignite(e, t, { kind: 'Bleed', dice: crit ? 2 : 1, sides: 6, flat: 0 });
    if (crit && t.hp > 0) onCritical(e, a, t, rune);
  }
}

/** A Shock rune's electricity jumps to two more foes within 10 feet of the target. */
function arc(e: Encounter, t: Combatant, amount: number): void {
  for (const u of e.order.filter(x => x !== t && x.hostile === t.hostile && x.hp > 0 && x.at.feet(t.at) <= 10).slice(0, 2)) damage(e, u, adjust(e, u, 'Electricity', amount), false, false);
}

function onCritical(e: Encounter, a: Combatant, t: Combatant, rune: string): void {
  const resists = (dc: number) => e.check(e.roll(20), t.save('fort'), dc, t, 'fort', true) >= Degree.Success;
  const type = rune.match(/^Energy Vulnerability \((.+)\)$/)?.[1];
  if (type) {
    afflict(e, t, WEAKNESS[VULNERABLE[type]]!, 5, 'end', { source: a, name: rune });
    e.history.push(`${t.name} · Weakness 5 to ${type}`);
  }
  switch (rune) {
    case 'Fearsome': frighten(e, t, 1); break;
    case 'Rooting':
      afflict(e, t, 'immobilized', 1, 'start', { source: a, name: rune, dc: 23 });
      afflict(e, t, 'clumsy', 1, 'start', { source: a, name: rune });
      break;
    case 'Decaying': ignite(e, t, { kind: 'Void', dice: 2, sides: 4, flat: 0 }); break;
    case 'Flaming': ignite(e, t, { kind: 'Fire', dice: 1, sides: 10, flat: 0 }); break;
    case 'Frost': if (!resists(24)) afflict(e, t, 'slowed', 1, 'end', { source: a, name: rune }); break;
    case 'Impactful': if (!resists(27)) push(e, a, t, 1); break;
  }
}

/** Whether a hero gets the critical specialization effect of a weapon against a foe. */
export function specializes(e: Encounter, a: Combatant, w: Weapon, sneaky: boolean): boolean {
  switch (a.name) {
    case 'Fighter': return e.level >= 5 && w.group === a.weapon?.group;
    case 'Rogue': return e.level >= 5 && sneaky;
    case 'Cleric': return e.level >= 7 && a.subclass.startsWith('Warpriest') && w === a.weapon;
    default: return false;
  }
}

/** The critical specialization effect of a weapon's group, improved by a Grievous rune. Player Core pg. 283. */
export function specialize(e: Encounter, a: Combatant, t: Combatant, w: Weapon, { total, dice }: { total: number; dice: number }): void {
  const grievous = runesOn(a, w).includes('Grievous'), name = 'Critical specialization';
  const classDc = Math.max(a.classDc, a.name === 'Cleric' ? a.dc : 0) - a.shaken;
  const resists = (which: 'fort' | 'reflex', penalty = 0) => e.check(e.roll(20), t.save(which) - penalty, classDc, t, which, true) >= Degree.Success;
  const topple = () => { t.prone = true; e.history.push(`${t.name} · Prone`); };
  if (w.group === 'axe') {
    const near = e.order.filter(u => u !== t && u.hostile && u.hp > 0 && u.at.feet(t.at) <= 5 && a.at.inReach(u.at, Math.max(a.reach, w.reach)) && u.ac < total);
    for (const u of near.slice(0, grievous ? 2 : 1)) { e.history.push(`${a.name} · Cleaves into ${u.name}`); damage(e, u, dice, true, false); }
  }
  if (t.hp <= 0) return;
  switch (w.group) {
    case 'sword': afflict(e, t, 'offGuard', 1, grievous ? 'end' : 'start', { source: a, name }); break;
    case 'knife':
      ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: weaponPotency(e.level) });
      if (grievous) afflict(e, t, 'speedPenalty', 5, 'minute', { source: a, name });
      break;
    case 'brawling': if (!resists('fort', grievous ? 4 : 0)) afflict(e, t, 'slowed', 1, 'end', { source: a, name }); break;
    case 'dart': ignite(e, t, { kind: 'Bleed', dice: grievous ? 2 : 1, sides: 6, flat: weaponPotency(e.level) }); break;
    case 'club': push(e, a, t, grievous ? 3 : 2); break;
    case 'spear': afflict(e, t, 'clumsy', 1, grievous ? 2 : 'start', { source: a, name }); break;
    case 'polearm': case 'shield': push(e, a, t, grievous ? 2 : 1); break;
    case 'hammer': if (!resists('fort')) { topple(); if (grievous) push(e, a, t, 1); } break;
    case 'flail': if (!resists('reflex')) { topple(); if (grievous) push(e, a, t, 1); } break;
    case 'pick': damage(e, t, a.dice * (grievous ? 4 : 2), true, false); break;
    case 'bow':
      if ([...e.board.barriers()].some(x => x.feet(t.at) <= 5)) afflict(e, t, 'immobilized', 1, 'minute', { source: a, name: 'Pinned', dc: grievous ? 20 : 10 });
      break;
  }
}

/** The Unnerving rune: whoever hits its wearer in melee falters on their next melee Strike against them. */
export function unnerve(e: Encounter, a: Combatant, t: Combatant): void {
  if (a.hostile && t.hp > 0 && t.armorRunes.includes('Unnerving')) afflict(e, a, 'unnerved', 1, 'end', { source: t, name: 'Unnerving' });
}

/** The penalty from an Unnerving rune, used up by this attack. */
export function unnervedPenalty(a: Combatant, t: Combatant, melee: boolean): number {
  if (!melee || !a.from('unnerved', t)) return 0;
  cure(a, 'unnerved', t);
  return 1;
}

export const NATURAL = /^(Fist|Jaws|Claw|Horn|Talon|Beak|Fangs|Stinger|Tail|Wing|Snake Fangs|Rock|Icicle|Flame)$/;
/** Whether a creature strikes with its own body. */
export const natural = (s: EnemyAttack): boolean => !/^(Rock|Icicle|Flame)$/.test(s.name) && NATURAL.test(s.name);
/** The weapon a creature can be disarmed of, if it holds one. */
export const heldWeapon = (u: Combatant): EnemyAttack | undefined => u.monster?.attacks.find(s => !NATURAL.test(s.name));
