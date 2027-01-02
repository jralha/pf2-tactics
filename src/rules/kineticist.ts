import { petrified } from './afflictions';
import { attackPenalty, basicSave, Degree, signed } from './checks';
import { adjust, attackDie, coverBonus, damage, isOffGuard, provoke, seesTarget, spendAim, targetAt } from './combat';
import type { Combatant } from './combatant';
import { type DamageKind, resolveDefense } from './defenses';
import { ignoresRough } from './druid';
import { afflict, type Condition, cure, grantTempHp, ignite, layZone, mend, refreshGround, runHazards, type Zone } from './effects';
import type { Encounter } from './encounter';
import { channeled, ELEMENTS, joined, type Junction, type KineticElement } from './gates';
import { sq, type Square } from './grid';
import { between, IMPULSES, topple } from './impulses';
import { reacts } from './reactions';
import { settleSave } from './saves';
import { JUNCTION_SKILLS } from './skills';
import { readied } from './readied';
import { reveal } from './stealth';
import type { SpellSpec } from './spec';
import { areaSquares, performSpell, pushAway, resolveSpellTargets, spellAims } from './spells';
import { ActionLost, type EnemyAttack, type Option } from './types';

const AURA_FEET = 10, SHAPED_FEET = 20, ATTENUATOR_LEVEL = 3;
const CRAWL = 'Crawling Fire: ', CHANNEL = 'Channel: ', INFUSE = 'Weapon Infusion: ', TWO = ' (2 actions)';

/** Free movement that the last impulse granted, before the next action. */
export interface Follow {
  /** Heroes who may still move with Four Winds, and how many can. */
  winds: number[]; left: number;
  /** The air impulse junction: a half-Speed Stride or a Step. */
  gust: boolean;
  /** Creatures the water impulse junction can move. */
  water: number[];
  fling: { id: number; feet: number } | null;
}
export const rebuff = (): Follow => ({ winds: [], left: 0, gust: false, water: [], fling: null });

/** One section of a conjured wall. */
interface Section { name: string; squares: Square[]; hp: number; collapse: number; hardness: number; /** Dice of cold damage in what is left of a wall of ice. */ cold: number }

export class KineticistState {
  /** The kinetic gate is open. */
  aura = false;
  radius = AURA_FEET;
  stance = '';
  /** Used a stance action this round. */
  stanced = false;
  overflowed = false;
  junctionUsed = false;
  /** The infusion for the next impulse, and the one shaping the current action. */
  infusion = '';
  using = '';
  follow = rebuff();
  /** Conjured armor. */
  armor = '';
  /** Hits left before Spike Skin ends. */
  spikes = 0;
  /** Hit Points of the Timber Sentinel tree. */
  tree = 0;
  walls: Section[] = [];
  /** Actions spent loading the ballista: two are enough. */
  loaded = 0;
  /** Bonus damage from Consume Power. */
  power = 0;
  /** Creatures whose element fills the aura, and those Calcifying Sand has affected. */
  readonly extracted = new Set<number>();
  readonly calcified = new Set<number>();
  /** Creatures the steam armor has burned this round, and those the pollen has. */
  readonly steamed = new Set<number>();
  readonly pollened = new Set<number>();
  /** Creatures that started their turn among the thorns. */
  readonly snared = new Set<number>();
  /** Temporary Hit Points that end at the start of a hero's next turn. */
  readonly sap = new Map<number, number>();
  /** Elemental Blasts this turn, for weapon traits. */
  blasts: { id: number; hit: boolean }[] = [];
  /** Free actions for the start of the turn. */
  opening: string[] = [];
  transformed = false;
  formTurns = 0;
  /** Elements of the impulse being resolved. */
  elements: readonly string[] | null = null;
  /** The Kineticist's true square while an impulse starts from somewhere else. */
  home: Square | null = null;
  /** The last kind of damage worked out for the Kineticist. */
  kind: DamageKind | null = null;
  /** The enemy Strike dealing damage now. */
  blow: { by: number; profile: EnemyAttack | null } | null = null;
}

// --- Who and where ------------------------------------------------------------------------------

