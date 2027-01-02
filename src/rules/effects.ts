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
  | 'resistPhysical' | 'resistFire' | 'resistPoison' | 'resistEnergy' | 'fireWeakness' | 'weakness' | 'precisionWeakness' | 'assisted' | 'warded' | 'guided' | 'shockWeakness' | 'sureStrike' | 'duped' | 'dread' | 'runic' | 'sobbing' | 'blistered' | 'longReach'
  | 'willPenalty' | 'restrained' | 'confused' | 'disarmed' | 'unnerved' | 'coldWeakness' | 'acidWeakness' | 'sonicWeakness' | 'acPenalty' | 'fatigued' | 'asleep' | 'calm' | 'resistAll' | 'lingering'
  | 'cowed' | 'charmed' | 'clawed' | 'swayed' | 'forceWeakness'
  // Champion
  | 'wrath' | 'sworn' | 'smitten' | 'litany' | 'revealed' | 'spiritShield' | 'companion' | 'selfish' | 'wideAura'
  // Monk
  | 'stance' | 'resistCold' | 'roaring'

  // Ranger
  | 'hunted' | 'hunting' | 'studied' | 'guarded' | 'gravity' | 'claws' | 'jaws' | 'toxic' | 'mimicry' | 'revealed'

  // Animist
  | 'misfortune' | 'weaponStatus' | 'spellPenalty' | 'frenzied' | 'warped'

  // Commander
  | 'screened' | 'led' | 'swimming' | 'twirled'

  // Bard
  | 'inspired' | 'performing' | 'mindWard' | 'uplifted' | 'upstaged' | 'listless'

  // Domain spells
  | 'ruin' | 'luminance' | 'dust' | 'iceBolt' | 'delayed' | 'stasis' | 'tireless' | 'athleticsStatus'

  | 'armor' | 'rusted' | 'reflexStatus' | 'metalSkin' | 'spikeSkin' | 'rodded' | 'muddy' | 'kindled' | 'produce';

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
  /** Runs when its bearer's turn starts and ends. It finds units by id and keeps its state in `memo`, because a battle can be copied under it. */
  pulse?: (e: Encounter, unit: Combatant, effect: Effect, when: 'start' | 'end') => void;
  /** What `pulse` remembers: rounds left, a square, Hit Points by unit id, or that it deals double damage. */
  memo?: { left?: number; at?: Square; hp?: Map<number, number>; twice?: boolean };
  /** Ends together with this kind of persistent damage. */
  during?: DamageKind;
  /** Ends when its bearer takes damage. */
  fragile?: boolean;
}

/**
 * How long an effect lasts: to the end of this turn, to the start or end of the source's next turn, to the end
 * of the target's next turn, for a number of rounds, for a minute, or for the whole battle.
 */
export type Span = 'turn' | 'start' | 'end' | 'theirs' | 'minute' | 'battle' | number;

/** Conditions that Tireless Worker can suppress. The value of its effect says which, counting from 1. */
export const TIRING: readonly Condition[] = ['clumsy', 'enfeebled', 'fatigued'];

