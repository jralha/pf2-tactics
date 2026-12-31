import { arm, ARMORS, STANCE_BOWS, type Weapon, WEAPONS } from './gear';
import { counteractPoison } from './afflictions';
import { mainProfile, NATURAL, profileFor, volleyPenalty, weaponPotency } from './arms';
import { attackPenalty, Degree } from './checks';
import { damage, adjust, isOffGuard, NEXT_ATTACK, provoke, strike, type StrikeOptions, type StrikeResult, targetAt } from './combat';
import type { Combatant } from './combatant';
import { type DamageKind, resolveDefense, sizeOf } from './defenses';
import { afflict, type Condition, cure, frighten, ignite, mend, runHazards, suffers } from './effects';
import type { Encounter } from './encounter';
import { doze } from './grimoire2';
import type { Square } from './grid';
import type { Blow, ClassRules, Pool } from './hooks';
import { athletics, demoralize, feint, grappled, type Maneuver, maneuverTargets, manoeuvrable, perceptionDc, resolveManeuver, shoved, skillCheck, skillMod, stepSquares, travel, tripped } from './maneuvers';
import { reacts } from './reactions';
import { type Cast, spell, type SpellSpec } from './spec';
import { pushAway } from './spells';
import type { EnemyAttack, Option } from './types';

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;

/** What a battle remembers about the Monk. */
export class MonkState implements Pool {
  focus = 0;
  maxFocus = 0;
  /** Used this turn: a stance action, the free Step of Peafowl Stance and Winding Flow. */
  settled = false;
  strutted = false;
  flowed = false;
  /** The first round in which Dragon Roar is ready again. */
  nextRoar = 0;
  /** Used this battle: Cobra Envenom and Align Qi. */
  envenomed = false;
  aligned = false;
  /** The command whose first Strike used up the momentum of a Stride. */
  rammed = -1;
  /** The reaction that is turning the current attack aside. */
  guard = '';
  /** Foes that Inner Fire has burned this turn. */
  readonly scorched = new Set<number>();
}

const findMonk = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Monk' && u.hp > 0);
const landed = (r: { degree: Degree }): boolean => r.degree >= Success;
const at = (list: Combatant[]): Square[] => list.map(u => u.at);
const foesOf = (e: Encounter): Combatant[] => e.order.filter(u => u.hostile && u.hp > 0);
const unarmored = (a: Combatant): boolean => a.suit.name === ARMORS[0].name;
/** Incredible Movement: a status bonus to Speed without armor. */
export const incredibleMovement = (level: number, armor: string): number => (level >= 3 && armor === ARMORS[0].name ? 10 + 5 * Math.trunc((level - 3) / 4) : 0);
const classDc = (a: Combatant): number => a.classDc - a.shaken;

// --- Stances ------------------------------------------------------------------------------------

interface StanceSpec {
  /** The unarmed attack it teaches. Without one it is a way to use the weapon in hand. */
  weapon: Weapon | null;
  /** The only Strikes it allows are its own. */
  only?: boolean;
  /** Can be taken in armor. */
  armored?: boolean;
  /** What must be in hand. */
  holds?: (w: Weapon) => boolean;
  /** Change to Armor Class. */
  ac?: (a: Combatant) => number;
  /** Bonuses while it lasts. */
  gives?: (e: Encounter, a: Combatant) => [Condition, number][];
}

const limb = (name: string, sides: number, type: string, traits: Partial<Weapon> = {}): Weapon => Object.freeze(arm(name, sides, 'brawling', { type, unarmed: true, ...traits }));
const swift = { agile: true, finesse: true };
const half = (e: Encounter) => Math.trunc(e.level / 2);

const STANCES: Record<string, StanceSpec> = {
  'Crane Stance': { weapon: limb('Crane Wing', 6, 'B', swift), only: true, gives: () => [['acCircumstance', 1]] },
  'Dragon Stance': { weapon: limb('Dragon Tail', 10, 'B', { backswing: true }) },
  'Gorilla Stance': { weapon: limb('Gorilla Slam', 8, 'B', { backswing: true, forceful: true, grapple: true }), only: true, armored: true },
  'Monastic Archer Stance': { weapon: null, only: true, holds: w => STANCE_BOWS.has(w.name) },
  // Stone in place of Dexterity: a +4 item bonus, and a cap that Mountain Stronghold raises.
  'Mountain Stance': { weapon: limb('Falling Stone', 8, 'B', { forceful: true }), only: true, ac: a => 4 + Math.min(a.has('Mountain Stronghold') ? 1 : 0, a.dex) - a.suit.ac },
  'Reflective Ripple Stance': { weapon: limb('Flowing Wave', 6, 'B', { ...swift, disarm: true, trip: true }) },
  'Rushing Goat Stance': { weapon: limb('Ramming Horn', 8, 'B', { forceful: true, shove: true }), only: true },
  'Stoked Flame Stance': { weapon: limb('Flashing Spark', 8, 'S', { forceful: true, sweep: true }), gives: (e, a) => (a.has('Inner Fire') ? [['resistFire', half(e)], ['resistCold', half(e)]] : []) },
  'Stumbling Stance': { weapon: limb('Stumbling Swing', 8, 'B', { ...swift, backstabber: true }), only: true, armored: true },
  'Tiger Stance': { weapon: limb('Tiger Claw', 8, 'S', swift) },
  'Twisting Petal Stance': { weapon: limb('Gale Blossom', 6, 'S', { ...swift, shove: true }) },
  'Wolf Stance': { weapon: limb('Wolf Jaw', 8, 'P', { ...swift, backstabber: true }) },
  'Shooting Stars Stance': { weapon: null, armored: true, holds: w => w.name === 'Shuriken' },
  'Cobra Stance': { weapon: limb('Cobra Fang', 4, 'P', { ...swift, deadly: 10 }), only: true, armored: true, gives: e => [['resistPoison', half(e)]] },
  'Peafowl Stance': { weapon: null, only: true, armored: true, holds: w => w.monk && w.group === 'sword' && w.hands === 1 },
  'Ironblood Stance': { weapon: limb('Iron Sweep', 8, 'B', { parry: true, sweep: true }), gives: () => [['resistAll', 2]] },
  'Tangled Forest Stance': { weapon: limb('Lashing Branch', 8, 'S', swift) },
  // These two are entered with a qi spell.
  'Clinging Shadows Stance': { weapon: limb('Shadow Grasp', 4, 'B', { agile: true, grapple: true, reach: 10, kind: 'Void' }), armored: true },
  'Wild Winds Stance': { weapon: limb('Wind Crash', 6, 'B', { agile: true, propulsive: true, rangeIncrement: 30, short: true, seeking: true }), armored: true },
};

const canEnter = (e: Encounter, a: Combatant, name: string): boolean => {
  const s = STANCES[name];
  return a.stance?.name !== name && !e.monk.settled && (s.armored || unarmored(a)) && (!s.holds || (a.inHand !== null && s.holds(a.inHand)));
};

function enter(e: Encounter, a: Combatant, name: string): void {
  leave(e, a);
  const s = STANCES[name];
  a.stance = Object.freeze({ name, weapon: s.weapon, only: s.only ?? false, ac: s.ac?.(a) ?? 0 });
  e.monk.settled = true;
  for (const [kind, value] of [['stance', 1] as [Condition, number], ...s.gives?.(e, a) ?? []]) afflict(e, a, kind, value, 'battle', { source: a, name });
}

