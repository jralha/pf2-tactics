import { animistAfterCast, animistSpellEnded, apparitionMatch, channeled, EXPANSION as SPREADING, grasp, GRASPING, isSpiritual, spendApparition, VESSEL_SPELLS } from './animist';
import { APPARITION_SPELLS } from './apparitionSpells';
import { chassisFor } from './chassis';
import { attackPenalty, basicSave, Degree } from './checks';
import { clericOnSaveSpellDamage, clericShieldOfFaith } from './cleric';
import { adjust, attackDie, coverBonus, damage, isOffGuard, seesTarget } from './combat';
import type { Combatant } from './combatant';
import { type DamageKind, spellKind } from './defenses';
import { DOMAIN_SPELLS } from './domainSpells';
import { druidShapeSpell, druidSpells, druidThunderclap, ORDER_SPELLS } from './druid';
import { afflict, cure, refreshGround } from './effects';
import type { Encounter } from './encounter';
import { sq, type Square } from './grid';
import { GRIMOIRE, patch, SPELLS } from './grimoire';
import { IMPULSES } from './impulses';
import { impulseAttackBonus, impulseSavePenalty, kineticistSpell } from './kineticist';
import { accompanied, COMPOSITIONS } from './bard';
import { CHAMPION_SPELLS } from './champion';
import { attackBonus, classPenalty, classSpells, focusPool, onResisted, saveBonus, settledAttack } from './hooks';
import { MONK_SPELLS } from './monk';
import { RANGER_SPELLS } from './ranger';
import { isSpontaneous, museSpell, repertoire } from './repertoire';
import { settleSave } from './saves';
import { overhear, restoreCommunity, SCHOOL_SPELLS, schoolRanks, schoolSpell, swayedPenalty } from './schools';
import { atCost, type Cast, costsOf, type SpellSpec, type Tradition } from './spec';
import { HARMFUL } from './subclasses';
import { extraCantrips, ordinarySlots, type Preparation, staffOf } from './theses';
import type { Option } from './types';
import { wizardAdjustSpellDamage, wizardAfterSpellDamage, wizardOnCantrip, wizardOnPreparedCast, wizardSpellFor, wizardSpellAttackAcMod, wizardTargetSaveMod } from './wizard';

export { SPELLS } from './grimoire';
export type { SpellSpec } from './spec';

const TRADITION: Record<string, Tradition> = { Wizard: 'arcane', Magus: 'arcane', Cleric: 'divine', Druid: 'primal', Animist: 'divine', Bard: 'occult' };
/** Cantrips a class always has through its own actions. */
const BUILT_IN: Record<string, string[]> = { Wizard: ['Electric Arc', 'Frostbite'], Cleric: ['Divine Lance'], Magus: ['Ignition'] };
const EXPANSION: Record<string, string[]> = { Wizard: ['Telekinetic Projectile'], Cleric: ['Daze', 'Void Warp'] };
const CANTRIPS_PREPARED = 5;
/** Fewer for an Animist, who has more from apparitions. */
const FEWER_CANTRIPS: Record<string, number> = { Animist: 2 };

/** Spells each class prepares unless the player chooses others, by rank. Slots are filled by cycling through the list. */
const PREPARATIONS: Record<string, string[][]> = {
  Wizard: [[], ['Force Barrage', 'Breathe Fire', 'Thunderstrike'], ['Noise Blast', 'Blazing Bolt', 'Vomit Swarm'],
    ['Fireball', 'Lightning Bolt', 'Force Barrage'], ['Vision of Death', 'Fireball', 'Chromatic Ray'], ['Howling Blizzard', 'Force Barrage', 'Impaling Spike']],
  Cleric: [[], ['Concordant Choir', 'Fear', 'Harm'], ['Noise Blast', 'Inner Radiance Torrent', 'Sudden Blight'],
    ['Holy Light', 'Crisis of Faith', 'Agonizing Despair'], ['Divine Wrath', 'Painful Vibrations', 'Holy Light'], ['Divine Immolation', 'Shadow Blast', 'Rip the Spirit']],
  Magus: [[], ['Force Barrage', 'Hydraulic Push'], ['Blazing Bolt', 'Breathe Fire'],
    ['Lightning Bolt', 'Force Barrage'], ['Weapon Storm', 'Fireball'], ['Howling Blizzard', 'Force Barrage']],
  Druid: [[], ['Heal', 'Pummeling Rubble', 'Thunderstrike'], ['Acid Grip', 'Heal', 'Entangling Flora'],
    ['Fireball', 'Slow', 'Heal'], ['Hydraulic Torrent', 'Heal', 'Ice Storm'], ['Howling Blizzard', 'Lightning Storm', 'Heal']],
  Animist: [[], ['Heal', 'Bless'], ['Spiritual Armament', 'Heal'], ['Heroism', 'Heal'], ['Divine Wrath', 'Heal'], ['Divine Immolation', 'Heal']],
  // A Bard knows each of these once, so the lists are longer.
  Bard: [[], ['Soothe', 'Fear', 'Biting Words', 'Concordant Choir', 'Bless'], ['Blistering Invective', 'Laughing Fit', 'Inner Radiance Torrent', 'Invisibility', 'Stupefy'],
    ['Slow', 'Haste', 'Roaring Applause', 'Agonizing Despair', 'Heroism'], ['Vision of Death', 'Confusion', 'Shadow Strike', 'Fly', 'Flicker'], ['Synesthesia', 'Synaptic Pulse', 'Wave of Despair', 'Shock and Awe', 'Invoke Spirits']],
};
const SUGGESTED_CANTRIPS: Record<string, string[]> = {
  Wizard: ['Caustic Blast', 'Live Wire', 'Gale Blast'],
  Cleric: ['Haunting Hymn', 'Guidance', 'Forbidding Ward', 'Needle Darts'],
  Magus: ['Gouging Claw', 'Caustic Blast', 'Live Wire', 'Slashing Gust'],
  Druid: ['Electric Arc', 'Ignition', 'Caustic Blast', 'Frostbite', 'Guidance'],
  Animist: ['Haunting Hymn', 'Guidance'],
  Bard: ['Needle Darts', 'Haunting Hymn', 'Shield', 'Guidance', 'Telekinetic Projectile', 'Void Warp', 'Daze'],
};

