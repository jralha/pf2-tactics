import { gazed, petrified } from './afflictions';
import { chassisFor } from './chassis';
import { basicSave, Degree } from './checks';
import { adjust, canStrike, damage, NEXT_ATTACK, strike, targetAt } from './combat';
import type { Combatant } from './combatant';
import { isAnimal, resolveDefense } from './defenses';
import { revert } from './druid';
import { afflict, cure, type Effect, frighten, grantTempHp, layZone, refreshGround } from './effects';
import { underBanner } from './commander';
import type { Encounter } from './encounter';
import { canReact, react } from './fighter';
import type { Square } from './grid';
import { type Blow, type Cause, type ClassRules, focusPool } from './hooks';
import { dropWall } from './kineticist';
import { creatureKnowledgeDc } from './knowledge';
import { perceptionDc, skillCheck, skillMod } from './maneuvers';
import { reacts } from './reactions';
import { resist } from './riders';
import { EMOTIONS } from './schools';
import { MASTER } from './skills';
import { type Cast, none, single, spell, type SpellSpec } from './spec';
import { areaSquares, endSustained, inCone } from './spells';
import { reveal } from './stealth';
import { strideSquares, strideTo } from './strides';
import { ORDER, ORDER_DONE } from './tactics';
import type { Option } from './types';

// The Bard, from Player Core pg. 94 to 105, with muses and feats from Howl of the Wild and Feybound.
// A composition marks the Bard with a 'performing' effect of its name. Everything it does to others carries the same name,
// so that ending or extending a composition finds all of it.

/** What a battle remembers about the Bard. */
export class BardState {
  focus = 0;
  maxFocus = 0;
  /** A composition, and a harmonized one, was cast this turn. */
  performed = false;
  sung = false;
  /** The harmonized composition in effect, which other compositions don't end. */
  harmony = '';
  /** What allies can do right after a composition, by id. */
  cue: { verb: 'Stride' | 'Strike' | 'Raise Shield'; ids: number[] } | null = null;
  /** The call an ally can respond to, and who heard it. */
  call: { name: string; ids: number[] } | null = null;
  /** Compositions Martial Performance has extended. */
  readonly extended = new Set<string>();
  /** How many commands had been given when the last composition was cast. */
  castAt = -1;
  /** Temporary Hit Points from a hymn, by id. */
  readonly hymned = new Map<number, number>();
  /** The Performance roll that stands in for saves against one effect. */
  counter: { key: string; die: number } | null = null;
  /** Everyone shares the lessons of Well-Versed until the Bard's next turn. */
  educated = false;
  /** The gaze the Bard looked away from. */
  glance: { foe: number; focused: boolean } | null = null;
  /** Once-per-battle feats used. */
  readonly used = new Set<string>();
  /** Foes read with Combat Reading or snarled at, by id, and what the reading showed, by species. */
  readonly read = new Set<number>();
  readonly snarled = new Set<number>();
  readonly facts = new Map<string, string>();
  /** Nobody can interrupt the Recall Knowledge under way. */
  quiet = false;
  /** Turns left in Animal Form. */
  formTurns = 0;
}

const find = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Bard');
const byId = (e: Encounter, id: number): Combatant | undefined => e.order.find(u => u.id === id);
const able = (e: Encounter, u: Combatant): boolean => u.hp > 0 && !petrified(e, u) && ['paralyzed', 'stasis', 'asleep', 'confused'].every(k => u.level(k as 'asleep') === 0);
const ready = (e: Encounter, b: Combatant | undefined): b is Combatant => b !== undefined && able(e, b) && b.reaction;
const heroes = (e: Encounter): Combatant[] => e.order.filter(u => !u.hostile && u.hp > 0 && !petrified(e, u));
const foesOf = (e: Encounter): Combatant[] => e.order.filter(u => u.hostile && u.hp > 0);
const near = (e: Encounter, from: Square, at: Square, feet: number): boolean => from.feet(at) <= feet && (from === at || e.board.lineOfEffect(from, at));
const mindful = (t: Combatant): boolean => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;

// --- Compositions -------------------------------------------------------------------------------

export const ANTHEM = 'Courageous Anthem', RALLYING = 'Rallying Anthem', STRENGTH = 'Song of Strength', OVERTURE = 'Uplifting Overture', TRIPLE = 'Triple Time', DIRGE = 'Dirge of Doom', WALLS = 'House of Imaginary Walls';
const HYMN = 'Hymn of Healing', SONGBIRD = 'Songbird\'s Call', SYMPHONY = 'Symphony of the Unfettered Heart', THROWDOWN = 'Theatrical Throwdown';
const COUNTER = 'Counter Performance', ETUDE = "Loremaster's Etude", ODE = 'Ode to Ouroboros';
const LINGERING = 'Lingering Composition', FORTISSIMO = 'Fortissimo Composition', TUNE = 'In Tune', HARMONIZE = 'Harmonize', ADVANCE = 'Courageous Advance', ASSAULT = 'Courageous Assault', COORDINATION = 'Defensive Coordination', CALL = 'Call and Response';
const CONE = ' (cone)', RESPOND = 'Respond', DISMISS = 'Dismiss Form', SNARL = 'Bestial Snarling', READING = 'Combat Reading', MISDIRECT = 'Misdirecting Composition';
/** Compositions that a Strike extends with Martial Performance, and that Fortissimo Composition makes louder. */
const ANTHEMS = new Set([ANTHEM, RALLYING, STRENGTH]);
/** Compositions that last a round, which can linger or become a call. */
const ROUNDS = new Set([ANTHEM, RALLYING, STRENGTH, OVERTURE, TRIPLE, DIRGE, WALLS]);
/** Feats that add a Focus Point to the one from Counter Performance. */
const FOCUS_FEATS = [HYMN, LINGERING, ETUDE, FORTISSIMO, SONGBIRD, ODE, SYMPHONY, THROWDOWN];

const plain = (name: string): string => name.replace(CONE, '');
/** The compositions a Bard keeps up. */
export const playing = (b: Combatant): string[] => b.effects.filter(x => x.kind === 'performing').map(x => x.name);
const plays = (b: Combatant, name: string): boolean => playing(b).includes(name);
/** Whether a hero has something from one of the Bard's compositions. */
const moved = (b: Combatant, u: Combatant): boolean => u.effects.some(x => x.source === b.id && x.kind !== 'performing' && plays(b, x.name));
/** One composition a turn, and one more that is harmonized. */
const mayPlay = (e: Encounter, b: Combatant): boolean => (e.shape === HARMONIZE ? !e.bard.sung : !e.bard.performed);