/** Give up a stance and everything it gave. */
function leave(e: Encounter, a: Combatant): void {
  if (!a.stance) return;
  const { name } = a.stance;
  a.stance = null;
  a.effects = a.effects.filter(x => x.name !== name);
  for (const u of e.order) cure(u, 'roaring');
}

// --- Choosing an attack -------------------------------------------------------------------------

/** Everything Monk abilities can Strike with now: the stance's attack, fists, and what a feat allows. */
function forms(a: Combatant): Weapon[] {
  const { stance, inHand } = a;
  if (stance?.only) return [stance.weapon ?? inHand!];
  const held = [inHand, a.offhand].filter(w => w !== null && w.monk && (w.rangeIncrement > 0 ? stance?.name === 'Shooting Stars Stance' : a.has('Monastic Weaponry'))) as Weapon[];
  return [...(stance?.weapon ? [stance.weapon] : []), ...held, inHand?.unarmed ? inHand : WEAPONS.Fist];
}

interface Pick {
  /** Only attacks that need no distance. */
  melee?: boolean;
  /** A bow must be within half its range, as for every Monk feat but Flurry of Blows. */
  close?: boolean;
  /** Attacks made before this one. */
  attacks?: number;
}

function reaches(e: Encounter, a: Combatant, w: Weapon, t: Combatant, { melee = false, close = false }: Pick): boolean {
  if (w.rangeIncrement === 0) return a.at.inReach(t.at, w.reach + a.level('longReach'));
  const limit = close && w.group === 'bow' ? w.rangeIncrement / 2 : w.rangeIncrement * (w.short ? 1 : 6);
  return !melee && a.at.feet(t.at) <= limit && e.board.lineOfEffect(a.at, t.at);
}

/** The attack that should do most to a foe, or null when none reaches. A melee attack comes first, because shooting provokes. */
function pick(e: Encounter, a: Combatant, t: Combatant, how: Pick = {}): Weapon | null {
  const fit = forms(a).filter(w => reaches(e, a, w, t, how)), close = fit.filter(w => w.rangeIncrement === 0);
  const worth = (w: Weapon) => {
    const p = profileFor(a, w);
    return (11 + p.attackBonus - a.attack + attackPenalty(how.attacks ?? e.attacks, w.agile) - volleyPenalty(a, t, w)) * (p.dice * (w.sides + 1) / 2 + p.bonus);
  };
  return (close.length > 0 ? close : fit).sort((v, w) => worth(w) - worth(v))[0] ?? null;
}

/** Strike with the attack that fits best, or a given one. */
function hit(e: Encounter, a: Combatant, t: Combatant, options: StrikeOptions = {}, w = pick(e, a, t)!): StrikeResult {
  return strike(e, t, 'Strike', { profile: w === a.weapon ? null : profileFor(a, w), ...options });
}

/** The weapon behind an attack the Monk made. */
const armOf = (a: Combatant, blow: Blow): Weapon | null => (blow.profile ? blow.profile.weapon ?? null : a.weapon);

// --- Flurry of Blows ----------------------------------------------------------------------------

/** Whether two hits must be added up before a creature's defenses apply. */
const braces = (t: Combatant): boolean => t.level('weakness') > 0 || t.level('resistPhysical') > 0 || t.level('resistAll') > 0 || resolveDefense(t.monster?.speciesName ?? '', 'Physical', 100) !== 100;

/** The kind of damage that inner upheaval hurts a creature most with. */
function sorest(a: Combatant, t: Combatant): DamageKind {
  const soft: Partial<Record<DamageKind, Condition>> = { Fire: 'fireWeakness', Cold: 'coldWeakness', Electricity: 'shockWeakness' };
  const kinds: DamageKind[] = ['Force', 'Spirit', ...(a.has('Elemental Fist') ? ['Electricity', 'Fire', 'Cold'] as DamageKind[] : [])];
  const worth = (k: DamageKind) => resolveDefense(t.monster?.speciesName ?? '', k, 20) + (soft[k] ? t.level(soft[k]) : 0);
  return kinds.sort((k, l) => worth(l) - worth(k))[0];
}

/** Two Strikes against one foe or two, or just one. `surge` is how many dice of inner upheaval each adds. */
function blows(e: Encounter, a: Combatant, targets: Combatant[], surge = 0): void {
  const twice = targets.length > 1, same = targets[0] === targets[1], met: { t: Combatant; r: StrikeResult; w: Weapon }[] = [];
  const pool = { amount: 0, extra: 0, crit: false };
  if (twice && a.stance?.name === 'Stumbling Stance' && a.has('Stumbling Feint') && !isOffGuard(e, a, targets[0], true)
    && feint(e, a, targets[0]) === Success) afflict(e, targets[0], 'offGuardMelee', 1, 'turn', { name: 'Stumbling Feint' });
  for (const aimed of targets) {
    // A Strike meant for a foe that has fallen goes to another one.
    const t = aimed.hp > 0 && pick(e, a, aimed) ? aimed : foesOf(e).filter(u => pick(e, a, u)).sort((u, v) => u.at.feet(a.at) - v.at.feet(a.at))[0];
    if (!t || a.hp <= 0) break;
    const w = pick(e, a, t)!, hold = same && !w.kind && braces(t);
    if (w.rangeIncrement > 0 && provoke(e, a, false)) break;
    if (t !== targets[0] || met.length > 0) e.history.push(`${a.name} · ${w.name} Strike → ${t.name}`);
    const r = hit(e, a, t, { hold }, w), crit = r.degree === CriticalSuccess;
    met.push({ t, r, w });
    if (!landed(r)) continue;
    const extra = surge > 0 ? e.roll(6, surge) * (crit ? 2 : 1) : 0;
    if (hold) { pool.amount += r.dealt; pool.extra += extra; pool.crit ||= crit; }
    else if (extra > 0 && t.hp > 0) { const kind = sorest(a, t); damage(e, t, adjust(e, t, kind, extra), false, crit); }
  }
  const [first, second] = met, t = first?.t;
  if (pool.amount > 0 && t!.hp > 0) damage(e, t!, pool.amount, true, pool.crit);
  if (pool.extra > 0 && t!.hp > 0) damage(e, t!, adjust(e, t!, sorest(a, t!), pool.extra), false, pool.crit);
  if (t) cure(t, 'offGuardMelee', a, 'Stumbling Feint');
  if (!second || second.t !== t || t.hp <= 0 || a.hp <= 0) return;
  if (a.has('Stunning Blows') && [first, second].some(x => landed(x.r) && x.r.dealt > 0)) {
    let save: number = e.check(e.roll(20), t.save('fort'), classDc(a), t, 'fort', true);
    if ((t.monster?.level ?? 0) > e.level) save++;
    afflict(e, t, 'stunned', save <= CriticalFailure ? 3 : save === Failure ? 1 : 0, 'minute', { name: 'Stunning Blows' });
  }
  if (a.has('Pinning Fire') && a.reaction && t.level('immobilized') === 0 && met.every(x => landed(x.r) && x.w.rangeIncrement > 0 && x.w.type.includes('P')) &&
    reacts(e, a, 'Pinning Fire', `Both shots hit ${t.name}. Pin it in place unless it makes a Reflex save.`)) {
    a.reaction = false;
    e.history.push(`${a.name} · Pinning Fire → ${t.name}`);
    if (e.check(e.roll(20), t.save('reflex'), classDc(a), t, 'reflex', true) < Success) afflict(e, t, 'immobilized', 1, 'battle', { name: 'Pinned', dc: 10 });
  }
}