const find = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Kineticist');
const featsOf = (a: Combatant): string[] => a.build?.selectedFeats.map(f => f.name) ?? [];
export const elementsOf = (a: Combatant): KineticElement[] => channeled(a.subclass, featsOf(a));
const has = (a: Combatant, element: KineticElement, junction: Junction): boolean => joined(a.subclass, featsOf(a), element, junction);
/** The feat that grants an impulse. Some have a name for each way to use them. */
export const impulseFeat = (name: string): string => name.replace(/ \(.*$/, '').replaceAll('’', "'");
const knows = (a: Combatant, feat: string): boolean => a.has(feat) || a.has(`Elemental Overlap (${feat})`);
const half = (e: Encounter): number => Math.max(1, Math.trunc(e.level / 2));
const attenuator = (e: Encounter): number => (e.level >= ATTENUATOR_LEVEL ? 1 : 0);

const centre = (e: Encounter, a: Combatant): Square => e.kineticist.home ?? a.at;
/** The Kineticist whose aura covers a square, or undefined. */
function auraOver(e: Encounter, at: Square): Combatant | undefined {
  const a = e.kineticist.aura ? find(e) : undefined;
  return a && at !== centre(e, a) && at.feet(centre(e, a)) <= e.kineticist.radius ? a : undefined;
}
/** The squares of the active aura, for the board highlight. */
export const auraSquares = (e: Encounter): Square[] => (e.kineticist.aura ? e.board.cells().filter(c => auraOver(e, c)) : []);
/** Whether Safe Elements keeps the aura from harming an ally. */
const spared = (a: Combatant, unit: Combatant): boolean => unit === a || (!unit.hostile && a.has('Safe Elements'));
/** Whether the current stance harms a creature in a square. */
const suffers = (e: Encounter, unit: Combatant, stance: string, at = unit.at): Combatant | undefined => {
  if (!e.kineticist.stance.startsWith(stance)) return undefined;
  const a = auraOver(e, at);
  return a && !spared(a, unit) ? a : undefined;
};

/** Creatures with an element's trait. */
const ELEMENTAL: Record<string, KineticElement> = {
  Gargoyle: 'Earth', 'Hill Giant': 'Earth', 'Stone Giant': 'Earth', Salamander: 'Fire', 'Fire Giant': 'Fire', 'Young Cinder Dragon': 'Fire', 'Cloud Giant': 'Air',
};
const elementIn = (unit: Combatant | undefined): KineticElement | undefined => ELEMENTAL[unit?.monster?.speciesName ?? ''];
const ARMORED = new Set(['Orc Veteran', 'Frost Giant', 'Fire Giant']);
/** Wears metal armor. */
export const inMetal = (unit: Combatant): boolean => (unit.monster ? ARMORED.has(unit.monster.speciesName) : /Chain|Scale|Breastplate|Splint|Plate/.test(unit.suit.name));
const METAL_WEAPONS = new Set(['Dogslicer', 'Horsechopper', 'Orc Necksplitter', 'Shortsword', 'Greataxe', 'Greatsword', '+1 Ranseur', 'Ranseur', 'Ogre Hook']);
const REACH_WEAPONS = new Set(['Horsechopper', '+1 Ranseur', 'Ranseur']);
/** An unarmed attack, or a melee weapon without the reach trait. */
const isClose = (profile: EnemyAttack | null): boolean => profile !== null && profile.rangeIncrement === 0 && !REACH_WEAPONS.has(profile.name);

/** Open squares with nobody in them. */
export function freeSquares(e: Encounter): Square[] {
  const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
  return e.board.cells().filter(c => !taken.has(c));
}
/** The squares entered on a straight walk. The battle doesn't keep the exact route. */
function path(from: Square, to: Square): Square[] {
  const dx = to.x - from.x, dy = to.y - from.y, steps = Math.max(Math.abs(dx), Math.abs(dy));
  return Array.from({ length: steps }, (_, i) => sq(Math.round(from.x + dx * (i + 1) / steps), Math.round(from.y + dy * (i + 1) / steps)));
}
/** Where a unit can move to, within a distance. */
function reachOf(e: Encounter, u: Combatant, feet: number): Square[] {
  if (u.held || u.prone || u.hp <= 0) return [];
  const allies = new Set(e.order.filter(o => o !== u && (o.hostile === u.hostile ? o.hp > 0 : !o.hostile && o.hp <= 0)).map(o => o.at));
  for (const o of e.order) if (o !== u && !o.hostile && o.hp <= 0) allies.add(o.at);
  const foes = new Set(e.order.filter(o => o.hostile !== u.hostile && o.hp > 0).map(o => o.at));
  return [...e.board.moves(u.at, feet, false, allies, foes, ignoresRough(u, e)).keys()];
}

/** Whether Stepping Stones cover some of the board. */
export function onStones(e: Encounter): false | ((at: Square) => boolean) {
  const stones = e.zones.find(z => z.name === 'Stepping Stones');
  return stones ? at => stones.squares.includes(at) : false;
}
export const paved = (e: Encounter, at: Square): boolean => { const stones = onStones(e); return stones && stones(at); };

// --- Conjured things ----------------------------------------------------------------------------

/** Where a conjured object stands. */
export const objectAt = (e: Encounter, a: Combatant, name: string): Square | undefined => e.zones.find(z => z.name === name && z.owner === a.id)?.squares[0];

/** An open square beside a foe for an object to appear in, across from an ally if possible. */
export function besideFoe(e: Encounter, a: Combatant, foe: Combatant, feet: number, at = foe.at): Square | undefined {
  const across = (c: Square) => e.order.filter(u => !u.hostile && u.hp > 0 && u.at.feet(at) <= 5 && opposite(u.at, at, c)).length;
  return freeSquares(e).filter(c => c !== at && c.feet(at) <= 5 && c.feet(a.at) <= feet && e.board.lineOfEffect(a.at, c))
    .sort((p, q) => across(q) - across(p) || p.feet(a.at) - q.feet(a.at) || p.y - q.y || p.x - q.x)[0];
}
const opposite = (a: Square, middle: Square, b: Square): boolean => Math.sign(b.x - middle.x) === Math.sign(middle.x - a.x) && Math.sign(b.y - middle.y) === Math.sign(middle.y - a.y);

/** Act from another square for a moment. */
export function inTurn<T>(unit: Combatant, at: Square, run: () => T, e?: Encounter): T {
  const before = unit.at, k = e?.kineticist, home = k?.home ?? null;
  if (k) k.home = home ?? before;
  unit.at = at;
  try { return run(); } finally { unit.at = before; if (k) k.home = home; }
}

/** A wall in sections. It blocks movement and sight until broken. */
export function raiseWall(e: Encounter, a: Combatant, name: string, squares: Square[], perSection: number, hp: number, collapse: number, { hardness = HARDNESS, cold = 0 } = {}): void {
  const k = e.kineticist;
  dropWall(e, name);
  if (squares.length === 0) return;
  // Sections run along the wall, which is listed from its middle outwards.
  const row = [...squares].sort((p, q) => p.x - q.x || p.y - q.y);
  for (let i = 0; i < row.length; i += perSection) k.walls.push({ name, squares: row.slice(i, i + perSection), hp, collapse, hardness, cold });
  for (const at of squares) e.board.raised.add(at);
  layZone(e, { name, squares: [...squares], owner: a.id, turns: Infinity });
}
export function dropWall(e: Encounter, name: string): void {
  const k = e.kineticist;
  for (const section of k.walls) if (section.name === name) for (const at of section.squares) e.board.raised.delete(at);
  k.walls = k.walls.filter(s => s.name !== name);
}

/** An enemy with no way closer hacks at a conjured wall. Returns true when it did. */
export function kineticistBesiege(e: Encounter, a: Combatant): boolean {
  const k = e.kineticist;
  if (!a.monster || k.walls.length === 0) return false;
  const swings = a.monster.attacks.filter(s => s.rangeIncrement === 0 && s.actionCost <= e.actions && s.dice * s.sides + s.bonus > Math.min(...k.walls.map(w => w.hardness))).sort((s, t) => t.dice * (t.sides + 1) + 2 * t.bonus - s.dice * (s.sides + 1) - 2 * s.bonus);
  for (const swing of swings) {
    const section = k.walls.find(s => swing.dice * swing.sides + swing.bonus > s.hardness && s.squares.some(at => a.at.inReach(at, swing.reach)));
    if (!section) continue;
    e.actions -= swing.actionCost;
    e.history.push(`${a.name} · ${swing.name} → ${section.name}`);
    const degree = e.check(e.roll(20), a.toHit + swing.attackBonus - a.attack + attackPenalty(e.attacks, swing.isAgile), 10);
    e.attacks++;
    if (degree < Degree.Success) return true;
    const dealt = Math.max(0, e.roll(swing.sides, swing.dice) + swing.bonus - section.hardness);
    section.hp -= dealt;
    e.history.push(`${section.name} takes ${dealt} damage`);
    if (section.hp <= 0) breakSection(e, section);
    return true;
  }
  return false;
}
const HARDNESS = 10;

/** A broken section of stone or ice leaves difficult terrain, and ice also freezes whoever crosses it. */
function crumble(e: Encounter, section: Section, zone: Zone | undefined): void {
  const k = e.kineticist, name = section.cold > 0 ? 'Shattered Ice' : 'Rubble of Stone';
  e.history.push(`${section.name} breaks`);
  k.walls = k.walls.filter(s => s !== section);
  for (const at of section.squares) e.board.raised.delete(at);
  if (!zone) return;
  zone.squares = zone.squares.filter(at => !section.squares.includes(at));
  const before = e.zones.find(z => z.name === name)?.squares ?? [];
  layZone(e, { name, squares: [...before, ...section.squares], owner: zone.owner, turns: Infinity, rough: 5, rank: section.cold, when: 'enter', crossing: true,
    hazard: section.cold > 0 ? (battle, unit, z) => {
      battle.history.push(`${z.name} · ${unit.name}`);
      damage(battle, unit, adjust(battle, unit, 'Cold', battle.roll(6, z.rank)), false, false);
    } : null });
}

function breakSection(e: Encounter, section: Section): void {
  const k = e.kineticist, a = find(e)!, zone = e.zones.find(z => z.name === section.name);
  if (/^Wall of/.test(section.name)) { crumble(e, section, zone); return; }
  if (section.collapse > 0) {
    const all = k.walls.filter(s => s.name === section.name).flatMap(s => s.squares);
    dropWall(e, section.name);
    e.zones = e.zones.filter(z => z !== zone);
    e.sustained = e.sustained.filter(s => s.name !== section.name);
    e.history.push(`${section.name} collapses`);
    const amount = e.roll(8, section.collapse);
    for (const unit of e.order.filter(u => u.hp > 0 && all.some(at => at.feet(u.at) <= 5))) harm(e, a, ['metal'], unit, 'Physical', amount, 'reflex');
    return;
  }
  e.history.push(`${section.name} breaks`);
  k.walls = k.walls.filter(s => s !== section);
  for (const at of section.squares) e.board.raised.delete(at);
  if (zone) zone.squares = zone.squares.filter(at => !section.squares.includes(at));
  const stakes = section.name === 'Jagged Berms' ? e.zones.find(z => z.name === 'Stakes') : undefined;
  if (!stakes) return;
  // A broken mound leaves rubble and takes its stakes with it.
  stakes.squares = stakes.squares.filter(at => zone?.squares.some(m => m.feet(at) <= 5));
  const rubble = e.zones.find(z => z.name === 'Rubble')?.squares ?? [];
  layZone(e, { name: 'Rubble', squares: [...rubble, ...section.squares], owner: a.id, turns: Infinity, rough: 5 });
}

/** Put on conjured armor, with its shield. */
export function wear(e: Encounter, a: Combatant, name: string, up: number): void {
  const k = e.kineticist, more = { source: a, name };
  shed(a, k);
  k.armor = name;
  const [bonus, cap] = name === 'Armor in Earth' ? [e.level >= 3 ? 5 : 4, 1] : [3, 2];
  afflict(e, a, 'armor', bonus + Math.min(a.dex, cap) - a.suit.ac, 'battle', more);
  if (name === 'Armor in Earth') return;
  const [hardness, hp] = name === 'Metal Carapace' ? [5, 20] : [3, 12];
  a.hardness = hardness + up;
  a.shieldMax = a.shieldHp = hp + 4 * up;
  a.blocks = true;
}
function shed(a: Combatant, k: KineticistState): void {
  cure(a, 'armor');
  k.armor = '';
  a.shieldMax = a.shieldHp = a.shield = 0;
}

// --- Harm ---------------------------------------------------------------------------------------

function channeling<T>(e: Encounter, elements: readonly string[], run: () => T): T {
  const k = e.kineticist, before = k.elements;
  k.elements = elements;
  try { return run(); } finally { k.elements = before; }
}

/** Damage from an impulse without a roll to resist it. */
export function burn(e: Encounter, _a: Combatant, elements: readonly string[], unit: Combatant, kind: DamageKind, amount: number, crit = false): void {
  if (unit.hp > 0) channeling(e, elements, () => damage(e, unit, adjust(e, unit, kind, amount), false, crit));
}

/** A save against the Kineticist's class DC. */
export function resistImpulse(e: Encounter, a: Combatant, unit: Combatant, which: 'fort' | 'reflex' | 'will', easier = 0): Degree {
  const mod = unit.save(which) + Math.max(0, (unit.ability('Primal Saves')?.bonus ?? 0) - unit.level('saveStatus')) - (e.kineticist.extracted.has(unit.id) ? 1 : 0);
  return settleSave(e, unit, which, e.check(e.roll(20), mod, a.spellDc - easier, unit, which, true));
}

/** Damage from an impulse with a basic save. */
export function harm(e: Encounter, a: Combatant, elements: readonly string[], unit: Combatant, kind: DamageKind, amount: number, which: 'fort' | 'reflex'): Degree {
  const save = resistImpulse(e, a, unit, which), dealt = basicSave(amount, save);
  if (dealt > 0) burn(e, a, elements, unit, kind, dealt, save === Degree.CriticalFailure);
  return save;
}

/** A conjured figure's Grapple, with the impulse attack roll. */
export function grapple(e: Encounter, a: Combatant, foe: Combatant, name: string): void {
  e.history.push(`${name} · Grapple → ${foe.name}`);
  const degree = e.check(e.roll(20), a.spellDc - 10 + attenuator(e) + attackPenalty(e.attacks), 10 + foe.save('fort'), foe, 'fort');
  e.attacks++;
  if (degree >= Degree.Success) afflict(e, foe, 'grabbed', 1, 'end', { source: a, name, dc: a.spellDc });
  else cure(foe, 'grabbed', a, name);
}

/** Impulses ignore the defenses of a creature whose element fills the aura, and fire burns more in a fire aura. */
export function impulseDefense(e: Encounter, unit: Combatant, kind: DamageKind, amount: number): number | null {
  const k = e.kineticist, a = find(e);
  if (!k.elements || !unit.monster || !a) return null;
  const hot = kind === 'Fire' && k.elements.includes('fire') && has(a, 'Fire', 'Aura') && auraOver(e, unit.at) ? half(e) : 0, drained = k.extracted.has(unit.id);
  if (hot === 0 && !drained) return null;
  const big = 1e6, printed = resolveDefense(unit.monster.speciesName, kind, big);
  const immune = printed === 0, change = immune ? 0 : printed - big;
  if (immune && !drained) return 0;
  const resistance = immune ? unit.monster.level : drained ? 0 : Math.max(0, -change);
  return Math.max(0, amount + Math.max(hot, change) - resistance);
}

/** Bonus to a spell or impulse attack roll. */
export function impulseAttackBonus(e: Encounter, a: Combatant, spec: SpellSpec, t: Combatant): number {
  const rod = spec.kind === 'Electricity' ? t.level('rodded') : 0;
  if (!spec.traits.includes('impulse')) return rod;
  return rod + attenuator(e) - (a.prone ? 2 : 0) + (spec.name === 'Magnetic Pinions' && inMetal(t) ? 1 : 0) + (e.kineticist.extracted.has(t.id) ? 1 : 0);
}

/** Penalty to a save against a spell or impulse. Circumstance penalties don't add up. */
export function impulseSavePenalty(e: Encounter, spec: SpellSpec, t: Combatant): number {
  const rod = spec.kind === 'Electricity' ? t.level('rodded') : 0;
  if (!spec.traits.includes('impulse')) return rod;
  return Math.max(rod, e.kineticist.extracted.has(t.id) || (spec.name === 'Storm Spiral' && inMetal(t)) ? 1 : 0);
}

// --- The aura -----------------------------------------------------------------------------------

function openAura(e: Encounter, a: Combatant, radius: number): void {
  const k = e.kineticist;
  k.aura = true;
  k.radius = radius;
  k.stance = '';
  e.history.push(`${a.name} · Channel Elements`);
}
function closeAura(e: Encounter): void {
  const k = e.kineticist;
  if (!k.aura) return;
  k.aura = false;
  k.stance = '';
  k.extracted.clear();
  k.snared.clear();
  e.history.push('Kinetic aura ends');
}

/** Before the first turn: the gate is already open, and long-lasting impulses on the Kineticist are up. */
export function kineticistSetup(e: Encounter): void {
  const a = find(e);
  if (!a) return;
  const { aura, armor, buffs } = readied(a.name, a.build!.selectedFeats.map(f => f.name), e.builds[a.name]?.ready);
  if (aura) openAura(e, a, a.has('Aura Shaping') ? SHAPED_FEET : AURA_FEET);
  for (const name of [armor, ...buffs]) {
    const spec = IMPULSES.find(s => s.name === name);
    if (!spec) continue;
    e.history.push(`${a.name} · ${name}`);
    spec.effect!({ e, caster: a, spec, rank: e.level, up: Math.trunc((e.level - spec.baseRank) / spec.step), cost: spec.actions, at: a.at, targets: [a], dealt: 0 });
  }
}

/** Enter a stance that changes the aura. */
export function enterStance(e: Encounter, a: Combatant, name: string): void {
  const k = e.kineticist;
  k.stance = name;
  k.stanced = true;
  k.snared.clear();
  if (name === 'Drifting Pollen') for (const unit of e.order) if (unit.hp > 0) breathe(e, a, unit);
}

/** A save against Drifting Pollen, once a round and not while already affected. */
function breathe(e: Encounter, a: Combatant, unit: Combatant): void {
  const k = e.kineticist;
  if (unit.hp <= 0 || !suffers(e, unit, 'Drifting Pollen') || k.pollened.has(unit.id) || unit.effects.some(x => x.name === 'Drifting Pollen')) return;
  k.pollened.add(unit.id);
  e.history.push(`Drifting Pollen · ${unit.name}`);
  const save = resistImpulse(e, a, unit, 'fort');
  if (save > Degree.Failure) return;
  afflict(e, unit, 'sickened', save === Degree.CriticalFailure ? 2 : 1, 'minute', { source: a, name: 'Drifting Pollen' });
  afflict(e, unit, 'dazzled', 1, 'minute', { source: a, name: 'Drifting Pollen' });
}

/** Extra feet a creature pays to cross the aura, as a test for each step. */
export function kineticistDrag(e: Encounter, unit: Combatant): ((from: Square, to: Square) => boolean) | null {
  const k = e.kineticist, a = k.aura ? find(e) : undefined;
  if (!a || unit === a) return null;
  const field = k.stance.startsWith('Magnetic Field') && inMetal(unit) && !spared(a, unit) ? k.stance : '';
  const away = (unit.hostile && has(a, 'Earth', 'Aura')) || field.includes('Attract'), towards = field.includes('Repel');
  if (!away && !towards) return null;
  return (from, to) => to.feet(a.at) <= k.radius && (to.feet(a.at) > from.feet(a.at) ? away : to.feet(a.at) < from.feet(a.at) && towards);
}

/** Speed with conjured armor, thorns and flight. */
export function kineticistSpeed(e: Encounter, unit: Combatant, speed: number): number {
  const k = e.kineticist;
  if (k.snared.has(unit.id) && suffers(e, unit, 'Ravel of Thorns')) speed -= 10;
  if (unit.name !== 'Kineticist' || unit.form) return speed;
  // The new armor's weight replaces that of the armor under it.
  if (k.armor) speed += unit.suit.speed - Math.max(0, (k.armor === 'Armor in Earth' ? 10 : 5) - (unit.str >= (k.armor === 'Armor in Earth' ? 3 : 2) ? 5 : 0));
  return unit.effects.some(x => x.kind === 'flying' && x.name === 'Cyclonic Ascent') ? Math.max(30, speed) : speed;
}

/** Skill bonus from a skill junction while the aura is active. */
export function kineticistSkill(e: Encounter, a: Combatant, skill: string): number {
  if (a.name !== 'Kineticist' || !e.kineticist.aura) return 0;
  return ELEMENTS.filter(x => JUNCTION_SKILLS[x] === skill).some(x => has(a, x, 'Skill')) ? (e.level >= 10 ? 2 : 1) : 0;
}

/** What crossing ground does to a creature after it moves. `careful` movement is a Step or a Crawl. */
export function kineticistOnMove(e: Encounter, unit: Combatant, from: Square, careful: boolean): void {
  const k = e.kineticist, a = find(e);
  if (!a || unit.hp <= 0) return;
  const way = path(from, unit.at), seed = e.zones.find(z => z.name === 'Ambush Bladderwort');
  if (seed && way.includes(seed.squares[0])) spring(e, a, unit, seed.squares[0]);
  // The square a Stride or Crawl ends in is already settled.
  const settled = careful && !unit.prone ? null : unit.at;
  for (const z of [...e.zones])
    if (z.owner === a.id && z.when === 'enter' && z.hazard) for (const at of way) if (at !== settled && z.squares.includes(at) && !paved(e, at) && unit.hp > 0) z.hazard(e, unit, z, [at]);
  if (unit.hp > 0 && unit.level('muddy') > 0 && !careful) {
    e.history.push(`Mud · ${unit.name}`);
    if (resistImpulse(e, a, unit, 'reflex') <= Degree.Failure) topple(e, unit);
  }
  if (!k.aura || unit.hp <= 0) return;
  const crossed = way.filter(at => auraOver(e, at));
  if (k.stance === 'Kindle Inner Flames' && unit === e.active && !unit.hostile && (unit === a || auraOver(e, unit.at) || auraOver(e, from))) afflict(e, unit, 'kindled', 2, 'turn', { source: a, name: k.stance });
  if (unit === a || crossed.length === 0) return;
  if (k.stance.startsWith('Thermal Nimbus') && unit.hostile && !auraOver(e, from)) scorch(e, a, unit);
  if (unit.hp > 0 && suffers(e, unit, 'Ravel of Thorns', crossed[0])) {
    const watery = auraSquares(e).some(at => e.board.water.has(at)), squares = crossed.filter(at => !paved(e, at)).length;
    if (squares > 0) {
      e.history.push(`Ravel of Thorns · ${unit.name}`);
      burn(e, a, ['wood'], unit, 'Physical', squares * (2 + Math.trunc((e.level - 4) / 4)) * (watery ? 2 : 1));
    }
  }
  if (unit.hp > 0 && !careful && !unit.prone && unit.level('flying') === 0 && suffers(e, unit, 'Winter Sleet', crossed[0])) {
    e.history.push(`Winter Sleet · ${unit.name}`);
    if (resistImpulse(e, a, unit, 'reflex', 2) <= Degree.Failure) topple(e, unit);
  }
  if (!auraOver(e, from)) breathe(e, a, unit);
}

function scorch(e: Encounter, a: Combatant, unit: Combatant): void {
  e.history.push(`Thermal Nimbus · ${unit.name}`);
  burn(e, a, ['fire'], unit, e.kineticist.stance.includes('Cold') ? 'Cold' : 'Fire', half(e));
}

/** The bladderwort seals around whoever enters its square. */
function spring(e: Encounter, a: Combatant, unit: Combatant, at: Square): void {
  const name = 'Ambush Bladderwort';
  e.zones = e.zones.filter(z => z.name !== name);
  e.history.push(`${name} · ${unit.name}`);
  if (resistImpulse(e, a, unit, 'reflex') > Degree.Failure) return;
  if (unit.at !== at && freeSquares(e).includes(at)) unit.at = at;
  afflict(e, unit, 'immobilized', 1, 'battle', { source: a, name, dc: a.spellDc });
}

/** Keep an effect on a creature for as long as it should have it. */
function maintain(e: Encounter, a: Combatant, unit: Combatant, kind: Condition, value: number, name: string, wanted: boolean, label = ''): void {
  if (unit.effects.some(x => x.kind === kind && x.name === name) === wanted) return;
  cure(unit, kind, undefined, name);
  if (!wanted) return;
  unit.effects.push({ kind, value, name, source: a.id, owner: a.id, at: 'start', turns: Infinity, dc: 0 });
  if (label) e.history.push(`${unit.name} · ${label}`);
}

/** Bring everything that depends on where creatures stand up to date. */
function refresh(e: Encounter): void {
  const k = e.kineticist, a = find(e);
  if (!a) return;
  if (k.aura && (a.hp <= 0 || petrified(e, a))) closeAura(e);
  const seed = objectAt(e, a, 'Ambush Bladderwort'), sprung = seed && e.order.find(u => u.hp > 0 && u.at === seed);
  if (sprung) spring(e, a, sprung, sprung.at);
  for (const section of [...k.walls]) if (!e.zones.some(z => z.name === section.name)) dropWall(e, section.name);
  if (k.tree > 0 && !objectAt(e, a, 'Timber Sentinel')) k.tree = 0;
  if (a.shieldMax > 0 && a.shieldHp <= Math.trunc(a.shieldMax / 2)) {
    a.shieldMax = a.shieldHp = a.shield = 0;
    e.history.push(`${k.armor} · the shield breaks`);
  }
  const rain = e.zones.find(z => z.name === 'Rain of Rust'), tree = e.zones.find(z => z.name === 'Tree of Duality'), snatcher = objectAt(e, a, 'Sand Snatcher');
  const kindled = k.stance === 'Kindle Inner Flames', magnetic = k.aura && has(a, 'Metal', 'Aura');
  for (const unit of e.order) {
    const alive = unit.hp > 0, near = alive && auraOver(e, unit.at) !== undefined;
    maintain(e, a, unit, 'rusted', 1, 'Metal Aura', magnetic && near && unit.hostile && inMetal(unit));
    maintain(e, a, unit, 'reflexStatus', 1, 'Kindle Inner Flames', kindled && alive && !unit.hostile && (unit === a || near));
    maintain(e, a, unit, 'speedBonus', 10, 'Steam Knight', unit === a && k.stance === 'Steam Knight');
    maintain(e, a, unit, 'clumsy', 1, 'Rain of Rust', alive && inMetal(unit) && (rain?.squares.includes(unit.at) ?? false), 'Clumsy 1');
    maintain(e, a, unit, 'dazzled', 1, 'Tree of Duality', alive && unit.hostile && (tree?.squares.includes(unit.at) ?? false), 'Dazzled');
    if (tree && !unit.hostile && unit.hp < unit.maxHp && unit.dying < 4 && tree.squares.includes(unit.at) && !e.immune.has(`Tree of Duality ${unit.id}`)) {
      e.immune.add(`Tree of Duality ${unit.id}`);
      mend(e, unit, e.roll(4, tree.rank));
    }
    if (unit.from('grabbed', a) && (!snatcher || snatcher.feet(unit.at) > 5)) cure(unit, 'grabbed', a, 'Sand Snatcher');
  }
}

/** Settle the aura and conjured things after any action. */
export function kineticistAfterAction(e: Encounter, _name: string): void {
  const k = e.kineticist;
  k.using = '';
  k.elements = null;
  refresh(e);
}

/** What the aura does to a creature starting its turn, and what the Kineticist regains. */
export function kineticistTurnStart(e: Encounter, unit: Combatant): void {
  const k = e.kineticist, a = find(e);
  if (!a) return;
  refresh(e);
  const lent = k.sap.get(unit.id);
  if (lent !== undefined) {
    k.sap.delete(unit.id);
    if (unit.tempHp <= lent) unit.tempHp = 0;
  }
  if (unit === a) {
    k.stanced = k.overflowed = k.junctionUsed = false;
    k.infusion = '';
    k.follow = rebuff();
    k.blasts = [];
    k.steamed.clear();
    k.pollened.clear();
    k.opening = ['Emit Steam', 'Switch Polarity'];
    if (a.form && --k.formTurns <= 0) revert(e, a);
  }
  k.snared.delete(unit.id);
  if (unit.effects.some(x => x.name === 'Molten Wire')) {
    e.history.push(`Molten Wire · ${unit.name}`);
    harm(e, a, ['fire', 'metal'], unit, 'Fire', e.roll(4, 2 + Math.trunc((e.level - 6) / 4)), 'reflex');
  }
  if (!k.aura || unit.hp <= 0) return;
  const near = auraOver(e, unit.at) !== undefined, ally = !unit.hostile && near;
  if ((unit === a || ally) && has(a, 'Air', 'Aura')) afflict(e, unit, 'speedBonus', 10, 'turn', { source: a, name: 'Air Aura' });
  if (ally && has(a, 'Wood', 'Aura')) lend(e, unit, e.level >= 10 ? 2 : 1);
  if ((unit === a || ally) && k.stance === 'Kindle Inner Flames') e.freeStep = true;
  if (near && unit.hostile && k.stance.startsWith('Thermal Nimbus')) scorch(e, a, unit);
  if (suffers(e, unit, 'Ravel of Thorns')) k.snared.add(unit.id);
  refresh(e);
}

/** Temporary Hit Points that last until the start of the hero's next turn. */
function lend(e: Encounter, unit: Combatant, amount: number): void {
  if (unit.tempHp >= amount) return;
  grantTempHp(e, unit, amount);
  e.kineticist.sap.set(unit.id, amount);
}

export function kineticistTurnEnd(e: Encounter, unit: Combatant): void {
  const k = e.kineticist, a = find(e);
  if (!a) return;
  if (unit === a) {
    k.power = 0;
    k.infusion = '';
    k.follow = rebuff();
    k.opening = [];
  }
  breathe(e, a, unit);
  refresh(e);
}

// --- Defense ------------------------------------------------------------------------------------

const RESISTS: Record<KineticElement, DamageKind[]> = { Air: ['Electricity'], Earth: ['Poison'], Fire: ['Cold', 'Fire'], Metal: ['Electricity'], Water: ['Fire'], Wood: ['Poison'] };

/** Resistance from junctions, stances and conjured things. */
export function kineticistGuard(e: Encounter, unit: Combatant, kind: DamageKind): number {
  const k = e.kineticist, a = find(e);
  if (!a) return 0;
  if (unit === a) k.kind = kind;
  let guard = 0;
  const near = k.aura && (unit === a || auraOver(e, unit.at) !== undefined);
  if (unit === a && k.aura) {
    const source = e.active.hostile ? elementIn(e.active) : undefined;
    if (elementsOf(a).some(x => has(a, x, 'Resistance') && (RESISTS[x].includes(kind) || source === x))) guard = e.level;
  }
  // The only resistance that adds to a junction's.
  if (near && !unit.hostile && k.stance === `Thermal Nimbus (${kind})`) guard += e.level;
  if (near && kind === 'Fire' && has(a, 'Water', 'Aura')) guard = Math.max(guard, Math.trunc(e.level / 2));
  if (unit === a && k.armor === 'Armor in Earth' && kind === 'Physical' && k.blow?.profile?.damageType.toLowerCase().includes('slashing')) guard = Math.max(guard, (e.level >= 3 ? 2 : 1) + (e.level >= 5 ? 1 : 0));
  if (unit !== a && !unit.hostile && kind === 'Electricity' && (objectAt(e, a, 'Conductive Sphere')?.feet(unit.at) ?? 99) <= 5) guard = Math.max(guard, e.level);
  return guard;
}

/** A tree takes the damage of a Strike before the hero beside it. */
export function kineticistShelter(e: Encounter, unit: Combatant, amount: number): number {
  const k = e.kineticist, a = find(e), at = a && objectAt(e, a, 'Timber Sentinel');
  if (!at || k.tree <= 0 || unit.hostile || !k.blow || amount <= 0 || at.feet(unit.at) > 5) return amount;
  const taken = Math.min(k.tree, amount);
  k.tree -= taken;
  e.history.push(`Timber Sentinel takes ${taken} damage for ${unit.name}${k.tree === 0 ? ' and falls' : ''}`);
  if (k.tree === 0) e.zones = e.zones.filter(z => z.name !== 'Timber Sentinel');
  return amount - taken;
}

const ready = (e: Encounter, a: Combatant, reaction: string): boolean => a.reaction && a.hp > 0 && e.kineticist.aura && knows(a, reaction) && e.active.hostile;

/** The Kineticist's reactions to damage, and what a critical hit does to a rusty shell. */
export function kineticistMitigateDamage(e: Encounter, unit: Combatant, amount: number, crit: boolean): number {
  const k = e.kineticist;
  if (unit.name !== 'Kineticist') return amount;
  const { kind, blow } = k, foe = e.active;
  k.kind = null;
  if (amount > 0 && kind === 'Cold' && unit.form?.name === 'Fire Elemental') amount += 5;
  if (amount > 0 && kind && foe.hostile) {
    const type = blow?.profile?.damageType.toLowerCase() ?? '', attacker = blow ? e.order.find(u => u.id === blow.by) : undefined;
    const surprised = attacker ? isOffGuard(e, attacker, unit, (blow?.profile?.rangeIncrement ?? 0) === 0) : unit.prone || unit.exposed;
    const wave = kind === 'Fire' || kind === 'Acid' ? 2 * e.level : kind === 'Physical' && /slashing|bludgeoning/.test(type) ? e.level : 0;
    if (wave > 0 && !surprised && ready(e, unit, 'Deflecting Wave') && reacts(e, unit, 'Deflecting Wave', `${amount} ${kind.toLowerCase()} damage to you. Resists up to ${wave}.`)) {
      unit.reaction = false;
      e.history.push(`${unit.name} · Deflecting Wave · resists ${Math.min(wave, amount)}`);
      amount = Math.max(0, amount - wave);
    } else if (['Acid', 'Electricity', 'Fire', 'Sonic'].includes(kind) && ready(e, unit, 'Consume Power') && reacts(e, unit, 'Consume Power', `${amount} ${kind.toLowerCase()} damage to you. Resists up to ${e.level} and powers your next metal impulse.`)) {
      unit.reaction = false;
      e.history.push(`${unit.name} · Consume Power · resists ${Math.min(e.level, amount)}`);
      amount = Math.max(0, amount - e.level);
      k.power = Math.trunc(e.level / 2);
    } else if (attacker && kind === 'Physical' && isClose(blow!.profile) && !k.overflowed && !k.calcified.has(attacker.id) && ready(e, unit, 'Calcifying Sand') &&
      reacts(e, unit, 'Calcifying Sand', `${amount} damage to you from ${attacker.name}. Resists up to ${e.level} and may turn it to stone. Ends your aura.`)) {
      unit.reaction = false;
      e.history.push(`${unit.name} · Calcifying Sand · resists ${Math.min(e.level, amount)}`);
      amount = Math.max(0, amount - e.level);
      calcify(e, unit, attacker);
    }
  }
  if (crit && amount > 0 && k.armor === 'Metal Carapace') {
    shed(unit, k);
    e.history.push(`${unit.name} · Metal Carapace shatters`);
  }
  return amount;
}

function calcify(e: Encounter, a: Combatant, foe: Combatant): void {
  e.kineticist.calcified.add(foe.id);
  let save = resistImpulse(e, a, foe, 'fort');
  if ((foe.monster?.level ?? 0) > e.level && save < Degree.CriticalSuccess) save++;
  overflow(e);
  if (save === Degree.Failure) afflict(e, foe, 'slowed', 1, 'theirs', { source: a, name: 'Calcifying Sand' });
  if (save !== Degree.CriticalFailure) return;
  // Stone can't act, so this uses the same rules as being paralyzed.
  afflict(e, foe, 'paralyzed', 1, 'theirs', { source: a, name: 'Calcifying Sand' });
  if (foe === e.active) e.actions = 0;
}
function overflow(e: Encounter): void {
  e.kineticist.overflowed = true;
  closeAura(e);
}

/** What touching the Kineticist's work costs an attacker, and the reactions that follow a hit. */
export function kineticistOnStruck(e: Encounter, foe: Combatant, t: Combatant, melee: boolean, profile: EnemyAttack | null, dealt: number): void {
  const k = e.kineticist, a = find(e);
  if (!a || !foe.hostile || t.hostile || dealt <= 0) return;
  const close = melee && isClose(profile);
  if (close && t.level('metalSkin') > 0) burn(e, a, ['metal'], foe, 'Electricity', t.level('metalSkin'));
  if (t.level('spikeSkin') > 0) {
    const spikes = t.level('spikeSkin');
    if (--k.spikes <= 0) { t.effects = t.effects.filter(x => x.name !== 'Spike Skin'); e.history.push('Spike Skin ends'); }
    if (close) burn(e, a, ['earth'], foe, 'Physical', spikes);
  }
  if (t !== a || foe.hp <= 0 || k.overflowed || !auraOver(e, foe.at) || !ready(e, a, 'Volcanic Escape') || !reacts(e, a, 'Volcanic Escape', `${foe.name} hurt you. Burns it and lets you leap away. Ends your aura.`)) return;
  a.reaction = false;
  e.history.push(`${a.name} · Volcanic Escape`);
  harm(e, a, ['fire'], foe, 'Fire', e.roll(6, 1 + Math.trunc((e.level - 6) / 4)), 'reflex');
  const threats = e.order.filter(u => u.hostile && u.hp > 0), safety = (at: Square) => Math.min(...threats.map(u => u.at.feet(at)), 99);
  const landing = a.prone || a.held ? undefined : freeSquares(e).filter(c => c.feet(a.at) <= Math.trunc(e.speedOf(a) / 10) * 5 && e.board.lineOfEffect(a.at, c)).sort((p, q) => safety(q) - safety(p) || p.feet(a.at) - q.feet(a.at))[0];
  if (landing && safety(landing) > safety(a.at)) {
    e.history.push(`${a.name} · Stride ${landing.feet(a.at)} ft`);
    a.at = landing;
  }
  overflow(e);
}

/** An ally's Strike with embers or beside the sphere hits harder. */
export function kineticistWeaponDamage(e: Encounter, unit: Combatant, t: Combatant, crit: boolean): void {
  const a = find(e), times = crit ? 2 : 1;
  if (!a || t.hp <= 0) return;
  if (unit.level('kindled') > 0) damage(e, t, adjust(e, t, 'Fire', 2 * times), false, false);
  const metal = unit.weapon !== null && !/staff|bow|club|whip/i.test(unit.weapon.name);
  if (t.hp > 0 && unit !== a && metal && (objectAt(e, a, 'Conductive Sphere')?.feet(unit.at) ?? 99) <= 5) damage(e, t, adjust(e, t, 'Electricity', e.roll(6) * times), false, false);
}

/** Winds that turn arrows aside, and a metal aura's pull on weapons. */
export function kineticistAttackMod(e: Encounter, attacker: Combatant, t: Combatant, ranged: boolean, profile: EnemyAttack | null): number {
  const k = e.kineticist, a = k.aura ? find(e) : undefined;
  if (!a) return 0;
  const windy = ranged && k.stance === 'Air Shroud' && !spared(a, attacker) && [attacker.at, ...path(attacker.at, t.at)].some(at => at === a.at || auraOver(e, at));
  const drawn = attacker.hostile && has(a, 'Metal', 'Aura') && profile !== null && METAL_WEAPONS.has(profile.name) && auraOver(e, attacker.at);
  return -(windy ? 1 : 0) - (drawn && Math.max(attacker.shaken, attacker.level('attackPenalty')) === 0 ? 1 : 0);
}

/** Desert Wind hides what is on the other side of the aura's edge. The Kineticist sees out. */
export function kineticistHides(e: Encounter, a: Combatant, t: Combatant): boolean {
  if (e.kineticist.stance !== 'Desert Wind' || a.name === 'Kineticist') return false;
  const inside = (u: Combatant) => u.name === 'Kineticist' || auraOver(e, u.at) !== undefined;
  return inside(a) !== inside(t);
}

/** The Sand Snatcher flanks. */
export function kineticistFlanks(e: Encounter, a: Combatant, t: Combatant): boolean {
  const owner = a.hostile ? undefined : find(e), at = owner && objectAt(e, owner, 'Sand Snatcher');
  return at !== undefined && at.feet(t.at) <= 5 && opposite(a.at, t.at, at);
}

// --- Elemental Blast ----------------------------------------------------------------------------

type Type = readonly [label: string, kind: DamageKind];
const BLASTS: Record<KineticElement, { sides: number; range: number; types: Type[]; rare: Type }> = {
  Air: { sides: 6, range: 60, types: [['electricity', 'Electricity'], ['slashing', 'Physical']], rare: ['cold', 'Cold'] },
  Earth: { sides: 8, range: 30, types: [['bludgeoning', 'Physical']], rare: ['poison', 'Poison'] },
  Fire: { sides: 6, range: 60, types: [['fire', 'Fire']], rare: ['cold', 'Cold'] },
  Metal: { sides: 8, range: 30, types: [['piercing', 'Physical']], rare: ['electricity', 'Electricity'] },
  Water: { sides: 8, range: 30, types: [['bludgeoning', 'Physical'], ['cold', 'Cold']], rare: ['acid', 'Acid'] },
  Wood: { sides: 8, range: 30, types: [['bludgeoning', 'Physical']], rare: ['poison', 'Poison'] },
};

interface Blast { name: string; parts: { element: KineticElement; kind: DamageKind }[]; sides: number; range: number }

/** Every form of Elemental Blast a Kineticist can use now. */
function blastsOf(a: Combatant, infusion: string): Blast[] {
  const elements = elementsOf(a);
  const shaped = infusion in SHAPES;
  const single = elements.flatMap((element): Blast[] => {
    const { sides, range, types, rare } = BLASTS[element], list = [...types, ...(a.has('Versatile Blasts') ? [rare] : [])];
    // A weapon shape can always cut, stab or crush.
    if (shaped && !list.some(([, kind]) => kind === 'Physical')) list.push(['physical', 'Physical']);
    return list.map(([label, kind]) => ({ name: `${element} Blast${list.length > 1 ? ` (${label})` : ''}`, parts: [{ element, kind }], sides, range }));
  });
  // Two-Element Infusion is an infusion itself, so it can't join another.
  if (infusion || !a.has('Two-Element Infusion')) return single;
  return [...single, ...elements.flatMap((x, i) => elements.slice(i + 1).map((y): Blast => ({
    name: `${x} and ${y} Blast`, parts: [x, y].map(element => ({ element, kind: BLASTS[element].types[0][1] })),
    sides: Math.max(BLASTS[x].sides, BLASTS[y].sides), range: Math.max(BLASTS[x].range, BLASTS[y].range),
  })))];
}

/** Weapon Infusion shapes and what each does. Ranged shapes give an increment and part of Strength to damage. */
const SHAPES: Record<string, { increment: number; strength: number }> = {
  Agile: { increment: 0, strength: 0 }, Reach: { increment: 0, strength: 0 }, Sweep: { increment: 0, strength: 0 }, Backswing: { increment: 0, strength: 0 }, Forceful: { increment: 0, strength: 0 },
  'Long Range': { increment: 100, strength: 0 }, Propulsive: { increment: 50, strength: 0.5 }, Thrown: { increment: 20, strength: 1 },
};
const MAX_INCREMENTS = 6;

const blastDice = (e: Encounter): number => 1 + Math.trunc((e.level - 1) / 4);
const reachOfBlast = (infusion: string): number => (infusion === 'Reach' ? 10 : 5);

function blastTargets(e: Encounter, a: Combatant, blast: Blast, infusion: string): Square[] {
  const increment = SHAPES[infusion]?.increment ?? 0, far = increment > 0 ? increment * MAX_INCREMENTS : blast.range;
  return e.order.filter(u => u.hostile && u.hp > 0 && (u.at.feet(a.at) <= far || a.at.inReach(u.at, reachOfBlast(infusion))) && e.board.lineOfEffect(a.at, u.at)).map(u => u.at);
}

interface BlastExtra {
  /** Where the blast starts, when it isn't the Kineticist. */
  from?: Square;
  /** Extra dice of one kind of damage. */
  dice?: number; sides?: number; kind?: DamageKind;
}

/** An Elemental Blast at one creature, or a chain of them. */
function resolveBlast(e: Encounter, a: Combatant, blast: Blast, name: string, at: Square, cost: number, extra: BlastExtra = {}): Degree {
  const k = e.kineticist, infusion = k.using, shape = SHAPES[infusion], elements = blast.parts.map(p => p.element);
  e.history.push(`${a.name} · ${name} → ${targetAt(e, at).name}`);
  const melee = !extra.from && !(shape && shape.increment > 0) && a.at.inReach(at, reachOfBlast(infusion));
  if (!melee && provoke(e, a, false)) return Degree.Failure;
  const first = targetAt(e, at);
  return channeling(e, elements.map(x => x.toLowerCase()), () => {
    const junction = cost > 1 ? junctionBefore(e, a, elements, blast.parts.some(p => p.kind === 'Fire')) : null;
    const dice = blastDice(e), sides = junction === 'Fire' ? stepUp(blast.sides) : blast.sides;
    const forceful = infusion === 'Forceful' && melee ? dice * Math.min(2, k.blasts.length) : 0;
    let base: number | null = null, degree = Degree.Failure, from = extra.from ?? a.at, t: Combatant | undefined = first;
    const struck = new Set<Combatant>(), hits: number[] = [];
    while (t && struck.size < (infusion === 'Chain' ? 5 : 1)) {
      const close: boolean = melee && t === first;
      if (t !== first) e.history.push(`Chain Infusion → ${t.name}`);
      struck.add(t);
      const landed = rollBlast(e, a, t, blast, from, close, infusion);
      if (t === first) degree = landed;
      k.blasts.push({ id: t.id, hit: landed >= Degree.Success });
      if (landed < Degree.Success) break;
      hits.push(t.id);
      const crit = landed === Degree.CriticalSuccess, times = crit ? 2 : 1;
      base ??= e.roll(sides, dice) + (cost > 1 || k.power > 0 ? Math.max(cost > 1 ? a.con : 0, elements.includes('Metal') ? k.power : 0) : 0) + desert(e, a, elements, [t], true);
      if (elements.includes('Metal')) k.power = 0;
      const total = Math.max(1, base + (close ? a.str + forceful : shape ? Math.trunc(Math.max(0, a.str) * shape.strength) : 0));
      // Two elements share the damage, and the first takes any odd point.
      const shares = blast.parts.length === 1 ? [total] : [Math.ceil(total / 2), Math.trunc(total / 2)];
      let dealt = blast.parts.reduce((sum, p, i) => sum + adjust(e, t!, p.kind, shares[i] * times), 0);
      if (extra.dice) dealt += adjust(e, t, extra.kind!, e.roll(extra.sides!, extra.dice) * times);
      const spot: Square = t.at;
      damage(e, t, dealt, false, crit);
      if (crit) for (const p of blast.parts) criticalJunction(e, a, t, p.element, p.kind, from);
      from = spot;
      const struckNow = struck, origin = from;
      t = e.order.filter(u => u.hostile && u.hp > 0 && !struckNow.has(u) && u.at.feet(origin) <= blast.range && e.board.lineOfEffect(origin, u.at)).sort((p, q) => p.at.feet(origin) - q.at.feet(origin) || p.id - q.id)[0];
    }
    if (cost > 1) junctionAfter(e, a, elements, hits);
    return degree;
  });
}

function rollBlast(e: Encounter, a: Combatant, t: Combatant, blast: Blast, from: Square, melee: boolean, infusion: string): Degree {
  const k = e.kineticist, prior = e.attacks++;
  // A blast is not a Strike, so a hidden hero is seen first.
  reveal(e, a);
  if (!seesTarget(e, a, t)) return Degree.Failure;
  const { increment } = SHAPES[infusion] ?? { increment: 0 };
  let mod = a.spellDc - 10 + attenuator(e) + Math.max(a.level('attackStatus'), a.level('guided'), a.heroic ? 1 : 0) + attackPenalty(prior, melee && infusion === 'Agile') - (a.prone ? 2 : 0);
  if (melee && ((infusion === 'Sweep' && k.blasts.some(b => b.id !== t.id)) || (infusion === 'Backswing' && k.blasts.some(b => !b.hit)))) mod++;
  if (!melee && increment > 0) mod -= 2 * Math.trunc((from.feet(t.at) - 1) / increment) + (infusion === 'Long Range' && from.feet(t.at) <= 30 ? 2 : 0);
  const weak = Math.max(k.extracted.has(t.id) ? 1 : 0, blast.parts.some(p => p.kind === 'Electricity') ? t.level('rodded') : 0);
  const open = !t.prone && !t.exposed && isOffGuard(e, a, t, melee) ? 2 : 0;
  const cover = Math.max(0, coverBonus(e, from, t, !melee) - Math.max(t.shield, t.level('acCircumstance')));
  const die = attackDie(e, a), degree = e.check(die, mod, t.ac + cover - open - weak, t);
  spendAim(a);
  return degree;
}

const stepUp = (sides: number): number => Math.min(12, sides + 2);

/** Desert Wind's extra sand on air impulses that reach someone in the aura. */
function desert(e: Encounter, a: Combatant, elements: readonly KineticElement[], targets: readonly Combatant[], single: boolean): number {
  if (e.kineticist.stance !== 'Desert Wind' || !elements.includes('Air') || !targets.some(t => t !== a && auraOver(e, t.at))) return 0;
  return (1 + Math.trunc((e.level - 6) / 2)) * (single ? 2 : 1);
}

function criticalJunction(e: Encounter, a: Combatant, t: Combatant, element: KineticElement, kind: DamageKind, from: Square): void {
  const k = e.kineticist, frozen = element === 'Water' && k.stance === 'Winter Sleet' && t.hp > 0 && suffers(e, t, 'Winter Sleet');
  if (frozen) afflict(e, t, 'slowed', 1, 'theirs', { source: a, name: 'Winter Sleet' });
  if (!has(a, element, 'Critical Blast')) return;
  if (element === 'Water') {
    const wet = e.order.filter(u => u.hp > 0 && u.at.feet(t.at) <= 5);
    if (wet.some(u => !u.hostile)) return;
    e.history.push('Water Critical Blast');
    for (const u of wet) damage(e, u, adjust(e, u, kind, 2 * blastDice(e)), false, false);
    return;
  }
  if (t.hp <= 0) return;
  switch (element) {
    case 'Air': pushAway(e, from, t, 2); break;
    case 'Earth': topple(e, t); break;
    case 'Fire': ignite(e, t, { kind: 'Fire', dice: 1, sides: 6, flat: 0 }); break;
    case 'Metal': ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: attenuator(e) }); break;
    case 'Wood': afflict(e, t, 'immobilized', 1, 'battle', { source: a, name: 'Wood Critical Blast', dc: 10 }); break;
  }
}