let index: Map<string, SpellSpec> | null = null;
/** A spell by name, including focus spells and a Kineticist's impulses. */
export function spellNamed(name: string): SpellSpec | undefined {
  index ??= new Map([...GRIMOIRE, ...ORDER_SPELLS, ...IMPULSES, ...CHAMPION_SPELLS, ...MONK_SPELLS, ...RANGER_SPELLS, ...COMPOSITIONS, ...SCHOOL_SPELLS, ...VESSEL_SPELLS, ...APPARITION_SPELLS, ...DOMAIN_SPELLS].map(s => [s.name, s]));
  return index.get(name);
}

// --- Choosing spells ----------------------------------------------------------------------------

export const isCaster = (className: string): boolean => className in TRADITION;
const byName = (a: SpellSpec, b: SpellSpec) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** The spells of a tradition. Apparitions teach some that other classes can learn as well. */
const listed = (): SpellSpec[] => [...GRIMOIRE, ...APPARITION_SPELLS];

/** Spells a class can prepare or learn in a slot of this rank. */
export const spellsFor = (className: string, rank: number): SpellSpec[] =>
  listed().filter(s => !s.cantrip && s.baseRank <= rank && s.traditions.includes(TRADITION[className])).sort((a, b) => b.baseRank - a.baseRank || byName(a, b));

/** Cantrips a class can add to the ones it always has. */
export const cantripsFor = (className: string): SpellSpec[] =>
  listed().filter(s => s.cantrip && s.traditions.includes(TRADITION[className]) && !BUILT_IN[className]?.includes(s.name) && !(className === 'Wizard' && s.name === 'Shield')).sort(byName);

/** Cantrips from the other traditions, for a hero with Adapted Cantrip. */
export const adaptable = (className: string): SpellSpec[] =>
  listed().filter(s => s.cantrip && s.traditions.length > 0 && !s.traditions.includes(TRADITION[className]) && !BUILT_IN[className]?.includes(s.name)).sort(byName);

/** How many cantrips a class chooses. */
export const cantripChoices = (className: string, plan: Preparation = {}): number => (isCaster(className) ? (FEWER_CANTRIPS[className] ?? CANTRIPS_PREPARED) - (BUILT_IN[className]?.length ?? 0) + extraCantrips(className, plan) : 0);

/** Cantrips a class always has on top of the ones it chooses. */
export const builtInCantrips = (className: string): string[] => BUILT_IN[className] ?? [];

/** Slots of each rank that the player fills, leaving out a Cleric's font and a Wizard's curriculum. */
export const slotsFor = (className: string, level: number, subclass: string, plan: Preparation = {}): Record<number, number> => (isCaster(className) ? ordinarySlots(className, level, subclass, plan) : {});

/** The spells that fill a rank's slots: the player's choices first, then the suggested list. A Bard learns as many spells as there are slots, each once. */
export function slotList(className: string, rank: number, slots: number, chosen: readonly string[] = [], subclass = ''): string[] {
  const pool = PREPARATIONS[className][rank] ?? [];
  const list = chosen.slice(0, slots);
  if (isSpontaneous(className)) {
    const taught = rank === 1 ? museSpell(className, subclass) : '';
    return [...list, ...pool.filter(name => name !== taught && !list.includes(name))].slice(0, slots);
  }
  for (let i = 0; list.length < slots; i++) list.push(pool[i % pool.length]);
  return list;
}

/** The cantrips chosen, or the suggested ones up to a limit. */
export const cantripList = (className: string, chosen?: readonly string[] | null, most = Infinity): string[] => [...(chosen ?? (SUGGESTED_CANTRIPS[className] ?? []).slice(0, most))];

/** Problems with the spells chosen for a hero. */
export function validateSpells(className: string, level: number, subclass: string, _feats: string[], spells: Record<string, string[]> = {}, cantrips?: string[], adapted = 0, plan: Preparation = {}): string[] {
  const errors: string[] = [], slots = slotsFor(className, level, subclass, plan), most = cantripChoices(className, plan);
  for (const [key, names] of Object.entries(spells)) {
    const rank = Number(key);
    if (names.length === 0) continue;
    if (names.length > (slots[rank] ?? 0)) errors.push(`${className} has ${slots[rank] ?? 0} spell slots of rank ${key}, not ${names.length}.`);
    const legal = isCaster(className) ? spellsFor(className, rank) : [];
    for (const name of names) if (!legal.some(s => s.name === name)) errors.push(`${className} cannot prepare '${name}' at rank ${key}.`);
    if (isSpontaneous(className) && (new Set(names).size < names.length || (rank === 1 && names.includes(museSpell(className, subclass))))) errors.push(`A ${className} learns each spell of rank ${key} once.`);
  }
  if (cantrips) {
    const legal = isCaster(className) ? cantripsFor(className) : [];
    if (cantrips.length > most || new Set(cantrips).size !== cantrips.length) errors.push(`${className} can prepare ${most} different cantrips.`);
    const foreign = cantrips.filter(name => !legal.some(s => s.name === name)), borrowed = foreign.map(name => adaptable(className).find(s => s.name === name));
    if (foreign.length > adapted || borrowed.some(s => !s)) for (const name of foreign) errors.push(`${className} cannot prepare the cantrip '${name}'.`);
    // Adaptive Adept draws on the same tradition as Adapted Cantrip.
    else if (borrowed.length > 1 && !borrowed[0]!.traditions.some(t => borrowed.every(s => s!.traditions.includes(t)))) errors.push('Both adapted cantrips must come from one tradition.');
  }
  return errors;
}

// --- Prepared spells ----------------------------------------------------------------------------

/** A spell prepared in one or more slots of a rank. */
export class PreparedEntry {
  /** `known` is for a Bard's spells, which stay in the repertoire while slots are left. */
  constructor(readonly spell: SpellSpec, readonly rank: number, public remaining: number, readonly known = false) {}
}