/** Roll Performance. */
function perform(e: Encounter, b: Combatant, dc: number, t?: Combatant): Degree { return skillCheck(e, b, 'Performance', dc, t ? { t, stat: 'will' } : {}); }

/** End a composition with everything it does. */
function finish(e: Encounter, b: Combatant, name: string): void {
  const s = e.bard;
  endSustained(e, e.sustained.filter(k => k.caster === b.id && k.name === name));
  for (const u of e.order) u.effects = u.effects.filter(x => x.name !== name || x.source !== b.id);
  e.zones = e.zones.filter(z => z.name !== name || z.owner !== b.id);
  if (name === WALLS) dropWall(e, WALLS);
  refreshGround(e);
  if (s.harmony === name) s.harmony = '';
  if (s.call?.name === name) s.call = null;
}

/** Start a composition. It ends the one before, unless that one is harmonized. */
function begin(e: Encounter, b: Combatant, name: string, own = true): void {
  const s = e.bard, harmonized = own && e.shape === HARMONIZE;
  for (const old of playing(b)) if (harmonized || old !== s.harmony || old === name) finish(e, b, old);
  if (harmonized) { s.sung = true; s.harmony = name; } else s.performed = true;
  s.extended.delete(name);
  s.call = null;
  if (own) s.castAt = e.commands.length;
}

/** Make a composition last a round longer. */
function extend(e: Encounter, b: Combatant, name: string): void {
  for (const u of e.order) for (const x of u.effects) if (x.name === name && x.source === b.id) x.turns++;
  for (const z of e.zones) if (z.name === name && z.owner === b.id) z.turns++;
  e.history.push(`${name} · One more round`);
}

/** Give everyone a composition reaches a bonus that carries its name. */
const give = ({ e, caster, spec, targets }: Cast, rounds: number, ...bonuses: [Effect['kind'], number][]): void => {
  for (const t of targets) for (const [kind, value] of bonuses) afflict(e, t, kind, value, rounds, { source: caster, name: plain(spec.name) });
};

/** Play a composition that lasts a round, with what the spellshape before it adds. */
function play(c: Cast, effect: (c: Cast, bonus: number, rounds: number) => void): void {
  const { e, caster: b, spec, targets } = c, name = plain(spec.name), s = e.bard, { shape } = e;
  let bonus = 1, rounds = 1;
  if (shape === LINGERING && ROUNDS.has(name)) {
    const level = name === DIRGE ? Math.max(...targets.map(t => t.monster?.level ?? 0)) : e.level;
    e.history.push(`${b.name} · ${LINGERING}`);
    const degree = perform(e, b, creatureKnowledgeDc(level));
    if (degree >= Degree.Success) { s.focus--; rounds = degree === Degree.CriticalSuccess ? 4 : 3; }
  }
  if (shape === FORTISSIMO && ANTHEMS.has(name)) {
    e.history.push(`${b.name} · ${FORTISSIMO}`);
    const degree = perform(e, b, Math.max(...targets.map(t => 10 + t.save('will'))));
    if (degree >= Degree.Success) { s.focus--; bonus = degree === Degree.CriticalSuccess ? 3 : 2; }
  }
  begin(e, b, name);
  afflict(e, b, 'performing', 1, rounds, { source: b, name });
  effect(c, bonus, rounds);
  e.history.push(`${name}${bonus > 1 ? ` +${bonus}` : ''}${name === WALLS ? '' : ` · ${targets.length} ${name === DIRGE ? (targets.length === 1 ? 'foe' : 'foes') : targets.length === 1 ? 'hero' : 'heroes'}`}${rounds > 1 ? ` · ${rounds} rounds` : ''}`);
  const others = targets.filter(t => t !== b && !t.hostile);
  if (shape === CALL && ROUNDS.has(name)) s.call = { name, ids: others.map(t => t.id) };
  if (shape === ADVANCE && name === ANTHEM) s.cue = { verb: 'Stride', ids: others.map(t => t.id) };
  if (shape === ASSAULT && name === ANTHEM) s.cue = { verb: 'Strike', ids: others.map(t => t.id) };
  if (shape === COORDINATION && name === RALLYING) {
    if (canRaise(b)) raiseShield(e, b);
    s.cue = { verb: 'Raise Shield', ids: others.map(t => t.id) };
  }
  settleCue(e);
}

/** Where a composition's area can start: the Bard, or an ally after In Tune. */
const centres = (e: Encounter, b: Combatant): Square[] =>
  e.shape === TUNE ? heroes(e).filter(u => u !== b && able(e, u) && near(e, b.at, u.at, 60)).map(u => u.at) : [b.at];
/** The Bard always hears their own song. */
const audience = (e: Encounter, b: Combatant, reaches: (at: Square) => boolean): Combatant[] => heroes(e).filter(u => u === b || reaches(u.at));

type Gather = (e: Encounter, b: Combatant, reaches: (at: Square) => boolean) => Combatant[];
const scared: Gather = (e, _b, reaches) => foesOf(e).filter(u => mindful(u) && reaches(u.at));

/** A composition that spreads around the Bard. With Directed Audience it can be a longer cone instead. */
function spread(name: string, baseRank: number, areaFeet: number, text: string, effect: (c: Cast, bonus: number, rounds: number) => void, { gather = audience as Gather, traits = ['verbal'] } = {}): SpellSpec[] {
  const shared = { ...none, name, baseRank, text, traits, cantrip: true, actions: 1, defense: 'None', aim: gather === scared ? 'foe' : 'ally', rangeFeet: 0, effect: (c: Cast) => play(c, effect) } as const;
  const around = (e: Encounter, from: Square) => (at: Square) => near(e, from, at, areaFeet);
  const ahead = (e: Encounter, from: Square, to: Square) => (at: Square) => inCone(from, to, at, areaFeet + 10) && e.board.lineOfEffect(from, at);
  return [
    spell({ ...shared, area: 'Emanation', areaFeet,
      squares: (e, _b, _spec, at) => e.board.cells().filter(around(e, at)),
      gather: (e, b, _spec, at) => gather(e, b, around(e, at)),
      aims: (e, b) => (mayPlay(e, b) ? centres(e, b).filter(at => gather(e, b, around(e, at)).length > 0) : []) }),
    spell({ ...shared, name: name + CONE, area: 'Cone', areaFeet: areaFeet + 10, rangeFeet: 5,
      squares: (e, b, _spec, at) => (at === b.at ? [] : e.board.cells().filter(ahead(e, b.at, at))),
      gather: (e, b, _spec, at) => (at === b.at ? [] : gather(e, b, ahead(e, b.at, at))),
      // A cone is only worth it for someone out of reach of the usual area.
      aims: (e, b) => (!mayPlay(e, b) || e.shape === TUNE ? [] : e.board.cells().filter(at => at.feet(b.at) === 5 && e.board.lineOfEffect(b.at, at) && gather(e, b, ahead(e, b.at, at)).some(u => u !== b && !near(e, b.at, u.at, areaFeet)))) }),
  ];
}