/** The foes chosen for two Strikes. */
function pair(e: Encounter, goal: Square): Combatant[] {
  const first = targetAt(e, goal), other = e.aims?.[1];
  return [first, other ? targetAt(e, other) : first];
}

/** How many foes an action of the Monk can be aimed at, or 0 for other actions. */
export const monkLimit = (e: Encounter, name: string): number =>
  (name === 'Flurry of Blows' || name.startsWith('Mixed Maneuver: ') ? 2 : name === 'Inner Upheaval' ? (e.flourished ? 1 : 2) : 0);

type Move = Maneuver | 'Strike';
/** Pairs offered by Flurry of Maneuvers and Mixed Maneuver, in the order that helps most. */
const FLURRIES: Record<string, [Move, Move]> = {
  'Flurry: Trip and Strike': ['Trip', 'Strike'], 'Flurry: Grapple and Strike': ['Grapple', 'Strike'], 'Flurry: Strike and Shove': ['Strike', 'Shove'],
  'Flurry: Strike and Reposition': ['Strike', 'Reposition'], 'Flurry: Grapple and Trip': ['Grapple', 'Trip'],
};
const MIXES: Record<string, [Maneuver, Maneuver]> = {
  'Mixed Maneuver: Grapple and Trip': ['Grapple', 'Trip'], 'Mixed Maneuver: Trip and Shove': ['Trip', 'Shove'], 'Mixed Maneuver: Grapple and Reposition': ['Grapple', 'Reposition'],
};
const open = (e: Encounter, a: Combatant, move: Move): Combatant[] => (move === 'Strike' ? foesOf(e).filter(u => pick(e, a, u, { melee: true })) : maneuverTargets(e, a, move));
const both = (e: Encounter, a: Combatant, [x, y]: [Move, Move]): Combatant[] => { const second = open(e, a, y); return open(e, a, x).filter(u => second.includes(u)); };

/** One part of a flurry, if it is still possible. */
function part(e: Encounter, a: Combatant, t: Combatant, move: Move, attacks = e.attacks): void {
  if (t.hp <= 0 || a.hp <= 0 || !open(e, a, move).includes(t)) return;
  e.history.push(`${a.name} · ${move} → ${t.name}`);
  if (move === 'Strike') hit(e, a, t, {}, pick(e, a, t, { melee: true })!); else resolveManeuver(e, a, t, move, false, attacks);
}

// --- Moving -------------------------------------------------------------------------------------

/** Look at the board from another square. */
function from<T>(a: Combatant, spot: Square, look: () => T): T {
  const was = a.at;
  a.at = spot;
  try { return look(); } finally { a.at = was; }
}

const taken = (e: Encounter, a: Combatant): Set<Square> => new Set(e.order.filter(u => u !== a && (!u.hostile || u.hp > 0)).map(u => u.at));
/** Empty squares in sight within a distance, for a Leap or a teleport. */
const landings = (e: Encounter, a: Combatant, feet: number): Square[] => {
  const full = taken(e, a);
  return e.board.cells().filter(c => c !== a.at && !full.has(c) && c.feet(a.at) <= feet && e.board.lineOfEffect(a.at, c));
};
/** Whether an ally stands opposite a square around a foe. */
const flanking = (e: Encounter, a: Combatant, spot: Square, t: Combatant): boolean =>
  e.order.some(u => u !== a && u.hostile === a.hostile && u.hp > 0 && u.at.x + spot.x === 2 * t.at.x && u.at.y + spot.y === 2 * t.at.y);
const crowd = (e: Encounter, spot: Square): number => foesOf(e).filter(u => u.at.inReach(spot, u.reach)).length;

/** How far the Monk jumps with a Leap. */
const leapOf = (e: Encounter, a: Combatant): number => (e.speedOf(a) >= 30 ? 15 : 10) + (a.stance?.name === 'Crane Stance' ? 5 : 0) + (a.has('Dancing Leaf') ? 5 : 0);
const jumpTo = (e: Encounter, a: Combatant, t: Combatant): Square | undefined => (a.held || a.prone ? undefined
  : landings(e, a, leapOf(e, a)).filter(c => c.feet(t.at) <= 5).sort((p, q) => Number(flanking(e, a, q, t)) - Number(flanking(e, a, p, t)) || p.feet(a.at) - q.feet(a.at))[0]);

/** Where a run of this many feet can end, and what it costs. */
function runs(e: Encounter, a: Combatant, feet: number): Map<Square, number> {
  if (a.held || a.prone) return new Map();
  const allies = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at)), light = monk.surefooted!(e, a);
  return new Map([...e.board.moves(a.at, feet, e.odd, allies, new Set(at(foesOf(e))), light)].map(([c, { feet: cost }]) => [c, cost]));
}
/** The nearest square of a run from which the Monk's own attack reaches a foe. */
function runTo(e: Encounter, a: Combatant, t: Combatant, feet: number): [Square, number] | undefined {
  if (a.at.inReach(t.at, a.reach)) return [a.at, 0];
  return [...runs(e, a, feet)].filter(([c]) => c.inReach(t.at, a.reach)).sort(([, m], [, n]) => m - n)[0];
}

/** Squares two Steps away or nearer. */
const strolls = (e: Encounter, a: Combatant): Square[] => { const near = [a.at, ...stepSquares(e, a)]; return [...new Set(near.flatMap(c => [c, ...from(a, c, () => stepSquares(e, a))]))]; };
const strutTo = (e: Encounter, a: Combatant, t: Combatant, spots = strolls(e, a)): Square | undefined => spots.filter(c => c.inReach(t.at, a.reach))
  .sort((p, q) => Number(flanking(e, a, q, t)) - Number(flanking(e, a, p, t)) || p.feet(a.at) - q.feet(a.at))[0];

/** Where a Step and a Stride can end, or two Strides when `far`. */
function flowSquares(e: Encounter, a: Combatant, far = false): Square[] {
  if (a.held) return [];
  const starts = [a.at, ...stepSquares(e, a)], ends = new Set(far ? runs(e, a, e.speedOf(a) * 2).keys() : []);
  for (const s of starts) for (const c of from(a, s, () => e.moves()).keys()) ends.add(c);
  ends.delete(a.at);
  return [...ends];
}
/** Move there, first Stepping out of danger where that is enough. */
function flowTo(e: Encounter, a: Combatant, goal: Square): void {
  const start = a.at;
  if (crowd(e, start) > 0) {
    const step = stepSquares(e, a).filter(s => s === goal || from(a, s, () => e.moves()).has(goal)).sort((p, q) => crowd(e, p) - crowd(e, q) || p.feet(goal) - q.feet(goal))[0];
    if (step) { e.history.push(`${a.name} · Step ${a.at.feet(step)} ft`); a.at = step; }
  }
  if (travel(e, a, goal)) runHazards(e, a, 'enter', start);
}