// --- Impulse junctions --------------------------------------------------------------------------

/** Use the impulse junction that comes before an impulse's other effects. Only one works each round. */
function junctionBefore(e: Encounter, a: Combatant, elements: readonly KineticElement[], fire: boolean): KineticElement | null {
  const k = e.kineticist;
  if (k.junctionUsed) return null;
  const order: KineticElement[] = ['Fire', 'Earth', 'Metal', 'Wood'];
  const element = order.find(x => elements.includes(x) && has(a, x, 'Impulse') && (x !== 'Fire' || fire));
  if (!element) return null;
  k.junctionUsed = true;
  if (element === 'Earth') afflict(e, a, 'acCircumstance', 1, 'start', { name: 'Earth Junction' });
  if (element === 'Metal') afflict(e, a, 'metalSkin', half(e), 'start', { name: 'Metal Junction' });
  if (element === 'Wood') lend(e, a, e.level);
  return element;
}

/** Offer the impulse junctions that follow an impulse. */
function junctionAfter(e: Encounter, a: Combatant, elements: readonly KineticElement[], movable: readonly number[]): void {
  const k = e.kineticist;
  if (k.junctionUsed || a.hp <= 0) return;
  const water = movable.filter(id => e.order.some(u => u.id === id && u.hp > 0 && u !== a));
  if (elements.includes('Water') && has(a, 'Water', 'Impulse') && water.length > 0) k.follow = { ...k.follow, water };
  else if (elements.includes('Air') && has(a, 'Air', 'Impulse') && !a.prone && !a.held) k.follow = { ...k.follow, gust: true };
  else return;
  k.junctionUsed = true;
}