/** Foes in the area of a Dirge of Doom are frightened, and recover only once they leave it. */
function settleDirge(e: Encounter): void {
  const b = find(e), zone = e.zones.find(z => z.name === DIRGE && z.owner === b?.id);
  if (!b) return;
  for (const foe of foesOf(e)) {
    const within = zone?.squares.includes(foe.at) ?? false, had = foe.effects.some(x => x.kind === 'dread' && x.name === DIRGE);
    if (within && !had && mindful(foe)) { afflict(e, foe, 'dread', 1, zone!.turns, { source: b, name: DIRGE }); frighten(e, foe, 1); }
    else if (!within && had) cure(foe, 'dread', undefined, DIRGE);
  }
}

/** The squares around a Bard's songbirds. */
const flock = (e: Encounter, b: Combatant): Square[] => e.board.cells().filter(at => near(e, b.at, at, 15));
const peckDice = (rank: number): number => 1 + Math.trunc((rank - 4) / 2);

/** Conditions that Symphony of the Unfettered Heart can end, worst first. */
const BONDS = ['paralyzed', 'restrained', 'stunned', 'grabbed', 'immobilized', 'slowed'] as const;
interface Bond { key: string; label: string; dc: number; level: number; end: () => void }
/** What binds a hero and has not resisted the symphony yet. */
function bondOn(e: Encounter, t: Combatant): Bond | null {
  const fresh = (bond: Bond) => !e.immune.has(bond.key);
  for (const kind of BONDS) for (const x of t.effects) {
    if (x.kind !== kind || x.source === t.id) continue;
    const source = byId(e, x.source), level = source?.monster?.level ?? e.level;
    const bond = { key: `${SYMPHONY} ${t.id}:${kind}:${x.name}:${x.source}`, label: kind, dc: x.dc || creatureKnowledgeDc(level), level, end: () => { t.effects = t.effects.filter(y => !(y.name === x.name && y.source === x.source && y.kind === kind)); } };
    if (fresh(bond)) return bond;
  }
  const medusa = (e.afflictions.gazeSlowedRounds.get(t.id) ?? 0) > 0 ? e.order.find(u => u.hostile && (u.ability('Petrifying Gaze') || u.ability('Focus Gaze'))) : undefined;
  if (!medusa) return null;
  const level = medusa.monster!.level, bond = { key: `${SYMPHONY} ${t.id}:gaze`, label: 'slowed', dc: medusa.ability('Petrifying Gaze')?.saveDc || creatureKnowledgeDc(level), level, end: () => { e.afflictions.gazeSlowedRounds.delete(t.id); } };
  return fresh(bond) ? bond : null;
}

/** Performance of the few foes that know how to. */
const PERFORMERS: Record<string, number> = { 'Cloud Giant': 21 };
/** A foe answers the challenge at the start of its turn, or takes the shame of a failure. */
function outshine(e: Encounter, foe: Combatant, x: Effect, when: 'start' | 'end'): void {
  const b = byId(e, x.source)!, { memo } = x;
  if (when !== 'start' || !memo || memo.left === 0) return;
  const rank = memo.left!, skill = PERFORMERS[foe.monster?.speciesName ?? ''];
  memo.left = 0;
  let degree: Degree = Degree.Failure;
  if (skill !== undefined && e.actions > 0) {
    e.actions--;
    e.history.push(`${foe.name} · Performs against ${b.name}`);
    degree = e.check(e.roll(20), skill - foe.shaken, b.spellDc);
  } else e.history.push(`${foe.name} · Has no answer to ${b.name}`);
  if (degree === Degree.CriticalSuccess) { finish(e, b, THROWDOWN); return; }
  afflict(e, foe, 'attackPenalty', 1, 'battle', { source: b, name: THROWDOWN });
  if (degree === Degree.Success) return;
  damage(e, foe, adjust(e, foe, 'Mental', basicSave(e.roll(6, rank - 1), degree)), false, degree === Degree.CriticalFailure);
}
/** Mark a foe as challenged. The number of dice waits in the effect. */
function challenge({ e, caster, rank, targets }: Cast): void {
  for (const t of targets) {
    afflict(e, t, 'upstaged', 1, 'battle', { source: caster, name: THROWDOWN, memo: { left: rank }, pulse: outshine });
    e.history.push(`${t.name} · Challenged to perform`);
  }
}

/** A focus composition that is sustained or over at once. */
const solo = { ...none, ...single, focus: true, defense: 'None', traits: ['verbal'] } as const;
const sustained = (c: Cast): void => { begin(c.e, c.caster, c.spec.name); afflict(c.e, c.caster, 'performing', 1, 'battle', { source: c.caster, name: c.spec.name }); };
const free = (e: Encounter, b: Combatant): boolean => mayPlay(e, b) && e.shape !== TUNE;
const hymnTemp = (e: Encounter, t: Combatant, rank: number): void => { grantTempHp(e, t, 2 * rank); e.bard.hymned.set(t.id, 2 * rank); };