/** Whether the Monk's last action was a Stride. Changing a reaction mode is not an action. */
function strode(e: Encounter, a: Combatant): boolean {
  const [now, last] = e.commands.filter(c => !c.action.startsWith('Mode: ')).slice(-2).reverse();
  return now?.action === 'Momentous Charge' || (last?.action === 'Stride' && last.actor === a.id && last.round === now.round);
}

// --- Qi spells ----------------------------------------------------------------------------------

const qi = { focus: true, area: 'Single', areaFeet: 0, dice: 0, sides: 0 } as const;
const own = { ...qi, defense: 'None', aim: 'self', rangeFeet: 0, actions: 1 } as const;
const space = { ...own, aim: 'space', rangeFeet: 500 } as const;

/** Align Qi: heal a little after a qi spell. */
function alignQi({ e, caster: a }: Cast): void {
  const amount = e.level + a.wis;
  if (!a.has('Align Qi') || e.monk.aligned || !a.reaction || a.hp <= 0 || a.hp >= a.maxHp) return;
  if (!reacts(e, a, 'Align Qi', `Regain ${Math.min(amount, a.maxHp - a.hp)} HP after your qi spell. Once per battle.`, a.maxHp - a.hp >= amount)) return;
  a.reaction = false;
  e.monk.aligned = true;
  e.history.push(`${a.name} · Align Qi`);
  mend(e, a, amount, false);
}

const blast = (actions: 1 | 2 | 3, name: string, areaFeet: number, dice: number, heightenDice: number, text: string): SpellSpec =>
  spell({ ...qi, name, traits: ['force'], baseRank: 3, rangeFeet: areaFeet, area: 'Cone', areaFeet, defense: 'Fortitude', kind: 'Force', actions, dice, sides: 6, heightenDice, text, after: alignQi,
    rider: ({ e, caster }, t, save) => { if (save <= Failure && t.hp > 0) pushAway(e, caster.at, t, save === CriticalFailure ? 2 : 1); } });
const enterSpell = (name: string, text: string): SpellSpec =>
  spell({ ...own, name, traits: ['stance'], baseRank: 4, text, fits: (e, a) => canEnter(e, a, name), effect: ({ e, caster }) => enter(e, caster, name), after: alignQi });

/** Focus spells from feats and features. */
export const MONK_SPELLS: SpellSpec[] = [
  spell({ ...qi, name: 'Inner Upheaval', traits: ['verbal', 'attack'], baseRank: 1, rangeFeet: 600, defense: 'None', actions: 1, step: 4,
    text: 'Use Flurry of Blows on a foe in reach, or make one Strike when you have already used a flourish this turn. +1 status bonus to the attack rolls, and each hit deals 1d6 more damage, or 2d6 from level 9. Force or spirit, whichever hurts more; Elemental Fist adds electricity, fire and cold.',
    fits: (e, a, t) => pick(e, a, t) !== null,
    effect: ({ e, caster: a, rank, at: goal }) => {
      const targets = e.flourished ? [targetAt(e, goal)] : pair(e, goal);
      e.flourished = true;
      afflict(e, a, 'attackStatus', 1, 'turn', { name: 'Inner Upheaval' });
      try { blows(e, a, targets, rank >= 5 ? 2 : 1); } finally { cure(a, 'attackStatus', a, 'Inner Upheaval'); }
    }, after: alignQi }),
  spell({ ...space, name: 'Qi Rush', traits: ['verbal'], baseRank: 1, spaces: (e, a) => (a.prone ? [] : flowSquares(e, a, true)),
    text: 'Stride twice, or Step and Stride when that gets you there without provoking. You are concealed until the start of your next turn.',
    effect: ({ e, caster: a, at: goal }) => { afflict(e, a, 'concealed', 1, 'start', { name: 'Qi Rush' }); flowTo(e, a, goal); }, after: alignQi }),
  spell({ ...own, name: 'Harmonize Self', traits: ['verbal', 'healing'], baseRank: 2, fits: (_e, a, t) => a === t && a.hp < a.maxHp, text: 'Regain 8 HP, plus 8 for every rank above 2.',
    effect: ({ e, caster, up }) => mend(e, caster, 8 + 8 * up), after: alignQi }),
  spell({ ...own, name: 'Harmonize Self (Poison)', traits: ['verbal', 'healing'], baseRank: 2, fits: (e, a, t) => a === t && (e.afflictions.activePoisons.get(a.id)?.length ?? 0) > 0, text: 'Try to counteract a poison affecting you.',
    effect: ({ e, caster }) => counteractPoison(e, caster, caster.spellDc - 10), after: alignQi }),
  blast(1, 'Qi Blast', 15, 2, 1, '2d6 force in a 15-foot cone, with a basic Fortitude save. A failure also pushes 5 feet, or 10 on a critical failure. With two actions it is 3d6 in 30 feet, with three 4d6 in 60 feet. The damage grows by 1d6 per rank above 3, or 2d6 with more than one action.'),
  blast(2, 'Qi Blast (2 actions)', 30, 3, 2, '3d6 force in a 30-foot cone, with a basic Fortitude save. A failure also pushes 5 feet, or 10 on a critical failure.'),
  blast(3, 'Qi Blast (3 actions)', 60, 4, 2, '4d6 force in a 60-foot cone, with a basic Fortitude save. A failure also pushes 5 feet, or 10 on a critical failure.'),
  spell({ ...space, name: 'Shrink the Span', traits: ['teleportation'], baseRank: 3, spaces: (e, a) => landings(e, a, e.speedOf(a)), text: 'Teleport to a square you can see, up to your Speed away.',
    effect: ({ e, caster: a, at: goal }) => { a.at = goal; runHazards(e, a, 'enter'); }, after: alignQi }),
  enterSpell('Clinging Shadows Stance', 'Enter a stance with shadow grasp attacks: 1d4 void, agile, with a reach of 10 feet that also works for Grapple. +2 to Grapple and to the DC to Escape from you.'),
  enterSpell('Wild Winds Stance', 'Enter a stance with wind crash attacks: ranged Strikes at up to 30 feet for 1d6 bludgeoning, agile, that ignore concealment and cover. +2 AC against ranged attacks.'),
  spell({ ...own, name: 'Wind Jump', traits: ['verbal', 'air'], baseRank: 5, fits: (_e, a, t) => a === t && a.level('flying') === 0, text: 'Fly at your Speed for a minute, ignoring difficult terrain.',
    effect: ({ e, caster }) => afflict(e, caster, 'flying', 1, 'minute', { name: 'Wind Jump' }), after: alignQi }),
];

/** The feat behind each qi spell. */
const TAUGHT: [feat: string, ...spells: string[]][] = [
  ['Qi Spells (Inner Upheaval)', 'Inner Upheaval'], ['Qi Spells (Qi Rush)', 'Qi Rush'], ['Harmonize Self', 'Harmonize Self', 'Harmonize Self (Poison)'],
  ['Advanced Qi Spells (Qi Blast)', 'Qi Blast', 'Qi Blast (2 actions)', 'Qi Blast (3 actions)'], ['Advanced Qi Spells (Shrink the Span)', 'Shrink the Span'],
  ['Clinging Shadows Initiate', 'Clinging Shadows Stance'], ['Wild Winds Initiate', 'Wild Winds Stance'], ['Wind Jump', 'Wind Jump'],
];

// --- Actions ------------------------------------------------------------------------------------