/** A prepared spell matched to an option name, with the actions spent on it. */
export interface PreparedMatch { entry: PreparedEntry; cost: number }

export const isAreaSpell = (spec: SpellSpec) => spec.area !== 'Single' && spec.area !== 'TwoTargets';

/** Missiles fired by Force Barrage. */
export const shards = (rank: number, actions: number) => actions * Math.trunc((rank + 1) / 2);

/** The action name of a prepared spell, such as "Fireball R3" or "Force Barrage 2 R1". */
export const optionName = (spec: SpellSpec, rank: number, cost: number) =>
  spec.variableActions ? `${spec.name} ${cost} R${rank}` : `${spec.name} R${rank}`;

/** The spells a hero has prepared. Built from their slots the first time it is needed. */
export function getPrepared(e: Encounter, unit: Combatant): PreparedEntry[] {
  if (unit.hostile || !isCaster(unit.name)) return [];
  const existing = e.prepared.get(unit.id);
  if (existing) return existing;
  if (isSpontaneous(unit.name)) {
    const { spells, signatures, studied } = e.builds[unit.name]!, feats = unit.build!.selectedFeats.map(f => f.name);
    const known = repertoire(unit.name, e.level, unit.subclass, { spells, signatures, studied, feats }).map(({ name, rank }) => new PreparedEntry(spellNamed(name)!, rank, 1, true));
    e.prepared.set(unit.id, known);
    return known;
  }
  const list: PreparedEntry[] = [], ranks = schoolRanks(unit.name, unit.subclass, e.level);
  for (let rank = 1; rank <= 5; rank++) {
    // A harmful font fills its extra slots of the highest rank with Harm.
    const font = unit.subclass.endsWith(HARMFUL) && rank === e.rank ? Object.values(chassisFor(unit.name, e.level, unit.subclass).bonusSpellSlots)[0] : 0;
    const counts = new Map<string, number>();
    // A Wizard has one more slot of each rank for the curriculum.
    const taught = ranks.includes(rank) ? schoolSpell(unit.subclass, rank, unit.chosenSchool).name : null;
    for (const name of slotList(unit.name, rank, unit.slots[rank] - font - (taught ? 1 : 0), unit.chosenSpells[rank])) counts.set(name, (counts.get(name) ?? 0) + 1);
    if (taught) counts.set(taught, (counts.get(taught) ?? 0) + 1);
    if (font > 0) counts.set(SPELLS.Harm.name, (counts.get(SPELLS.Harm.name) ?? 0) + font);
    for (const [name, count] of counts) list.push(new PreparedEntry(spellNamed(name)!, rank, count));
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
    if (items.length > 0) groups.push(`R${rank}${isSpontaneous(unit.name) ? ` (${unit.slots[rank]} left)` : ''}: ${items.join(', ')}`);
  }
  return groups.join(' · ');
}

/** Find the prepared spell an option name refers to. */
export function tryMatchPrepared(entries: PreparedEntry[], caster: Combatant, name: string): PreparedMatch | null {
  for (const entry of entries) {
    if (entry.remaining <= 0 || caster.slots[entry.rank] <= 0) continue;
    for (const cost of costsOf(entry.spell)) if (name === optionName(entry.spell, entry.rank, cost)) return { entry, cost };
  }
  return null;
}

/** A spell that needs no slot: a cantrip, an innate spell or one cast with a Focus Point. */
export interface FreeSpell { spec: SpellSpec; rank: number; focus: boolean }

/** The cantrips, innate spells and order spells a hero can cast now. */
export function freeSpells(e: Encounter, unit: Combatant): FreeSpell[] {
  if (unit.hostile) return [];
  if (!isCaster(unit.name)) return classSpells(e, unit);
  const list = [...new Set([...cantripList(unit.name, unit.chosenCantrips, cantripChoices(unit.name, e.builds[unit.name])), ...ownCantrips(e, unit)])].map(name => ({ spec: spellNamed(name)!, rank: e.rank, focus: false }));
  return [...list, ...(unit.name === 'Druid' ? druidSpells(e, unit) : []), ...classSpells(e, unit)];
}

/** Cantrips a Wizard has from the curriculum and from a staff in hand. */
function ownCantrips(e: Encounter, unit: Combatant): string[] {
  if (unit.name !== 'Wizard') return [];
  const taught = schoolRanks(unit.name, unit.subclass, e.level).includes(0) ? [schoolSpell(unit.subclass, 0, unit.chosenSchool).name] : [];
  const staff = unit.weapon?.name === 'Staff' ? staffOf(unit.name, e.level, e.builds.Wizard).staff : null;
  return staff ? [...taught, staff.cantrip] : taught;
}

/** Whether the acting hero pays for a spell with a Focus Point. */
export function spendsFocus(e: Encounter, name: string): boolean {
  const a = e.active;
  return !tryMatchPrepared(getPrepared(e, a), a, name) && !apparitionMatch(e, a, name) && freeSpells(e, a).some(f => f.focus && f.spec.name === name);
}

/** Lose a spell and what it cost when casting it is disrupted. */
export function loseSpell(e: Encounter, name: string): void {
  const a = e.active, match = tryMatchPrepared(getPrepared(e, a), a, name);
  if (match) { spendSlot(a, match.entry); return; }
  const spirit = apparitionMatch(e, a, name);
  if (spirit) { spendApparition(e, spirit); return; }
  if (spendsFocus(e, name)) focusPool(e, a)!.focus--;
}

function spendSlot(a: Combatant, entry: PreparedEntry): void {
  if (!entry.known) entry.remaining--;
  a.slots[entry.rank] = Math.max(0, a.slots[entry.rank] - 1);
}