/** Every composition a Bard casts as an action. */
export const COMPOSITIONS: SpellSpec[] = [
  ...spread(ANTHEM, 1, 60, 'You and allies within 60 feet gain +1 to attack rolls, damage rolls and saves against fear until your next turn.',
    (c, bonus, rounds) => give(c, rounds, ['attackStatus', bonus], ['damageStatus', bonus], ['inspired', bonus])),
  ...spread(STRENGTH, 1, 60, 'You and allies within 60 feet gain +1 to Athletics checks, and to DCs against Athletics maneuvers, until your next turn.', (c, bonus, rounds) => give(c, rounds, ['athleticsStatus', bonus])),
  spell({ ...none, ...single, name: OVERTURE, baseRank: 1, cantrip: true, actions: 1, rangeFeet: 60, defense: 'None', aim: 'ally', traits: ['verbal'], fits: (e, b, t) => t !== b && free(e, b) && able(e, t),
    text: 'Encourage an ally within 60 feet. When they next make a skill check before your next turn, you can Aid them with Performance as your reaction, and a failure on that roll counts as a success.',
    effect: c => play(c, (x, _bonus, rounds) => give(x, rounds, ['uplifted', 1])) }),
  ...spread(RALLYING, 2, 60, 'You and allies within 60 feet gain +1 to AC and saves, and resist physical damage equal to half the spell’s rank, until your next turn.',
    (c, bonus, rounds) => give(c, rounds, ['acStatus', bonus], ['saveStatus', bonus], ['resistPhysical', Math.trunc(c.rank / 2)])),
  ...spread(TRIPLE, 2, 60, 'You and allies within 60 feet move 10 feet faster until your next turn.', (c, _bonus, rounds) => give(c, rounds, ['speedBonus', 10]), { traits: [] }),
  ...spread(DIRGE, 3, 30, 'Foes within 30 feet are frightened 1, with no save, and can’t recover from that while they stay in the area. Lasts until your next turn.',
    ({ e, caster, spec, at }, _bonus, rounds) => { layZone(e, { name: DIRGE, squares: spec.squares!(e, caster, spec, at), owner: caster.id, turns: rounds }); settleDirge(e); }, { gather: scared }),
  spell({ ...none, name: WALLS, baseRank: 5, cantrip: true, actions: 1, rangeFeet: 5, area: 'Wall', areaFeet: 10, clear: true, defense: 'None', aim: 'foe', traits: [],
    aims: (e, b) => {
      const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
      return free(e, b) ? e.board.cells().filter(at => at.feet(b.at) === 5 && !taken.has(at) && e.board.lineOfEffect(b.at, at)) : [];
    },
    text: 'Mime a wall two squares long beside you, across your view. Foes believe in it and can’t cross it until your next turn, unless they break it (Hardness twice the spell’s rank, HP four times the rank). Allies walk through, and it stops neither attacks nor sight. Disbelieving it is left out.',
    effect: c => play(c, ({ e, caster, spec, at, rank }, _bonus, rounds) => {
      const squares = areaSquares(e, caster, spec, at);
      // Only foes are stopped, so the wall is no obstacle on the board itself.
      dropWall(e, WALLS);
      e.kineticist.walls.push({ name: WALLS, squares, hp: 4 * rank, collapse: 0, hardness: 2 * rank, cold: 0 });
      layZone(e, { name: WALLS, squares, owner: caster.id, turns: rounds });
    }) }),

  spell({ ...solo, name: HYMN, baseRank: 1, actions: 2, rangeFeet: 30, aim: 'ally', turns: 4, fits: (e, b, t) => free(e, b) && t.hp > 0,
    text: 'You or an ally within 30 feet heals 2 HP per rank at the start of each turn, and gains 2 temporary HP per rank for a round now and whenever you Sustain the song. Lasts up to four rounds.',
    effect: c => { sustained(c); for (const t of c.targets) { afflict(c.e, t, 'regeneration', 2 * c.rank, 'battle', { source: c.caster, name: HYMN }); hymnTemp(c.e, t, c.rank); } },
    sustain: ({ e, caster, rank }) => { for (const t of e.order) if (t.hp > 0 && t.effects.some(x => x.kind === 'regeneration' && x.name === HYMN && x.source === caster.id)) hymnTemp(e, t, rank); } }),
  spell({ ...solo, name: SONGBIRD, baseRank: 4, actions: 2, rangeFeet: 0, area: 'Emanation', areaFeet: 15, aim: 'foe', aims: (e, b) => (free(e, b) && !plays(b, SONGBIRD) ? [b.at] : []), squares: (e, b) => flock(e, b),
    text: 'Birds whirl within 15 feet of you, and move with you. They conceal everyone inside, and those outside from them. Anyone but you who enters or ends a turn there takes 1d6 piercing, plus 1d6 every two ranks, with a basic Reflex save. That includes your allies. Sustain it for up to a minute.',
    effect: c => {
      sustained(c);
      layZone(c.e, { name: SONGBIRD, squares: flock(c.e, c.caster), owner: c.caster.id, turns: Infinity, hides: true, rank: c.rank, dc: c.caster.spellDc, when: 'leaving', hazard: (battle, unit, z) => {
        if (unit.id === z.owner) return;
        battle.history.push(`${SONGBIRD} · ${unit.name}`);
        const amount = battle.roll(6, peckDice(z.rank)), save = resist(battle, unit, 'reflex', z.dc);
        damage(battle, unit, adjust(battle, unit, 'Physical', basicSave(amount, save)), true, save === Degree.CriticalFailure);
      } });
    },
    sustain: () => {} }),
  spell({ ...solo, name: SYMPHONY, baseRank: 5, actions: 2, rangeFeet: 30, aim: 'ally', fits: (e, b, t) => free(e, b) && t.hp > 0 && bondOn(e, t) !== null,
    text: 'Roll Performance to free yourself or an ally within 30 feet from being grabbed, immobilized, paralyzed, restrained, slowed or stunned. Each effect can only be tried once.',
    effect: ({ e, caster, rank, targets }) => {
      begin(e, caster, SYMPHONY);
      for (const t of targets) {
        const bond = bondOn(e, t);
        if (!bond) continue;
        // Counteracting: the better the roll, the higher the rank of effect it ends. Player Core pg. 431.
        const reach = [-Infinity, -1, 1, 3][perform(e, caster, bond.dc)];
        if (Math.ceil(bond.level / 2) - rank > reach) { e.immune.add(bond.key); continue; }
        bond.end();
        e.history.push(`${t.name} · No longer ${bond.label}`);
      }
    } }),
  spell({ ...solo, name: THROWDOWN, baseRank: 5, actions: 2, rangeFeet: 30, turns: 3, sustainAims: true,
    // While it lasts, Sustaining it can challenge one more foe, or nobody when aimed at the Bard.
    aims: (e, b, spec) => {
      const kept = e.sustained.some(k => k.caster === b.id && k.name === THROWDOWN);
      const open = foesOf(e).filter(t => mindful(t) && near(e, b.at, t.at, spec.rangeFeet) && !t.effects.some(x => x.name === THROWDOWN)).map(t => t.at);
      return kept ? [b.at, ...open] : free(e, b) ? open : [];
    },
    gather: (e, b, _spec, at) => foesOf(e).filter(t => t.at === at && t.at !== b.at),
    text: 'Dare a foe within 30 feet to outdo you. Few foes can perform, and the rest take 4d6 mental damage, plus 1d6 per rank, at the start of their next turn, and −1 to attack rolls while the contest lasts. Sustain it for up to three rounds, and challenge another foe each time.',
    effect: c => { sustained(c); challenge(c); }, sustain: challenge }),
];