const LABELS: Partial<Record<Condition, string>> = {
  clumsy: 'Clumsy', enfeebled: 'Enfeebled', stupefied: 'Stupefied', drained: 'Drained', sickened: 'Sickened', slowed: 'Slowed', stunned: 'Stunned',
  paralyzed: 'Paralyzed', fleeing: 'Fleeing', commanded: 'Commanded', offGuard: 'Off-guard', immobilized: 'Immobilized', grabbed: 'Grabbed', blinded: 'Blinded', dazzled: 'Dazzled',
  willPenalty: 'Distracted', restrained: 'Restrained', confused: 'Confused', disarmed: 'Weak grip',
  concealed: 'Concealed', invisible: 'Invisible', noReactions: 'No reactions', quickened: 'Quickened', flying: 'Flying', speedPenalty: 'Slowed down', regeneration: 'Regenerating',
  fatigued: 'Fatigued', asleep: 'Asleep', calm: 'Calmed', stasis: 'Out of time', luminance: 'Luminance',
};
const VALUED = new Set<Condition>(['clumsy', 'enfeebled', 'stupefied', 'drained', 'sickened', 'slowed', 'stunned', 'luminance']);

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
export function afflict(e: Encounter, target: Combatant, kind: Condition, value: number, span: Span, { source = e.active, name = '', dc = 0, ...more }: { source?: Combatant; name?: string; dc?: number } & Pick<Effect, 'pulse' | 'memo' | 'during' | 'fragile'> = {}): void {
  // Nothing affects a creature that is out of time.
  if (value <= 0 || target.hp <= 0 || target.level('stasis') > 0) return;
  target.effects = target.effects.filter(x => !(x.kind === kind && x.source === source.id && x.name === name && x.value <= value));
  target.effects.push({ kind, value, name, source: source.id, dc, ...more, ...clock(e, target, source, span) });
  const label = conditionLabel(kind, value);
  if (label) e.history.push(`${target.name} · ${label}`);
}

/** Frighten a combatant. A Fighter's Bravery and a Champion's Aura of Courage reduce the value by 1. */
export function frighten(e: Encounter, target: Combatant, value: number): void {
  const felt = value - ((target.name === 'Fighter' && e.level >= 3) || target.has('Aura of Courage') ? 1 : 0);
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
    // Out of time, only the stasis itself runs down. A suppressed condition waits as well.
    const still = unit.level('stasis') > 0, waits = (x: Effect) => (still ? x.kind !== 'stasis' : unit.relieved(x.kind));
    unit.effects = unit.effects.filter(x => x.owner !== owner.id || x.at !== at || waits(x) || --x.turns > 0);
    if (at === 'end' && unit === owner) unit.effects = unit.effects.filter(x => !x.during || suffers(unit, x.during));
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

/** Wake a dying hero who is being healed. Returns extra healing from Numb to Death and a Moonweave rune. */
export function rouse(e: Encounter, unit: Combatant, { spell = true, wound = true } = {}): number {
  let extra = spell && unit.armorRunes.includes('Moonweave') ? 2 : 0;
  if (unit.dying > 0) {
    unit.dying = 0;
    if (unit.has('Numb to Death') && !e.immune.has(`Numb to Death ${unit.id}`)) { e.immune.add(`Numb to Death ${unit.id}`); extra += e.level; }
    else if (wound) unit.wounded++;
  }
  return extra;
}

/** Restore Hit Points, waking a dying hero. */
export function mend(e: Encounter, unit: Combatant, amount: number, spell = true): void {
  if (unit.dead) return;
  const bonus = spell ? (e.cleric.healersBlessingRank.get(unit.id) ?? 0) * 2 : 0;
  const healed = Math.min(amount + bonus + rouse(e, unit, { spell }), unit.maxHp - unit.hp);
  unit.hp += healed;
  e.history.push(`${unit.name} · Restored ${healed} HP`);
}

/** Damage that repeats at the end of each of the victim's turns, until a flat check ends it. */
export interface Persistent { kind: DamageKind; dice: number; sides: number; flat: number }
/** Whether a creature is taking a kind of persistent damage. */
export const suffers = (unit: Combatant, kind: DamageKind): boolean => (kind === 'Fire' ? unit.fireDice > 0 : unit.persistent.some(p => p.kind === kind));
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
  e.history.push(`${unit.name} · Persistent ${damage.kind.toLowerCase()} ${damage.dice > 0 ? `${damage.dice}d${damage.sides}` : ''}${damage.flat > 0 ? `${damage.dice > 0 ? '+' : ''}${damage.flat}` : ''}`);
}