const PUNCHES: Record<string, number> = { 'One-inch Punch': 2, 'One-inch Punch (3 actions)': 3 };
const OWN_ACTIONS = new Set(['Flurry of Blows', 'Fist Strike', ...Object.keys(FLURRIES), ...Object.keys(MIXES), ...Object.keys(PUNCHES), 'Flying Kick', 'Whirling Throw', 'Sleeper Hold', 'Knockback Strike', 'Winding Flow',
  'Dragon Roar', 'Gorilla Pound', 'Momentous Charge', 'Mountain Stronghold', 'Tiger Slash', 'Wolf Drag', 'Blazing Streak', 'Cobra Envenom', 'Peafowl Strut', ...Object.keys(STANCES)]);
const FLOURISHES = new Set(['Flurry of Blows', ...Object.keys(FLURRIES), 'Gorilla Pound', 'Blazing Streak', 'Peafowl Strut']);

function* options(e: Encounter, a: Combatant): Generator<Option> {
  if (a.name !== 'Monk') return;
  const foes = foesOf(e), has = (name: string) => a.has(name), inStance = (name: string) => a.stance?.name === name;
  const striking = (how: Pick = {}) => at(foes.filter(u => pick(e, a, u, how))), melee = () => at(foes.filter(u => a.at.inReach(u.at, a.reach)));
  const spare = a.stance?.only ? null : a.inHand;

  for (const name of Object.keys(STANCES)) if (has(name)) yield { name, cost: 1, targets: canEnter(e, a, name) ? [a.at] : [] };
  yield { name: 'Flurry of Blows', cost: 1, targets: e.flourished ? [] : striking() };
  if (has('Flurry of Maneuvers')) for (const [name, moves] of Object.entries(FLURRIES)) yield { name, cost: 1, targets: e.flourished ? [] : at(both(e, a, moves)) };
  if (has('Mixed Maneuver')) for (const [name, moves] of Object.entries(MIXES)) yield { name, cost: 2, targets: at(both(e, a, moves)) };
  // The usual Strike is made with the stance or the weapon in hand, so the other ones are listed by name.
  if (spare && a.weapon && (!a.weapon.unarmed || a.weapon.rangeIncrement > 0)) yield { name: 'Fist Strike', cost: 1, targets: at(foes.filter(u => a.at.inReach(u.at, 5 + a.level('longReach')))) };
  if (spare && a.stance?.weapon && !spare.unarmed && a.offhand?.name !== spare.name) yield { name: `${spare.name} Strike`, cost: 1, targets: at(foes.filter(u => reaches(e, a, spare, u, {}))) };

  const held = foes.filter(u => (u.from('grabbed', a) || u.from('restrained', a)) && a.at.inReach(u.at, a.reach));
  if (has('One-inch Punch')) for (const [name, cost] of Object.entries(PUNCHES)) yield { name, cost, targets: striking({ close: true }) };
  if (has('Flying Kick')) yield { name: 'Flying Kick', cost: 2, targets: at(foes.filter(u => u.at.feet(a.at) > 5 && jumpTo(e, a, u))) };
  if (has('Whirling Throw')) yield { name: 'Whirling Throw', cost: 1, targets: at(held) };
  if (has('Sleeper Hold')) yield { name: 'Sleeper Hold', cost: 1, targets: at(held) };
  if (has('Knockback Strike')) yield { name: 'Knockback Strike', cost: 2, targets: striking({ close: true }) };
  if (has('Winding Flow') && !e.monk.flowed) yield { name: 'Winding Flow', cost: 1, targets: a.prone ? standing(a, () => (a.held ? [] : [...e.moves().keys()])) : flowSquares(e, a) };
  if (has('Dragon Roar') && inStance('Dragon Stance')) yield { name: 'Dragon Roar', cost: 1, targets: e.round >= e.monk.nextRoar && startled(e, a).length > 0 ? [a.at] : [] };
  if (has('Gorilla Pound') && inStance('Gorilla Stance')) yield { name: 'Gorilla Pound', cost: 1, targets: e.flourished ? [] : melee() };
  if (has('Momentous Charge') && inStance('Rushing Goat Stance')) yield { name: 'Momentous Charge', cost: 2, targets: at(foes.filter(u => !a.held && !a.prone && runTo(e, a, u, e.speedOf(a)))) };
  if (has('Mountain Stronghold') && inStance('Mountain Stance')) yield { name: 'Mountain Stronghold', cost: 1, targets: a.level('acCircumstance') < 2 ? [a.at] : [] };
  if (has('Tiger Slash') && inStance('Tiger Stance')) yield { name: 'Tiger Slash', cost: 2, targets: melee() };
  if (has('Wolf Drag') && inStance('Wolf Stance')) yield { name: 'Wolf Drag', cost: 2, targets: melee() };
  if (has('Blazing Streak') && inStance('Stoked Flame Stance')) yield { name: 'Blazing Streak', cost: 3, targets: e.flourished || a.held || a.prone ? [] : at(foes.filter(u => runTo(e, a, u, e.speedOf(a) * 2))) };
  if (has('Cobra Envenom') && inStance('Cobra Stance') && !e.monk.envenomed) yield { name: 'Cobra Envenom', cost: 1, targets: at(foes.filter(u => a.at.inReach(u.at, a.reach + 5))) };
  if (has('Peafowl Strut') && inStance('Peafowl Stance')) { const spots = strolls(e, a); yield { name: 'Peafowl Strut', cost: 1, targets: e.flourished ? [] : at(foes.filter(u => strutTo(e, a, u, spots))) }; }
}

/** Look at the board as if the Monk had stood up. */
function standing<T>(a: Combatant, look: () => T): T {
  const was = a.prone;
  a.prone = false;
  try { return look(); } finally { a.prone = was; }
}

/** Foes that a Dragon Roar can still frighten. */
const startled = (e: Encounter, a: Combatant): Combatant[] => foesOf(e).filter(u => u.at.feet(a.at) <= 15 && !e.immune.has(`Dragon Roar ${u.id}`) && e.board.lineOfEffect(a.at, u.at));