export const isComposition = (name: string): boolean => COMPOSITIONS.some(s => s.name === name);
const compositionNamed = (name: string): SpellSpec => COMPOSITIONS.find(s => s.name === name)!;
/** Compositions that come from a feat of the same name. */
const LEARNED = [STRENGTH, OVERTURE, RALLYING, TRIPLE, DIRGE, WALLS, HYMN, SONGBIRD, SYMPHONY, THROWDOWN];

// --- Cues ---------------------------------------------------------------------------------------

const canRaise = (u: Combatant): boolean => !u.form && u.shield < 2 && u.shieldHp > Math.trunc(u.shieldMax / 2);
function raiseShield(e: Encounter, u: Combatant): void { u.shield = 2; e.history.push(`${u.name} · Raise Shield`); }

/** What each ally can do on the cue. */
function responses(e: Encounter, b: Combatant): { who: Combatant; targets: Square[] }[] {
  const { cue } = e.bard;
  if (!cue) return [];
  return e.order.filter(u => cue.ids.includes(u.id) && able(e, u) && u.reaction).map(who => ({
    who, targets: cue.verb === 'Stride' ? strideSquares(e, who).filter(at => at !== who.at)
      : cue.verb === 'Strike' ? foesOf(e).filter(t => who.meleeReach > 0 && who.at.inReach(t.at, who.meleeReach) && canStrike(e, who, t)).map(t => t.at)
        : canRaise(who) ? [b.at] : [],
  }));
}
/** Drop a cue that nobody can take. */
function settleCue(e: Encounter): void {
  const b = find(e);
  if (e.bard.cue && (!b || !responses(e, b).some(r => r.targets.length > 0))) e.bard.cue = null;
}
/** The choices after Courageous Advance, Courageous Assault and Defensive Coordination. */
export function* cueOptions(e: Encounter): Generator<Option> {
  const b = e.active, { cue } = e.bard;
  if (!cue) return;
  for (const { who, targets } of responses(e, b)) if (targets.length > 0) yield { name: `${ORDER}${who.name}, ${cue.verb}`, cost: 0, targets };
  yield { name: ORDER_DONE, cost: 0, targets: [b.at] };
}
function takeCue(e: Encounter, b: Combatant, name: string, at: Square): boolean {
  const { cue } = e.bard, found = responses(e, b).find(r => name === `${ORDER}${r.who.name}, ${cue!.verb}` && r.targets.includes(at));
  if (!found && name !== ORDER_DONE) return false;
  e.bard.cue = null;
  if (!found) return true;
  const { who } = found;
  who.reaction = false;
  reveal(e, who);
  if (cue!.verb === 'Stride') strideTo(e, who, at);
  else if (cue!.verb === 'Raise Shield') raiseShield(e, who);
  else {
    const foe = targetAt(e, at);
    e.history.push(`${who.name} · Strike → ${foe.name}`);
    strike(e, foe, 'Strike', { by: who });
  }
  return true;
}

// --- Actions ------------------------------------------------------------------------------------

/** Spellshapes a Bard can use now, and their cost. */
function* shapes(e: Encounter, b: Combatant): Generator<Option> {
  const s = e.bard, self = [b.at], others = heroes(e).filter(u => u !== b && able(e, u));
  if (e.shape !== '' || s.performed) return;
  if (e.actions >= 1 && s.focus > 0) for (const name of [LINGERING, FORTISSIMO]) if (b.has(name)) yield { name, cost: 0, targets: self };
  if (e.actions < 2) return;
  const shape = (name: string, when: boolean): Option[] => (b.has(name) && when ? [{ name, cost: 1, targets: self }] : []);
  yield* shape(TUNE, others.some(u => near(e, b.at, u.at, 60)));
  yield* shape(HARMONIZE, !s.sung);
  const listening = others.filter(u => near(e, b.at, u.at, 60) && u.reaction);
  yield* shape(ADVANCE, listening.some(u => !u.held && !u.prone));
  yield* shape(ASSAULT, listening.some(u => u.meleeReach > 0 && foesOf(e).some(t => u.at.inReach(t.at, u.meleeReach))));
  yield* shape(COORDINATION, canRaise(b) || listening.some(canRaise));
  yield* shape(CALL, others.some(u => near(e, b.at, u.at, 60)));
}
const SHAPES = new Set([LINGERING, FORTISSIMO, TUNE, HARMONIZE, ADVANCE, ASSAULT, COORDINATION, CALL]);
/** Prepare a composition's spellshape. Returns false for anything else. */
export function shapeComposition(e: Encounter, a: Combatant, name: string): boolean {
  if (a.name !== 'Bard' || !SHAPES.has(name)) return false;
  e.shape = name;
  e.history.push(`${a.name} · ${name}`);
  return true;
}

/** Occultism DCs for Combat Reading: 10 plus the better of a creature's Deception and Stealth. Those with neither use Dexterity or Charisma, untrained. */
const GUILE: Record<string, number> = {
  'Goblin Warrior': 5, 'Goblin Commando': 6, Wolf: 7, 'Dire Wolf': 8, Gargoyle: 12, Witchwarg: 13, Wyvern: 12, Medusa: 16, Salamander: 12, 'Stone Giant': 14, 'Frost Giant': 17, 'Young Cinder Dragon': 17,
  'Orc Veteran': 2, 'Orc Commander': 2, Owlbear: 1, 'Cloud Giant': 1,
};
const readable = (e: Encounter, b: Combatant): Combatant[] => foesOf(e).filter(t => !e.bard.read.has(t.id) && !e.knows(t) && !e.bard.facts.has(t.monster!.speciesName) && near(e, b.at, t.at, 100));
const SAVES = { fort: 'Fortitude', reflex: 'Reflex', will: 'Will' } as const;