const unitById = (e: Encounter, id: number): Combatant | undefined => e.order.find(u => u.id === id);
const FOLLOW = /^(Junction Stride|Junction Step|Water Junction: |Four Winds: |Flinging Updraft: )/;

/** Free moves granted by the last impulse. */
function* followOptions(e: Encounter, a: Combatant): Generator<Option> {
  const { follow } = e.kineticist;
  if (follow.gust) {
    yield { name: 'Junction Stride', cost: 0, targets: reachOf(e, a, halfSpeed(e, a)) };
    yield { name: 'Junction Step', cost: 0, targets: a.prone || a.held ? [] : freeSquares(e).filter(c => c.feet(a.at) === 5 && !e.board.rough.has(c) && !e.board.mire.has(c) && reachOf(e, a, 5).includes(c)) };
  }
  if (follow.left > 0) for (const id of follow.winds) {
    const u = unitById(e, id)!;
    yield { name: `Four Winds: ${u.name}`, cost: 0, targets: reachOf(e, u, e.level >= 10 ? e.speedOf(u) : halfSpeed(e, u)) };
  }
  for (const id of follow.water) {
    const u = unitById(e, id)!, feet = e.board.water.has(u.at) ? 10 : 5;
    if (u.hp > 0) yield { name: `Water Junction: ${u.name}`, cost: 0, targets: freeSquares(e).filter(c => c.feet(u.at) <= feet && e.board.lineOfEffect(u.at, c)) };
  }
  if (follow.fling) {
    const u = unitById(e, follow.fling.id)!, { feet } = follow.fling;
    if (u.hp > 0) yield { name: `Flinging Updraft: ${u.name}`, cost: 0, targets: freeSquares(e).filter(c => c.feet(u.at) <= feet && e.board.lineOfEffect(u.at, c)) };
  }
}
const halfSpeed = (e: Encounter, u: Combatant): number => Math.trunc(e.speedOf(u) / 10) * 5;

