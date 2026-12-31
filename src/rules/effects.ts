import type { Combatant } from './combatant';
import type { DamageKind } from './defenses';
import type { Encounter } from './encounter';
import { sq, type Square } from './grid';

/** Conditions and bonuses that last for a set time. Only the highest value of each kind counts. */
export type Condition =
  | 'clumsy' | 'enfeebled' | 'stupefied' | 'drained' | 'sickened' | 'slowed' | 'stunned' | 'paralyzed' | 'fleeing' | 'commanded'
  | 'offGuard' | 'offGuardTo' | 'offGuardMelee' | 'immobilized' | 'grabbed' | 'blinded' | 'dazzled' | 'concealed' | 'invisible' | 'noReactions' | 'noFlanking'
  | 'speedPenalty' | 'speedBonus' | 'flying' | 'quickened' | 'regeneration'
  | 'acStatus' | 'acCircumstance' | 'attackStatus' | 'attackPenalty' | 'saveStatus' | 'damageStatus' | 'reflexPenalty' | 'vitalStrikes'
  | 'resistPhysical' | 'resistFire' | 'resistPoison' | 'resistEnergy' | 'fireWeakness' | 'weakness' | 'precisionWeakness' | 'assisted' | 'warded' | 'guided' | 'shockWeakness' | 'sureStrike' | 'duped' | 'dread' | 'runic' | 'sobbing' | 'blistered' | 'longReach';

/** One timed effect on a combatant. It ends after `turns` more starts or ends of its owner's turn. */
export interface Effect {
  kind: Condition; value: number; name: string;
  /** Who caused it. */
  source: number;
  /** Whose turns it counts. */
  owner: number;
  at: 'start' | 'end';
  turns: number;
  /** DC to Escape, or 0 when Escaping does not help. */
  dc: number;
}

/**
 * How long an effect lasts: to the end of this turn, to the start or end of the source's next turn, to the end
 * of the target's next turn, for a number of rounds, for a minute, or for the whole battle.
 */
export type Span = 'turn' | 'start' | 'end' | 'theirs' | 'minute' | 'battle' | number;

const LABELS: Partial<Record<Condition, string>> = {
  clumsy: 'Clumsy', enfeebled: 'Enfeebled', stupefied: 'Stupefied', drained: 'Drained', sickened: 'Sickened', slowed: 'Slowed', stunned: 'Stunned',
  paralyzed: 'Paralyzed', fleeing: 'Fleeing', commanded: 'Commanded', offGuard: 'Off-guard', immobilized: 'Immobilized', grabbed: 'Grabbed', blinded: 'Blinded', dazzled: 'Dazzled',
  concealed: 'Concealed', invisible: 'Invisible', noReactions: 'No reactions', quickened: 'Quickened', flying: 'Flying', speedPenalty: 'Slowed down', regeneration: 'Regenerating',
};
const VALUED = new Set<Condition>(['clumsy', 'enfeebled', 'stupefied', 'drained', 'sickened', 'slowed', 'stunned']);

/** The name of a condition as players read it, or an empty string for plain bonuses. */
export const conditionLabel = (kind: Condition, value: number): string => {
  const label = LABELS[kind] ?? '';
  return label && VALUED.has(kind) ? `${label} ${value}` : label;
};

function clock(e: Encounter, target: Combatant, source: Combatant, span: Span): Pick<Effect, 'owner' | 'at' | 'turns'> {
  const during = (unit: Combatant) => (e.active === unit ? 2 : 1);
  switch (span) {
    case 'turn': return { owner: e.active.id, at: 'end', turns: 1 };
    case 'start': return { owner: source.id, at: 'start', turns: 1 };
    case 'end': return { owner: source.id, at: 'end', turns: during(source) };
    case 'theirs': return { owner: target.id, at: 'end', turns: during(target) };
    case 'minute': return { owner: source.id, at: 'start', turns: 10 };
    case 'battle': return { owner: source.id, at: 'start', turns: Infinity };
    default: return { owner: source.id, at: 'start', turns: span };
  }
}

/** Put a timed effect on a combatant and log it. */
export function afflict(e: Encounter, target: Combatant, kind: Condition, value: number, span: Span, { source = e.active, name = '', dc = 0 }: { source?: Combatant; name?: string; dc?: number } = {}): void {
  if (value <= 0 || target.hp <= 0) return;
  target.effects = target.effects.filter(x => !(x.kind === kind && x.source === source.id && x.name === name && x.value <= value));
  target.effects.push({ kind, value, name, source: source.id, dc, ...clock(e, target, source, span) });
  const label = conditionLabel(kind, value);
  if (label) e.history.push(`${target.name} · ${label}`);
}

/** Frighten a combatant. A Fighter's Bravery reduces the value by 1. */
export function frighten(e: Encounter, target: Combatant, value: number): void {
  const felt = target.name === 'Fighter' && e.level >= 3 ? value - 1 : value;
  if (felt <= target.frightened || target.hp <= 0) return;
  target.frightened = felt;
  e.history.push(`${target.name} · Frightened ${felt}`);
}

/** End every effect of a kind, or only those one combatant caused. */
export function cure(unit: Combatant, kind: Condition, source?: Combatant, name?: string): void {
  unit.effects = unit.effects.filter(x => x.kind !== kind || (source !== undefined && x.source !== source.id) || (name !== undefined && x.name !== name));
}