function read(e: Encounter, b: Combatant, t: Combatant): void {
  e.history.push(`${b.name} · ${READING} → ${t.name}`);
  e.bard.read.add(t.id);
  const species = t.monster!.speciesName, degree = skillCheck(e, b, 'Occultism', 10 + (GUILE[species] ?? 0), { t });
  if (degree < Degree.Success) return;
  const [low, mid] = (['fort', 'reflex', 'will'] as const).map(which => [which, t.monster![which]] as const).sort((x, y) => x[1] - y[1]);
  // A critical success tells one thing more, and the next save is the most useful one left.
  const fact = `Weakest save ${SAVES[low[0]]}${degree === Degree.CriticalSuccess ? `, then ${SAVES[mid[0]]}` : ''}`;
  e.bard.facts.set(species, fact);
  e.history.push(`${species} · ${fact}`);
}

/** Growl at every foe beside the Bard. */
function snarl(e: Encounter, b: Combatant): void {
  const skill = skillMod(e, b, 'Nature') > skillMod(e, b, 'Performance') ? 'Nature' : 'Performance', die = e.roll(20), mod = skillMod(e, b, skill);
  e.history.push(`${b.name} · ${SNARL}`);
  for (const t of snarlable(e, b)) {
    e.bard.snarled.add(t.id);
    if (e.check(die, mod, 10 + t.save('will'), t, 'will') >= Degree.Success) frighten(e, t, isAnimal(t.monster!.speciesName) ? 2 : 1);
  }
}
const snarlable = (e: Encounter, b: Combatant): Combatant[] => foesOf(e).filter(t => b.at.feet(t.at) <= 5 && mindful(t) && !e.bard.snarled.has(t.id));

/** Feint with a flourish, for the Bard or an ally beside the foe. */
function misdirect(e: Encounter, b: Combatant, t: Combatant, whose: Combatant): void {
  e.history.push(`${b.name} · ${MISDIRECT} → ${t.name}`);
  e.bard.used.add(MISDIRECT);
  const degree = skillCheck(e, b, 'Performance', perceptionDc(t), { t });
  if (degree === Degree.CriticalFailure) afflict(e, b, 'offGuardMelee', 1, 'end', { source: t, name: 'Feint' });
  if (degree < Degree.Success) return;
  afflict(e, t, 'offGuardMelee', 1, 'end', { source: whose, name: degree === Degree.CriticalSuccess ? 'Feint' : NEXT_ATTACK });
  e.history.push(`${t.name} · Off-guard to ${whose.name}`);
}

function* options(e: Encounter, a: Combatant): Generator<Option> {
  const s = e.bard, self = [a.at];
  if (s.call?.ids.includes(a.id) && e.actions >= 1) yield { name: RESPOND, cost: 1, targets: self };
  if (a.name !== 'Bard') return;
  yield* shapes(e, a);
  if (e.actions < 1) return;
  if (a.has(SNARL)) yield { name: SNARL, cost: 1, targets: snarlable(e, a).length > 0 ? self : [] };
  if (a.has(READING)) yield { name: READING, cost: 1, targets: readable(e, a).map(t => t.at) };
  if (a.has(MISDIRECT) && !s.used.has(MISDIRECT) && s.castAt === e.commands.length) {
    const close = foesOf(e).filter(t => near(e, a.at, t.at, 30));
    for (const u of heroes(e)) if (u.meleeReach > 0) yield { name: u === a ? MISDIRECT : `${MISDIRECT}: ${u.name}`, cost: 1, targets: close.filter(t => u.at.inReach(t.at, u.meleeReach)).map(t => t.at) };
  }
}

/** What a Bard can do in the shape of an animal, besides Strikes, moves and Sustaining spells. */
export const shapedOptions = (a: Combatant): Option[] => [{ name: DISMISS, cost: 1, targets: [a.at] }];

function act(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, s = e.bard, b = find(e);
  if (name === RESPOND && s.call && b) {
    e.history.push(`${a.name} · Responds to ${s.call.name}`);
    extend(e, b, s.call.name);
    s.call = null;
    return true;
  }
  if (a.name !== 'Bard') return false;
  if (name.startsWith(ORDER) && s.cue) return takeCue(e, a, name, at);
  if (name === DISMISS && a.form) { revert(e, a); return true; }
  if (name === SNARL) { snarl(e, a); return true; }
  if (name === READING) { read(e, a, targetAt(e, at)); return true; }
  if (name.startsWith(MISDIRECT)) {
    const who = name.slice(MISDIRECT.length + 2);
    misdirect(e, a, targetAt(e, at), who ? e.order.find(u => !u.hostile && u.name === who)! : a);
    return true;
  }
  return false;
}

// --- Reactions ----------------------------------------------------------------------------------

/** What a reaction that is a composition would end. */
const costs = (b: Combatant, s: BardState): string => { const old = playing(b).filter(name => name !== s.harmony); return old.length > 0 ? ` It ends ${old.join(' and ')}.` : ''; };

/** Counter Performance: a Performance roll can stand in for saves against a sound or a sight. Returns the better result. */
export function countered(e: Encounter, hero: Combatant, kind: 'auditory' | 'visual', dc: number, degree: Degree): Degree {
  const b = find(e), s = e.bard, key = `${e.round}:${e.active.id}:${e.actions}:${kind}`;
  if (!b || degree === Degree.CriticalSuccess || !near(e, b.at, hero.at, 60)) return degree;
  const mod = skillMod(e, b, 'Performance');
  if (s.counter?.key !== key) {
    if (degree >= Degree.Success || !ready(e, b) || s.focus <= 0 || s.performed) return degree;
    if (!reacts(e, b, COUNTER, `${hero.name} fails a save against DC ${dc}. Roll Performance (+${mod}) in its place, for a Focus Point. It helps every ally who saves against this.${costs(b, s)}`)) return degree;
    b.reaction = false;
    s.focus--;
    begin(e, b, COUNTER, false);
    e.history.push(`${b.name} · ${COUNTER}`);
    s.counter = { key, die: e.roll(20) };
  }
  return Math.max(degree, e.check(s.counter.die, mod, dc));
}

/** Circumstance bonus to a save against a sound or a sight, from Well-Versed and Educate Allies. */
export function versed(e: Encounter, hero: Combatant): number {
  const b = find(e), s = e.bard;
  if (!b || hero.hostile) return 0;
  if (hero !== b && b.has('Educate Allies') && !s.educated && moved(b, hero) && ready(e, b) && reacts(e, b, 'Educate Allies', `${hero.name} is about to save against a sound or a sight. Allies with your composition gain +1, and you +2, until your next turn.`)) {
    b.reaction = false;
    s.educated = true;
    e.history.push(`${b.name} · Educate Allies`);
  }
  if (hero === b) return b.has('Well-Versed') ? (s.educated ? 2 : 1) : 0;
  return s.educated && moved(b, hero) ? 1 : 0;
}