function follow(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  if (!FOLLOW.test(name)) return false;
  const k = e.kineticist, moving = e.order.find(u => name.endsWith(`: ${u.name}`)) ?? a;
  const walk = (u: Combatant, word: string, careful: boolean) => {
    if (!careful && provoke(e, u, false, false, true)) return;
    const from = u.at;
    u.at = at;
    e.history.push(`${u.name} · ${word} ${from.feet(at)} ft`);
    if (!careful) runHazards(e, u, 'enter');
    kineticistOnMove(e, u, from, careful);
  };
  if (name.startsWith('Junction ')) { k.follow = { ...k.follow, gust: false }; walk(a, careful(name) ? 'Step' : 'Stride', careful(name)); }
  else if (name.startsWith('Four Winds')) { k.follow = { ...k.follow, winds: k.follow.winds.filter(id => id !== moving.id), left: k.follow.left - 1 }; walk(moving, 'Stride', false); }
  else {
    k.follow = { ...k.follow, water: [], fling: null };
    e.history.push(`${moving.name} · ${name.startsWith('Water') ? 'Pushed' : 'Flung'} ${moving.at.feet(at)} ft`);
    moving.at = at;
  }
  return true;
}
const careful = (name: string): boolean => name.endsWith('Step');

// --- Impulses -----------------------------------------------------------------------------------