/** Count down effects when a turn starts or ends. */
export function tickEffects(e: Encounter, owner: Combatant, at: 'start' | 'end'): void {
  for (const unit of e.order) {
    if (unit.effects.length === 0) continue;
    unit.effects = unit.effects.filter(x => x.owner !== owner.id || x.at !== at || --x.turns > 0);
  }
  if (at === 'start' && e.zones.some(z => z.owner === owner.id)) {
    e.zones = e.zones.filter(z => z.owner !== owner.id || --z.turns > 0);
    for (const z of e.zones) if (z.owner === owner.id && z.drift > 0) drift(e, owner, z);
    refreshGround(e);
  }
}

/** Grant temporary Hit Points. They do not add up; the larger pool stays. */
export function grantTempHp(e: Encounter, unit: Combatant, amount: number): void {
  if (amount <= unit.tempHp) return;
  unit.tempHp = amount;
  e.history.push(`${unit.name} · ${amount} temporary HP`);
}

/** Restore Hit Points, waking a dying hero. */
export function mend(e: Encounter, unit: Combatant, amount: number): void {
  if (unit.dying >= 4) return;
  const bonus = e.cleric.healersBlessingRank.get(unit.id) ?? 0;
  const healed = Math.min(amount + bonus * 2, unit.maxHp - unit.hp);
  if (unit.dying > 0) { unit.dying = 0; unit.wounded++; }
  unit.hp += healed;
  e.history.push(`${unit.name} · Restored ${healed} HP`);
}

/** Damage that repeats at the end of each of the victim's turns, until a flat check ends it. */
export interface Persistent { kind: DamageKind; dice: number; sides: number; flat: number }
const average = (p: Persistent) => p.dice * (p.sides + 1) / 2 + p.flat;

/** Start persistent damage. Only the most harmful of each kind applies. */
export function ignite(e: Encounter, unit: Combatant, damage: Persistent): void {
  if (unit.hp <= 0) return;
  if (damage.kind === 'Fire') {
    // Persistent fire has its own fields, which the older class rules read.
    if (damage.dice === 0 || damage.dice * (damage.sides + 1) <= unit.fireDice * (unit.fireSides + 1)) return;
    unit.fireDice = damage.dice;
    unit.fireSides = damage.sides;
  } else {
    const known = unit.persistent.find(p => p.kind === damage.kind);
    if (known && average(known) >= average(damage)) return;
    unit.persistent = [...unit.persistent.filter(p => p !== known), damage];
  }
  e.history.push(`${unit.name} · Persistent ${damage.kind.toLowerCase()} ${damage.dice > 0 ? `${damage.dice}d${damage.sides}` : ''}${damage.flat > 0 ? damage.flat : ''}`);
}

/** Squares changed by a spell: harder to cross, hidden from sight, or harmful to stand in. */
export interface Zone {
  name: string; squares: Square[]; owner: number; turns: number;
  /** Extra feet to enter a square: 0 when the ground is clear. */
  rough: number; hides: boolean;
  rank: number; dc: number;
  /** Runs on a creature that starts or ends its turn inside. */
  when: 'start' | 'end' | 'enter';
  hazard: ((e: Encounter, unit: Combatant, zone: Zone) => void) | null;
  /** A cloud drifts this many feet away from its caster each round. */
  drift: number; center: Square | null; radius: number;
}

/** Move a cloud away from its caster. */
function drift(e: Encounter, owner: Combatant, z: Zone): void {
  if (!z.center) return;
  const { x, y } = z.center, dx = Math.sign(x - owner.at.x), dy = Math.sign(y - owner.at.y);
  const steps = z.drift / 5, center = sq(x + dx * steps, y + dy * steps);
  z.center = center;
  z.squares = e.board.cells().filter(c => c.feet(center) <= z.radius);
}

/** Lay a zone, replacing an earlier one of the same name from the same caster. */
export function layZone(e: Encounter, zone: Pick<Zone, 'name' | 'squares' | 'owner' | 'turns'> & Partial<Zone>): void {
  e.zones = [...e.zones.filter(z => z.name !== zone.name || z.owner !== zone.owner), { rough: 0, hides: false, rank: 1, dc: 0, when: 'end', hazard: null, drift: 0, center: null, radius: 0, ...zone }];
  refreshGround(e);
}

/** Recompute the difficult terrain that zones add to the board. */
export function refreshGround(e: Encounter): void {
  e.board.mire.clear();
  for (const z of e.zones) if (z.rough > 0) for (const at of z.squares) e.board.mire.set(at, Math.max(z.rough, e.board.mire.get(at) ?? 0));
}

/** Run the hazards of every zone a creature stands in. */
export function runHazards(e: Encounter, unit: Combatant, when: Zone['when']): void {
  for (const z of [...e.zones]) if (z.hazard && z.when === when && unit.hp > 0 && z.squares.includes(unit.at)) z.hazard(e, unit, z);
}

export const zoneAt = (e: Encounter, at: Square, test: (z: Zone) => boolean): Zone | undefined => e.zones.find(z => test(z) && z.squares.includes(at));