/** Double Take: look away from a gaze until the Bard's next turn. */
export function looksAway(e: Encounter, hero: Combatant, source: Combatant, degree: Degree, focused: boolean): boolean {
  const s = e.bard;
  if (hero.name !== 'Bard' || degree !== Degree.Failure || !hero.has('Double Take') || s.used.has('Double Take') || !ready(e, hero)) return false;
  if (!reacts(e, hero, 'Double Take', `You fail a save against the gaze of ${source.name}. Ignore it until your next turn. If you can still see ${source.name} then, it affects you after all.`)) return false;
  hero.reaction = false;
  s.used.add('Double Take');
  s.glance = { foe: source.id, focused };
  e.history.push(`${hero.name} · Double Take`);
  return true;
}

const WOUND = 'Just A Flesh Wound';
/** Just A Flesh Wound: talk down a critical hit or a critically failed save. Returns what the damage counts as, and what everything else does. */
export function brushOff(e: Encounter, hero: Combatant, foe: Combatant, worst: Degree, better: Degree, what: string): { damage: Degree; rest: Degree } {
  const s = e.bard, as = { damage: worst, rest: worst };
  if (hero.name !== 'Bard' || hero.hostile || !hero.has(WOUND) || s.used.has(WOUND) || !ready(e, hero) || !foe.hostile) return as;
  if (!reacts(e, hero, WOUND, `${what} Roll Performance (+${skillMod(e, hero, 'Performance')}) to take the damage of a plain one. On a critical failure you are off-guard to ${foe.name}.`)) return as;
  hero.reaction = false;
  s.used.add(WOUND);
  e.history.push(`${hero.name} · ${WOUND}`);
  const degree = skillCheck(e, hero, 'Performance', perceptionDc(foe), {});
  if (degree === Degree.CriticalFailure) afflict(e, hero, 'offGuardTo', 1, 'end', { source: foe, name: WOUND });
  return degree < Degree.Success ? as : { damage: better, rest: degree === Degree.CriticalSuccess ? better : worst };
}

/** The dying value a hero sinks to. Ode to Ouroboros keeps it one short of death. */
export function sinkTo(e: Encounter, hero: Combatant, value: number): number {
  const b = find(e), s = e.bard;
  if (value < hero.deathAt) return value;
  if (b && b !== hero && !hero.hostile && !hero.dead && b.has(ODE) && ready(e, b) && s.focus > 0 && !s.performed && near(e, b.at, hero.at, 60) &&
    reacts(e, b, ODE, `${hero.name} is about to die. Keep them at dying ${hero.deathAt - 1}, for a Focus Point.${costs(b, s)}`)) {
    b.reaction = false;
    s.focus--;
    begin(e, b, ODE, false);
    e.history.push(`${b.name} · ${ODE} → ${hero.name}`);
    return hero.deathAt - 1;
  }
  return hero.deathAt;
}

/** Accompany: the Bard pays for an ally's spell. Returns true when it costs the ally nothing. */
export function accompanied(e: Encounter, a: Combatant, name: string, rank: number, focus: boolean): boolean {
  const b = find(e), s = e.bard;
  if (!b || a === b || a.hostile || !b.has('Accompany') || !ready(e, b) || !near(e, b.at, a.at, 30)) return false;
  const slot = focus ? 0 : [1, 2, 3, 4, 5].find(r => r > rank && b.slots[r] > 0) ?? 0;
  if (focus ? s.focus <= 0 : slot === 0) return false;
  const last = focus ? (focusPool(e, a)?.focus ?? 0) <= 1 : a.slots[rank] <= 1, dc = creatureKnowledgeDc(e.level) + 5;
  if (!reacts(e, b, 'Accompany', `${a.name} casts ${name}. Roll Performance (+${skillMod(e, b, 'Performance')}) against DC ${dc} to spare their ${focus ? 'Focus Point' : 'spell slot'}. It costs you ${focus ? 'one of your own' : `a slot of rank ${slot}`} either way.`, last)) return false;
  b.reaction = false;
  if (focus) s.focus--; else b.slots[slot]--;
  e.history.push(`${b.name} · Accompany → ${a.name}`);
  return perform(e, b, dc) >= Degree.Success;
}

/** An ally the Bard has encouraged makes a skill check. Returns the circumstance bonus from Aid. */
export function uplift(e: Encounter, a: Combatant): number {
  const b = find(e);
  if (!b || a.level('uplifted') === 0 || !ready(e, b) || !reacts(e, b, 'Aid', `${a.name} is about to make a skill check. Aid them with Performance: at least +1.`)) return 0;
  b.reaction = false;
  cure(a, 'uplifted');
  e.history.push(`${b.name} · Aid → ${a.name}`);
  const degree = perform(e, b, 15), rank = b.ranks.Performance ?? 0;
  return degree === Degree.CriticalSuccess ? (rank > MASTER ? 4 : rank === MASTER ? 3 : 2) : degree === Degree.CriticalFailure ? -1 : 1;
}

/** Loremaster's Etude: whoever tries to Recall Knowledge rolls twice. It is a free action. */
function etude(e: Encounter, a: Combatant): boolean {
  const b = find(e), s = e.bard;
  if (!b || s.quiet || a.hostile || !b.has(ETUDE) || !able(e, b) || s.focus <= 0 || s.performed || !near(e, b.at, a.at, 30)) return false;
  if (!reacts(e, b, ETUDE, `${a === b ? 'You are' : `${a.name} is`} about to Recall Knowledge. Roll twice and keep the better result, for a Focus Point.${costs(b, s)}`, costs(b, s) === '')) return false;
  s.focus--;
  begin(e, b, ETUDE, false);
  e.history.push(`${b.name} · ${ETUDE}`);
  return true;
}