/** The spell an option casts, wherever it comes from. */
export function findSpell(e: Encounter, name: string): { spell: SpellSpec; rank: number; cost: number } | null {
  const a = e.active;
  if (name.startsWith(SUSTAIN)) {
    const kept = e.sustained.find(s => s.caster === a.id && s.name === name.slice(SUSTAIN.length));
    return kept ? { spell: { ...spellNamed(kept.name)!, traits: ['verbal'] }, rank: kept.rank, cost: 1 } : null;
  }
  if (name === POP) return { spell: { ...spellNamed('Blister')!, traits: ['verbal'] }, rank: e.rank, cost: 1 };
  if (a.name === 'Kineticist') return kineticistSpell(e, name);
  const match = tryMatchPrepared(getPrepared(e, a), a, name);
  if (match) return { spell: atCost(match.entry.spell, match.cost, match.entry.rank), rank: match.entry.rank, cost: match.cost };
  const spirit = apparitionMatch(e, a, name);
  if (spirit) return { spell: atCost(spirit.spec, spirit.cost, spirit.rank), rank: spirit.rank, cost: spirit.cost };
  const free = freeSpells(e, a).find(f => f.spec.name === name);
  if (free) return { spell: free.spec, rank: free.rank, cost: free.spec.actions };
  return a.name === 'Wizard' ? wizardSpellFor(e, name) : null;
}

/** Every square a spell can usefully be aimed at. */
export function spellAims(e: Encounter, a: Combatant, spell: SpellSpec): Square[] {
  if (spell.aims) return spell.aims(e, a, spell);
  const spec = shapeSpell(e, spell);
  if (spec.spaces) return spec.spaces(e, a);
  const reachable = (c: Square) => c.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, c);
  if (spec.area === 'Emanation' || spec.aim === 'self') return resolveSpellTargets(e, a, spec, a.at).some(u => spec.aim !== 'foe' || u.hostile) ? [a.at] : [];
  if (!isAreaSpell(spec))
    return e.order.filter(u => (spec.aim === 'ally' ? !u.hostile : u.hostile !== a.hostile) && canTarget(e, a, spec, u)).map(u => u.at).filter(reachable);
  const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
  return e.board.cells().filter(c => reachable(c) && !(spec.clear && taken.has(c)) && (spec.area === 'Wall' ? c !== a.at : resolveSpellTargets(e, a, spec, c).some(v => v.hostile)));
}

const canTarget = (e: Encounter, a: Combatant, spec: SpellSpec, u: Combatant): boolean =>
  (u.hp > 0 || spec.traits.includes('healing')) && (spec.fits === null || spec.fits(e, a, u));

/** Options for every spell the active hero can cast, and for Sustaining them. */
export function* spellOptions(e: Encounter): Generator<Option> {
  const a = e.active;
  if (e.result || a.hostile) return;
  const entries = getPrepared(e, a);
  for (let rank = 5; rank >= 1; rank--) {
    if (a.slots[rank] <= 0) continue;
    for (const entry of entries) {
      if (entry.rank !== rank || entry.remaining <= 0) continue;
      for (const n of costsOf(entry.spell)) {
        const cost = e.castCost(n, rank);
        if (cost <= e.actions) yield { name: optionName(entry.spell, rank, n), cost, targets: spellAims(e, a, atCost(entry.spell, n, rank)) };
      }
    }
  }
  for (const { spec, focus } of freeSpells(e, a)) {
    // Cantrip Expansion offers these on its own.
    if (EXPANSION[a.name]?.includes(spec.name) && a.has('Cantrip Expansion')) continue;
    const cost = focus ? spec.actions : e.castCost(spec.actions, 0);
    if (cost <= e.actions && !(focus && (focusPool(e, a)?.focus ?? 0) <= 0)) yield { name: spec.name, cost, targets: spellAims(e, a, spec) };
  }
  for (const kept of e.sustained) if (kept.caster === a.id && !kept.fresh && lasts(e, a, spellNamed(kept.name)!)) yield { name: SUSTAIN + kept.name, cost: e.animist.dance && isSpiritual(e, a, kept.name) ? 0 : 1, targets: sustainAims(e, a, kept) };
  const blistered = e.order.filter(u => u.hp > 0 && u.from('blistered', a));
  if (blistered.length > 0) yield { name: POP, cost: 1, targets: blistered.map(u => u.at) };
}

/** Apply the pending spellshape that changes how far or wide a spell reaches. */
export function shapeSpell(e: Encounter, spec: SpellSpec): SpellSpec {
  if (e.shape === 'Reach Spell' && (spec.area === 'Single' || spec.area === 'TwoTargets' || spec.area === 'Burst' || spec.area === 'Patch') && spec.rangeFeet > 0)
    return { ...spec, rangeFeet: spec.rangeFeet <= 5 ? 30 : spec.rangeFeet + 30 };
  if (e.shape === GRASPING && spec.area === 'Single' && spec.aim === 'foe' && spec.rangeFeet > 0) return { ...spec, rangeFeet: spec.rangeFeet <= 5 ? 30 : spec.rangeFeet + 30 };
  // Only spells without a duration can be widened.
  if ((e.shape !== 'Widen Spell' && e.shape !== SPREADING) || spec.effect || spec.after || spec.sustain) return spec;
  let increase = 0;
  if (spec.area === 'Burst') increase = spec.areaFeet >= 10 ? 5 : 0;
  else if (spec.area === 'Line' || spec.area === 'Cone') increase = spec.areaFeet > 15 ? 10 : 5;
  return { ...spec, areaFeet: spec.areaFeet + increase, rangeFeet: spec.rangeFeet + (spec.area === 'Burst' ? 0 : increase) };
}

/** Every creature a spell would affect at this square, including allies in its area. */
export function previewSpell(e: Encounter, name: string, at: Square): Combatant[] {
  const a = e.active;
  const match = findSpell(e, name);
  if (!match || name === POP) return [];
  const spec = shapeSpell(e, match.spell);
  if (at.feet(a.at) > spec.rangeFeet || !e.board.lineOfEffect(a.at, at)) return [];
  return resolveSpellTargets(e, a, spec, at);
}

// --- Casting ------------------------------------------------------------------------------------

