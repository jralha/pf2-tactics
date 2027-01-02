import { chassisFor } from './chassis';
import { basicSave, Degree } from './checks';
import { clericIsUndead } from './cleric';
import { attributeDamage } from './character';
import { attack, adjust, damage, strike, targetAt } from './combat';
import type { Combatant } from './combatant';
import { confuse, idle } from './confusion';
import { type DamageKind, resolveDefense } from './defenses';
import { ignoresRough, revert, transform } from './druid';
import { afflict, CONFUSED, cure, grantTempHp, ignite, layZone, mend, refreshGround, runHazards } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { AERIAL_SHAPES, ANIMAL_SHAPES, APPARITION_KEYS, type Apparition, apparitionNamed, ELEMENTAL_SHAPES, QUIET_SPELLS } from './apparitions';
import { brokenShield, CHARM, gaze, GEOMETRY, HYPNOTIZE, leaveCube, settleHaze, SHIELD, TREE, WALL_OF_ICE } from './apparitionSpells';
import { type Blow, type ClassRules, culprit, onMoved, type Pool, surefooted } from './hooks';
import { dropWall, inTurn, kineticistOnMove } from './kineticist';
import { athletics, grappled, manoeuvrable, maneuverTargets, shoved, travel } from './maneuvers';
import { reacts } from './reactions';
import { drag, resist } from './riders';
import { atCost, type Cast, costsOf, spell, type SpellSpec } from './spec';
import { cantripList, endSustained, type FreeSpell, optionName, performSpell, spellAims, spellNamed, SUSTAIN } from './spells';
import type { EnemyAttack, Option } from './types';

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;
const MAX_FOCUS = 3;

/** What a battle remembers about the Animist. Apparitions are kept by name. */
export class AnimistState implements Pool {
  focus = 0;
  maxFocus = 0;
  /** The apparitions whose vessel spells can be cast: one, or two for a Medium from level 9. */
  primary: string[] = [];
  readonly dispersed = new Set<string>();
  /** Apparition spell slots left and at the start, by rank. They are apart from the prepared ones. */
  readonly slots: number[] = [0, 0, 0, 0, 0, 0];
  readonly most: number[] = [0, 0, 0, 0, 0, 0];
  /** What the previous action cast, or null when it was something else. */
  last: { slot: boolean; cantrip: boolean } | null = null;
  /** Nothing has been done yet this turn, so an apparition can take over. */
  fresh = false;
  yielded = false;
  /** Used this turn: Circle of Spirits, Apparition's Quickening and Apparition's Enhancement. */
  readonly spent = new Set<string>();
  /** Used this battle. */
  readonly used = new Set<string>();
  /** In Channeler's Stance. */
  channeling = false;
  /** A Step has made Sustaining free for the next action. */
  dance = false;
  /** The bonus reaction from Store Time. */
  stored = false;
  mirrors = 0;
  /** An attack against the Animist is being resolved. */
  struck = false;
  /** Who rolled an attack twice because of Discomfiting Whisper. */
  jinxed: number | null = null;
  /** Creatures the present Garden of Healing has healed, and those an earlier one did, by id. */
  readonly healed = new Set<number>();
  readonly sated = new Set<number>();
  /** Foes that already met Nymph’s Grace, as "round:id". */
  readonly graced = new Set<string>();
  /** Turns left in a form from Animal Form or Aerial Form. */
  formTurns = 0;
  iceTurns = 0;
  /** The Shield cantrip has blocked, so it cannot be cast again. */
  /** Rank of the slab of Interposing Earth, and the command it was raised in. */
  slab: { rank: number; step: number } | null = null;
  /** The foe that Blazing Spirit burns once its blow has landed. */
  flare: number | null = null;
  /** Temporary Hit Points from Roaring Heart, by id. */
  readonly hearts = new Map<number, number>();
  grudge = false;
}

const EARTHS_BILE = 'Earth’s Bile', BATTLE = 'Embodiment of Battle', GARDEN = 'Garden of Healing', RIVER = 'River Carving Mountains', DARK = 'Devouring Dark Form', DARK_WATER = 'Devouring Dark Form (Water Elemental)';
const FOREST = 'Darkened Forest Form', MIRRORS = 'Trickster’s Mirrors', WHISPER = 'Discomfiting Whisper', GRACE = 'Nymph’s Grace', STORE = 'Store Time';
const INTERPOSING = 'Interposing Earth', BLAZING = 'Blazing Spirit', REACTIVE = 'Reactive Strike';
/** Spellshapes from Animist feats. */
export const GRASPING = 'Grasping Spirits Spell', EXPANSION = 'Spiritual Expansion Spell', QUICKENING = "Apparition's Quickening";
const APPARITION = 'Apparition: ', REFLECTION = 'Reflection: ', CIRCLE = 'Circle of Spirits: ', QUICKEN = 'Quickening: ', WINGS = 'Shadowed Wings: ', TENTACLE = 'Tentacle Strike', DISMISS = 'Dismiss Form';
const ENERGY = new Set<DamageKind>(['Fire', 'Cold', 'Acid', 'Electricity', 'Sonic', 'Force', 'Void']);

const find = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Animist');
const byId = (e: Encounter, id: number): Combatant | undefined => e.order.find(u => u.id === id);
const mindful = (t: Combatant): boolean => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;
/** Whether a spell that marks its caster is up. */
const active = (a: Combatant, name: string): boolean => a.effects.some(x => x.name === name);
/** An aura or form is an effect that bears the spell's name, with the radius as its value. It lasts while the spell is Sustained. */
const mark = ({ e, caster }: Pick<Cast, 'e' | 'caster'>, name: string, feet = 1): void => afflict(e, caster, 'lingering', feet, 'battle', { source: caster, name });
const within = (e: Encounter, a: Combatant, u: Combatant, feet: number): boolean => u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at);

// --- Apparitions --------------------------------------------------------------------------------

/** The apparitions an Animist is attuned to now, leaving out dispersed ones. */
export const attuned = (e: Encounter, a: Combatant): Apparition[] =>
  APPARITION_KEYS.map(key => apparitionNamed(a.choice(key))).filter((x): x is Apparition => x !== undefined && !e.animist.dispersed.has(x.name));
