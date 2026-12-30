import { chassisFor } from './chassis';
import { attackPenalty, basicSave, Degree } from './checks';
import { clericOnSaveSpellDamage } from './cleric';
import { adjust, coverBonus, damage } from './combat';
import type { Combatant } from './combatant';
import { spellKind } from './defenses';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { HARMFUL } from './subclasses';
import type { Option } from './types';
import { wizardAdjustSpellDamage, wizardAfterSpellDamage, wizardOnPreparedCast, wizardSpellFor, wizardSpellAttackAcMod, wizardTargetSaveMod } from './wizard';

export type SpellDefense = 'AutoHit' | 'SpellAttack' | 'Reflex' | 'Fortitude' | 'Will' | 'ReflexOrWill';
export type SpellArea = 'Single' | 'TwoTargets' | 'Burst' | 'Cone' | 'Line';

/** One offensive spell. "Heighten" values apply per rank above the base rank. */
export interface SpellSpec {
  readonly name: string;
  readonly baseRank: number;
  readonly rangeFeet: number;
  readonly area: SpellArea;
  readonly areaFeet: number;
  readonly defense: SpellDefense;
  readonly dice: number;
  readonly sides: number;
  readonly heightenDice: number;
  readonly extraDice: number;
  readonly extraSides: number;
  readonly extraHeightenDice: number;
  /** Cast with one to three actions. */
  readonly variableActions: boolean;
  /** Critical failures take double damage. */
  readonly basicSaveDoubleCrit: boolean;
  readonly persistentFireDice: number;
  readonly persistentFireHeightenDice: number;
  readonly frightenedSuccess: number;
  readonly frightenedFailure: number;
  readonly frightenedCritFailure: number;
  /** Uses the caster's weapon damage die. */
  readonly useWeaponDie: boolean;
  readonly chromaticRay: boolean;
  readonly knockback: boolean;
  readonly exposeOnCritFail: boolean;
}

type RequiredSpell = 'name' | 'baseRank' | 'rangeFeet' | 'area' | 'areaFeet' | 'defense' | 'dice' | 'sides';

/** Fill in the defaults of a spell definition. */
export const spell = (spec: Pick<SpellSpec, RequiredSpell> & Partial<SpellSpec>): SpellSpec => Object.freeze({
  heightenDice: 0, extraDice: 0, extraSides: 0, extraHeightenDice: 0, variableActions: false, basicSaveDoubleCrit: true,
  persistentFireDice: 0, persistentFireHeightenDice: 0, frightenedSuccess: 0, frightenedFailure: 0, frightenedCritFailure: 0,
  useWeaponDie: false, chromaticRay: false, knockback: false, exposeOnCritFail: false, ...spec,
});