/** Cast, Sustain or trigger a spell by its option name, spending its slot or Focus Point. False when nothing is left to target. */
export function castSpell(e: Encounter, name: string, at: Square): boolean {
  const a = e.active;
  if (e.result || a.hostile) return false;
  if (name.startsWith(SUSTAIN)) return sustain(e, a, name.slice(SUSTAIN.length), at);
  if (name === POP) return popBlister(e, a, at);
  const match = tryMatchPrepared(getPrepared(e, a), a, name);
  const spirit = apparitionMatch(e, a, name), free = match || spirit ? undefined : freeSpells(e, a).find(f => f.spec.name === name);
  const { spec: plain, rank, cost } = spirit ?? (match ? { spec: match.entry.spell, rank: match.entry.rank, cost: match.cost } : { spec: free?.spec, rank: free?.rank ?? 0, cost: free?.spec.actions ?? 0 });
  if (!plain) return false;
  const spec = channeled(e, a, plain, rank, spirit !== null || (!match && isSpiritual(e, a, plain.name)));
  const shaped = shapeSpell(e, atCost(spec, cost, rank));
  if (at.feet(a.at) > shaped.rangeFeet || (needsTarget(shaped) && resolveSpellTargets(e, a, shaped, at).length === 0)) return false;
  // A Bard can pay for an ally's spell.
  if ((spirit || match || free!.focus) && accompanied(e, a, plain.name, rank, free?.focus ?? false)) { if (match) wizardOnPreparedCast(e, a, spec, rank); else if (!spirit) clericShieldOfFaith(e, a); }
  else if (spirit) spendApparition(e, spirit);
  else if (match) { spendSlot(a, match.entry); wizardOnPreparedCast(e, a, spec, rank); }
  else if (free!.focus) { focusPool(e, a)!.focus--; clericShieldOfFaith(e, a); }
  else wizardOnCantrip(e, a, spec, rank);
  if (a.name === 'Magus') e.canCascade = true;
  if (match || spirit) overhear(e, a, spec, rank);
  const helped = match && a.name === 'Wizard' && spec.aim !== 'foe' && spec.aim !== 'space' ? resolveSpellTargets(e, a, shaped, at) : [];
  const foes = !a.hostile && spec.aim === 'foe' ? resolveSpellTargets(e, a, shaped, at) : [];
  const done = performSpell(e, a, spec, rank, cost, at);
  animistAfterCast(e, a, spec, foes, { slot: Boolean(match || spirit), again: spirit?.again ?? false });
  restoreCommunity(e, a, helped, rank);
  return done;
}

/** Zones can be laid on ground that has just emptied. */
const needsTarget = (spec: SpellSpec): boolean => !spec.aims && !(spec.defense === 'None' && isAreaSpell(spec) && spec.aim === 'foe');

/** Resolve a spell that has already been paid for. */
export function performSpell(e: Encounter, a: Combatant, base: SpellSpec, rank: number, cost: number, at: Square): boolean {
  const spec = shapeSpell(e, atCost(base, cost, rank));
  const targets = resolveSpellTargets(e, a, spec, at);
  if (needsTarget(spec) && targets.length === 0) return false;
  const up = Math.max(0, Math.trunc((rank - spec.baseRank) / spec.step));
  const cast: Cast = { e, caster: a, spec, rank, up, cost, at, targets, dealt: 0 };
  if (spec.defense === 'AutoHit') fireShards(e, a, spec, rank, cost, at);
  else if (spec.defense === 'SpellAttack') resolveSpellAttacks(cast);
  else if (spec.defense === 'None') spec.effect?.(cast);
  else resolveSaveSpell(cast);
  spec.after?.(cast);
  if (e.shape === GRASPING && spec.area === 'Single') grasp(e, a, targets);
  druidShapeSpell(cast);
  if (e.shape === 'Elemental Defense' && spec.kind === 'Fire') afflict(e, a, 'resistFire', rank * 2, 'start', { name: 'Elemental Defense' });
  if (spec.aim === 'foe') cure(a, 'invisible', undefined, 'Invisibility');
  if (spec.sustain && lasts(e, a, spec)) {
    e.sustained = [...e.sustained.filter(s => s.caster !== a.id || s.name !== spec.name), { name: spec.name, rank, caster: a.id, at, turns: spec.turns, fresh: true }];
  }
  return true;
}

/** Built-in spells that hurt one creature. */
const SINGLE_CANTRIPS = new Set(['Frostbite', 'Divine Lance', 'Ignition', 'Telekinetic Projectile', 'Force Bolt', 'Daze', 'Void Warp']);

/** Detonating Spell: a spell that hurts one creature splashes everyone beside it. */
export function detonate(e: Encounter, name: string, at: Square, cast: () => boolean): boolean {
  const match = findSpell(e, name.replace(/^(Bonded|Split|Scroll|Echo|Staff): /, ''));
  const target = e.order.find(u => u.hostile && u.hp > 0 && u.at === at);
  if (!target || name.startsWith(SUSTAIN) || name === POP || (match ? match.spell.area !== 'Single' : !SINGLE_CANTRIPS.has(name))) return cast();
  const before = target.hp + target.tempHp, done = cast();
  if (target.hp + target.tempHp >= before) return done;
  const kind = match?.spell.kind ?? spellKind(name), rank = match?.rank ?? e.rank;
  const near = e.order.filter(u => u !== target && u.hp > 0 && u.at.feet(target.at) <= 5);
  if (near.length > 0) e.history.push('Detonating Spell');
  for (const unit of near) damage(e, unit, adjust(e, unit, kind, rank), false, false);
  return done;
}

/** Resolve Force Barrage, splitting its shards between the chosen targets. */
function fireShards(e: Encounter, a: Combatant, spec: SpellSpec, rank: number, cost: number, at: Square): void {
  const count = shards(rank, cost);
  e.history.push(`${spec.name} R${rank} · ${count} ${count === 1 ? 'shard' : 'shards'}`);
  const perSquare = new Map<Square, number>();
  for (const square of e.aims ?? new Array<Square>(count).fill(at)) perSquare.set(square, (perSquare.get(square) ?? 0) + 1);
  for (const [square, hits] of perSquare) {
    const victim = e.order.find(u => u.hostile && u.at === square && u.hp > 0)!;
    damage(e, victim, wizardAdjustSpellDamage(e, a, victim, spec, e.roll(spec.sides, hits) + hits + a.level('inspired')), false, false);
    wizardAfterSpellDamage(e, a, victim);
  }
}