const elementsIn = (spec: SpellSpec): KineticElement[] => (Object.keys(BLASTS) as KineticElement[]).filter(x => spec.traits.includes(x.toLowerCase()));
/** Whether an impulse can start from the crawling fire. */
const crawls = (spec: SpellSpec): boolean => spec.traits.includes('fire') && spec.aim === 'foe' && !spec.traits.includes('move') && spec.name !== 'Crawling Fire';

/** An impulse that starts from the crawling fire. Aims that would catch the Kineticist are left out. */
function fromFire(e: Encounter, a: Combatant, spec: SpellSpec, fire: Square): SpellSpec {
  const there = <T>(run: () => T): T => inTurn(a, fire, run, e);
  const squares = (at: Square) => there(() => areaSquares(e, a, spec, at));
  return { ...spec, rangeFeet: 500,
    aims: () => { const home = centre(e, a); return there(() => spellAims(e, a, spec)).filter(at => spec.area === 'Single' || !squares(at).includes(home)); },
    squares: (_e, _a, _spec, at) => squares(at), gather: (_e, _a, _spec, at) => there(() => resolveSpellTargets(e, a, spec, at)).filter(u => u !== a) };
}

/** The impulse an option uses, as the current infusion shapes it. */
export function kineticistSpell(e: Encounter, name: string): { spell: SpellSpec; rank: number; cost: number } | null {
  const a = e.active, k = e.kineticist, bare = name.replace(CHANNEL, ''), crawling = bare.startsWith(CRAWL);
  let spec = IMPULSES.find(s => s.name === (crawling ? bare.slice(CRAWL.length) : bare));
  const fire = crawling ? objectAt(e, a, 'Crawling Fire') : undefined;
  if (!spec || (crawling && !fire)) return null;
  const cost = spec.actions;
  if (fire) spec = fromFire(e, a, spec, fire);
  if ((k.using || k.infusion) === 'Pacifying' && spec.area !== 'Single' && spec.defense !== 'None') {
    const plain = spec;
    spec = { ...spec, gather: (_e, _a, _spec, at) => resolveSpellTargets(e, a, plain, at).filter(u => u.hostile) };
  }
  return { spell: spec, rank: e.level, cost };
}

/** Whether an impulse can be used now, apart from its cost and targets. */
function allowed(e: Encounter, a: Combatant, spec: SpellSpec): boolean {
  const k = e.kineticist;
  if (!knows(a, impulseFeat(spec.name))) return false;
  if (spec.traits.includes('overflow') && k.overflowed) return false;
  return !spec.traits.includes('stance') || (!k.stanced && k.stance !== spec.name);
}