/** Reflexive Courage: an inspired Bard Strikes a foe that lets its guard down. */
function beforeEnemy(e: Encounter, foe: Combatant, cause: Cause): boolean {
  // The listlessness of Chroma Leach can cost a foe its move.
  if (cause === 'move' && foe.level('listless') > 0) {
    const x = foe.effects.find(o => o.kind === 'listless')!;
    e.history.push(`${foe.name} · Listless`);
    if (resist(e, foe, 'will', x.dc) < Degree.Success) { e.history.push(`${foe.name} · Loses the action`); return true; }
  }
  const b = find(e);
  if (!b || !b.has('Reflexive Courage') || b.level('inspired') === 0 || !able(e, b) || !canReact(e, b, 'strike') || b.meleeReach === 0 || !b.at.inReach(foe.at, b.meleeReach)) return false;
  const doing = { move: 'move', ranged: 'shoot', cast: 'cast a spell', handle: 'handle something' }[cause];
  if (!reacts(e, b, 'Reflexive Courage', `${foe.name} is about to ${doing} within reach.`)) return false;
  react(e, b, 'strike');
  e.history.push(`${b.name} · Reflexive Courage → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: b });
  if (foe === e.active && foe.hp <= 0) e.actions = 0;
  return foe.hp <= 0 || ((cause === 'cast' || cause === 'handle') && degree === Degree.CriticalSuccess);
}

/** Emotional Push: a foe shaken by an emotion spell lets its guard down. */
function resisted(e: Encounter, victim: Combatant, spec: SpellSpec, save: Degree): void {
  const b = find(e);
  if (!victim.hostile || save > Degree.Failure || victim.hp <= 0 || !EMOTIONS.has(spec.name) || !ready(e, b) || !b.has('Emotional Push') || !e.board.lineOfEffect(b.at, victim.at)) return;
  if (!reacts(e, b, 'Emotional Push', `${victim.name} fails its save against ${spec.name}. It is off-guard against your next attack before the end of your next turn.`, !victim.exposed && !victim.prone)) return;
  b.reaction = false;
  afflict(e, victim, 'offGuardTo', 1, 'end', { source: b, name: NEXT_ATTACK });
  e.history.push(`${b.name} · Emotional Push → ${victim.name}`);
}

// --- Turns --------------------------------------------------------------------------------------

function setup(e: Encounter): void {
  const b = find(e), s = e.bard;
  if (b) s.maxFocus = s.focus = Math.min(3, chassisFor('Bard', e.level, b.subclass).focusPoints + FOCUS_FEATS.filter(name => b.has(name)).length);
}

function turnStart(e: Encounter, unit: Combatant): void {
  const b = find(e), s = e.bard;
  if (!b) return;
  s.performed = s.sung = false;
  s.counter = null;
  if (!plays(b, WALLS) && e.kineticist.walls.some(w => w.name === WALLS)) dropWall(e, WALLS);
  if (s.harmony && !plays(b, s.harmony)) s.harmony = '';
  if (s.call && !plays(b, s.call.name)) s.call = null;
  settleDirge(e);
  if (unit !== b) return;
  s.educated = false;
  s.castAt = -1;
  for (const [id, amount] of s.hymned) { const u = byId(e, id)!; if (u.tempHp <= amount) u.tempHp = 0; }
  s.hymned.clear();
  if (b.form && --s.formTurns <= 0) revert(e, b);
  if (s.glance) {
    const foe = byId(e, s.glance.foe)!, { focused } = s.glance;
    s.glance = null;
    if (foe.hp > 0 && near(e, foe.at, b.at, 30)) { e.history.push(`${b.name} · Looks back at ${foe.name}`); gazed(e, b, focused); }
  }
}

/** The Bard's part in everything a battle resolves. */
export const bard: ClassRules = {
  setup, options, act, turnStart, beforeEnemy, resisted,
  focus: (e, unit) => (!unit.hostile && unit.name === 'Bard' ? e.bard : null),
  spells(e, b) {
    if (b.name !== 'Bard') return [];
    const names = [ANTHEM, ...LEARNED.filter(name => b.has(name))], tuned = e.shape === TUNE;
    return names.flatMap(name => [name, ...(b.has('Directed Audience') && COMPOSITIONS.some(c => c.name === name + CONE) ? [name + CONE] : [])]).map(name => {
      const spec = compositionNamed(name);
      // In Tune carries the song to an ally, who can be up to 60 feet away.
      return { spec: tuned && spec.area === 'Emanation' && spec.cantrip ? { ...spec, rangeFeet: 60 } : spec, rank: e.rank, focus: spec.focus };
    });
  },
  turnEnd(e, unit) {
    settleDirge(e);
    if (unit.name === 'Bard') e.bard.cue = null;
  },
  moved(e, unit) {
    const birds = unit.name === 'Bard' && !unit.hostile ? e.zones.find(z => z.name === SONGBIRD && z.owner === unit.id) : undefined;
    if (birds) birds.squares = flock(e, unit);
    settleDirge(e);
  },
  lucky: etude,
  braced: (_e, unit) => Math.max(0, ...unit.effects.filter(x => x.kind === 'athleticsStatus' && x.name === STRENGTH).map(x => x.value)),
  rolled(e, a, t, blow, degree) {
    // A spell uses up the opening from Emotional Push as well as a Strike does.
    if (!blow.weapon && a.name === 'Bard') cure(t, 'offGuardTo', a, NEXT_ATTACK);
    return blow.weapon && degree === Degree.CriticalSuccess && t.name === 'Bard' && a.hostile ? brushOff(e, t, a, degree, Degree.Success, `${a.name} critically hits you.`).damage : degree;
  },
  attacked(e, a, _t, blow: Blow, _degree, dealt) {
    if (a.name !== 'Bard' || a.hostile || !blow.weapon || dealt <= 0 || !a.has('Martial Performance')) return;
    const s = e.bard;
    for (const name of playing(a)) if (ANTHEMS.has(name) && !s.extended.has(name)) { s.extended.add(name); extend(e, a, name); }
  },
  // Status bonuses do not add up, and the other sources of one have been counted already.
  saveBonus: (e, unit, { fear }) => (fear ? Math.max(0, Math.max(unit.level('inspired'), unit.level('mindWard')) - Math.max(unit.level('saveStatus'), underBanner(e, unit) ? 1 : 0)) : 0),
};

/** Squares of an imaginary wall, which foes can't enter. */
export const imagined = (e: Encounter): Square[] => e.kineticist.walls.filter(w => w.name === WALLS).flatMap(w => w.squares);
/** What Combat Reading has shown about a kind of creature, or an empty string. */
export const insight = (e: Encounter, t: Combatant): string => e.bard.facts.get(t.monster?.speciesName ?? '') ?? '';