/** The creatures a spell affects when aimed at a square. It misses those that are out of time. */
export const resolveSpellTargets = (e: Encounter, caster: Combatant, spec: SpellSpec, at: Square): Combatant[] =>
  caughtBy(e, caster, spec, at).filter(u => u.level('stasis') === 0);

function caughtBy(e: Encounter, caster: Combatant, spec: SpellSpec, at: Square): Combatant[] {
  if (spec.gather) return spec.gather(e, caster, spec, at);
  const { board } = e;
  const foes = e.order.filter(u => u.hostile !== caster.hostile && u.hp > 0 && board.lineOfEffect(caster.at, u.at));
  if (spec.aim === 'space') return [caster];
  if (spec.aim === 'self' && spec.area === 'Single') return canTarget(e, caster, spec, caster) ? [caster] : [];
  if (spec.area === 'Single') return (spec.aim === 'ally' ? e.order.filter(u => !u.hostile && canTarget(e, caster, spec, u)) : foes).filter(u => u.at === at).slice(0, 1);
  if (spec.area === 'TwoTargets') {
    const primary = foes.find(u => u.at === at);
    if (!primary) return [];
    const second = foes.filter(u => u !== primary && u.at.feet(caster.at) <= spec.rangeFeet && (e.aims === null || e.aims.includes(u.at)))
      .sort((x, y) => x.at.feet(at) - y.at.feet(at) || x.id - y.id)[0];
    return second ? [primary, second] : [primary];
  }
  if (spec.aim !== 'foe') return e.order.filter(u => !u.hostile && u.at.feet(caster.at) <= spec.areaFeet && canTarget(e, caster, spec, u) && board.lineOfEffect(caster.at, u.at));
  const squares = new Set(areaSquares(e, caster, spec, at));
  const caught = e.order.filter(u => u.hp > 0 && squares.has(u.at) && (!spec.selective || u.hostile !== caster.hostile));
  return spec.most > 0 ? caught.sort((x, y) => x.at.feet(caster.at) - y.at.feet(caster.at)).slice(0, spec.most) : caught;
}

/** The open squares inside an area. */
export function areaSquares(e: Encounter, caster: Combatant, spec: SpellSpec, at: Square): Square[] {
  if (spec.squares) return spec.squares(e, caster, spec, at);
  const { board } = e, from = caster.at;
  switch (spec.area) {
    case 'Burst': return board.cells().filter(c => c.feet(at) <= spec.areaFeet && board.lineOfEffect(at, c));
    case 'Patch': return patch(e, at);
    case 'Wall': return wall(e, caster, spec, at);
    case 'Emanation': return board.cells().filter(c => c !== from && c.feet(from) <= spec.areaFeet && board.lineOfEffect(from, c));
    default: {
      if (at === from) return [];
      const inArea = spec.area === 'Cone' ? inCone : inLine;
      return board.cells().filter(c => inArea(from, at, c, spec.areaFeet) && board.lineOfEffect(from, c));
    }
  }
}

/** A wall through a square, across the line from its caster, until something blocks it. */
function wall(e: Encounter, caster: Combatant, spec: SpellSpec, at: Square): Square[] {
  const { board } = e, upright = Math.abs(at.x - caster.at.x) >= Math.abs(at.y - caster.at.y);
  const taken = new Set(spec.clear ? e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at) : []);
  const row = new Set(board.cells().filter(c => (upright ? c.x === at.x : c.y === at.y) && !taken.has(c)));
  const squares = [at];
  for (const step of [1, -1])
    for (let n = step; ; n += step) {
      const next = upright ? sq(at.x, at.y + n) : sq(at.x + n, at.y);
      if (!row.has(next) || squares.length >= spec.areaFeet / 5) break;
      squares.push(next);
    }
  return squares;
}

export function inCone(origin: Square, aim: Square, candidate: Square, feet: number): boolean {
  if (candidate === origin || origin.feet(candidate) > feet) return false;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, cx = candidate.x - origin.x, cy = candidate.y - origin.y;
  const dot = dx * cx + dy * cy;
  return dot > 0 && dot >= Math.abs(dx * cy - dy * cx);
}

export function inLine(origin: Square, aim: Square, candidate: Square, feet: number): boolean {
  if (candidate === origin || origin.feet(candidate) > feet) return false;
  const dx = aim.x - origin.x, dy = aim.y - origin.y, cx = candidate.x - origin.x, cy = candidate.y - origin.y;
  const cross = dx * cy - dy * cx;
  return dx * cx + dy * cy > 0 && 4 * cross * cross <= dx * dx + dy * dy;
}

/** Every square inside a spell's area when aimed at a square, for the board highlight. */
export function spellArea(e: Encounter, name: string, at: Square): Square[] {
  const a = e.active;
  const match = findSpell(e, name);
  if (!match || name === POP) return [];
  const spec = shapeSpell(e, match.spell);
  if (!isAreaSpell(spec) || at.feet(a.at) > spec.rangeFeet || !e.board.lineOfEffect(a.at, at)) return [];
  return areaSquares(e, a, spec, at);
}

const CHROMATIC_RAYS = [['Red fire', 30, 'Fire'], ['Orange acid', 40, 'Acid'], ['Yellow electricity', 50, 'Electricity'], ['Green poison', 25, 'Poison']] as const;

/** Spell damage in its two parts, which can meet different defenses. */
interface Rolled { main: number; extra: number }

function rollDamage({ e, caster, spec, up }: Cast): Rolled {
  const rolled: Rolled = { main: 0, extra: 0 };
  const dice = spec.dice + up * spec.heightenDice, extraDice = spec.extraDice + up * spec.extraHeightenDice;
  if (dice > 0) rolled.main = e.roll(spec.useWeaponDie ? caster.sides : spec.name === 'Harm' && caster.has('Harming Hands') ? 10 : spec.sides, dice);
  if (extraDice > 0) rolled.extra = e.roll(spec.extraSides, extraDice);
  // A Courageous Anthem helps every damage roll.
  if (dice > 0) rolled.main += spec.flat + caster.level('inspired');
  return rolled;
}