function act(e: Encounter, name: string, goal: Square): boolean {
  const a = e.active;
  if (a.name !== 'Monk') return false;
  const spare = a.stance?.weapon && !a.stance.only && name === `${a.inHand?.name} Strike` ? a.inHand : null;
  if (!OWN_ACTIONS.has(name) && !spare) return false;
  if (FLOURISHES.has(name)) e.flourished = true;
  if (STANCES[name] || goal === a.at || name === 'Winding Flow') {
    e.history.push(`${a.name} · ${name}`);
    if (STANCES[name]) enter(e, a, name);
    else if (name === 'Dragon Roar') roar(e, a);
    else if (name === 'Mountain Stronghold') afflict(e, a, 'acCircumstance', 2, 'start', { name });
    else {
      e.monk.flowed = true;
      if (a.prone) { if (provoke(e, a, false, false, true)) return true; a.prone = false; e.history.push(`${a.name} · Stands up`); if (travel(e, a, goal)) runHazards(e, a, 'enter'); }
      else flowTo(e, a, goal);
    }
    return true;
  }
  const t = targetAt(e, goal), prior = e.attacks;
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  if (spare) { if (spare.rangeIncrement === 0 || !provoke(e, a, false)) hit(e, a, t, {}, spare); return true; }
  if (FLURRIES[name]) { for (const move of FLURRIES[name]) part(e, a, t, move); return true; }
  if (MIXES[name]) {
    const targets = pair(e, goal);
    MIXES[name].forEach((move, i) => part(e, a, targets[i], move, prior));
    return true;
  }
  if (PUNCHES[name]) {
    const w = pick(e, a, t, { close: true })!;
    if (w.rangeIncrement === 0 || !provoke(e, a, false)) hit(e, a, t, { extraDice: (PUNCHES[name] - 1) * (e.level >= 10 ? 2 : 1) }, w);
    return true;
  }
  switch (name) {
    case 'Flurry of Blows': blows(e, a, pair(e, goal)); break;
    case 'Fist Strike': hit(e, a, t, {}, a.inHand?.unarmed ? a.inHand : WEAPONS.Fist); break;
    case 'Flying Kick': {
      const spot = jumpTo(e, a, t)!;
      if (!travel(e, a, spot)) break;
      runHazards(e, a, 'enter');
      const w = pick(e, a, t, { melee: true });
      if (w) hit(e, a, t, {}, w);
      break;
    }
    case 'Whirling Throw': hurl(e, a, t); break;
    case 'Sleeper Hold': {
      let degree: number = athletics(e, a, t, 'Grapple');
      if ((t.monster?.level ?? 0) > e.level) degree--;
      if (degree >= CriticalSuccess) doze(e, t, a, 'minute', false);
      else if (degree === Success) afflict(e, t, 'clumsy', 1, 'theirs', { name });
      else grappled(e, a, t, Math.max(CriticalFailure, degree));
      break;
    }
    case 'Knockback Strike': {
      const w = pick(e, a, t, { close: true })!;
      if (w.rangeIncrement > 0 && provoke(e, a, false)) break;
      if (landed(hit(e, a, t, {}, w)) && t.hp > 0 && maneuverTargets(e, a, 'Shove').includes(t)) resolveManeuver(e, a, t, 'Shove', false, prior);
      e.attacks = prior + 1;
      break;
    }
    case 'Gorilla Pound':
      if (!t.demoralizedBy.has(a.id)) demoralize(e, a, t);
      strike(e, t, 'Strike', { extraDamage: 3 * t.frightened });
      break;
    case 'Momentous Charge': {
      const spot = runTo(e, a, t, e.speedOf(a));
      if (!spot || !travel(e, a, spot[0])) break;
      const r = strike(e, t, 'Strike');
      if (!landed(r) || t.hp <= 0) break;
      pushAway(e, a.at, t, 2);
      if (r.degree === CriticalSuccess) afflict(e, t, 'stunned', 1, 'minute', { name });
      break;
    }
    case 'Tiger Slash': {
      const r = strike(e, t, 'Strike', { extraDice: 2 });
      if (!landed(r) || t.hp <= 0) break;
      if (r.degree === CriticalSuccess && r.dealt > 0) ignite(e, t, { kind: 'Bleed', dice: 1, sides: 4, flat: Math.max(0, a.str) });
      if (manoeuvrable(a, t)) pushAway(e, a.at, t, 1);
      break;
    }
    case 'Wolf Drag': {
      const jaw = a.weapon!;
      if (!landed(strike(e, t, 'Strike', { profile: { ...mainProfile(a), weapon: { ...jaw, fatal: 12 } } })) || t.hp <= 0 || t.prone) break;
      t.prone = true;
      e.history.push(`${t.name} · Prone`);
      break;
    }
    case 'Blazing Streak': streak(e, a, t); break;
    case 'Cobra Envenom':
      e.monk.envenomed = true;
      if (landed(strike(e, t, 'Strike'))) ignite(e, t, { kind: 'Poison', dice: a.dice, sides: 4, flat: 0 });
      break;
    case 'Peafowl Strut': {
      const spot = strutTo(e, a, t)!;
      if (spot !== a.at) { e.history.push(`${a.name} · Step ${a.at.feet(spot)} ft`); a.at = spot; }
      strike(e, t, 'Strike');
      break;
    }
  }
  return true;
}

function roar(e: Encounter, a: Combatant): void {
  e.monk.nextRoar = e.round + e.roll(4);
  afflict(e, a, 'roaring', 1, 'end', { name: 'Dragon Roar' });
  const dc = 10 + skillMod(e, a, 'Intimidation');
  for (const foe of startled(e, a)) {
    e.immune.add(`Dragon Roar ${foe.id}`);
    const save = e.check(e.roll(20), foe.save('will'), dc, foe, 'will', true);
    if (save >= Success) continue;
    frighten(e, foe, save === CriticalFailure ? 2 : 1);
    afflict(e, foe, 'roaring', 1, 'minute', { name: 'Dragon Roar' });
  }
}

/** Whirling Throw: fling a held creature straight away. */
function hurl(e: Encounter, a: Combatant, t: Combatant): void {
  const degree = skillCheck(e, a, 'Athletics', 10 + t.save('fort'), { t, stat: 'fort', mod: skillMod(e, a, 'Athletics', true) + attackPenalty(e.attacks), bonus: -2 * sizeOf(t.monster?.speciesName ?? '') });
  e.attacks++;
  if (degree === CriticalFailure) for (const kind of ['grabbed', 'restrained'] as const) cure(t, kind, a);
  if (degree < Success) return;
  const start = t.at, far = 10 + 5 * Math.max(0, a.str), dx = Math.sign(start.x - a.at.x), dy = Math.sign(start.y - a.at.y);
  // Every second diagonal square counts double.
  let steps = 0;
  while (5 * (steps + 1 + (dx !== 0 && dy !== 0 ? Math.trunc((steps + 1) / 2) : 0)) <= far) steps++;
  // A throw flies straight, so it does not use pushAway, which may veer off to a side.
  for (; steps > 0; steps--) {
    const taken = new Set(e.order.filter(u => u !== t && (!u.hostile || u.hp > 0)).map(u => u.at));
    const next = [...e.board.moves(t.at, 10, false, taken, new Set(), true).keys()].find(p => p.x === t.at.x + dx && p.y === t.at.y + dy);
    if (!next) break;
    t.at = next;
  }
  const flown = t.at.feet(start);
  if (flown > 0) e.history.push(`${t.name} · Pushed ${flown} ft`);
  const crashed = flown >= 10 && flown < far && [...e.board.walls, ...e.board.raised].some(w => w.x === t.at.x + dx && w.y === t.at.y + dy);
  if (degree === CriticalSuccess && !t.prone) { t.prone = true; e.history.push(`${t.name} · Prone`); }
  const dice = Math.trunc((crashed ? far : flown) / 10);
  damage(e, t, Math.max(0, a.str) + (dice > 0 ? e.roll(6, dice) : 0), true, false);
}

/** Blazing Streak: run past up to four foes, burning each in turn. */
function streak(e: Encounter, a: Combatant, first: Combatant): void {
  const struck = new Set<number>();
  let left = e.speedOf(a) * 2, t: Combatant | undefined = first;
  while (t && struck.size < 4) {
    const way = runTo(e, a, t, left);
    if (!way || !travel(e, a, way[0])) return;
    left -= way[1];
    if (struck.size > 0) e.history.push(`${a.name} · Blazing Streak → ${t.name}`);
    struck.add(t.id);
    strike(e, t, 'Strike', { profile: { ...mainProfile(a), damageType: 'Fire' } });
    if (a.hp <= 0) return;
    t = foesOf(e).filter(u => !struck.has(u.id)).map(u => ({ u, way: runTo(e, a, u, left) })).filter(x => x.way).sort((x, y) => x.way![1] - y.way![1])[0]?.u;
  }
}