const knowsLore = (e: Encounter, a: Combatant, ...lores: string[]): boolean => attuned(e, a).some(x => x.lores.some(lore => lores.includes(lore)));
const formSpells = (family: string, shapes: string[]): string[] => shapes.map(shape => `${family} (${shape})`);

/** Every spell the Animist can cast from an apparition slot, lowest rank first. */
export function repertoire(e: Encounter, a: Combatant): SpellSpec[] {
  const names = attuned(e, a).flatMap(x => x.spells.slice(1));
  if (a.has('Embodiment of the Balance')) names.push('Heal', 'Harm');
  if (a.has('Walk the Wilds')) names.push(...formSpells('Animal Form', ANIMAL_SHAPES));
  if (a.has('Wind Seeker')) names.push(...formSpells('Aerial Form', AERIAL_SHAPES));
  return [...new Set(names)].filter(name => !(name in QUIET_SPELLS)).map(name => spellNamed(name)!).sort((p, q) => p.baseRank - q.baseRank);
}

/** The names a vessel spell goes by here: a spell that turns into shapes has one for each. */
function vesselNames(e: Encounter, a: Combatant, vessel: string): string[] {
  if (vessel in QUIET_SPELLS) return [];
  if (vessel === DARK) return e.rank >= 5 ? [DARK, DARK_WATER] : [DARK];
  return vessel === FOREST ? forestShapes(e, a).map(shape => `${FOREST} (${shape})`) : [vessel];
}
/** Shapes for Darkened Forest Form. The pests of its first rank have no attacks, so they are left out. */
const forestShapes = (e: Encounter, a: Combatant): string[] =>
  [...(e.rank >= 2 ? ANIMAL_SHAPES : []), ...(e.rank >= 4 && a.has('Wind Seeker') ? AERIAL_SHAPES : []), ...(e.rank >= 5 ? ELEMENTAL_SHAPES : [])];
const isVessel = (name: string): boolean => VESSEL_SPELLS.some(s => s.name === name);

/** Send an apparition away for the rest of the battle, with its spells. */
function disperse(e: Encounter, a: Combatant, name: string): void {
  const s = e.animist, gone = apparitionNamed(name)!;
  const primary = s.primary.includes(name);
  s.dispersed.add(name);
  e.history.push(`${a.name} · ${name} disperses`);
  if (!primary) return;
  endSustained(e, e.sustained.filter(k => k.caster === a.id && k.name.startsWith(gone.vessel)));
  const next = attuned(e, a).find(x => !s.primary.includes(x.name));
  s.primary = [...s.primary.filter(p => p !== name), ...(next ? [next.name] : [])];
}

/** Tidy up after one of the Animist's Sustained spells. */
export function animistSpellEnded(e: Encounter, name: string): void {
  const a = find(e);
  if (a?.form && (name === DARK_WATER || name.startsWith(FOREST))) revert(e, a);
}

// --- Casting from apparition slots --------------------------------------------------------------

/** An apparition spell matched to an option name. `again` is Apparition's Reflection, which uses a slot already spent. */
export interface ApparitionMatch { spec: SpellSpec; rank: number; cost: number; again: boolean }

const canReflect = (e: Encounter, a: Combatant, rank: number): boolean =>
  a.has("Apparition's Reflection") && !e.animist.used.has(REFLECTION) && rank <= e.rank - 2 && e.animist.slots[rank] < e.animist.most[rank];

export function apparitionMatch(e: Encounter, a: Combatant, name: string): ApparitionMatch | null {
  const again = name.startsWith(REFLECTION);
  if (a.name !== 'Animist' || (!again && !name.startsWith(APPARITION))) return null;
  const wanted = name.slice((again ? REFLECTION : APPARITION).length);
  for (const spec of repertoire(e, a)) for (let rank = spec.baseRank; rank <= 5; rank++) for (const cost of costsOf(spec))
    if (wanted === optionName(spec, rank, cost)) return (again ? canReflect(e, a, rank) : e.animist.slots[rank] > 0) ? { spec, rank, cost, again } : null;
  return null;
}

function* castings(e: Encounter, a: Combatant): Generator<Option> {
  // Interposing Earth is only cast as a reaction.
  const list = repertoire(e, a).filter(s => s.name !== INTERPOSING);
  for (let rank = 5; rank >= 1; rank--) {
    const ways = [...(e.animist.slots[rank] > 0 ? [APPARITION] : []), ...(canReflect(e, a, rank) ? [REFLECTION] : [])];
    for (const way of ways) for (const spec of list) {
      if (spec.baseRank > rank) continue;
      for (const n of costsOf(spec)) {
        const cost = e.castCost(n, rank);
        if (cost <= e.actions) yield { name: way + optionName(spec, rank, n), cost, targets: spellAims(e, a, atCost(spec, n, rank)) };
      }
    }
  }
}

/** Pay for an apparition spell. */
export function spendApparition(e: Encounter, { rank, again }: ApparitionMatch): void {
  if (again) e.animist.used.add(REFLECTION); else e.animist.slots[rank]--;
}

/** A spell as Channeler's Stance shapes it: apparition and vessel spells of energy hit harder, and Heal restores more. */
export function channeled(e: Encounter, a: Combatant, spec: SpellSpec, rank: number, spiritual: boolean): SpellSpec {
  if (a.name !== 'Animist' || !e.animist.channeling || !(spec.name === 'Heal' || (spiritual && spec.dice > 0 && ENERGY.has(spec.kind)))) return spec;
  return { ...spec, flat: spec.flat + rank };
}
/** Whether a spell comes from an apparition rather than the Animist's own preparation. */
export const isSpiritual = (e: Encounter, a: Combatant, name: string): boolean =>
  a.name === 'Animist' && (isVessel(name) || attuned(e, a).some(x => x.spells.includes(name)) || repertoire(e, a).some(s => s.name === name));

/** What follows once a spell has been cast. `foes` are the creatures it was aimed at. */
export function animistAfterCast(e: Encounter, a: Combatant, spec: SpellSpec, foes: Combatant[], how: { slot: boolean; again: boolean }): void {
  if (spec.name !== CHARM) for (const t of foes) breakCharm(a, t);
  if (a.name !== 'Animist') return;
  e.animist.last = { slot: how.slot, cantrip: spec.cantrip };
  if (!how.again || a.hp <= 0) return;
  confuse(e, a, a, 'end');
  idle(e, a, 'Confused');
}
const breakCharm = (a: Combatant, t: Combatant): void => cure(t, 'charmed', a, CHARM);