/** Total damage after scaling each part and applying the target's defenses. */
function settleDamage({ e, spec }: Cast, victim: Combatant, { main, extra }: Rolled, scale: (n: number) => number): number {
  const part = (kind: DamageKind, amount: number) => (amount > 0 ? adjust(e, victim, kind, amount) : 0);
  // One damage type is rounded once.
  if (!spec.extraKind || extra === 0) return part(spec.kind, scale(main + extra));
  const whole = scale(main + extra), second = Math.min(whole, scale(extra));
  return part(spec.kind, whole - second) + part(spec.extraKind, second);
}

/** Resolve a spell that uses spell attack rolls. */
function resolveSpellAttacks(c: Cast): void {
  const { e, caster, spec, targets } = c;
  const prior = e.attacks;
  for (const victim of targets) {
    if (victim.hp <= 0) continue;
    if (!seesTarget(e, caster, victim)) continue;
    const mod = caster.spellDc - 10 + Math.max(caster.level('attackStatus'), caster.level('guided')) + classPenalty(e, caster, victim, false, attackPenalty(prior), prior) +
      impulseAttackBonus(e, caster, spec, victim) + attackBonus(e, caster, victim, { weapon: false, ranged: true, profile: null, own: true });
    const die = attackDie(e, caster);
    cure(caster, 'guided');
    const covered = Math.max(0, coverBonus(e, caster.at, victim, true) - victim.shield);
    const cover = covered - Math.min(spec.pierce, covered + Math.max(victim.shield, victim.level('acCircumstance')));
    const open = !victim.prone && !victim.exposed && isOffGuard(e, caster, victim, false) ? 2 : 0;
    const degree = settledAttack(e, caster, victim, { weapon: false, ranged: true, profile: null, own: true }, spec.against ? e.check(die, mod, 10 + victim.save(spec.against), victim, spec.against)
      : e.check(die, mod, victim.ac + wizardSpellAttackAcMod(e, caster, victim) + cover - open, victim));
    if (degree >= Degree.Success) {
      const crit = degree === Degree.CriticalSuccess;
      const scale = (n: number) => n * (crit ? 2 : 1);
      let dealt: number;
      if (spec.chromaticRay) {
        const [label, base, kind] = CHROMATIC_RAYS[e.roll(4) - 1];
        e.history.push(`Chromatic Ray · ${label}`);
        dealt = adjust(e, victim, kind, scale(base));
      } else dealt = settleDamage(c, victim, rollDamage(c), scale);
      dealt = wizardAdjustSpellDamage(e, caster, victim, spec, dealt);
      damage(e, victim, dealt, false, crit);
      c.dealt += dealt;
      wizardAfterSpellDamage(e, caster, victim);
      if (spec.knockback && victim.hp > 0) pushAway(e, caster.at, victim, crit ? 2 : 1);
    }
    if (victim.hp > 0) spec.rider?.(c, victim, degree);
  }
  // Blazing Bolt: the multiple attack penalty increases only after every ray resolves.
  e.attacks += targets.length;
}

type Save = 'fort' | 'reflex' | 'will';
function saveFor(spec: SpellSpec, victim: Combatant): Save {
  switch (spec.defense) {
    case 'Fortitude': return 'fort';
    case 'Will': return 'will';
    case 'ReflexOrWill': return victim.save('will') > victim.save('reflex') ? 'will' : 'reflex';
    default: return 'reflex';
  }
}