/** Spells checked against Archives of Nethys (Player Core, Player Core 2, Secrets of Magic). */
export const SPELLS = {
  ForceBarrage: spell({ name: 'Force Barrage', baseRank: 1, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'AutoHit', dice: 1, sides: 4, variableActions: true }),
  BreatheFire: spell({ name: 'Breathe Fire', baseRank: 1, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 2 }),
  Thunderstrike: spell({ name: 'Thunderstrike', baseRank: 1, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'Reflex', dice: 1, sides: 12, heightenDice: 1, extraDice: 1, extraSides: 4, extraHeightenDice: 1 }),
  HydraulicPush: spell({ name: 'Hydraulic Push', baseRank: 1, rangeFeet: 60, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 3, sides: 6, heightenDice: 2, knockback: true }),
  NoiseBlast: spell({ name: 'Noise Blast', baseRank: 2, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'Fortitude', dice: 2, sides: 10, heightenDice: 1 }),
  BlazingBolt: spell({ name: 'Blazing Bolt', baseRank: 2, rangeFeet: 60, area: 'TwoTargets', areaFeet: 0, defense: 'SpellAttack', dice: 4, sides: 6, heightenDice: 2 }),
  VomitSwarm: spell({ name: 'Vomit Swarm', baseRank: 2, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 2, sides: 8, heightenDice: 1 }),
  Fireball: spell({ name: 'Fireball', baseRank: 3, rangeFeet: 500, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 6, heightenDice: 2 }),
  LightningBolt: spell({ name: 'Lightning Bolt', baseRank: 3, rangeFeet: 120, area: 'Line', areaFeet: 120, defense: 'Reflex', dice: 4, sides: 12, heightenDice: 1 }),
  VisionOfDeath: spell({ name: 'Vision of Death', baseRank: 4, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'Will', dice: 8, sides: 6, heightenDice: 2, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 4 }),
  ChromaticRay: spell({ name: 'Chromatic Ray', baseRank: 4, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 0, sides: 0, chromaticRay: true }),
  WeaponStorm: spell({ name: 'Weapon Storm', baseRank: 4, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 4, sides: 8, heightenDice: 1, useWeaponDie: true }),
  ConeOfCold: spell({ name: 'Cone of Cold', baseRank: 5, rangeFeet: 60, area: 'Cone', areaFeet: 60, defense: 'Reflex', dice: 12, sides: 6, heightenDice: 2 }),
  ImpalingSpike: spell({ name: 'Impaling Spike', baseRank: 5, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Reflex', dice: 8, sides: 6, heightenDice: 2, exposeOnCritFail: true }),
  ConcordantChoir: spell({ name: 'Concordant Choir', baseRank: 1, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 2 }),
  Fear: spell({ name: 'Fear', baseRank: 1, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Will', dice: 0, sides: 0, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 3 }),
  Harm: spell({ name: 'Harm', baseRank: 1, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 1, sides: 8, heightenDice: 1 }),
  InnerRadianceTorrent: spell({ name: 'Inner Radiance Torrent', baseRank: 2, rangeFeet: 60, area: 'Line', areaFeet: 60, defense: 'Reflex', dice: 4, sides: 4, heightenDice: 4 }),
  SuddenBlight: spell({ name: 'Sudden Blight', baseRank: 2, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Fortitude', dice: 2, sides: 10, heightenDice: 1 }),
  HolyLight: spell({ name: 'Holy Light', baseRank: 3, rangeFeet: 120, area: 'Single', areaFeet: 0, defense: 'SpellAttack', dice: 5, sides: 6, heightenDice: 2 }),
  CrisisOfFaith: spell({ name: 'Crisis of Faith', baseRank: 3, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Will', dice: 6, sides: 6, heightenDice: 2 }),
  AgonizingDespair: spell({ name: 'Agonizing Despair', baseRank: 3, rangeFeet: 60, area: 'Single', areaFeet: 0, defense: 'Will', dice: 4, sides: 6, heightenDice: 2, frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 3 }),
  DivineWrath: spell({ name: 'Divine Wrath', baseRank: 4, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Fortitude', dice: 4, sides: 10, heightenDice: 1, basicSaveDoubleCrit: false }),
  PainfulVibrations: spell({ name: 'Painful Vibrations', baseRank: 4, rangeFeet: 100, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 8, sides: 6, heightenDice: 2 }),
  DivineImmolation: spell({ name: 'Divine Immolation', baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 6, heightenDice: 1, persistentFireDice: 2, persistentFireHeightenDice: 1 }),
  ShadowBlast: spell({ name: 'Shadow Blast', baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 15, defense: 'ReflexOrWill', dice: 6, sides: 8, heightenDice: 1 }),
  RipTheSpirit: spell({ name: 'Rip the Spirit', baseRank: 5, rangeFeet: 30, area: 'Single', areaFeet: 0, defense: 'Fortitude', dice: 10, sides: 6, heightenDice: 2 }),
};

const { ForceBarrage, BreatheFire, Thunderstrike, HydraulicPush, NoiseBlast, BlazingBolt, VomitSwarm, Fireball, LightningBolt,
  VisionOfDeath, ChromaticRay, WeaponStorm, ConeOfCold, ImpalingSpike, ConcordantChoir, Fear, Harm, InnerRadianceTorrent,
  SuddenBlight, HolyLight, CrisisOfFaith, AgonizingDespair, DivineWrath, PainfulVibrations, DivineImmolation, ShadowBlast,
  RipTheSpirit } = SPELLS;

/** Spells each class prepares, by rank. Slots are filled by cycling through the list. */
const PREPARATIONS: Record<string, SpellSpec[][]> = {
  Wizard: [[], [ForceBarrage, BreatheFire, Thunderstrike], [NoiseBlast, BlazingBolt, VomitSwarm],
    [Fireball, LightningBolt, ForceBarrage], [VisionOfDeath, Fireball, ChromaticRay], [ConeOfCold, ForceBarrage, ImpalingSpike]],
  Cleric: [[], [ConcordantChoir, Fear, Harm], [NoiseBlast, InnerRadianceTorrent, SuddenBlight],
    [HolyLight, CrisisOfFaith, AgonizingDespair], [DivineWrath, PainfulVibrations, HolyLight], [DivineImmolation, ShadowBlast, RipTheSpirit]],
  Magus: [[], [ForceBarrage, HydraulicPush], [BlazingBolt, BreatheFire],
    [LightningBolt, ForceBarrage], [WeaponStorm, Fireball], [ConeOfCold, ForceBarrage]],
};

/** A spell prepared in one or more slots of a rank. */
export class PreparedEntry {
  constructor(readonly spell: SpellSpec, readonly rank: number, public remaining: number) {}
}

/** A prepared spell matched to an option name, with the actions spent on it. */
export interface PreparedMatch { entry: PreparedEntry; cost: number }

export const isAreaSpell = (spec: SpellSpec) => spec.area === 'Burst' || spec.area === 'Cone' || spec.area === 'Line';

/** Missiles fired by Force Barrage. */
export const shards = (rank: number, actions: number) => actions * Math.trunc((rank + 1) / 2);

/** The action name of a prepared spell, such as "Fireball R3" or "Force Barrage 2 R1". */
export const optionName = (spec: SpellSpec, rank: number, cost: number) =>
  spec.variableActions ? `${spec.name} ${cost} R${rank}` : `${spec.name} R${rank}`;

/** The spells a hero has prepared. Built from their slots the first time it is needed. */
export function getPrepared(e: Encounter, unit: Combatant): PreparedEntry[] {
  const table = unit.hostile ? undefined : PREPARATIONS[unit.name];
  if (!table) return [];
  const existing = e.prepared.get(unit.id);
  if (existing) return existing;
  const list: PreparedEntry[] = [];
  for (let rank = 1; rank <= 5; rank++) {
    const pool = table[rank];
    // A harmful font fills its extra slots of the highest rank with Harm.
    const font = unit.subclass.endsWith(HARMFUL) && rank === e.rank ? Object.values(chassisFor(unit.name, e.level, unit.subclass).bonusSpellSlots)[0] : 0;
    const slots = unit.slots[rank] - font;
    pool.forEach((spec, i) => {
      const count = Math.floor(slots / pool.length) + (i < slots % pool.length ? 1 : 0);
      const extra = spec === Harm ? font : 0;
      if (count + extra > 0) list.push(new PreparedEntry(spec, rank, count + extra));
    });
    if (font > 0 && !pool.includes(Harm)) list.push(new PreparedEntry(Harm, rank, font));
  }
  e.prepared.set(unit.id, list);
  return list;
}

/** A hero's remaining prepared spells by rank, or an empty string. */
export function describePreparation(e: Encounter, unit: Combatant): string {
  const entries = getPrepared(e, unit);
  const groups: string[] = [];
  for (let rank = 1; rank <= 5; rank++) {
    if (unit.slots[rank] <= 0) continue;
    const items = entries.filter(p => p.rank === rank && p.remaining > 0)
      .map(p => (p.remaining > 1 ? `${p.spell.name} ×${p.remaining}` : p.spell.name));
    if (items.length > 0) groups.push(`R${rank}: ${items.join(', ')}`);
  }
  return groups.join(' · ');
}

/** Find the prepared spell an option name refers to. */
export function tryMatchPrepared(entries: PreparedEntry[], caster: Combatant, name: string): PreparedMatch | null {
  for (const entry of entries) {
    if (entry.remaining <= 0 || caster.slots[entry.rank] <= 0) continue;
    for (const cost of entry.spell.variableActions ? [1, 2, 3] : [2])
      if (name === optionName(entry.spell, entry.rank, cost)) return { entry, cost };
  }
  return null;
}

/** Lose a prepared spell and its slot when casting it is disrupted. */
export function losePrepared(e: Encounter, name: string): void {
  const a = e.active;
  const match = tryMatchPrepared(getPrepared(e, a), a, name);
  if (!match) return;
  match.entry.remaining--;
  a.slots[match.entry.rank] = Math.max(0, a.slots[match.entry.rank] - 1);
}

/** The spell an option casts, whether prepared or from the Wizard's bonded item, split slot or scrolls. */
export function findSpell(e: Encounter, name: string): { spell: SpellSpec; rank: number; cost: number } | null {
  const a = e.active;
  const match = tryMatchPrepared(getPrepared(e, a), a, name);
  if (match) return { spell: match.entry.spell, rank: match.entry.rank, cost: match.cost };
  return a.name === 'Wizard' ? wizardSpellFor(e, name) : null;
}

/** Every square a spell can usefully be aimed at. */
export function spellAims(e: Encounter, a: Combatant, spell: SpellSpec): Square[] {
  const spec = shapeSpell(e, spell);
  const reachable = (c: Square) => c.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, c);
  if (!isAreaSpell(spec)) return e.order.filter(u => u.hostile !== a.hostile && u.hp > 0).map(u => u.at).filter(reachable);
  return e.board.cells().filter(c => reachable(c) && resolveSpellTargets(e, a, spec, c).some(v => v.hostile));
}

/** Options for casting each prepared spell. */
export function* preparedOptions(e: Encounter): Generator<Option> {
  const a = e.active;
  if (e.actions === 0 || e.result || a.hostile) return;
  const entries = getPrepared(e, a);
  for (let rank = 5; rank >= 1; rank--) {
    if (a.slots[rank] <= 0) continue;
    for (const entry of entries) {
      if (entry.rank !== rank || entry.remaining <= 0) continue;
      const spec = entry.spell;
      const targets = spellAims(e, a, spec);
      const cost = e.castCost(2, rank);
      if (spec.variableActions) {
        const most = Math.min(3, e.actions + (cost === 1 ? 1 : 0));
        for (let n = 1; n <= most; n++) yield { name: optionName(spec, rank, n), cost: e.castCost(n, rank), targets };
      } else if (e.actions >= cost) {
        yield { name: optionName(spec, rank, 2), cost, targets };
      }
    }
  }
}

/** Apply the pending Reach Spell or Widen Spell to a spell. */
export function shapeSpell(e: Encounter, spec: SpellSpec): SpellSpec {
  if (e.shape === 'Reach Spell' && spec.area !== 'Cone' && spec.area !== 'Line')
    return { ...spec, rangeFeet: spec.rangeFeet + 30 };
  if (e.shape !== 'Widen Spell') return spec;
  let increase = 0;
  if (spec.area === 'Burst') increase = spec.areaFeet >= 10 ? 5 : 0;
  else if (spec.area === 'Line') increase = spec.areaFeet >= 30 ? 10 : 5;
  else if (spec.area === 'Cone') increase = 5;
  return { ...spec, areaFeet: spec.areaFeet + increase, rangeFeet: spec.rangeFeet + (spec.area === 'Burst' ? 0 : increase) };
}

/** Every creature a spell would affect at this square, including allies in its area. */
export function previewSpell(e: Encounter, name: string, at: Square): Combatant[] {
  const a = e.active;
  const match = findSpell(e, name);
  if (!match) return [];
  const spec = shapeSpell(e, match.spell);
  if (at.feet(a.at) > spec.rangeFeet || !e.board.lineOfEffect(a.at, at)) return [];
  return resolveSpellTargets(e, a, spec, at);
}

/** Cast a prepared spell, spending its slot. */
export function castPrepared(e: Encounter, name: string, at: Square): boolean {
  const a = e.active;
  if (e.result || a.hostile) return false;
  const match = tryMatchPrepared(getPrepared(e, a), a, name);
  if (!match) return false;
  const { entry, cost } = match;
  const spec = shapeSpell(e, entry.spell);
  if (at.feet(a.at) > spec.rangeFeet) return false;
  const targets = resolveSpellTargets(e, a, spec, at);
  if (targets.length === 0) return false;

  entry.remaining--;
  wizardOnPreparedCast(e, a, entry.spell, entry.rank);
  a.slots[entry.rank] = Math.max(0, a.slots[entry.rank] - 1);
  if (a.name === 'Magus') e.canCascade = true;
  const { rank } = entry;
  const heighten = Math.max(0, rank - spec.baseRank);
  if (spec.defense === 'AutoHit') fireShards(e, a, spec, rank, cost, at);
  else if (spec.defense === 'SpellAttack') resolveSpellAttacks(e, a, spec, rank, heighten, targets);
  else resolveSaveSpell(e, a, spec, rank, heighten, targets, at);
  return true;
}

/** Resolve Force Barrage, splitting its shards between the chosen targets. */
export function fireShards(e: Encounter, a: Combatant, spec: SpellSpec, rank: number, cost: number, at: Square): void {
  const count = shards(rank, cost);
  e.history.push(`${spec.name} R${rank} · ${count} ${count === 1 ? 'shard' : 'shards'}`);
  const perSquare = new Map<Square, number>();
  for (const square of e.aims ?? new Array<Square>(count).fill(at)) perSquare.set(square, (perSquare.get(square) ?? 0) + 1);
  for (const [square, hits] of perSquare) {
    const victim = e.order.find(u => u.hostile && u.at === square && u.hp > 0)!;
    damage(e, victim, wizardAdjustSpellDamage(e, a, victim, spec, e.roll(spec.sides, hits) + hits), false, false);
    wizardAfterSpellDamage(e, a, victim);
  }
}

/** The creatures a spell affects when aimed at a square. */
export function resolveSpellTargets(e: Encounter, caster: Combatant, spec: SpellSpec, at: Square): Combatant[] {
  const { board } = e;
  const foes = e.order.filter(u => u.hostile !== caster.hostile && u.hp > 0 && board.lineOfEffect(caster.at, u.at));
  const selective = spec.name === 'Divine Wrath' || spec.name === 'Divine Immolation';
  const creatures = e.order.filter(u => u.hp > 0 && (!selective || u.hostile !== caster.hostile));
  switch (spec.area) {
    case 'Single': return foes.filter(u => u.at === at).slice(0, 1);
    case 'TwoTargets': {
      const primary = foes.find(u => u.at === at);
      if (!primary) return [];
      const second = foes.filter(u => u !== primary && u.at.feet(caster.at) <= spec.rangeFeet && (e.aims === null || e.aims.includes(u.at)))
        .sort((x, y) => x.at.feet(at) - y.at.feet(at) || x.id - y.id)[0];
      return second ? [primary, second] : [primary];
    }
    case 'Burst': return creatures.filter(u => u.at.feet(at) <= spec.areaFeet && board.lineOfEffect(at, u.at));
    default: {
      if (at === caster.at) return [];
      const inArea = spec.area === 'Cone' ? inCone : inLine;
      return creatures.filter(u => u !== caster && inArea(caster.at, at, u.at, spec.areaFeet) && board.lineOfEffect(caster.at, u.at));
    }
  }
}

function inCone(origin: Square, aim: Square, candidate: Square, feet: number): boolean {
  if (candidate === origin || origin.feet(candidate) > feet) return false;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, cx = candidate.x - origin.x, cy = candidate.y - origin.y;
  const dot = dx * cx + dy * cy;
  return dot > 0 && dot >= Math.abs(dx * cy - dy * cx);
}

function inLine(origin: Square, aim: Square, candidate: Square, feet: number): boolean {
  if (candidate === origin || origin.feet(candidate) > feet) return false;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, cx = candidate.x - origin.x, cy = candidate.y - origin.y;
  const cross = dx * cy - dy * cx;
  return dx * cx + dy * cy > 0 && 4 * cross * cross <= dx * dx + dy * dy;
}

/** Every square inside a spell's area when aimed at a square, for the board highlight. */
export function spellArea(e: Encounter, name: string, at: Square): Square[] {
  const a = e.active;
  const match = findSpell(e, name);
  if (!match) return [];
  const spec = shapeSpell(e, match.spell);
  if (!isAreaSpell(spec) || at.feet(a.at) > spec.rangeFeet || !e.board.lineOfEffect(a.at, at)) return [];
  if (spec.area === 'Burst') return e.board.cells().filter(c => c.feet(at) <= spec.areaFeet && e.board.lineOfEffect(at, c));
  if (at === a.at) return [];
  const inArea = spec.area === 'Cone' ? inCone : inLine;
  return e.board.cells().filter(c => inArea(a.at, at, c, spec.areaFeet) && e.board.lineOfEffect(a.at, c));
}

const CHROMATIC_RAYS = [['Red fire', 30, 'Fire'], ['Orange acid', 40, 'Other'], ['Yellow electricity', 50, 'Other'], ['Green poison', 25, 'Poison']] as const;

/** Resolve a spell that uses spell attack rolls. */
export function resolveSpellAttacks(e: Encounter, caster: Combatant, spec: SpellSpec, _rank: number, heighten: number, targets: Combatant[]): void {
  const mod = caster.dc - 10 - caster.frightened + attackPenalty(e.attacks);
  const dice = spec.dice + heighten * spec.heightenDice;
  for (const victim of targets) {
    const die = e.roll(20);
    const cover = Math.max(0, coverBonus(e, caster.at, victim, true) - victim.shield);
    const degree = e.check(die, mod, victim.ac + wizardSpellAttackAcMod(e, caster, victim) + cover);
    if (degree < Degree.Success) continue;
    const crit = degree === Degree.CriticalSuccess;
    const multiplier = crit ? 2 : 1;
    let dealt: number;
    if (spec.chromaticRay) {
      const [label, base, kind] = CHROMATIC_RAYS[e.roll(4) - 1];
      e.history.push(`Chromatic Ray · ${label}`);
      dealt = adjust(e, victim, kind, base * multiplier);
    } else {
      dealt = adjust(e, victim, spellKind(spec.name), e.roll(spec.sides, dice) * multiplier);
    }
    damage(e, victim, wizardAdjustSpellDamage(e, caster, victim, spec, dealt), false, crit);
    wizardAfterSpellDamage(e, caster, victim);
    if (spec.knockback && victim.hp > 0) pushAway(e, caster.at, victim, crit ? 2 : 1);
  }
  // Blazing Bolt: the multiple attack penalty increases only after every ray resolves.
  e.attacks += targets.length;
}

function saveModifier(spec: SpellSpec, victim: Combatant): number {
  switch (spec.defense) {
    case 'Fortitude': return victim.fort;
    case 'Will': return victim.will;
    case 'ReflexOrWill': return Math.max(victim.reflex, victim.will);
    default: return victim.reflex;
  }
}

/** Resolve a spell that each target resists with a saving throw. */
export function resolveSaveSpell(e: Encounter, caster: Combatant, spec: SpellSpec, rank: number, heighten: number, targets: Combatant[], aim: Square | null = null): void {
  const area = isAreaSpell(spec);
  if (area) e.history.push(`${spec.name} R${rank} · ${spec.areaFeet} ft ${spec.area.toLowerCase()} (${targets.length})`);
  let amount = 0;
  const dice = spec.dice + heighten * spec.heightenDice;
  if (dice > 0) {
    let sides = spec.useWeaponDie ? caster.sides : spec.sides;
    if (spec.name === 'Harm' && caster.has('Harming Hands')) sides = 10;
    amount = e.roll(sides, dice);
  }
  const extraDice = spec.extraDice + heighten * spec.extraHeightenDice;
  if (extraDice > 0) amount += e.roll(spec.extraSides, extraDice);
  const dc = caster.dc - caster.frightened;
  const persistDice = spec.persistentFireDice > 0 ? spec.persistentFireDice + heighten * spec.persistentFireHeightenDice : 0;

  for (const victim of targets) {
    let mod = saveModifier(spec, victim) - victim.frightened;
    if (spec.defense === 'Reflex' && area)
      mod += coverBonus(e, spec.area === 'Burst' ? aim ?? caster.at : caster.at, victim, true, true);
    const die = e.roll(20);
    const save = e.check(die, mod + wizardTargetSaveMod(e, caster, victim), dc);
    if (amount > 0) {
      const base = spec.basicSaveDoubleCrit ? basicSave(amount, save) : Math.min(amount, basicSave(amount, save));
      const dealt = wizardAdjustSpellDamage(e, caster, victim, spec, adjust(e, victim, spellKind(spec.name), base));
      damage(e, victim, dealt, false, save === Degree.CriticalFailure);
      wizardAfterSpellDamage(e, caster, victim);
      clericOnSaveSpellDamage(e, caster, spec.name, rank, victim, dealt, save);
    }
    if (victim.hp > 0) applySpellRiders(e, spec, victim, save, persistDice);
  }
}

function applySpellRiders(e: Encounter, spec: SpellSpec, victim: Combatant, save: Degree, persistDice: number): void {
  const fear = [spec.frightenedCritFailure, spec.frightenedFailure, spec.frightenedSuccess, 0][save];
  if (fear > 0) {
    victim.frightened = Math.max(victim.frightened, fear);
    e.history.push(`${victim.name} · Frightened ${victim.frightened}`);
  }
  if (spec.exposeOnCritFail && save === Degree.CriticalFailure) {
    victim.exposed = true;
    e.history.push(`${victim.name} · Off-guard`);
  }
  if (persistDice === 0 || save > Degree.Failure) return;
  const applied = save === Degree.CriticalFailure ? persistDice * 2 : persistDice;
  if (applied * 7 <= victim.fireDice * (victim.fireSides + 1)) return;
  victim.fireDice = applied;
  victim.fireSides = 6;
  e.history.push(`${victim.name} · Persistent fire ${applied}d6`);
}

/** Push a creature directly away from a square, one step at a time, stopping at obstacles. */
export function pushAway(e: Encounter, origin: Square, target: Combatant, steps: number): void {
  const start = target.at.feet(origin);
  for (let s = 0; s < steps; s++) {
    const from = target.at;
    const occupied = new Set(e.order.filter(u => u !== target && (!u.hostile || u.hp > 0)).map(u => u.at));
    const dirX = Math.sign(from.x - origin.x), dirY = Math.sign(from.y - origin.y);
    const along = (p: Square) => (p.x - from.x) * dirX + (p.y - from.y) * dirY;
    const next = [...e.board.moves(from, 10, false, occupied, new Set()).keys()]
      .filter(p => p.feet(from) === 5 && p.feet(origin) > from.feet(origin))
      .sort((p, q) => along(q) - along(p) || q.feet(origin) - p.feet(origin))[0];
    if (!next) break;
    target.at = next;
  }
  const pushed = target.at.feet(origin) - start;
  if (pushed > 0) e.history.push(`${target.name} · Pushed ${pushed} ft`);
}