/** Grasping Spirits Spell drags the foe towards its caster. */
export function grasp(e: Encounter, a: Combatant, targets: Combatant[]): void {
  for (const t of targets) if (t.hostile && t.hp > 0 && resist(e, t, 'fort', a.spellDc) <= Failure) drag(e, t, a.at, 6);
}

/** Apparition Stabilization keeps a spell from being disrupted. */
export function animistResistsDisruption(e: Encounter, a: Combatant): boolean {
  if (a.name !== 'Animist' || !a.has('Apparition Stabilization')) return false;
  const dc = e.level >= 7 ? 13 : 15, die = e.roll(20);
  e.history.push(`${a.name} · Apparition Stabilization · flat check ${die} vs DC ${dc} · ${die >= dc ? 'holds' : 'fails'}`);
  return die >= dc;
}

// --- Vessel spells ------------------------------------------------------------------------------

const vessel = { focus: true, area: 'Single', areaFeet: 0, dice: 0, sides: 0, actions: 1, baseRank: 1 } as const;
const own = { ...vessel, defense: 'None', aim: 'self', rangeFeet: 0 } as const;

/** Foes that Garden of Healing helps too. */
const thirsty = (e: Encounter, a: Combatant): Combatant[] => e.order.filter(u => (u.hp > 0 || (!u.hostile && !u.dead)) && u.hp < u.maxHp && !e.animist.sated.has(u.id) && mindful(u) && within(e, a, u, 10));
function bloom({ e, caster, rank }: Cast): void {
  const amount = e.roll(4, rank);
  for (const u of thirsty(e, caster)) { e.animist.healed.add(u.id); mend(e, u, amount); }
}

/** Squares the river can carry the Animist to, or their own to stay put. */
function riverbed(e: Encounter, a: Combatant): Square[] {
  if (a.prone || a.held) return [a.at];
  const speed = e.speedOf(a) + (active(a, RIVER) ? 0 : Math.max(0, 10 - a.level('speedBonus')));
  const others = e.order.filter(u => u !== a && (!u.hostile || u.hp > 0)), at = (hostile: boolean) => new Set(others.filter(u => u.hostile === hostile).map(u => u.at));
  return [a.at, ...e.board.moves(a.at, speed, e.odd, at(false), at(true), surefooted(e, a, ignoresRough(a, e))).keys()];
}
/** The squares walked from one place to another, without the first. */
function route(e: Encounter, a: Combatant, from: Square, to: Square): Square[] {
  const left = e.board.distances(to, surefooted(e, a, ignoresRough(a, e))), foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at)), way: Square[] = [];
  for (let at = from; at !== to && way.length < 40;) {
    const next = e.board.cells().filter(c => c.feet(at) === 5 && !foes.has(c) && !way.includes(c) && (left.get(c) ?? Infinity) < Infinity && e.board.lineOfEffect(at, c)).sort((p, q) => left.get(p)! - left.get(q)!)[0];
    if (!next) break;
    way.push(next);
    at = next;
  }
  return way;
}
/** Stride as part of an activity, with everything that follows a move. */
function surge(e: Encounter, a: Combatant, to: Square): boolean {
  const from = a.at;
  if (to === from) return true;
  if (!travel(e, a, to)) return false;
  runHazards(e, a, 'enter', from);
  kineticistOnMove(e, a, from, false);
  onMoved(e, a, from, false);
  return a.hp > 0;
}
function flow({ e, caster, at }: Cast): void {
  const way = route(e, caster, caster.at, at);
  if (at === caster.at || !surge(e, caster, at)) return;
  layZone(e, { name: RIVER, squares: way, owner: caster.id, turns: 1, rough: 5 });
}

const victims = (e: Encounter, a: Combatant, reach: number, small: boolean): Square[] => e.order.filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, reach) && (!small || manoeuvrable(a, u))).map(u => u.at);
const foeAt = ({ e, at }: Cast): Combatant | undefined => e.order.find(u => u.hostile && u.hp > 0 && u.at === at);

function reform({ e, caster, spec, rank }: Cast, shape: string): void {
  transform(e, caster, shape, false, rank);
  e.animist.formTurns = 0;
  mark({ e, caster }, spec.name);
}