/** Resolve a spell that each target resists with a saving throw. */
function resolveSaveSpell(c: Cast): void {
  const { e, caster, spec, rank, up, targets, at } = c;
  const area = isAreaSpell(spec);
  if (area) e.history.push(`${spec.name}${spec.cantrip || spec.focus || spec.traits.includes('impulse') ? '' : ` R${rank}`} · ${spec.areaFeet} ft ${spec.area.toLowerCase()} (${targets.length})`);
  const rolled = rollDamage(c), dc = caster.spellDc;
  const persistDice = spec.persistentFireDice > 0 ? spec.persistentFireDice + up * spec.persistentFireHeightenDice : 0;

  for (const victim of targets) {
    if (victim.hp <= 0) continue;
    const which = saveFor(spec, victim);
    let mod = victim.save(which) + (spec.saveMod?.(e, victim) ?? 0);
    if (caster.name === 'Druid' || caster.name === 'Kineticist' || caster.name === 'Ranger') mod += Math.max(0, (victim.ability('Primal Saves')?.bonus ?? 0) - victim.level('saveStatus'));
    mod += saveBonus(e, victim, { spell: !spec.traits.includes('impulse'), fear: spec.frightenedFailure > 0 }) - impulseSavePenalty(e, spec, victim) - swayedPenalty(caster, spec, victim);
    if (spec.defense === 'Reflex' && area) mod += coverBonus(e, spec.area === 'Burst' ? at : caster.at, victim, true, true);
    let save = settleSave(e, victim, which, e.check(e.roll(20), mod + wizardTargetSaveMod(e, caster, victim), dc, victim, which, true), spec.frightenedFailure > 0);
    if (spec.incapacitation && save < Degree.CriticalSuccess && (victim.monster?.level ?? e.level) > (spec.traits.includes('impulse') ? rank : 2 * rank)) {
      save++;
      e.history.push(`${victim.name} · Too powerful for ${spec.name} · ${Degree[save]}`);
    }
    onResisted(e, victim, spec, save);
    if (rolled.main + rolled.extra > 0) {
      const scale = (n: number) => (spec.basicSaveDoubleCrit ? basicSave(n, save) : Math.min(n, basicSave(n, save)));
      const dealt = wizardAdjustSpellDamage(e, caster, victim, spec, settleDamage(c, victim, rolled, scale));
      damage(e, victim, dealt, false, save === Degree.CriticalFailure);
      c.dealt += dealt;
      wizardAfterSpellDamage(e, caster, victim);
      clericOnSaveSpellDamage(e, caster, spec.name, rank, victim, dealt, save);
    }
    if (victim.hp <= 0) continue;
    applySpellRiders(e, spec, victim, save, persistDice);
    spec.rider?.(c, victim, save);
    druidThunderclap(e, caster, spec, victim, save);
    if (e.shape === 'Knockback Spell' && area && !spec.after && !spec.sustain && (which === 'reflex' || which === 'fort') && save <= Degree.Failure)
      pushAway(e, spec.area === 'Burst' ? at : caster.at, victim, save === Degree.CriticalFailure ? 2 : 1);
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
  if (target.level('stasis') > 0) return;
  const begin = target.at, start = begin.feet(origin);
  for (let s = 0; s < steps; s++) {
    const from = target.at;
    const occupied = new Set(e.order.filter(u => u !== target && (!u.hostile || u.hp > 0)).map(u => u.at));
    const dirX = Math.sign(from.x - origin.x), dirY = Math.sign(from.y - origin.y);
    const along = (p: Square) => (p.x - from.x) * dirX + (p.y - from.y) * dirY, astray = (p: Square) => Math.abs((p.x - from.x) * dirY - (p.y - from.y) * dirX);
    const next = [...e.board.moves(from, 10, false, occupied, new Set(), true).keys()]
      .filter(p => p.feet(from) === 5 && along(p) > 0 && p.feet(origin) > from.feet(origin) && p.feet(begin) <= steps * 5)
      .sort((p, q) => along(q) - along(p) || astray(p) - astray(q))[0];
    if (!next) break;
    target.at = next;
  }
  const pushed = target.at.feet(origin) - start;
  if (pushed > 0) e.history.push(`${target.name} · Pushed ${pushed} ft`);
}

// --- Sustaining ---------------------------------------------------------------------------------

export const SUSTAIN = 'Sustain: ';
const POP = 'Pop Blister';

/** A spell its caster is keeping up. */
export interface Sustained {
  name: string; rank: number; caster: number; at: Square;
  /** Turns left, up to a minute. */
  turns: number;
  /** Cast or Sustained this turn. */
  fresh: boolean;
  /** How often it has been Sustained. */
  used?: number;
}

/** Whether a Sustained spell still has something to act on. */
const lasts = (e: Encounter, a: Combatant, spec: SpellSpec): boolean =>
  spec.sustainAims || (isAreaSpell(spec) && !spec.after) || e.zones.some(z => z.name === spec.name && z.owner === a.id) ||
  e.order.some(u => u.hp > 0 && u.effects.some(x => x.name === spec.name));

function sustainAims(e: Encounter, a: Combatant, kept: Sustained): Square[] {
  const spec = spellNamed(kept.name)!;
  if (!spec.sustainAims) return [a.at];
  return spellAims(e, a, spec).filter(c => spec.sustainFeet === 0 || c.feet(kept.at) <= spec.sustainFeet);
}

function sustain(e: Encounter, a: Combatant, name: string, at: Square): boolean {
  const kept = e.sustained.find(s => s.caster === a.id && s.name === name), known = spellNamed(name);
  if (!kept || !known) return false;
  const spec = channeled(e, a, known, kept.rank, isSpiritual(e, a, name));
  kept.fresh = true;
  const point = spec.sustainAims ? at : kept.at;
  if (spec.roams || (spec.sustainAims && isAreaSpell(spec))) kept.at = at;
  const targets = spec.sustainAims || isAreaSpell(spec) ? resolveSpellTargets(e, a, spec, point) : [];
  spec.sustain?.({ e, caster: a, spec, rank: kept.rank, up: Math.max(0, Math.trunc((kept.rank - spec.baseRank) / spec.step)), cost: 1, at: point, targets, dealt: 0 });
  kept.used = (kept.used ?? 0) + 1;
  if (spec.uses > 0 && kept.used >= spec.uses) endSustained(e, [kept]);
  return true;
}

/** End the spells a caster did not Sustain this turn, and those of fallen casters. */
export function sustainEnd(e: Encounter, unit: Combatant): void {
  const ended = e.sustained.filter(s => {
    const caster = e.order.find(u => u.id === s.caster)!;
    return caster.hp <= 0 || (caster === unit && ((!s.fresh && !spellNamed(s.name)!.lingers) || --s.turns <= 0));
  });
  for (const s of e.sustained) if (s.caster === unit.id) s.fresh = false;
  endSustained(e, ended);
}

/** End Sustained spells and everything they left on creatures and the ground. */
export function endSustained(e: Encounter, ended: readonly Sustained[]): void {
  if (ended.length === 0) return;
  e.sustained = e.sustained.filter(s => !ended.includes(s));
  for (const s of ended) {
    e.zones = e.zones.filter(z => z.name !== s.name || z.owner !== s.caster);
    for (const u of e.order) u.effects = u.effects.filter(x => x.name !== s.name || (x.source !== s.caster && x.kind !== 'warded'));
    e.history.push(`${s.name} ends`);
    animistSpellEnded(e, s.name);
  }
  refreshGround(e);
}

/** Burst one of a foe's blisters: acid on it and in the 15-foot cone that catches the most foes. */
function popBlister(e: Encounter, a: Combatant, at: Square): boolean {
  const target = e.order.find(u => u.at === at && u.hp > 0 && u.from('blistered', a));
  if (!target) return false;
  const left = target.level('blistered') - 1;
  cure(target, 'blistered', a);
  if (left > 0) afflict(e, target, 'blistered', left, 'minute', { source: a, name: 'Blister' });
  const caught = (aim: Square) => e.order.filter(u => u !== target && u.hp > 0 && inCone(at, aim, u.at, 15) && e.board.lineOfEffect(at, u.at));
  const worth = (list: Combatant[]) => list.reduce((sum, u) => sum + (u.hostile ? 1 : -2), 0);
  const cone = e.board.cells().filter(c => c.feet(at) === 5).map(caught).sort((p, q) => worth(q) - worth(p))[0] ?? [];
  const amount = e.roll(6, 7);
  for (const u of [target, ...cone]) {
    const save = settleSave(e, u, 'fort', e.check(e.roll(20), u.save('fort'), a.spellDc, u, 'fort', true));
    damage(e, u, adjust(e, u, 'Acid', basicSave(amount, save)), false, save === Degree.CriticalFailure);
  }
  return true;
}