/** Squares changed by a spell: harder to cross, hidden from sight, or harmful to stand in. */
export interface Zone {
  name: string; squares: Square[]; owner: number; turns: number;
  /** Extra feet to enter a square: 0 when the ground is clear. */
  rough: number; hides: boolean;
  rank: number; dc: number;
  /** When it runs: on a creature that starts or ends its turn inside, that walks in, that does either of `start` and `enter`, or either of `end` and `enter`. */
  when: 'start' | 'end' | 'enter' | 'both' | 'leaving';
  /** Like an effect's `pulse`, it must not hold on to units or the battle. */
  hazard: ((e: Encounter, unit: Combatant, zone: Zone, crossed: Square[]) => void) | null;
  /** Creatures it already caught, by round, when it works once a round. */
  caught?: Set<string>;
  /** Also catches creatures that walk through and out again. */
  crossing: boolean;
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
  e.zones = [...e.zones.filter(z => z.name !== zone.name || z.owner !== zone.owner), { rough: 0, hides: false, rank: 1, dc: 0, when: 'end', hazard: null, drift: 0, center: null, radius: 0, crossing: false, ...zone }];
  refreshGround(e);
}

/** Recompute the difficult terrain that zones add to the board. */
export function refreshGround(e: Encounter): void {
  e.board.mire.clear();
  for (const z of e.zones) if (z.rough > 0) for (const at of z.squares) e.board.mire.set(at, Math.max(z.rough, e.board.mire.get(at) ?? 0));
}

/** The zone squares a creature walked through, in a straight line. Creatures walk around a zone when they can. */
export function crossed(e: Encounter, unit: Combatant, z: Pick<Zone, 'squares' | 'crossing'>, from: Square): Square[] {
  const { at } = unit, steps = Math.max(Math.abs(at.x - from.x), Math.abs(at.y - from.y));
  const way = Array.from({ length: steps }, (_, i) => sq(Math.round(from.x + (at.x - from.x) * (i + 1) / steps), Math.round(from.y + (at.y - from.y) * (i + 1) / steps)));
  const through = way.filter(c => z.squares.includes(c));
  if (z.squares.includes(at)) return through;
  return z.crossing && through.length > 0 && !e.board.moves(from, e.speedOf(unit), false, new Set(), new Set(z.squares)).has(at) ? through : [];
}

/** Run the hazards of every zone a creature stands in or, given where it walked from, crossed. Then run its own effects. */
export function runHazards(e: Encounter, unit: Combatant, when: 'start' | 'end' | 'enter', from = unit.at): void {
  for (const z of [...e.zones]) {
    if (!z.hazard || unit.hp <= 0 || (z.when === 'both' ? when === 'end' : z.when === 'leaving' ? when === 'start' : z.when !== when)) continue;
    const squares = when === 'enter' && from !== unit.at ? crossed(e, unit, z, from) : z.squares.filter(c => c === unit.at);
    if (squares.length > 0) z.hazard(e, unit, z, squares);
  }
  if (when !== 'enter') for (const x of [...unit.effects]) if (x.pulse && unit.hp > 0 && unit.effects.includes(x)) x.pulse(e, unit, x, when);
}

/** What damage interrupts: sleep, calm and sometimes confusion. */
export function stir(e: Encounter, unit: Combatant): void {
  if (unit.effects.some(x => x.fragile)) unit.effects = unit.effects.filter(x => !x.fragile);
  if (unit.level('confused') > 0 && e.roll(20) >= 11) clearHead(e, unit);
}

/** Name shared by everything confusion does. */
export const CONFUSED = 'Confused';
export function clearHead(e: Encounter, unit: Combatant): void {
  unit.effects = unit.effects.filter(x => x.name !== CONFUSED);
  e.history.push(`${unit.name} · No longer confused`);
}

export const zoneAt = (e: Encounter, at: Square, test: (z: Zone) => boolean): Zone | undefined => e.zones.find(z => test(z) && z.squares.includes(at));