/** Vessel spells from War of Immortals pg. 17, cast with Focus Points at the Animist's highest rank. */
export const VESSEL_SPELLS: SpellSpec[] = [
  spell({ ...vessel, name: EARTHS_BILE, kind: 'Fire', extraKind: 'Physical', traits: ['earth', 'fire', 'verbal'], step: 2, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 1, sides: 4, heightenDice: 1, extraDice: 1, extraSides: 4, extraHeightenDice: 1, sustainAims: true,
    text: 'A 10-foot burst of lava deals 1d4 fire and 1d4 bludgeoning, plus 1d4 of each every two ranks. Basic Reflex save, and a failure also sets a creature burning. Sustain it to burst somewhere else.',
    rider: ({ e, up }, t, save) => { if (save <= Failure) ignite(e, t, { kind: 'Fire', dice: (1 + up) * (save === CriticalFailure ? 2 : 1), sides: 1, flat: 0 }); },
    sustain: c => { performSpell(c.e, c.caster, { ...c.spec, sustain: null }, c.rank, 1, c.at); } }),
  spell({ ...own, name: BATTLE, traits: ['verbal'],
    text: 'While you Sustain it, your Strikes gain +1 status to attack and damage (+2 from rank 4) and you can use Reactive Strike. Your spell attacks and spell DC drop by 2.',
    effect: ({ e, caster, rank }) => {
      const bonus = rank >= 4 ? 2 : 1, more = { source: caster, name: BATTLE };
      afflict(e, caster, 'weaponStatus', bonus, 'battle', more);
      afflict(e, caster, 'damageStatus', bonus, 'battle', more);
      afflict(e, caster, 'spellPenalty', 2, 'battle', more);
    }, sustain: () => {} }),
  spell({ ...own, name: GARDEN, traits: ['healing', 'mental', 'verbal'], fits: (e, a) => thirsty(e, a).some(u => !u.hostile && !e.animist.healed.has(u.id)),
    text: 'Restores 1d4 HP per rank to every living creature within 10 feet of you, foes too, and again each time you Sustain it. Whoever it heals gains nothing from later castings. The bonus against emotions is left out.',
    effect: c => { for (const id of c.e.animist.healed) c.e.animist.sated.add(id); c.e.animist.healed.clear(); mark(c, GARDEN, 10); bloom(c); }, sustain: bloom }),
  spell({ ...own, name: RIVER, traits: ['water', 'verbal'], aim: 'space', rangeFeet: 500, spaces: riverbed, sustainAims: true,
    text: 'Stride, now and each time you Sustain it, and leave difficult terrain behind you until your next turn. While it lasts you are 10 feet faster and have lesser cover against ranged attacks. Choose your own square to stay put.',
    effect: c => { afflict(c.e, c.caster, 'speedBonus', 10, 'battle', { source: c.caster, name: RIVER }); flow(c); }, sustain: flow }),
  spell({ ...own, name: WHISPER, traits: ['verbal'], step: 2,
    text: 'Any other creature that starts its turn within 5 feet of you, friend or foe, must succeed at a Will save or roll its next attack twice and keep the worse die. If that attack fails, the creature takes 1d6 void damage, plus 1d6 every two ranks.',
    effect: c => mark(c, WHISPER, 5), sustain: () => {} }),
  spell({ ...own, name: GRACE, traits: ['mental', 'verbal'], incapacitation: true,
    text: 'A foe that comes within 10 feet of you, or starts its turn there, must succeed at a Will save or be confused for a round. It never attacks you while confused this way. Incapacitation.',
    effect: c => mark(c, GRACE, 10), sustain: () => {} }),
  spell({ ...own, name: MIRRORS, traits: ['mental', 'verbal'],
    text: 'One mirror image, and one more each time you Sustain it, up to three. An attack that would hit may break a mirror instead: half the time with one, and more often with more. A near miss breaks one too. A foe beside you that breaks a mirror takes 1d4 mental damage per rank, with a basic Will save. Area damage breaks them all.',
    effect: c => { c.e.animist.mirrors = 1; mark(c, MIRRORS); c.e.history.push(`${c.caster.name} · 1 mirror`); },
    sustain: ({ e, caster }) => { const s = e.animist; s.mirrors = Math.min(3, s.mirrors + 1); e.history.push(`${caster.name} · ${s.mirrors} ${s.mirrors === 1 ? 'mirror' : 'mirrors'}`); } }),
  spell({ ...own, name: STORE, traits: ['verbal'], fits: (_e, a) => canUseStored(a),
    text: 'One more reaction until your next turn, now and each time you Sustain it. It can only be used for Blazing Spirit, Interposing Earth or the Reactive Strike of Embodiment of Battle.',
    effect: c => { c.e.animist.stored = true; mark(c, STORE); }, sustain: ({ e }) => { e.animist.stored = true; } }),
  spell({ ...own, name: DARK, traits: ['verbal'], rangeFeet: 10, sustainAims: true, aims: (e, a) => [a.at, ...(active(a, DARK) ? victims(e, a, 10, true) : [])],
    text: 'Your limbs turn into tentacles: an unarmed Strike with 10-foot reach for 1d8 bludgeoning. Sustain it to Grapple a foe within 10 feet for free. Choose your own square to hold back. The shark is left out, because it can only swim.',
    effect: c => mark(c, DARK), sustain: c => {
      const t = foeAt(c);
      if (t) { c.e.history.push(`${c.caster.name} · Grapple → ${t.name}`); grappled(c.e, c.caster, t, athletics(c.e, c.caster, t, 'Grapple')); }
    } }),
  spell({ ...own, name: DARK_WATER, traits: ['water', 'verbal'], baseRank: 5, rangeFeet: 30, sustainAims: true, aims: (e, a) => [a.at, ...(active(a, DARK_WATER) ? victims(e, a, a.reach, false) : [])],
    text: 'Turn into a water elemental, and Strike a foe in reach each time you Sustain it. You cannot cast spells in this shape. Choose your own square to hold back.',
    effect: c => reform(c, 'Water Elemental'), sustain: c => {
      const t = foeAt(c), wave = c.caster.form?.strikes[0];
      if (t && wave) { c.e.history.push(`${c.caster.name} · ${wave.name} Strike → ${t.name}`); strike(c.e, t, 'Strike', { profile: wave }); }
    } }),
  ...[...ANIMAL_SHAPES, ...AERIAL_SHAPES, ...ELEMENTAL_SHAPES].map(shape => spell({ ...own, name: `${FOREST} (${shape})`, traits: ['verbal'], fits: (_e, a) => a.form === null,
    text: `Turn into a ${shape.toLowerCase()} while you Sustain the spell. Sustaining can also change your shape. You cannot cast spells in it.`,
    effect: c => reform(c, shape), sustain: () => {} })),
];

/** Whether the Animist has a reaction that Store Time can power. */
const canUseStored = (a: Combatant): boolean => a.has(BLAZING) || APPARITION_KEYS.some(key => { const x = apparitionNamed(a.choice(key)); return x !== undefined && (x.vessel === BATTLE || x.spells.includes(INTERPOSING)); });
/** An Animist reaction can use the one from Store Time first. */
const ready = (e: Encounter, a: Combatant): boolean => a.hp > 0 && (a.reaction || (e.animist.stored && a.level('noReactions') === 0));
function react(e: Encounter, a: Combatant): void { if (e.animist.stored) e.animist.stored = false; else a.reaction = false; }

/** The squares of the auras around the Animist, for the board. */
export function animistAura(e: Encounter): Square[] {
  const a = find(e), feet = a && a.hp > 0 ? Math.max(0, ...[GARDEN, WHISPER, GRACE].map(name => a.effects.find(x => x.name === name)?.value ?? 0)) : 0;
  return a && feet > 0 ? e.board.cells().filter(at => a.at.feet(at) <= feet && e.board.lineOfEffect(a.at, at)) : [];
}