// --- Reactions ----------------------------------------------------------------------------------

const PHYSICAL = /^(physical|bludgeoning|piercing|slashing)$/i;

/** Reactions that raise the Monk's guard against one attack. */
function defend(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number {
  if (t.name !== 'Monk' || !a.hostile) return 0;
  const stance = t.stance?.name, steady = blow.moving && t.has('Guarded Movement') ? 4 : blow.ranged && stance === 'Wild Winds Stance' ? 2 : 0;
  if (!blow.weapon || !t.reaction) return steady;
  const now = Math.max(steady, t.shield, t.level('acCircumstance')), verb = blow.ranged ? 'shoots at' : 'attacks';
  const uses = (name: string, bonus: number, text: string, matters = true): boolean => {
    if (!t.has(name) || !reacts(e, t, name, `${a.name} ${verb} you. +${bonus} AC${text}`, matters && bonus > now)) return false;
    t.reaction = false;
    e.monk.guard = name;
    e.history.push(`${t.name} · ${name}`);
    return true;
  };
  const type = blow.profile?.damageType ?? '';
  if (blow.ranged && !blow.offGuard && t.handFree && PHYSICAL.test(type) && blow.profile?.name !== 'Rock' && uses('Deflect Projectile', 4, '.')) return 4;
  if (stance === 'Crane Stance' && uses('Crane Flutter', 3, ', and Strike back if it misses within reach.')) return 3;
  if (stance === 'Twisting Petal Stance' && !blow.ranged && t.at.inReach(a.at, t.reach) && uses('Scattering in Spring', 2, ', and turn a miss into a Shove or a Feint.')) return 2;
  const lost = t.stance?.ac ?? 0;
  if (stance && t.has('Prevailing Position') && uses('Prevailing Position', 4 - lost, ', but you leave your stance.', t.hp * 2 <= t.maxHp)) { leave(e, t); return 4 - lost; }
  return steady;
}

/** What follows once an attack on the Monk is over. */
function answer(e: Encounter, a: Combatant, m: Combatant, blow: Blow, degree: Degree): void {
  const { guard } = e.monk, stance = m.stance?.name;
  e.monk.guard = '';
  if (m.hp <= 0 || a.hp <= 0) return;
  const before = e.attacks;
  if (degree < Success) switch (guard) {
    case 'Deflect Projectile': {
      const thrown = blow.profile!;
      if (m.has('Return Fire') && stance === 'Monastic Archer Stance' && /bow/i.test(thrown.name)) {
        e.history.push(`${m.name} · Return Fire → ${a.name}`);
        strike(e, a, 'Strike', { by: m });
      } else if (m.has('Projectile Snatching')) {
        e.history.push(`${m.name} · Projectile Snatching → ${a.name}`);
        strike(e, a, 'Strike', { by: m, profile: caught(m, thrown) });
      }
      break;
    }
    case 'Crane Flutter':
      if (!m.at.inReach(a.at, m.reach)) break;
      e.history.push(`${m.name} · Crane Flutter → ${a.name}`);
      strike(e, a, 'Strike', { by: m, bonus: -2 });
      break;
    case 'Scattering in Spring': scatter(e, m, a); break;
  } else if (!blow.ranged) {
    if (stance === 'Stumbling Stance') afflict(e, a, 'offGuardTo', 1, 'end', { source: m, name: NEXT_ATTACK });
    if (stance === 'Stoked Flame Stance' && m.has('Inner Fire') && NATURAL.test(blow.profile?.name ?? '') && !e.monk.scorched.has(a.id)) {
      e.monk.scorched.add(a.id);
      e.history.push(`${m.name} · Inner Fire`);
      damage(e, a, adjust(e, a, 'Fire', Math.max(1, m.wis)), false, false);
    }
    if (stance === 'Reflective Ripple Stance' && a.hp > 0 && PHYSICAL.test(blow.profile?.damageType ?? '')) spin(e, m, a);
  }
  e.attacks = before;
  if (a.hp <= 0 && a === e.active) e.actions = 0;
}

/** A deflected projectile thrown back, with the thrower's own training. */
function caught(m: Combatant, shot: EnemyAttack): EnemyAttack {
  const fist = profileFor(m, WEAPONS.Fist), swing = Math.max(m.str, m.dex);
  return { ...shot, attackBonus: fist.attackBonus - swing + m.dex, bonus: fist.bonus, reach: 0, isAgile: false, effect: null, weapon: undefined };
}

/** Scattering in Spring: a Shove or a Feint against the foe that missed, where a success is a critical success. */
function scatter(e: Encounter, m: Combatant, foe: Combatant): void {
  const improved = (degree: Degree) => (degree === Success ? CriticalSuccess : degree);
  if (maneuverTargets(e, m, 'Shove').includes(foe)) {
    e.history.push(`${m.name} · Shove → ${foe.name}`);
    shoved(e, m, foe, improved(athletics(e, m, foe, 'Shove', 0)));
    return;
  }
  e.history.push(`${m.name} · Feint → ${foe.name}`);
  if (improved(skillCheck(e, m, 'Deception', perceptionDc(foe), { t: foe, bonus: 1 })) < Success) return;
  afflict(e, foe, 'offGuardMelee', 1, 'end', { source: m, name: 'Feint' });
  e.history.push(`${foe.name} · Off-guard to ${m.name}`);
}

/** Rippling Spin: Step around the attacker, then Trip or Disarm it. */
function spin(e: Encounter, m: Combatant, foe: Combatant): void {
  if (!m.has('Rippling Spin') || !m.reaction || e.flourished || m.held || m.prone) return;
  const full = taken(e, m), reach = foe.reach;
  const spot = e.board.cells().filter(c => c.feet(m.at) === 5 && !full.has(c) && c.inReach(foe.at, Math.min(reach, m.reach)) && !e.board.rough.has(c) && !e.board.mire.has(c) && e.board.lineOfEffect(m.at, c))
    .sort((p, q) => Number(flanking(e, m, q, foe)) - Number(flanking(e, m, p, foe)) || crowd(e, p) - crowd(e, q))[0];
  if (!spot) return;
  const kind = (['Trip', 'Disarm'] as const).find(k => from(m, spot, () => maneuverTargets(e, m, k).includes(foe)));
  if (!kind || !reacts(e, m, 'Rippling Spin', `${foe.name} hit you. Step around it and ${kind} it.`)) return;
  m.reaction = false;
  e.flourished = true;
  e.history.push(`${m.name} · Rippling Spin → ${foe.name}`);
  m.at = spot;
  e.history.push(`${m.name} · Step 5 ft`);
  if (kind === 'Trip') tripped(e, m, foe, athletics(e, m, foe, 'Trip', 0)); else resolveManeuver(e, m, foe, 'Disarm', false, 0);
}

/** Stand Still and Tangled Forest Stance, against a foe about to move. Returns true when it stays where it is. */
function beforeEnemy(e: Encounter, foe: Combatant, cause: string): boolean {
  const m = findMonk(e);
  if (!m || cause !== 'move') return false;
  const w = m.reaction && m.has('Stand Still') ? pick(e, m, foe, { melee: true, attacks: 0 }) : null;
  if (w && reacts(e, m, 'Stand Still', `${foe.name} is about to move within reach. Strike it, and a critical hit stops it.`)) {
    m.reaction = false;
    e.history.push(`${m.name} · Stand Still → ${foe.name}`);
    const { degree } = hit(e, m, foe, { by: m }, w);
    if (foe.hp <= 0) { e.actions = 0; return true; }
    if (degree === CriticalSuccess) { e.history.push(`${foe.name} · Stopped`); return true; }
  }
  if (m.stance?.name !== 'Tangled Forest Stance' || foe.prone || !m.at.inReach(foe.at, m.reach)) return false;
  e.history.push(`${m.name} · Tangled Forest → ${foe.name}`);
  const strength = (foe.monster?.athletics ?? -99) - Math.max(foe.shaken, foe.level('enfeebled')), reflex = foe.save('reflex'), die = e.roll(20);
  const degree = strength > reflex ? e.check(die, strength, classDc(m)) : e.check(die, reflex, classDc(m), foe, 'reflex', true);
  if (degree >= Success) return false;
  e.history.push(`${foe.name} · Held back`);
  return true;
}

/** What a hit with the Monk's own attacks adds. */
function riders(e: Encounter, a: Combatant, t: Combatant, blow: Blow, degree: Degree, dealt: number): void {
  if (blow.own) e.monk.rammed = e.commands.length;
  if (degree < Success) return;
  const w = armOf(a, blow), crit = degree === CriticalSuccess;
  if (t.frightened > 0) cure(a, 'roaring');
  if (blow.own && a.stance?.name === 'Peafowl Stance' && !e.monk.strutted) { e.monk.strutted = true; e.freeStep = true; }
  if (dealt <= 0 || t.hp <= 0) return;
  if (w?.name === 'Tiger Claw' && crit) ignite(e, t, { kind: 'Bleed', dice: 1, sides: 4, flat: 0 });
  if (w?.name === 'Cobra Fang') ignite(e, t, { kind: 'Poison', dice: 0, sides: 0, flat: 1 });
  if (w && crit && burns(e, t, w)) ignite(e, t, { kind: 'Fire', dice: 1, sides: 6, flat: 0 });
}

/** Flashing sparks can set a foe alight in place of the usual critical specialization, which is better until it burns. */
const burns = (e: Encounter, t: Combatant, w: Weapon): boolean => w.name === 'Flashing Spark' && e.level >= 5 && !suffers(t, 'Fire') && resolveDefense(t.monster?.speciesName ?? '', 'Fire', 4) > 0;

function extraDamage(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number {
  if (a.name !== 'Monk' || a.hostile || !blow.weapon) return 0;
  const w = armOf(a, blow), roaring = a.level('roaring') > 0 && t.frightened > 0 ? 4 : 0;
  const rush = w?.name === 'Ramming Horn' && blow.own && e.monk.rammed !== e.commands.length && strode(e, a) ? blow.profile?.dice ?? a.dice : 0;
  return Math.max(roaring, rush) + (w?.backstabber && blow.offGuard ? (weaponPotency(e.level) >= 3 ? 2 : 1) : 0);
}

const MANEUVER_BONUS: Record<string, Partial<Record<Maneuver | 'Feint', number>>> = {
  'Reflective Ripple Stance': { Disarm: 1, Trip: 1 }, 'Twisting Petal Stance': { Shove: 1, Feint: 1 }, 'Stumbling Stance': { Feint: 1 }, 'Clinging Shadows Stance': { Grapple: 2 },
};

/** Fortitude in Cobra Stance, and Prevailing Position against a blast. */
function saveGuard(e: Encounter, unit: Combatant, which: 'fort' | 'reflex'): number {
  if (unit.name !== 'Monk' || !unit.stance) return 0;
  if (which === 'fort') return unit.stance.name !== 'Cobra Stance' ? 0 : unit.has('Cobra Envenom') ? 2 : 1;
  if (!unit.has('Prevailing Position') || !unit.reaction || !reacts(e, unit, 'Prevailing Position', '+4 to a Reflex save against damage, but you leave your stance.', unit.hp * 2 <= unit.maxHp)) return 0;
  unit.reaction = false;
  e.history.push(`${unit.name} · Prevailing Position`);
  leave(e, unit);
  return 4;
}

export const monk: ClassRules = {
  setup(e) {
    const unit = e.order.find(u => u.name === 'Monk');
    if (unit) e.monk.focus = e.monk.maxFocus = Math.min(3, TAUGHT.filter(([feat]) => unit.has(feat)).length);
  },
  options, act, defend, beforeEnemy, saveGuard,
  focus: (e, unit) => (unit.name === 'Monk' && e.monk.maxFocus > 0 ? e.monk : null),
  spells(e, unit) {
    if (unit.name !== 'Monk') return [];
    const known = TAUGHT.filter(([feat]) => unit.has(feat)).flatMap(([, ...names]) => names);
    return MONK_SPELLS.filter(s => known.includes(s.name)).map(spec => ({ spec, rank: e.rank, focus: true }));
  },
  turnStart(e, unit) {
    const m = findMonk(e);
    e.monk.scorched.clear();
    if (unit.name === 'Monk') e.monk.settled = e.monk.strutted = e.monk.flowed = false;
    // The roar still rings in the ears of a foe beside the Monk.
    else if (m && unit.hostile && unit.level('roaring') > 0 && m.stance?.name === 'Dragon Stance' && unit.at.feet(m.at) <= 5) afflict(e, unit, 'dread', 1, 'turn', { source: m, name: 'Dragon Roar' });
  },
  speed(e, unit) {
    if (unit.name !== 'Monk') return 0;
    // Incredible Movement is a status bonus, so only what it adds to another one counts.
    const movement = incredibleMovement(e.level, unit.suit.name) + (unit.stance?.name === 'Stoked Flame Stance' ? 5 : 0);
    return Math.max(0, movement - Math.max(unit.heroic ? 5 : 0, unit.level('speedBonus'))) - (unit.stance?.name === 'Mountain Stance' ? 5 : 0);
  },
  surefooted: (e, unit) => unit.name === 'Monk' && unit.has('Water Step') && (spot => e.board.water.has(spot)),
  maneuver: (_e, a, kind) => MANEUVER_BONUS[a.stance?.name ?? '']?.[kind] ?? 0,
  braced: (_e, unit) => (unit.stance?.name === 'Mountain Stance' || unit.stance?.name === 'Reflective Ripple Stance' ? 2 : 0),
  damage: extraDamage,
  specializes: (e, a, t, w) => a.name === 'Monk' && e.level >= 5 && (w.unarmed || (w.monk && a.has('Monastic Weaponry'))) && !burns(e, t, w),
  attacked(e, a, t, blow, degree, dealt) {
    if (!blow.weapon) return;
    if (a.name === 'Monk' && !a.hostile) riders(e, a, t, blow, degree, dealt);
    else if (t.name === 'Monk' && a.hostile) answer(e, a, t, blow, degree);
  },
  harmed(e, target) { if (target.name === 'Monk' && target.hp <= 0) leave(e, target); },
};