/** Resolve an impulse with its junctions and overflow. */
function performImpulse(e: Encounter, a: Combatant, name: string, at: Square): void {
  const k = e.kineticist, { spell: spec, cost } = kineticistSpell(e, name)!, elements = elementsIn(spec);
  e.history.push(`${a.name} · ${name.replace(CHANNEL, '')}`);
  const manipulate = !spec.traits.includes('verbal');
  if ((manipulate || spec.defense === 'SpellAttack') && provoke(e, a, manipulate, false, false, spec.defense !== 'SpellAttack')) return;
  channeling(e, spec.traits, () => {
    const fire = (spec.kind === 'Fire' && spec.dice > 0) || (spec.extraKind === 'Fire' && spec.extraDice > 0);
    const junction = cost > 1 ? junctionBefore(e, a, elements, fire) : null;
    const targets = resolveSpellTargets(e, a, spec, at), movable = new Set(targets.filter(u => !u.hostile).map(u => u.id));
    const power = spec.dice > 0 && elements.includes('Metal') ? k.power : 0;
    if (power > 0) k.power = 0;
    const shaped: SpellSpec = {
      ...spec, flat: spec.flat + power + (spec.dice > 0 ? desert(e, a, elements, targets, spec.area === 'Single') : 0),
      sides: junction === 'Fire' && spec.kind === 'Fire' ? stepUp(spec.sides) : spec.sides,
      extraSides: junction === 'Fire' && spec.extraKind === 'Fire' ? stepUp(spec.extraSides) : spec.extraSides,
      rider: (c, victim, degree) => {
        const attack = spec.defense === 'SpellAttack', worst = attack ? degree === Degree.CriticalSuccess : degree === Degree.CriticalFailure;
        if (attack ? degree >= Degree.Success : degree <= Degree.Failure) movable.add(victim.id);
        if (worst && elements.includes('Water') && suffers(e, victim, 'Winter Sleet')) afflict(e, victim, 'slowed', 1, 'theirs', { source: a, name: 'Winter Sleet' });
        spec.rider?.(c, victim, degree);
      },
    };
    const fireAt = name.includes(CRAWL) ? objectAt(e, a, 'Crawling Fire') : undefined;
    const done = fireAt ? inTurn(a, fireAt, () => performSpell(e, a, shaped, e.level, cost, at), e) : performSpell(e, a, shaped, e.level, cost, at);
    if (!done) throw new ActionLost();
    if (spec.traits.includes('move')) kineticistLanded(e, a);
    // A hostile action ends Clear as Air.
    if (cost > 0 && spec.defense !== 'None') hostileAct(e, a);
    if (cost > 1) junctionAfter(e, a, elements, [...movable]);
  });
  if (spec.traits.includes('overflow')) overflow(e);
}

/** Landing on harmful ground. */
function kineticistLanded(e: Encounter, a: Combatant): void { if (a.hp > 0) runHazards(e, a, 'enter'); }

/** Clear as Air ends after a hostile action, or weakens from level 10. */
function hostileAct(e: Encounter, a: Combatant): void {
  const name = 'Clear as Air', unseen = a.effects.some(x => x.name === name && x.kind === 'invisible');
  if (!a.effects.some(x => x.name === name) || (e.level >= 10 && !unseen)) return;
  cure(a, 'invisible', undefined, name);
  if (e.level >= 10) afflict(e, a, 'concealed', 1, 'battle', { name });
  else {
    cure(a, 'concealed', undefined, name);
    e.sustained = e.sustained.filter(s => s.caster !== a.id || s.name !== name);
    e.history.push(`${name} ends`);
  }
}

// --- Elemental Transformation -------------------------------------------------------------------

const strikeOf = (name: string, dice: number, sides: number, damageType: string, reach: number, effect: string | null = null): EnemyAttack =>
  ({ name, attackBonus: 18, dice, sides, bonus: 9, damageType, reach, rangeIncrement: 0, isAgile: false, actionCost: 1, effect });
/** Elemental form at 5th rank. */
const FORMS: Record<KineticElement, { speed: number; flying: boolean; strike: EnemyAttack }> = {
  Air: { speed: 80, flying: true, strike: strikeOf('Gust', 1, 4, 'Physical', 5) },
  Earth: { speed: 20, flying: false, strike: strikeOf('Boulder', 2, 10, 'Physical', 5) },
  Fire: { speed: 50, flying: false, strike: strikeOf('Tendril', 1, 8, 'Fire', 5, 'plus 1d4 persistent fire') },
  Metal: { speed: 40, flying: false, strike: strikeOf('Blade', 1, 8, 'Physical', 5, 'plus 1d4 electricity') },
  Water: { speed: 20, flying: false, strike: strikeOf('Wave', 1, 12, 'Physical', 5) },
  Wood: { speed: 20, flying: false, strike: strikeOf('Branch', 2, 10, 'Physical', 5) },
};
const formName = (element: KineticElement): string => `${element} Elemental`;

function transform(e: Encounter, a: Combatant): void {
  const k = e.kineticist, element = elementsOf(a)[0], { speed, flying, strike } = FORMS[element], name = formName(element);
  k.transformed = true;
  k.formTurns = 10;
  a.form = { name, ac: 19 + e.level, speed, flying, status: 0, strikes: [{ ...strike, attackBonus: Math.max(strike.attackBonus, a.attack) }] };
  a.shield = 0;
  if (element === 'Fire' || element === 'Water') afflict(e, a, 'resistFire', element === 'Fire' ? 10 : 5, 'battle', { name });
  e.history.push(`${a.name} · Becomes ${/^[AE]/.test(name) ? 'an' : 'a'} ${name}`);
  grantTempHp(e, a, 10);
}
function revert(e: Encounter, a: Combatant): void {
  const name = a.form!.name;
  a.form = null;
  a.tempHp = 0;
  a.effects = a.effects.filter(x => x.name !== name);
  e.history.push(`${a.name} · Returns to their own shape`);
}

// --- Options ------------------------------------------------------------------------------------

const BONFIRE = 'Living Bonfire', BALLISTA = 'Elemental Artillery', FIRE_BALLISTA = 'Fire Ballista', RELOAD = 'Reload Ballista', PRODUCE = 'Eat Produce';
const bonfireBlast = (): Blast => ({ name: 'Bonfire Blast', parts: [{ element: 'Wood', kind: 'Physical' }], sides: BLASTS.Wood.sides, range: BLASTS.Wood.range });
/** The bonfire square nearest a target that can throw a log at it. */
const bonfireFor = (e: Encounter, a: Combatant, at: Square): Square | undefined =>
  (e.zones.find(z => z.name === BONFIRE && z.owner === a.id)?.squares ?? []).filter(c => c.feet(at) <= BLASTS.Wood.range && e.board.lineOfEffect(c, at)).sort((p, q) => p.feet(at) - q.feet(at) || p.y - q.y || p.x - q.x)[0];
const rodBlast = (): Blast => ({ name: 'Lightning Rod', parts: [{ element: 'Metal', kind: 'Physical' }], sides: BLASTS.Metal.sides, range: BLASTS.Metal.range });
/** Fire blasts that can start from the crawling fire. */
const crawlingBlasts = (a: Combatant, infusion: string): Blast[] => blastsOf(a, infusion).filter(b => b.parts.some(p => p.element === 'Fire'));

/** Everything a Kineticist can do. */
export function* kineticistOptions(e: Encounter): Generator<Option> {
  const a = e.active, k = e.kineticist, here = [a.at];
  if (a.name !== 'Kineticist') return;
  if (a.form) { yield { name: 'Dismiss Form', cost: 1, targets: here }; return; }
  yield* followOptions(e, a);
  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  const ballista = objectAt(e, a, BALLISTA), kept = e.sustained.find(s => s.name === BALLISTA && s.caster === a.id);
  if (ballista && kept && !kept.fresh && k.loaded >= 2) yield { name: FIRE_BALLISTA, cost: 1, targets: foes.filter(u => u.at.feet(ballista) <= 120 && e.board.lineOfEffect(ballista, u.at)).map(u => u.at) };
  if (!k.aura) {
    yield { name: 'Channel Elements', cost: 1, targets: here };
    if (a.has('Aura Shaping')) yield { name: 'Channel Elements (10 feet)', cost: 1, targets: here };
    // An infusion has to come straight before a blast, so none fits here.
    for (const blast of blastsOf(a, '')) if (blast.parts.length === 1) yield { name: CHANNEL + blast.name, cost: 1, targets: blastTargets(e, a, blast, '') };
    for (const spec of IMPULSES) if (spec.traits.includes('stance') && allowed(e, a, spec)) yield { name: CHANNEL + spec.name, cost: 1, targets: here };
    if (a.has('Elemental Transformation') && !k.transformed) yield { name: 'Elemental Transformation', cost: 1, targets: here };
    return;
  }
  if (a.has('Elemental Transformation') && !k.transformed) yield { name: 'Dismiss Aura', cost: 1, targets: here };
  if (k.opening.includes('Emit Steam') && k.stance === 'Steam Knight') yield { name: 'Emit Steam', cost: 0, targets: here };
  if (k.opening.includes('Switch Polarity') && k.stance.startsWith('Magnetic Field')) yield { name: 'Switch Polarity', cost: 0, targets: here };
  if (k.stance === 'Steam Knight' && !a.prone && !a.held) yield { name: 'Steam Leap', cost: 1, targets: freeSquares(e).filter(c => c.feet(a.at) <= e.speedOf(a) && e.board.lineOfEffect(a.at, c)) };
  if (e.level >= 3) yield { name: 'Extract Element', cost: 1, targets: foes.filter(u => { const x = elementIn(u); return x && elementsOf(a).includes(x) && !k.extracted.has(u.id) && u.at.feet(a.at) <= 30 && e.board.lineOfEffect(a.at, u.at); }).map(u => u.at) };

  if (!k.infusion && e.actions > 0) {
    if (a.has('Weapon Infusion')) for (const shape of Object.keys(SHAPES)) if (useful(e, a, shape)) yield { name: INFUSE + shape, cost: 0, targets: here };
    if (a.has('Chain Infusion') && e.actions >= 2 && foes.length > 1) yield { name: 'Chain Infusion', cost: 1, targets: here };
    if (a.has('Safe Elements') && e.actions >= 3 && IMPULSES.some(s => s.area !== 'Single' && s.defense !== 'None' && s.actions === 2 && allowed(e, a, s))) yield { name: 'Pacifying Infusion', cost: 1, targets: here };
  }
  const infusion = k.infusion, blast = infusion === 'Pacifying' ? '' : infusion, fire = objectAt(e, a, 'Crawling Fire');
  for (const b of blastsOf(a, blast)) {
    const targets = blastTargets(e, a, b, blast);
    yield { name: b.name, cost: 1, targets };
    yield { name: b.name + TWO, cost: 2, targets };
  }
  if (fire) for (const b of crawlingBlasts(a, blast)) {
    const targets = foes.filter(u => u.at.feet(fire) <= b.range && u.at !== fire && e.board.lineOfEffect(fire, u.at)).map(u => u.at);
    yield { name: CRAWL + b.name, cost: 1, targets };
    yield { name: CRAWL + b.name + TWO, cost: 2, targets };
  }
  if (e.zones.some(z => z.name === BONFIRE && z.owner === a.id) && elementsOf(a).includes('Wood')) {
    const targets = foes.filter(u => bonfireFor(e, a, u.at)).map(u => u.at);
    yield { name: 'Bonfire Blast', cost: 1, targets };
    yield { name: 'Bonfire Blast' + TWO, cost: 2, targets };
  }
  if (knows(a, 'Lightning Rod')) yield { name: 'Lightning Rod', cost: 3, targets: blastTargets(e, a, rodBlast(), blast) };
  for (const spec of IMPULSES) {
    if (spec.actions > e.actions || !allowed(e, a, spec)) continue;
    yield { name: spec.name, cost: spec.actions, targets: spellAims(e, a, spec) };
    if (fire && crawls(spec)) yield { name: CRAWL + spec.name, cost: spec.actions, targets: spellAims(e, a, kineticistSpell(e, CRAWL + spec.name)!.spell) };
  }
}