/** Nymph's Grace: a foe that comes near loses its head, but never turns on the Animist. */
function bewilder(e: Encounter, a: Combatant, t: Combatant): void {
  if (!t.hostile || t.hp <= 0 || !mindful(t) || !within(e, a, t, 10)) return;
  e.animist.graced.add(`${e.round}:${t.id}`);
  e.history.push(`${GRACE} · ${t.name}`);
  let save = resist(e, t, 'will', a.spellDc);
  if (save < CriticalSuccess && (t.monster?.level ?? 0) > 2 * e.rank) { save++; e.history.push(`${t.name} · Too powerful for ${GRACE} · ${Degree[save]}`); }
  if (save > Failure) return;
  confuse(e, t, a, 1);
  afflict(e, t, 'charmed', 1, 1, { source: a, name: CONFUSED });
}

/** Discomfiting Whisper: the next attack of a creature that starts its turn beside the Animist is unlucky. */
function whisper(e: Encounter, a: Combatant, t: Combatant): void {
  if (t.hp <= 0 || t === a || !within(e, a, t, 5)) return;
  e.history.push(`${WHISPER} · ${t.name}`);
  if (resist(e, t, 'will', a.spellDc) >= Success) return;
  afflict(e, t, 'misfortune', 1, 'start', { source: t, name: WHISPER });
  e.history.push(`${t.name} · Ill-fated`);
}

/** An unlucky attack rolls twice and keeps the worse die. It cancels out with Sure Strike. */
export function misfortune(e: Encounter, a: Combatant, first: number): number {
  if (a.level('misfortune') === 0) return first;
  const whispered = a.effects.some(x => x.kind === 'misfortune' && x.name === WHISPER);
  // Ill Omen lasts for every attack after a critical failure.
  a.effects = a.effects.filter(x => x.kind !== 'misfortune' || x.value > 1);
  if (whispered) e.animist.jinxed = a.id;
  if (a.level('sureStrike') > 0) { cure(a, 'sureStrike'); return first; }
  const die = Math.min(first, e.roll(20));
  e.history.push(`${a.name} · Ill-fated · keeps ${die}`);
  return die;
}

/** Trickster's Mirrors: an attack may strike a reflection. Returns what it does to the Animist. */
function reflect(e: Encounter, a: Combatant, t: Combatant, degree: Degree): Degree {
  const s = e.animist;
  if (s.mirrors <= 0 || !active(t, MIRRORS) || degree === CriticalFailure) return degree;
  if (degree >= Success) {
    const [sides, hits] = ([[6, 3], [6, 2], [4, 1]] as const)[s.mirrors - 1];
    if (e.roll(sides) <= hits) return degree;
  }
  s.mirrors--;
  e.history.push(`${t.name} · A mirror breaks${degree >= Success ? ' instead' : ''} · ${s.mirrors} left`);
  if (a.at.feet(t.at) <= 5) {
    const amount = e.roll(4, e.rank), save = resist(e, a, 'will', t.spellDc);
    damage(e, a, adjust(e, a, 'Mental', basicSave(amount, save)), false, false);
  }
  return Failure;
}

/** A Protector Tree takes the damage of a Strike before the hero beside it. */
export function treeShelter(e: Encounter, unit: Combatant, amount: number): number {
  const tree = e.zones.find(z => z.name === TREE);
  if (!tree || unit.hostile || !e.kineticist.blow || amount <= 0 || tree.squares[0].feet(unit.at) > 5) return amount;
  const taken = Math.min(tree.rank, amount);
  tree.rank -= taken;
  e.history.push(`${TREE} takes ${taken} damage for ${unit.name}${tree.rank === 0 ? ' and falls' : ''}`);
  if (tree.rank === 0) e.zones = e.zones.filter(z => z !== tree);
  return amount - taken;
}

// --- Reactions ----------------------------------------------------------------------------------

/** The lowest slot that can pay for Interposing Earth, or 0. */
const slabRank = (e: Encounter, a: Combatant): number => (a.form || !attuned(e, a).some(x => x.spells.includes(INTERPOSING)) ? 0 : e.animist.slots.findIndex(n => n > 0));
/** Raise a slab of earth for a +2 circumstance bonus. */
function interpose(e: Encounter, a: Combatant, why: string, useful: boolean): number {
  const s = e.animist, rank = slabRank(e, a);
  if (rank <= 0 || !ready(e, a) || !reacts(e, a, INTERPOSING, `${why} +2 against it, and the slab takes ${rank >= 4 ? 8 : 2} damage if you are hurt. Uses a slot of rank ${rank}.`, useful)) return 0;
  react(e, a);
  s.slots[rank]--;
  s.slab = { rank, step: e.commands.length };
  e.history.push(`${a.name} · ${INTERPOSING}`);
  return 2;
}

/** Shield Block with the Shield cantrip, by whoever has cast it. */
function blockWithForce(e: Encounter, a: Combatant, amount: number): number {
  if (!e.kineticist.blow || amount <= 0 || !a.reaction || !a.effects.some(x => x.name === SHIELD) || !culprit(e, a)) return amount;
  const hardness = 5 + 5 * Math.trunc((e.rank - 1) / 2);
  if (!reacts(e, a, 'Shield Block', `${amount} damage to you. The Shield cantrip blocks up to ${hardness} and ends.`)) return amount;
  a.reaction = false;
  e.immune.add(brokenShield(a));
  cure(a, 'acCircumstance', undefined, SHIELD);
  e.history.push(`${a.name} · Shield Block · blocks ${Math.min(hardness, amount)}`);
  return Math.max(0, amount - hardness);
}

/** Interposing Earth, the Shield cantrip and Blazing Spirit take the edge off a blow. */
function endure(e: Encounter, a: Combatant, amount: number): number {
  const s = e.animist, foe = culprit(e, a), { blow } = e.kineticist;
  if (s.slab) {
    const taken = s.slab.step === e.commands.length ? Math.min(amount, s.slab.rank >= 4 ? 8 : 2) : 0;
    s.slab = null;
    if (taken > 0) { amount -= taken; e.history.push(`${INTERPOSING} takes ${taken} damage and breaks`); }
  }
  if (!foe || amount <= 0) return amount;
  amount = blockWithForce(e, a, amount);
  if (amount > 0 && blow && (blow.profile?.rangeIncrement ?? 0) === 0 && a.has(BLAZING) && !s.used.has(BLAZING) && knowsLore(e, a, 'Battlegrounds', 'Volcano') && ready(e, a) &&
    reacts(e, a, BLAZING, `${amount} damage to you from ${foe.name}. Resists up to ${e.level} and burns it.`)) {
    react(e, a);
    s.used.add(BLAZING);
    s.flare = foe.id;
    e.history.push(`${a.name} · ${BLAZING} · resists ${Math.min(e.level, amount)}`);
    amount = Math.max(0, amount - e.level);
  }
  return amount;
}

// --- Actions ------------------------------------------------------------------------------------

/** An unarmed attack that a spell grows, using Strength. */
const grown = (a: Combatant, name: string, sides: number, reach: number, damageType: string, isAgile = false, dice = a.dice): EnemyAttack => ({
  name, attackBonus: a.attack - a.swing + a.str, dice, sides, bonus: a.bonus - (a.weapon ? attributeDamage(a.weapon, a, a.subclass) : a.str) + a.str, damageType, reach, rangeIncrement: 0, isAgile, actionCost: 1, effect: null });
const FANGS = 'Frenzied Fangs Strike', CLAWS = 'Frenzied Claws Strike';
const near = (e: Encounter, a: Combatant, feet: number): Square[] => victims(e, a, feet, false);

/** Actions an apparition in control allows. War of Immortals pg. 22. */
export function yields(e: Encounter, name: string): boolean {
  const a = e.active;
  if (a.name !== 'Animist' || !e.animist.yielded) return true;
  if (/^(Recall Knowledge|Step|Free Step)$|Strike|^Throw |^(Apparition|Reflection|Quickening|Circle of Spirits|Shadowed Wings): |^(Apparition's Enhancement|Channeled Protection|Roaring Heart|Grasping Spirits Spell|Spiritual Expansion Spell)$/.test(name)) return true;
  if (a.has('Instinctive Maneuvers') && /^(Grapple|Reposition|Shove|Trip)\b/.test(name)) return true;
  return name.startsWith(SUSTAIN) ? isVessel(name.slice(SUSTAIN.length)) : isVessel(name) || attuned(e, a).some(x => x.spells[0] === name);
}

/** What the Animist can do in a battle form besides its Strikes. */
export function* formOptions(e: Encounter): Generator<Option> {
  const a = e.active, here = [a.at], worn = e.sustained.find(k => k.caster === a.id && k.name.startsWith(FOREST));
  if (worn && !worn.fresh) for (const shape of forestShapes(e, a)) if (shape !== a.form?.name) yield { name: `${FOREST}: ${shape}`, cost: e.animist.dance ? 0 : 1, targets: here };
  yield { name: DISMISS, cost: 1, targets: here };
}

function* options(e: Encounter, a: Combatant): Generator<Option> {
  if (a.level('frenzied') > 0 && !a.form) for (const name of [FANGS, CLAWS]) yield { name, cost: 1, targets: near(e, a, 5) };
  if (a.name !== 'Animist') return;
  const s = e.animist, here = [a.at], spirits = attuned(e, a), several = spirits.length >= 2;
  if (s.fresh && a.has('Relinquish Control')) yield { name: 'Relinquish Control', cost: 0, targets: here };
  if (s.last && !s.last.cantrip && a.has("Apparition's Enhancement") && !s.spent.has("Apparition's Enhancement")) yield { name: "Apparition's Enhancement", cost: 0, targets: here };
  if (several && a.has(QUICKENING) && !s.spent.has(QUICKENING) && e.shape === '') for (const x of spirits) yield { name: QUICKEN + x.name, cost: 0, targets: here };
  if (a.has('Circle of Spirits') && !s.spent.has(CIRCLE)) for (const x of spirits) if (!s.primary.includes(x.name)) yield { name: CIRCLE + x.name, cost: 1, targets: here };
  if (a.has("Channeler's Stance") && !s.channeling) yield { name: "Channeler's Stance", cost: 1, targets: here };
  if (a.has('Channeled Protection') && s.channeling && s.last?.slot) yield { name: 'Channeled Protection', cost: 1, targets: here };
  if (a.has('Spirit Familiar (Animist)') && !s.used.has('Familiar Focus') && s.focus < s.maxFocus) yield { name: 'Familiar Focus', cost: 1, targets: here };
  if (active(a, DARK)) yield { name: TENTACLE, cost: 1, targets: near(e, a, 10) };
  if (a.has('Grudge Strike') && knowsLore(e, a, 'Heraldry', 'Underworld') && a.meleeReach > 0) yield { name: 'Grudge Strike', cost: 2, targets: near(e, a, a.meleeReach) };
  if (a.has('Roaring Heart') && knowsLore(e, a, 'Mountain') && !a.prone && !a.held && e.actions >= 2) yield { name: 'Roaring Heart', cost: 2, targets: charge(e, a) };
  if (a.has('Fly on Shadowed Wings') && several && !s.used.has(WINGS)) for (const x of spirits) yield { name: WINGS + x.name, cost: 2, targets: here };
  yield* castings(e, a);
}

/** Squares two Strides away or less. */
function charge(e: Encounter, a: Combatant): Square[] {
  const at = (hostile: boolean) => new Set(e.order.filter(u => u !== a && u.hostile === hostile && (!hostile || u.hp > 0)).map(u => u.at));
  return [...e.board.moves(a.at, 2 * e.speedOf(a), e.odd, at(false), at(true), surefooted(e, a, ignoresRough(a, e))).keys()];
}
/** Roaring Heart: run past up to two foes and Shove them aside. */
function roar(e: Encounter, a: Combatant, to: Square): void {
  const s = e.animist, way = [a.at, ...route(e, a, a.at, to)], shovedBy = new Map<Combatant, Square>();
  // A foe is never pushed onto the square where the run ends.
  for (const at of way) inTurn(a, at, () => {
    for (const t of maneuverTargets(e, a, 'Shove')) if (shovedBy.size < 2 && !shovedBy.has(t) && at.feet(t.at) <= 5 && !(to.feet(t.at) <= 10 && to.feet(at) > t.at.feet(at))) shovedBy.set(t, at);
  });
  if (!surge(e, a, to)) return;
  let won = 0;
  for (const [t, at] of shovedBy) {
    if (t.hp <= 0 || at.feet(t.at) > 5) continue;
    e.history.push(`${a.name} · Shove → ${t.name}`);
    const degree = athletics(e, a, t, 'Shove');
    if (degree >= Success) { won++; inTurn(a, at, () => shoved(e, a, t, degree)); } else shoved(e, a, t, degree);
  }
  const amount = won === 2 ? e.level : won === 1 ? Math.trunc(e.level / 2) : 0;
  if (amount > 0) for (const u of e.order.filter(o => !o.hostile && o.hp > 0 && within(e, a, o, 30) && amount > o.tempHp)) { grantTempHp(e, u, amount); s.hearts.set(u.id, amount); }
}

/** Apparition's Quickening, chosen like any other spellshape. */
export function quicken(e: Encounter, a: Combatant, name: string): boolean {
  if (!name.startsWith(QUICKEN)) return false;
  e.animist.spent.add(QUICKENING);
  e.history.push(`${a.name} · ${QUICKENING}`);
  disperse(e, a, name.slice(QUICKEN.length));
  return true;
}

function act(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, s = e.animist, log = () => { e.history.push(`${a.name} · ${name}`); };
  if (name === FANGS || name === CLAWS || (name === TENTACLE && a.name === 'Animist')) {
    const t = targetAt(e, at), profile = name === FANGS ? grown(a, 'Fangs', 8, 5, 'piercing', false, 2) : name === CLAWS ? grown(a, 'Claws', 6, 5, 'slashing', true, 2) : grown(a, 'Tentacle', 8, 10, 'bludgeoning');
    e.history.push(`${a.name} · ${name} → ${t.name}`);
    if (attack(e, t, 'Strike', profile) === CriticalSuccess && name !== TENTACLE && t.hp > 0) ignite(e, t, { kind: 'Bleed', dice: 1, sides: 4, flat: 0 });
    return true;
  }
  if (a.name !== 'Animist') return false;
  if (name.startsWith(CIRCLE)) {
    log();
    s.spent.add(CIRCLE);
    s.primary = [...s.primary.slice(1), name.slice(CIRCLE.length)];
    return true;
  }
  if (name.startsWith(WINGS)) {
    log();
    s.used.add(WINGS);
    disperse(e, a, name.slice(WINGS.length));
    afflict(e, a, 'flying', 1, 'battle', { name: 'Fly on Shadowed Wings' });
    return true;
  }
  if (name.startsWith(`${FOREST}: `)) {
    const shape = name.slice(FOREST.length + 2), worn = e.sustained.find(k => k.caster === a.id && k.name.startsWith(FOREST))!;
    e.history.push(`${a.name} · Sustain: ${FOREST}`);
    cure(a, 'lingering', a, worn.name);
    worn.name = `${FOREST} (${shape})`;
    worn.fresh = true;
    transform(e, a, shape, false, worn.rank);
    mark({ e, caster: a }, worn.name);
    return true;
  }
  switch (name) {
    case 'Relinquish Control': log(); s.yielded = true; return true;
    case "Channeler's Stance": log(); s.channeling = true; return true;
    case "Apparition's Enhancement": log(); s.spent.add(name); e.imbueSides = 6; return true;
    case 'Channeled Protection':
      log();
      for (const u of e.order.filter(o => !o.hostile && o.hp > 0 && o.at.feet(a.at) <= 5)) for (const kind of ['acStatus', 'reflexStatus'] as const) afflict(e, u, kind, 1, 'start', { name });
      return true;
    case 'Familiar Focus':
      s.used.add(name);
      s.focus++;
      e.history.push(`${a.name} · ${name} · Focus ${s.focus}/${s.maxFocus}`);
      return true;
    case 'Grudge Strike': {
      const t = targetAt(e, at);
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      s.grudge = true;
      let degree: Degree;
      try { ({ degree } = strike(e, t, 'Strike')); } finally { s.grudge = false; }
      if (degree >= Success && t.hp > 0) damage(e, t, adjust(e, t, clericIsUndead(e, t) ? 'Other' : 'Void', e.roll(6, 2) * (degree === CriticalSuccess ? 2 : 1)), false, false);
      return true;
    }
    case 'Roaring Heart': log(); roar(e, a, at); return true;
    case DISMISS:
      if (!a.form) return false;
      log();
      revert(e, a);
      endSustained(e, e.sustained.filter(k => k.caster === a.id && (k.name === DARK_WATER || k.name.startsWith(FOREST))));
      return true;
  }
  return false;
}

/** Around every action, by anyone: what the last one was only counts for the next. */
export function animistBeforeAction(e: Encounter): void {
  const s = e.animist;
  s.last = null;
  if (e.active.name === 'Animist') s.fresh = false;
}
export function animistAfterAction(e: Encounter, name: string): void {
  const a = e.active;
  // Dancing Invocation: a Step also Sustains a spell.
  e.animist.dance = a.name === 'Animist' && a.subclass === 'Liturgist' && e.level >= 9 && a.hp > 0 && /^(Step|Free Step|Mobile Step|Tumble Through)$/.test(name);
}

// --- Turns --------------------------------------------------------------------------------------

function setup(e: Encounter): void {
  const a = find(e), s = e.animist;
  if (!a) return;
  const sheet = chassisFor('Animist', e.level, a.subclass), names = attuned(e, a).map(x => x.name);
  for (const [rank, count] of Object.entries(sheet.bonusSpellSlots)) if (Number(rank) <= 5) s.most[Number(rank)] = count;
  // Spell Battery, one of the familiar's abilities, takes a caster of 4th-rank spells.
  if (a.has('Enhanced Familiar') && e.rank >= 4) s.most[e.rank - 3]++;
  s.most.forEach((count, rank) => { s.slots[rank] = count; });
  s.primary = names.slice(0, a.subclass === 'Medium' && e.level >= 9 ? 2 : 1);
  s.maxFocus = s.focus = Math.min(MAX_FOCUS, Math.max(sheet.focusPoints, s.primary.length, a.has('Circle of Spirits') ? names.length : 0));
}

function turnStart(e: Encounter, unit: Combatant): void {
  settleHaze(e, unit);
  const a = find(e), s = e.animist;
  if (!a) return;
  if (unit !== a) {
    if (a.hp > 0 && active(a, GRACE)) bewilder(e, a, unit);
    if (a.hp > 0 && active(a, WHISPER)) whisper(e, a, unit);
    return;
  }
  s.fresh = true;
  s.yielded = s.stored = s.dance = false;
  s.last = null;
  s.spent.clear();
  for (const [id, amount] of s.hearts) { const u = byId(e, id)!; if (u.tempHp <= amount) u.tempHp = 0; }
  s.hearts.clear();
  if (s.formTurns > 0 && --s.formTurns === 0) revert(e, a);
  if (s.iceTurns > 0 && --s.iceTurns === 0) {
    dropWall(e, WALL_OF_ICE);
    e.zones = e.zones.filter(z => z.name !== WALL_OF_ICE);
    refreshGround(e);
    e.history.push(`${WALL_OF_ICE} ends`);
  }
}

function moved(e: Encounter, unit: Combatant, from: Square): void {
  leaveCube(e, unit, from);
  settleHaze(e, unit);
  const cloud = e.zones.find(z => z.name === HYPNOTIZE), a = find(e);
  if (cloud && unit.hp > 0 && cloud.squares.includes(unit.at) && !cloud.squares.includes(from)) gaze(e, unit, cloud);
  if (a && unit.hostile && a.hp > 0 && active(a, GRACE) && a.at.feet(from) > 10 && !e.animist.graced.has(`${e.round}:${unit.id}`)) bewilder(e, a, unit);
}

/** Reactive Strike while an apparition of battle guides the Animist's hand. */
function beforeEnemy(e: Encounter, foe: Combatant, cause: 'move' | 'ranged' | 'cast' | 'handle'): boolean {
  const a = find(e);
  if (!a || !active(a, BATTLE) || !ready(e, a) || !a.at.inReach(foe.at, a.meleeReach)) return false;
  if (!reacts(e, a, REACTIVE, `${foe.name} ${{ move: 'is about to move', ranged: 'is about to shoot', handle: 'is about to handle something', cast: 'is casting' }[cause]} within reach.`)) return false;
  react(e, a);
  e.history.push(`${a.name} · ${REACTIVE} → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: a });
  if (foe.hp <= 0) { e.actions = 0; return true; }
  if (cause !== 'cast' || degree < CriticalSuccess) return false;
  e.history.push(`${foe.name} · Spell disrupted`);
  return true;
}

/** How the Animist plugs into a battle. */
export const animist: ClassRules = {
  setup, options, act, turnStart, beforeEnemy,
  focus: (e, unit) => (!unit.hostile && unit.name === 'Animist' ? e.animist : null),
  spells(e, a) {
    if (a.name !== 'Animist') return [];
    const s = e.animist, prepared = cantripList(a.name, a.chosenCantrips);
    const cantrips = [...new Set(attuned(e, a).map(x => x.spells[0]))].filter(name => !(name in QUIET_SPELLS) && !prepared.includes(name));
    const vessels = attuned(e, a).filter(x => s.primary.includes(x.name)).flatMap(x => vesselNames(e, a, x.vessel));
    // Earth's Bile is worth casting again. The others would only replace themselves.
    const fresh = vessels.filter(name => name === EARTHS_BILE || !e.sustained.some(k => k.caster === a.id && k.name === name));
    const free = (name: string, focus: boolean): FreeSpell => ({ spec: spellNamed(name)!, rank: e.rank, focus });
    return [...cantrips.map(name => free(name, false)), ...fresh.map(name => free(name, true))];
  },
  turnEnd(e, unit) {
    settleHaze(e, unit);
    if (unit.name === 'Animist') { e.animist.last = null; e.animist.fresh = e.animist.dance = false; }
  },
  moved: (e, unit, from) => moved(e, unit, from),
  surefooted(e, unit) {
    const z = e.zones.find(o => o.name === GEOMETRY);
    if (!z || unit.level('warped') > 0) return false;
    return at => z.squares.includes(at) && !e.board.rough.has(at) && !e.zones.some(o => o !== z && o.rough > 0 && o.squares.includes(at));
  },
  maneuver: (e, a, kind) => (a.name === 'Animist' && e.animist.yielded && a.has('Instinctive Maneuvers') && kind !== 'Feint' && kind !== 'Disarm' ? 2 : 0),
  attackBonus: (e, a) => (a.name === 'Animist' && e.animist.grudge ? 2 : 0),
  defend(e, foe, a, blow: Blow) {
    if (a.name !== 'Animist' || a.hostile || !foe.hostile) return 0;
    const cover = blow.ranged && active(a, RIVER) ? 1 : 0;
    return blow.weapon ? Math.max(cover, interpose(e, a, `${foe.name} Strikes at you.`, Math.max(cover, a.shield, a.level('acCircumstance')) < 2)) : cover;
  },
  saveGuard: (e, a, which) => (a.name === 'Animist' && which === 'reflex' && e.active.hostile ? interpose(e, a, `You are about to make a Reflex save against ${e.active.name}.`, true) : 0),
  rolled(e, a, t, _blow, degree) {
    const s = e.animist;
    if (t.name === 'Animist' && !t.hostile) { s.struck = true; degree = reflect(e, a, t, degree); }
    if (s.jinxed === a.id) {
      s.jinxed = null;
      if (degree < Success && a.hp > 0) damage(e, a, adjust(e, a, 'Void', e.roll(6, 1 + Math.trunc((e.rank - 1) / 2))), false, false);
    }
    return degree;
  },
  attacked(e, a, t) {
    if (t.name === 'Animist') { e.animist.struck = false; e.animist.slab = null; }
    if (!a.hostile) breakCharm(a, t);
  },
  mitigate: (e, target, amount) => (target.hostile ? amount : target.name === 'Animist' ? endure(e, target, amount) : blockWithForce(e, target, amount)),
  harmed(e, target) {
    const by = culprit(e, target), s = e.animist;
    if (by && !by.hostile) breakCharm(by, target);
    if (target.name !== 'Animist' || !by || s.struck || s.mirrors === 0 || !active(target, MIRRORS)) return;
    s.mirrors = 0;
    e.history.push(`${target.name} · Every mirror breaks`);
  },
  settled(e, target) {
    const s = e.animist, foe = s.flare === null ? undefined : byId(e, s.flare);
    if (!foe || target.name !== 'Animist') return;
    s.flare = null;
    if (foe.hp <= 0) return;
    damage(e, foe, adjust(e, foe, 'Fire', e.roll(6)), false, false);
    ignite(e, foe, { kind: 'Fire', dice: 1, sides: 1, flat: 0 });
    if (foe.hp <= 0 && foe === e.active) e.actions = 0;
  },
};