/** Whether a weapon shape could change the next blast. */
function useful(e: Encounter, a: Combatant, shape: string): boolean {
  const k = e.kineticist, foes = e.order.filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, 10)), beside = foes.some(u => u.at.feet(a.at) <= 5);
  switch (shape) {
    case 'Agile': return beside && e.attacks > 0;
    case 'Reach': return foes.some(u => u.at.feet(a.at) > 5);
    case 'Sweep': return beside && k.blasts.length > 0;
    case 'Backswing': return beside && k.blasts.some(b => !b.hit);
    case 'Forceful': return beside && k.blasts.length > 0;
    case 'Propulsive': case 'Thrown': return a.str > 0;
    default: return true;
  }
}

/** Take one of the Kineticist's own actions. Returns false for anything else. */
export function kineticistAct(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, k = e.kineticist;
  if (follow(e, a, name, at)) return true;
  k.follow = rebuff();
  k.using = k.infusion;
  k.infusion = '';
  k.opening = k.opening.includes(name) ? k.opening.filter(x => x !== name) : [];
  if (name.startsWith(INFUSE)) { k.infusion = name.slice(INFUSE.length); e.history.push(`${a.name} · ${name}`); return true; }
  if (name.startsWith(CHANNEL)) {
    openAura(e, a, a.has('Aura Shaping') ? SHAPED_FEET : AURA_FEET);
    name = name.slice(CHANNEL.length);
  }
  if (name.startsWith('Sustain: ')) {
    const spec = IMPULSES.find(s => `Sustain: ${s.name}` === name);
    if (spec) k.elements = spec.traits;
    return false;
  }
  switch (name) {
    case 'Channel Elements': openAura(e, a, a.has('Aura Shaping') ? SHAPED_FEET : AURA_FEET); return true;
    case 'Channel Elements (10 feet)': openAura(e, a, AURA_FEET); return true;
    case 'Dismiss Aura': closeAura(e); return true;
    case 'Elemental Transformation': transform(e, a); return true;
    case 'Dismiss Form': revert(e, a); return true;
    case 'Chain Infusion': case 'Pacifying Infusion': k.infusion = name.split(' ')[0]; e.history.push(`${a.name} · ${name}`); return true;
    case 'Extract Element': extract(e, a, targetAt(e, at)); return true;
    case 'Emit Steam':
      e.history.push(`${a.name} · Emit Steam`);
      steam(e, a, e.order.filter(u => auraOver(e, u.at)), true);
      return true;
    case 'Switch Polarity':
      k.stance = k.stance.includes('Attract') ? 'Magnetic Field (Repel)' : 'Magnetic Field (Attract)';
      e.history.push(`${a.name} · ${k.stance}`);
      return true;
    case 'Steam Leap': {
      e.history.push(`${a.name} · Steam Leap`);
      if (provoke(e, a, false, false, true)) return true;
      const from = a.at, passed = between(e, from, at);
      a.at = at;
      e.history.push(`${a.name} · Stride ${from.feet(at)} ft`);
      runHazards(e, a, 'enter');
      steam(e, a, passed, false);
      return true;
    }
    case FIRE_BALLISTA: {
      const spec = IMPULSES.find(s => s.name === BALLISTA)!, ballista = objectAt(e, a, BALLISTA)!, kept = e.sustained.find(s => s.name === BALLISTA && s.caster === a.id)!;
      e.history.push(`${a.name} · ${FIRE_BALLISTA} → ${targetAt(e, at).name}`);
      kept.fresh = true;
      k.loaded = 0;
      channeling(e, spec.traits, () => inTurn(a, ballista, () => performSpell(e, a, { ...spec, after: null, sustain: null }, e.level, 1, at), e));
      return true;
    }
    case 'Lightning Rod': {
      const t = targetAt(e, at), degree = resolveBlast(e, a, rodBlast(), name, at, 2, { dice: 1 + Math.trunc((e.level - 6) / 6), sides: 12, kind: 'Electricity' });
      if (degree >= Degree.Success && t.hp > 0) { afflict(e, t, 'rodded', inMetal(t) ? 2 : 1, 'battle', { source: a, name }); e.history.push(`${t.name} · Skewered by a lightning rod`); }
      hostileAct(e, a);
      return true;
    }
  }
  const cost = name.endsWith(TWO) ? 2 : 1, plain = name.replace(TWO, ''), infusion = k.using === 'Pacifying' ? '' : k.using;
  const from = plain.startsWith(CRAWL) ? objectAt(e, a, 'Crawling Fire') : undefined;
  const blast = blastsOf(a, infusion).find(b => b.name === (from ? plain.slice(CRAWL.length) : plain));
  if (blast) { resolveBlast(e, a, blast, name, at, cost, { from }); hostileAct(e, a); return true; }
  if (plain === 'Bonfire Blast') {
    const zone = e.zones.find(z => z.name === BONFIRE && z.owner === a.id)!, square = bonfireFor(e, a, at)!;
    zone.squares = zone.squares.filter(c => c !== square);
    if (zone.squares.length === 0) e.zones = e.zones.filter(z => z !== zone);
    refreshGround(e);
    resolveBlast(e, a, bonfireBlast(), name, at, cost, { from: square, dice: 1 + Math.trunc((e.level - 4) / 5), sides: 6, kind: 'Fire' });
    hostileAct(e, a);
    return true;
  }
  if (!kineticistSpell(e, name)) return false;
  performImpulse(e, a, name, at);
  return true;
}

/** Steam burns each creature at most once a round. */
function steam(e: Encounter, a: Combatant, targets: Combatant[], shove: boolean): void {
  const k = e.kineticist, amount = e.roll(6, 2 + Math.trunc((e.level - 6) / 5));
  for (const unit of targets) {
    if (unit.hp <= 0 || k.steamed.has(unit.id) || spared(a, unit)) continue;
    k.steamed.add(unit.id);
    const save = harm(e, a, ['fire', 'water'], unit, 'Fire', amount, 'reflex');
    if (shove && save <= Degree.Failure && unit.hp > 0) pushAway(e, a.at, unit, 1);
  }
}

function extract(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Extract Element → ${t.name}`);
  const amount = e.roll(4, 2), save = resistImpulse(e, a, t, 'fort');
  if (save === Degree.CriticalSuccess) return;
  damage(e, t, basicSave(amount, save), false, save === Degree.CriticalFailure);
  if (t.hp <= 0) return;
  e.kineticist.extracted.add(t.id);
  e.history.push(`${t.name} · Open to your impulses`);
}

// --- Things other heroes can use ----------------------------------------------------------------

/** Actions that conjured food and machines give every hero. */
export function* conjuredOptions(e: Encounter): Generator<Option> {
  const unit = e.active, a = find(e);
  if (!a || unit.hostile) return;
  if (unit.level('produce') > 0 && unit.hp < unit.maxHp) yield { name: PRODUCE, cost: 1, targets: [unit.at] };
  if (e.kineticist.loaded < 2 && (objectAt(e, a, BALLISTA)?.feet(unit.at) ?? 99) <= 5) yield { name: RELOAD, cost: 1, targets: [unit.at] };
}

export function conjuredAct(e: Encounter, name: string): boolean {
  const unit = e.active, k = e.kineticist;
  if (name !== PRODUCE && name !== RELOAD) return false;
  e.history.push(`${unit.name} · ${name}`);
  if (provoke(e, unit, true)) return true;
  if (name === RELOAD) {
    k.loaded++;
    e.history.push(`${BALLISTA} · ${k.loaded === 2 ? 'loaded' : 'half loaded'}`);
    return true;
  }
  const dice = unit.level('produce');
  cure(unit, 'produce');
  e.immune.add(`Fresh Produce ${unit.id}`);
  mend(e, unit, e.roll(4, dice) + 5 * dice - 4);
  return true;
}

/** What a blast does, for players to read, or an empty string when an action isn't one. */
export function describeBlast(e: Encounter, a: Combatant, name: string): string {
  const cost = name.endsWith(TWO) ? 2 : 1, plain = name.replace(CHANNEL, '').replace(CRAWL, '').replace(TWO, '');
  const blast = plain === 'Bonfire Blast' ? bonfireBlast() : blastsOf(a, e.kineticist.infusion === 'Pacifying' ? '' : e.kineticist.infusion).find(b => b.name === plain);
  if (!blast) return '';
  const label = plain.match(/\((.+)\)$/)?.[1] ?? blast.parts.map(p => BLASTS[p.element].types[0][0]).join(' and ');
  const extra = plain === 'Bonfire Blast' ? ` plus ${1 + Math.trunc((e.level - 4) / 5)}d6 fire` : '', steps = cost > 1 ? ` Two actions add ${a.con} damage and can use an impulse junction.` : '';
  return `${name.startsWith(CHANNEL) ? 'Open your aura and blast. ' : ''}Impulse attack ${signed(a.spellDc - 10 + attenuator(e))} for ${blastDice(e)}d${blast.sides} ${label}${extra}, within ${blast.range} feet. ${extra || name.includes(CRAWL) ? '' : `Beside you it is a melee attack and adds ${signed(a.str)} from Strength. `}At range it can trigger reactions.${steps}`;
}
