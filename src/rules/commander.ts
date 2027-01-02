import { petrified } from './afflictions';
import { Degree } from './checks';
import { canStrike, NEXT_ATTACK, provoke, strike, type StrikeResult, targetAt } from './combat';
import type { Combatant } from './combatant';
import { isNatural } from './defenses';
import { afflict, frighten, grantTempHp, mend } from './effects';
import type { Encounter } from './encounter';
import { canReact, react } from './fighter';
import { WEAPONS } from './gear';
import type { Square } from './grid';
import { beforeEnemy, type Blow, type Cause, type ClassRules, culprit, onMoved, saveBonus } from './hooks';
import { kineticistOnMove } from './kineticist';
import { creatureKnowledgeDc, recall, recallTargets, warfareLore } from './knowledge';
import { type Maneuver, maneuverTargets, resolveManeuver } from './maneuvers';
import { reacts } from './reactions';
import { settleSave } from './saves';
import { EXPERT, MASTER } from './skills';
import { findSpell, isAreaSpell, previewSpell } from './spells';
import { reveal } from './stealth';
import { passing, stepTo, strideSquares, strideTo } from './strides';
import { folioFor, ORDER, ORDER_DONE, orderOf, preparedCount, tacticNamed } from './tactics';
import type { EnemyAttack, Option } from './types';

// The Commander, from Battlecry! pg. 20 to 33. A tactic opens a drill: the squad's responses become the player's next choices, until nobody can add anything.

/** What one of the squad did for the tactic under way. */
interface Deed { who: number; verb: string; foe?: number; degree?: Degree }
/** A tactic under way. */
interface Drill {
  name: string;
  /** Squadmates in the aura when it was signalled, by id. */
  near: number[];
  deeds: Deed[];
  /** Foes the squad has run past. */
  passed: number[];
  /** Someone used the reaction that Drilled Reactions grants. */
  spent: boolean;
}

/** What a battle remembers about the Commander. */
export class CommanderState {
  prepared: string[] = [];
  folio: string[] = [];
  /** The allies who know the signals, by id. */
  squad: number[] = [];
  drill: Drill | null = null;
  /** Who has responded to a tactic this round. */
  readonly answered = new Set<number>();
  /** Extra reactions left to grant this round. */
  spare = 0;
  /** Turns the Commander has started. */
  turns = 0;
  adapted = false;
  rallied = false;
  /** Where the banner is planted or lies, and whether a foe has pulled it out. */
  planted: Square | null = null;
  fallen = false;
  /** The banner was thrown, so foes are wary of touching it. */
  claimed = false;
  /** Temporary Hit Points that the planted banner gave, by id. */
  readonly heartened = new Map<number, number>();
  /** Who pins each foe after Pincer Attack, and who responded to it, by id. */
  readonly pins = new Map<number, number[]>();
  pincers: number[] = [];
  /** Foes open to an ally's next attack, and ones it will hurt more, by id. */
  readonly open = new Set<number>();
  readonly marked = new Set<number>();
  /** Foes whose footing Unsteadying Strike has spoiled. */
  readonly unsteady = new Set<number>();
  readonly assessed = new Set<number>();
  /** The Commander's turn in which each foe was last attacked or hurt. */
  readonly noticed = new Map<number, number>();
  /** Allies who have tried to shake off fear with Banner's Inspiration, and the DC of the fear. */
  readonly inspired = new Set<number>();
  dread = 0;
  /** Allies shielded after Battle Medicine. */
  readonly tended = new Set<number>();
  /** The foe drawn to the banner that is about to miss its chance. */
  drawn: number | null = null;
  /** Foes down when the last two turns began. */
  fell: [last: number, now: number] = [0, 0];
}

const find = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Commander');
const byId = (e: Encounter, id: number): Combatant | undefined => e.order.find(u => u.id === id);
const able = (e: Encounter, u: Combatant): boolean => u.hp > 0 && !petrified(e, u) && ['paralyzed', 'stasis', 'asleep', 'confused'].every(k => u.level(k as 'asleep') === 0);
const living = (e: Encounter, hostile: boolean): Combatant[] => e.order.filter(u => u.hostile === hostile && u.hp > 0);
const classDc = (c: Combatant): number => c.classDc - Math.max(c.shaken, c.level('stupefied'));
const beside = (a: Combatant, b: Combatant): boolean => a.at.feet(b.at) <= 5;
const downs = (e: Encounter): number => e.order.filter(u => u.hostile && u.hp <= 0).length;

// --- The banner ---------------------------------------------------------------------------------

/** Where the banner flies, or null when it lies on the ground or its bearer is down. */
function bannerAt(e: Encounter): Square | null {
  const c = find(e), s = e.commander;
  return !c || s.fallen ? null : s.planted ?? (able(e, c) ? c.at : null);
}
const auraFeet = (e: Encounter): number => (e.commander.planted ? 40 : 30);
const reaches = (e: Encounter, from: Square, at: Square): boolean => at.feet(from) <= auraFeet(e) && e.board.lineOfEffect(from, at);
/** Whether a hero stands in the banner's aura. */
export function underBanner(e: Encounter, u: Combatant): boolean {
  const from = bannerAt(e);
  return from !== null && !u.hostile && reaches(e, from, u.at);
}
/** The squares of the banner's aura, for the board. */
export function bannerAura(e: Encounter): Square[] {
  const from = bannerAt(e);
  return from ? e.board.cells().filter(at => reaches(e, from, at)) : [];
}
/** Whether the banner is in hand to wave. */
const brandishes = (e: Encounter, c: Combatant): boolean => !e.commander.planted && !c.form;

/** Put the banner down. A weapon it is tied to goes with it, and leaves the Commander with their fists. */
function plant(e: Encounter, c: Combatant, at: Square, claimed: boolean): void {
  const s = e.commander;
  s.planted = at;
  s.claimed = claimed;
  if (c.carries) c.carries = false;
  else c.stance = { name: 'Fists', weapon: { ...WEAPONS.Fist, sides: 4, shield: c.inHand?.shield ?? false }, only: false, ac: 0 };
  for (const ally of living(e, false)) if (ally !== c && underBanner(e, ally)) hearten(e, ally);
}
const hearten = (e: Encounter, ally: Combatant): void => {
  const amount = 4 + 4 * Math.trunc(e.level / 4);
  grantTempHp(e, ally, amount);
  e.commander.heartened.set(ally.id, amount);
};

function retrieve(e: Encounter, c: Combatant): void {
  const s = e.commander;
  s.planted = null;
  s.fallen = s.claimed = false;
  if (c.stance) c.stance = null; else c.carries = true;
}

/** A foe beside the planted banner pulls it out when it has nobody to fight. Returns true if that took its action. */
export function pullBanner(e: Encounter, foe: Combatant): boolean {
  const c = find(e), s = e.commander;
  if (!c || !s.planted || s.fallen || foe.at.feet(s.planted) > 5 || isNatural(foe.monster!.speciesName)) return false;
  e.actions--;
  e.history.push(`${foe.name} · Reaches for the banner`);
  if (beforeEnemy(e, foe, 'handle') || foe.hp <= 0) return true;
  if (s.claimed) {
    const degree = resist(e, c, foe, 'will', 'Claim the Field', { fear: true, mighty: true });
    if (degree === Degree.CriticalFailure) afflict(e, foe, 'fleeing', 1, 'start', { source: c, name: 'Claim the Field' });
    if (degree < Degree.Success) return true;
  }
  s.fallen = true;
  for (const [id, amount] of s.heartened) chill(byId(e, id)!, amount);
  s.heartened.clear();
  e.history.push(`${foe.name} · Pulls out the banner`);
  return true;
}
/** Lose what is left of the banner's temporary Hit Points. */
const chill = (u: Combatant, amount: number): void => { if (u.tempHp <= amount) u.tempHp = 0; };

// --- Signals ------------------------------------------------------------------------------------

/** A foe's save against the Commander's class DC. `mighty` is for incapacitation, which creatures of a higher level resist better. */
function resist(e: Encounter, c: Combatant, foe: Combatant, which: 'reflex' | 'will', name: string, { fear = false, mighty = false, penalty = 0 } = {}): Degree {
  const dc = classDc(c);
  e.history.push(`${foe.name} · ${name} save (DC ${dc})`);
  const degree = settleSave(e, foe, which, e.check(e.roll(20), foe.save(which) + (fear ? saveBonus(e, foe, { fear }) : 0) - penalty, dc, foe, which, true), fear);
  return mighty && degree < Degree.CriticalSuccess && (foe.monster?.level ?? 0) > e.level ? degree + 1 : degree;
}

const reactionLeft = (e: Encounter, c: Combatant, u: Combatant): boolean => u.reaction || (u !== c && e.commander.spare > 0);
/** Pay for a response. The reaction that Drilled Reactions grants goes first. */
function respond(e: Encounter, c: Combatant, u: Combatant): void {
  const s = e.commander;
  if (u !== c && s.spare > 0) { s.spare--; s.drill!.spent = true; } else u.reaction = false;
  reveal(e, u);
}

/** One thing a squadmate can do for the tactic under way. */
interface Response { who: Combatant; verb: string; targets: Square[]; /** Costs a reaction. */ reaction?: boolean; go: (at: Square) => void }

/** Squares a creature can Step to. Feather Step allows difficult terrain. */
const steps = (e: Encounter, u: Combatant): Square[] => strideSquares(e, u, u.has('Feather Step') ? 10 : 5).filter(at => at.feet(u.at) === 5);
const nears = (from: Square, to: Square, goals: readonly Square[]): boolean => goals.some(g => g.feet(to) < g.feet(from));

/** What the squad can do next for a tactic. */
function* responses(e: Encounter, c: Combatant, d: Drill): Generator<Response> {
  const s = e.commander, { deeds } = d, done = (who: Combatant, verb = '') => deeds.some(x => x.who === who.id && (!verb || x.verb === verb));
  const fresh = (u: Combatant) => able(e, u) && !s.answered.has(u.id), free = (u: Combatant) => reactionLeft(e, c, u);
  const units = (ids: readonly number[]) => e.order.filter(u => ids.includes(u.id));
  const squad = units(s.squad).filter(fresh), near = units(d.near).filter(fresh), self = fresh(c) ? [c] : [];
  const foes = living(e, true), foeSquares = foes.map(u => u.at);
  const did = (who: Combatant, verb: string, more: Partial<Deed> = {}) => { deeds.push({ who: who.id, verb, ...more }); };
  const step = (who: Combatant, targets: Square[], reaction = false): Response => ({ who, verb: 'Step', targets, reaction, go: at => { did(who, 'Step'); stepTo(e, who, at); } });
  const stride = (who: Combatant, targets: Square[], reaction = false): Response => ({ who, verb: 'Stride', targets: targets.filter(at => at !== who.at), reaction, go: at => { did(who, 'Stride'); strideTo(e, who, at); } });
  const blow = (who: Combatant, targets: Combatant[]): Response => ({
    who, verb: 'Strike', targets: targets.map(u => u.at), reaction: true, go: at => {
      const foe = targetAt(e, at), deed: Deed = { who: who.id, verb: 'Strike', foe: foe.id, degree: Degree.Failure };
      deeds.push(deed);
      e.history.push(`${who.name} · Strike → ${foe.name}`);
      if (who.rangeIncrement === 0 || !provoke(e, who, false)) deed.degree = strike(e, foe, 'Strike', { by: who }).degree;
    },
  });
  /** An Athletics maneuver that leaves the Commander's own multiple attack penalty alone. */
  const wrestle = (who: Combatant, kind: Maneuver, reaction: boolean, when: (foe: Combatant) => boolean = () => true): Response => ({
    who, verb: kind, reaction, targets: maneuverTargets(e, who, kind).filter(when).map(u => u.at), go: at => {
      const foe = targetAt(e, at), { attacks, recent } = e;
      e.history.push(`${who.name} · ${kind} → ${foe.name}`);
      const degree = resolveManeuver(e, who, foe, kind, false, 0);
      e.attacks = attacks;
      e.recent = recent;
      did(who, kind, { foe: foe.id, degree });
    },
  });

  switch (d.name) {
    case 'Strike Hard!':
      if (deeds.length === 0) for (const u of near.filter(free)) yield blow(u, foes.filter(t => canStrike(e, u, t, 6)));
      break;
    case 'Gather to Me!': {
      const flag = bannerAt(e);
      if (flag) for (const u of squad.filter(free)) {
        const open = strideSquares(e, u), inside = open.filter(at => reaches(e, flag, at)), closest = Math.min(...open.map(at => at.feet(flag)));
        yield stride(u, inside.length > 0 ? inside : open.filter(at => at.feet(flag) === closest && closest < u.at.feet(flag)), true);
      }
      break;
    }
    case 'Pincer Attack': for (const u of [...squad, ...self].filter(free)) yield step(u, steps(e, u), true); break;
    case 'Tactical Takedown': {
      if (deeds.length < 2) for (const u of [...near, ...self].filter(free)) yield stride(u, strideSquares(e, u, Math.trunc(e.speedOf(u) / 10) * 5), true);
      const caught = cornered(e, d);
      if (caught.length > 1) yield { who: c, verb: 'Topple', targets: caught.map(u => u.at), go: at => { did(c, 'Topple'); topple(e, c, targetAt(e, at)); } };
      break;
    }
    case 'Shields Up!': for (const u of [...near, ...self].filter(free)) yield* guards(e, c, u, did); break;
    case 'Double Team': {
      const [first] = deeds;
      if (!first) { for (const u of [...squad, ...self]) for (const kind of ['Shove', 'Reposition'] as const) yield wrestle(u, kind, false); break; }
      const foe = foes.find(u => u.id === first.foe);
      if (foe && deeds.length === 1 && first.degree! >= Degree.Success) for (const u of [...squad, ...self]) if (free(u) && u.meleeReach > 0 && beside(u, foe)) yield blow(u, [foe]);
      break;
    }
    case 'Coordinating Maneuvers': {
      if (deeds.length === 0) for (const u of near) yield step(u, steps(e, u));
      const mover = deeds.length === 1 && byId(e, deeds[0].who);
      if (mover && able(e, mover) && free(mover)) yield wrestle(mover, 'Reposition', true, foe => beside(mover, foe));
      break;
    }
    case 'Defensive Retreat':
      for (const u of units(d.near)) if (able(e, u) && (fresh(u) || done(u)) && deeds.filter(x => x.who === u.id).length < 3) yield step(u, retreats(u, steps(e, u), foeSquares));
      break;
    case 'End it!': for (const u of [...near, ...self]) yield step(u, steps(e, u).filter(at => nears(u.at, at, foeSquares))); break;
    case 'Passage of Lines':
      for (const u of [...near, ...self]) if (!u.held) yield {
        who: u, verb: 'Swap', targets: living(e, false).filter(o => o !== u && beside(u, o) && !o.held && able(e, o)).map(o => o.at), go: at => { did(u, 'Swap'); swap(e, u, targetAt(e, at, o => !o.hostile && o.hp > 0 && o !== u)); },
      };
      break;
    case 'Protective Screen': {
      const mates = [...units(s.squad), c].filter(u => able(e, u));
      if (deeds.length === 0) for (const u of squad.filter(free)) yield stride(u, strideSquares(e, u).filter(at => nears(u.at, at, mates.filter(o => o !== u && underBanner(e, o)).map(o => o.at))), true);
      const guard = deeds.length === 1 && byId(e, deeds[0].who), wards = guard ? mates.filter(o => o !== guard && beside(guard, o)) : [];
      if (guard && able(e, guard) && wards.length > 1) yield { who: guard, verb: 'Screen', targets: wards.map(o => o.at), go: at => { did(guard, 'Screen'); screen(e, guard, targetAt(e, at, o => !o.hostile && o.hp > 0)); } };
      break;
    }
    case SHADOWS_TWO:
      if (deeds.length < 2) for (const u of [...near, ...self]) for (const { name, targets } of lent(e, u, 1).filter(o => o.name === 'Hide' || o.name === 'Sneak'))
        yield { who: u, verb: name, targets: name === 'Hide' ? here(c, targets) : targets, go: at => { did(u, name); e.lend(u, 1, () => e.act(name, name === 'Hide' ? u.at : at)); } };
      break;
    case 'Demoralizing Charge':
      if (deeds.filter(x => x.verb === 'Stride').length < 2) for (const u of near) yield stride(u, strideSquares(e, u).filter(at => nears(u.at, at, foeSquares)));
      for (const u of units(d.near)) if (done(u, 'Stride') && !done(u, 'Strike') && able(e, u) && free(u)) yield blow(u, foes.filter(t => beside(u, t) && canStrike(e, u, t)));
      break;
    case 'Slip and Sizzle': {
      const team = [...near, ...self], [first] = deeds, casters = team.filter(u => free(u) && u.name !== 'Kineticist');
      if (!first) { for (const u of team.filter(free)) if (casters.some(o => o !== u && lent(e, o, 2).some(x => sizzles(e, o, x.name)))) yield wrestle(u, 'Trip', true, foe => beside(u, foe)); break; }
      const foe = foes.find(u => u.id === first.foe);
      if (foe && deeds.length === 1 && first.degree! >= Degree.Success) for (const u of casters) for (const o of lent(e, u, 2)) {
        if (o.cost > 2 || !sizzles(e, u, o.name)) continue;
        const targets = e.lend(u, 2, () => o.targets.filter(at => at === foe.at || previewSpell(e, o.name, at).includes(foe)));
        yield { who: u, verb: o.name, reaction: true, targets, go: at => { did(u, o.name); sizzle(e, u, o.name, at); } };
      }
      break;
    }
    case 'Buckle-cut blitz': case 'Stupefying Raid':
      if (deeds.length < 2) for (const u of near.filter(free)) yield {
        ...stride(u, strideSquares(e, u), true), go: at => {
          const way = passing(e, u, at, foes);
          did(u, 'Stride');
          // A mover who is stopped passes only the foes beside the start.
          const through = strideTo(e, u, at) ? way : foes.filter(foe => beside(u, foe));
          for (const foe of through) if (!d.passed.includes(foe.id)) d.passed.push(foe.id);
        },
      };
      break;
    case 'Take the High Ground': {
      const mates = [...units(s.squad), c].filter(u => able(e, u));
      if (deeds.length === 0) for (const u of [...near, ...self]) yield stride(u, strideSquares(e, u).filter(at => nears(u.at, at, mates.filter(o => o !== u).map(o => o.at))));
      const mover = deeds.length === 1 && byId(e, deeds[0].who);
      if (mover && able(e, mover) && free(mover) && !mover.held && mates.some(o => o !== mover && beside(mover, o)))
        yield { who: mover, verb: 'Leap', reaction: true, targets: landings(e, mover), go: at => { did(mover, 'Leap'); strideTo(e, mover, at); } };
      break;
    }
    case ADAPT: {
      const dropped = deeds.find(x => x.verb.startsWith(ASIDE))?.verb.slice(ASIDE.length);
      if (!dropped) for (const name of s.prepared) yield { who: c, verb: ASIDE + name, targets: [c.at], go: () => did(c, ASIDE + name) };
      else if (deeds.length === 1) for (const name of s.folio) if (!s.prepared.includes(name)) yield {
        who: c, verb: `Prepare ${name}`, targets: [c.at], go: () => { did(c, name); s.adapted = true; s.prepared = s.prepared.map(n => (n === dropped ? name : n)); },
      };
      break;
    }
  }
}

const SHADOWS = 'Shadows in the Moonlight', SHADOWS_TWO = `${SHADOWS} (2 actions)`, ADAPT = 'Adaptive Stratagem', ASIDE = 'Set aside ';
/** A response that needs no aim is offered on the Commander's own square, so that one click gives the order. */
const here = (c: Combatant, targets: readonly Square[]): Square[] => (targets.length > 0 ? [c.at] : []);

/** What another hero could do with some actions of their own. */
const lent = (e: Encounter, u: Combatant, actions: number): Option[] => e.lend(u, actions, () => e.options());

/** Raising a shield, parrying or casting Shield, whichever a hero can. */
function* guards(e: Encounter, c: Combatant, u: Combatant, did: (who: Combatant, verb: string) => void): Generator<Response> {
  const once = (verb: string, when: boolean, go: () => void): Response => ({ who: u, verb, reaction: true, targets: when ? [c.at] : [], go: () => { did(u, verb); go(); } });
  yield once('Raise Shield', !u.form && u.shield < 2 && u.shieldHp > Math.trunc(u.shieldMax / 2), () => { u.shield = 2; e.history.push(`${u.name} · Raise Shield`); });
  yield once('Parry', !u.form && [u.weapon, u.offhand].some(w => w?.parry) && !u.effects.some(x => x.name === 'Parry'), () => { afflict(e, u, 'acCircumstance', 1, 'start', { source: u, name: 'Parry' }); e.history.push(`${u.name} · Parry`); });
  if (u !== c && lent(e, u, 1).some(o => o.name === 'Shield' && o.targets.length > 0)) yield once('Shield', true, () => { e.lend(u, 1, () => e.act('Shield', u.at)); });
}

/** Steps away from at least one foe. They only lead nearer to another when there is no other way out. */
function retreats(u: Combatant, open: readonly Square[], foes: readonly Square[]): Square[] {
  const away = open.filter(at => foes.some(f => f.feet(at) > f.feet(u.at))), clean = away.filter(at => !nears(u.at, at, foes));
  return clean.length > 0 ? clean : away;
}

/** Trade places. Nobody uses a move action, so it triggers nothing. */
function swap(e: Encounter, a: Combatant, b: Combatant): void {
  const from = a.at, to = b.at;
  a.at = to;
  b.at = from;
  e.history.push(`${a.name} · Swaps with ${b.name}`);
  for (const [u, was] of [[a, from], [b, to]] as const) { kineticistOnMove(e, u, was, true); onMoved(e, u, was, true); }
}

const screen = (e: Encounter, guard: Combatant, ward: Combatant): void => {
  afflict(e, ward, 'screened', 1, 'theirs', { source: guard, name: 'Protective Screen' });
  e.history.push(`${ward.name} · Screened by ${guard.name}`);
};
/** Whether casting and shooting trigger no reactions, because a squadmate stands guard. */
export const screened = (e: Encounter, u: Combatant): boolean => u.effects.some(x => x.kind === 'screened' && e.order.some(g => g.id === x.source && g.hp > 0 && beside(g, u)));

/** Foes that both runners of a Tactical Takedown ended up beside. */
function cornered(e: Encounter, d: Drill): Combatant[] {
  const runners = d.deeds.filter(x => x.verb === 'Stride').map(x => byId(e, x.who)!);
  return runners.length < 2 || d.deeds.some(x => x.verb === 'Topple') ? [] : living(e, true).filter(foe => !foe.prone && runners.every(u => u.hp > 0 && beside(u, foe)));
}
function topple(e: Encounter, c: Combatant, foe: Combatant): void {
  if (resist(e, c, foe, 'reflex', 'Tactical Takedown') >= Degree.Success) return;
  foe.prone = true;
  e.history.push(`${foe.name} · Prone`);
}

/** Open squares within a 25-foot Leap. */
const landings = (e: Encounter, u: Combatant): Square[] => {
  const taken = new Set(e.order.filter(o => !o.hostile || o.hp > 0).map(o => o.at));
  return e.board.cells().filter(at => at.feet(u.at) <= 25 && !taken.has(at) && e.board.lineOfEffect(u.at, at));
};

/** Attack cantrips that classes cast through their own actions. */
const OWN_CANTRIPS = new Set(['Electric Arc', 'Frostbite', 'Divine Lance', 'Ignition', 'Telekinetic Projectile', 'Void Warp', 'Daze']);
/** Whether a spell has a range and deals damage. */
const sizzles = (e: Encounter, u: Combatant, name: string): boolean => e.lend(u, 2, () => {
  const match = name.startsWith('Sustain') ? null : findSpell(e, name);
  if (!match) return OWN_CANTRIPS.has(name);
  const { spell } = match;
  return spell.aim === 'foe' && spell.rangeFeet > 5 && (spell.dice > 0 || spell.extraDice > 0 || spell.chromaticRay || spell.defense === 'AutoHit') && (!isAreaSpell(spell) || spell.area === 'Burst' || spell.area === 'Patch');
});
function sizzle(e: Encounter, u: Combatant, name: string, at: Square): void {
  e.lend(u, 2, () => {
    const match = findSpell(e, name), costly = match !== null && !match.spell.cantrip;
    e.act(name, at);
    if (!costly) return;
    afflict(e, u, 'slowed', 1, 'end', { source: u, name: 'Slip and Sizzle' });
    // The turn lent to them is not their own, so the effect runs to the end of the next one.
    for (const x of u.effects) if (x.name === 'Slip and Sizzle') x.turns = 1;
    afflict(e, u, 'noReactions', 1, 'start', { source: u, name: 'Slip and Sizzle' });
  });
}

/** Start a tactic. Its effects on everyone come first, then the squad's orders. */
function begin(e: Encounter, c: Combatant, name: string): void {
  const s = e.commander;
  s.drill = { name, near: s.squad.filter(id => underBanner(e, byId(e, id)!)), deeds: [], passed: [], spent: false };
  e.history.push(`${c.name} · ${name.replace(SHADOWS_TWO, SHADOWS)}`);
  const everyone = e.order.filter(u => u === c || (s.squad.includes(u.id) && u.hp > 0 && !s.answered.has(u.id)));
  if (name.startsWith(SHADOWS)) for (const u of everyone.filter(u => underBanner(e, u))) { afflict(e, u, 'led', warfareLore(e, c).rank, 'end', { name: SHADOWS }); if (name === SHADOWS) s.answered.add(u.id); }
  if (name === 'Naval Training') for (const u of everyone) { afflict(e, u, 'swimming', 1, 'end', { name }); s.answered.add(u.id); }
  settle(e, c);
}

/** Finish the tactic once nobody can add anything. */
function settle(e: Encounter, c: Combatant): void {
  const { drill } = e.commander;
  if (drill && (e.result || c.hp <= 0 || ![...responses(e, c, drill)].some(r => r.targets.length > 0))) conclude(e, c);
}

/** What a tactic leaves behind after the last order. */
function conclude(e: Encounter, c: Combatant): void {
  const s = e.commander, d = s.drill;
  s.drill = null;
  if (!d) return;
  // Drilled Reactions works once a round, for one tactic.
  if (d.spent) s.spare = 0;
  if (e.result) return;
  const heroes = d.deeds.map(x => byId(e, x.who)!), foes = living(e, true);
  switch (d.name) {
    case 'Pincer Attack':
      s.pins.clear();
      s.pincers = heroes.map(u => u.id);
      for (const foe of foes) {
        const pinned = heroes.filter(u => u !== c && u.hp > 0 && beside(u, foe)).map(u => u.id);
        if (pinned.length > 0) { s.pins.set(foe.id, pinned); e.history.push(`${foe.name} · Pinned between the squad`); }
      }
      break;
    case 'Tactical Takedown': { const [foe] = cornered(e, d); if (foe) topple(e, c, foe); break; }
    case 'Protective Screen': {
      const guard = heroes[0], wards = guard ? [c, ...s.squad.map(id => byId(e, id)!)].filter(u => u !== guard && able(e, u) && beside(guard, u)) : [];
      if (guard?.hp > 0 && wards.length > 0 && !d.deeds.some(x => x.verb === 'Screen')) screen(e, guard, wards[0]);
      break;
    }
    case 'End it!': {
      const squad = [c, ...d.near.map(id => byId(e, id)!)].filter(u => u.hp > 0);
      for (const foe of foes) {
        if (!squad.some(u => u.at.feet(foe.at) <= 10)) continue;
        const degree = resist(e, c, foe, 'will', 'End it!', { fear: true, mighty: true });
        if (degree <= Degree.Failure) afflict(e, foe, 'fleeing', 1, 'start', { source: c, name: 'End it!' });
        if (degree === Degree.CriticalFailure) frighten(e, foe, 2);
      }
      break;
    }
    case 'Demoralizing Charge': {
      const blows = d.deeds.filter(x => x.verb === 'Strike');
      for (const id of new Set(blows.map(x => x.foe))) {
        const at = blows.filter(x => x.foe === id), hits = at.filter(x => x.degree! >= Degree.Success), foe = foes.find(u => u.id === id);
        if (!foe || hits.length === 0) continue;
        const penalty = at.length < 2 ? 0 : hits.length < 2 ? 1 : hits.some(x => x.degree === Degree.CriticalSuccess) ? 3 : 2;
        const degree = resist(e, c, foe, 'will', d.name, { fear: true, penalty });
        if (degree <= Degree.Failure) frighten(e, foe, degree === Degree.CriticalFailure ? 2 : 1);
      }
      break;
    }
    case 'Buckle-cut blitz': case 'Stupefying Raid': {
      const blitz = d.name === 'Buckle-cut blitz';
      for (const foe of foes.filter(u => d.passed.includes(u.id))) {
        const degree = resist(e, c, foe, blitz ? 'reflex' : 'will', d.name);
        if (degree <= Degree.Failure) afflict(e, foe, blitz ? 'clumsy' : 'stupefied', degree === Degree.CriticalFailure ? 2 : 1, 'start', { source: c, name: d.name });
      }
      break;
    }
  }
}

/** The orders the player can give while a tactic is under way. */
export function* orderOptions(e: Encounter): Generator<Option> {
  const c = e.active, { drill } = e.commander;
  if (!drill) return;
  for (const { who, verb, targets } of responses(e, c, drill)) if (targets.length > 0) yield { name: `${ORDER}${who.name}, ${verb}`, cost: 0, targets };
  yield { name: ORDER_DONE, cost: 0, targets: [c.at] };
}

function order(e: Encounter, c: Combatant, name: string, at: Square): boolean {
  if (name === ORDER_DONE) { conclude(e, c); return true; }
  const found = [...responses(e, c, e.commander.drill!)].find(r => name === `${ORDER}${r.who.name}, ${r.verb}` && r.targets.includes(at));
  if (!found) return false;
  e.commander.answered.add(found.who.id);
  if (found.reaction) respond(e, c, found.who);
  found.go(at);
  settle(e, c);
  return true;
}

/** Look at an order as the hero who would carry it out. Anything else is looked at as it is. */
export function asOrdered<T>(e: Encounter, name: string, look: (name: string) => T): T {
  const ordered = orderOf(name), who = ordered && e.order.find(u => u.name === ordered.who);
  return who ? e.lend(who, 2, () => look(ordered.verb)) : look(name);
}

/** Whether a tactic would do anything now. */
function useful(e: Encounter, c: Combatant, name: string): boolean {
  const s = e.commander, d: Drill = { name, near: s.squad.filter(id => underBanner(e, byId(e, id)!)), deeds: [], passed: [], spent: false };
  if (name === 'End it!') return living(e, false).length > living(e, true).length && downs(e) > s.fell[0];
  if (name === SHADOWS) return [c, ...d.near.map(id => byId(e, id)!)].some(u => u.hp > 0 && !u.effects.some(x => x.kind === 'led'));
  if (name === 'Naval Training') return e.board.water.size > 0;
  for (const r of responses(e, c, d)) if (r.targets.length > 0) return true;
  return false;
}

// --- Actions ------------------------------------------------------------------------------------

function* options(e: Encounter, c: Combatant): Generator<Option> {
  if (c.name !== 'Commander') return;
  const s = e.commander, self = [c.at], foes = living(e, true), at = (list: Combatant[]) => list.map(u => u.at), flag = bannerAt(e), ready = brandishes(e, c);
  // An order can't lead to another one.
  for (const name of e.lent ? [] : s.prepared) {
    const t = tacticNamed(name)!;
    if (t.idle || (t.brandish && !ready)) continue;
    if (t.cost <= e.actions && useful(e, c, name)) yield { name, cost: t.cost, targets: self };
    if (name === SHADOWS && e.actions >= 2 && useful(e, c, SHADOWS_TWO)) yield { name: SHADOWS_TWO, cost: 2, targets: self };
  }
  if (!e.lent && c.has(ADAPT) && !s.adapted && s.turns === 1 && e.actions === 3 && e.attacks === 0 && s.folio.length > s.prepared.length) yield { name: ADAPT, cost: 0, targets: self };
  if (s.planted) { if (c.at.feet(s.planted) <= 5) yield { name: 'Retrieve Banner', cost: 1, targets: self }; }
  else if (c.has('Plant Banner') && !c.form) {
    yield { name: 'Plant Banner', cost: 1, targets: self };
    if (c.has('Claim the Field') && !c.carries && c.weapon!.thrown > 0) yield { name: 'Claim the Field', cost: 1, targets: e.board.cells().filter(cell => cell.feet(c.at) <= c.weapon!.thrown && e.board.lineOfEffect(c.at, cell)) };
  }
  if (c.form) return;
  const melee = c.meleeReach > 0 ? foes.filter(u => c.at.inReach(u.at, c.reach)) : [], allies = living(e, false).filter(u => u !== c), inside = allies.filter(u => underBanner(e, u));
  if (c.has('Combat Assessment')) yield { name: 'Combat Assessment', cost: 1, targets: at(melee.filter(u => !s.assessed.has(u.id))) };
  if (!e.flourished) {
    if (c.has('Guiding Shot') && c.rangeIncrement > 0) yield { name: 'Guiding Shot', cost: 1, targets: at(foes.filter(u => canStrike(e, c, u, 6))) };
    if (c.has('Set-up Strike')) yield { name: 'Set-up Strike', cost: 1, targets: at(foes.filter(u => canStrike(e, c, u, 6))) };
    if (c.has('Unsteadying Strike')) yield { name: 'Unsteadying Strike', cost: 1, targets: at(melee) };
    if (c.has("Banner's Inspiration") && ready && inside.some(u => u.frightened > 0 && !s.inspired.has(u.id))) yield { name: "Banner's Inspiration", cost: 1, targets: self };
    if (c.has('Defiant Banner') && ready && flag) yield { name: 'Defiant Banner', cost: 1, targets: self };
  }
  if (c.has('Banner Twirl') && ready && c.level('twirled') === 0) yield { name: 'Banner Twirl', cost: 1, targets: self };
  if (c.has('Rallying Banner') && ready && !s.rallied && rallied(e, c).length > 0) yield { name: 'Rallying Banner', cost: 1, targets: self };
}
/** Hurt allies in the aura, the fallen ones too. */
const rallied = (e: Encounter, c: Combatant): Combatant[] => e.order.filter(u => u !== c && !u.hostile && !u.dead && u.hp < u.maxHp && !petrified(e, u) && underBanner(e, u));

function act(e: Encounter, name: string, at: Square): boolean {
  const c = e.active, s = e.commander;
  if (c.name !== 'Commander') return false;
  if (name.startsWith(ORDER)) return order(e, c, name, at);
  if (s.prepared.includes(name) || name === SHADOWS_TWO || name === ADAPT) { begin(e, c, name); return true; }
  const hit = (foe: Combatant, flourish: boolean): StrikeResult | null => {
    if (flourish) e.flourished = true;
    e.history.push(`${c.name} · ${name} → ${foe.name}`);
    return e.grip === 'main' && c.rangeIncrement > 0 && provoke(e, c, false) ? null : strike(e, foe, 'Strike');
  };
  const wave = (flourish: boolean): boolean => { if (flourish) e.flourished = true; e.history.push(`${c.name} · ${name}`); return true; };
  const inside = () => living(e, false).filter(u => u !== c && underBanner(e, u));
  switch (name) {
    case 'Combat Assessment': {
      const foe = targetAt(e, at), studied = c.has('Observational Analysis') && s.turns - (s.noticed.get(foe.id) ?? -9) <= 1;
      s.assessed.add(foe.id);
      const r = hit(foe, false);
      if (r && r.degree >= Degree.Success && foe.hp > 0) { const crit = r.degree === Degree.CriticalSuccess; recall(e, c, foe, studied ? (crit ? 4 : 2) : crit ? 2 : 0); }
      return true;
    }
    case 'Guiding Shot': case 'Set-up Strike': {
      const foe = targetAt(e, at), r = hit(foe, true);
      if (!r || r.degree < Degree.Success || foe.hp <= 0) return true;
      if (name === 'Guiding Shot') afflict(e, foe, 'assisted', r.degree === Degree.CriticalSuccess ? 2 : 1, 'start', { name: NEXT_ATTACK });
      else { s.open.add(foe.id); e.history.push(`${foe.name} · Open to an ally’s attack`); }
      if (c.has('Targeting Strike') && r.dealt > 0) s.marked.add(foe.id);
      return true;
    }
    case 'Unsteadying Strike': {
      const foe = targetAt(e, at), r = hit(foe, true);
      if (r && r.degree >= Degree.Success && foe.hp > 0) { s.unsteady.add(foe.id); e.history.push(`${foe.name} · Unsteady`); }
      return true;
    }
    case 'Plant Banner': case 'Claim the Field':
      wave(false);
      if (!provoke(e, c, true)) plant(e, c, at, name === 'Claim the Field');
      return true;
    case 'Retrieve Banner': wave(false); if (!provoke(e, c, true)) retrieve(e, c); return true;
    case 'Banner Twirl': wave(false); if (!provoke(e, c, true)) afflict(e, c, 'twirled', 1, 'start', { name }); return true;
    case 'Defiant Banner': wave(true); if (!provoke(e, c, true)) for (const u of [c, ...inside()]) afflict(e, u, 'resistPhysical', c.int, 'start', { name }); return true;
    case "Banner's Inspiration":
      wave(true);
      for (const u of inside()) if (u.frightened > 0 && !s.inspired.has(u.id)) {
        s.inspired.add(u.id);
        u.frightened--;
        if (u.frightened > 0 && s.dread > 0) u.frightened = Math.min(u.frightened, 3 - settleSave(e, u, 'will', e.check(e.roll(20), u.save('will') + saveBonus(e, u, { fear: true }), s.dread), true));
        e.history.push(`${u.name} · ${u.frightened > 0 ? `Frightened ${u.frightened}` : 'Shakes off the fear'}`);
      }
      return true;
    case 'Rallying Banner': {
      wave(false);
      s.rallied = true;
      const amount = e.roll(6, e.level >= 10 ? 5 : 4);
      for (const u of rallied(e, c)) mend(e, u, amount, false);
      return true;
    }
    default: return false;
  }
}

// --- Reactions ----------------------------------------------------------------------------------

function reactiveStrike(e: Encounter, foe: Combatant, cause: Cause): boolean {
  const c = find(e);
  if (!c || !c.has('Reactive Strike') || !able(e, c) || !canReact(e, c, 'strike') || c.meleeReach === 0 || !c.at.inReach(foe.at, c.meleeReach)) return false;
  const doing = { move: 'move', ranged: 'shoot', cast: 'cast a spell', handle: 'handle something' }[cause];
  if (!reacts(e, c, 'Reactive Strike', `${foe.name} is about to ${doing} within reach.`)) return false;
  react(e, c, 'strike');
  e.history.push(`${c.name} · Reactive Strike → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: c });
  if (foe === e.active && foe.hp <= 0) e.actions = 0;
  return foe.hp <= 0 || ((cause === 'cast' || cause === 'handle') && degree === Degree.CriticalSuccess);
}

/** Shield Warden: block a blow at an ally beside the Commander. */
function ward(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  const c = find(e);
  if (!c || !physical || target === c || target.hostile || target.hp <= 0 || !c.has('Shield Warden') || !able(e, c) || c.shield < 2 || c.shieldHp <= Math.trunc(c.shieldMax / 2) || !beside(c, target) || !canReact(e, c, 'block') || !culprit(e, target)) return amount;
  if (!reacts(e, c, 'Shield Warden', `${amount} damage to ${target.name}. Blocks up to ${c.hardness}.`)) return amount;
  react(e, c, 'block');
  const through = Math.max(0, amount - c.hardness);
  c.shieldHp = Math.max(0, c.shieldHp - through);
  if (c.shieldHp <= Math.trunc(c.shieldMax / 2)) c.shield = 0;
  e.history.push(`${c.name} · Shield Warden → ${target.name}`);
  return through;
}

/** Who a foe's Strike hits in the end, after Defensive Swap and Standard-Bearer's Sacrifice. */
export function redirect(e: Encounter, foe: Combatant, hero: Combatant, blow: EnemyAttack): Combatant {
  const c = find(e), s = e.commander;
  if (!c || !able(e, c) || !c.reaction) return hero;
  const health = (u: Combatant) => (u.hp + u.tempHp) / u.maxHp;
  if (c.has('Defensive Swap') && !c.held) {
    const partner = hero === c ? living(e, false).filter(u => u !== c && beside(u, c) && !u.held && able(e, u)).sort((x, y) => y.hp + y.tempHp - x.hp - x.tempHp)[0] : beside(hero, c) && !hero.held ? c : undefined;
    if (partner && reacts(e, c, 'Defensive Swap', `${foe.name} attacks ${hero === c ? 'you' : hero.name}. Trade places, so that it attacks ${partner === c ? 'you' : partner.name}.`, health(hero) < 0.5 && health(partner) > health(hero))) {
      c.reaction = false;
      e.history.push(`${c.name} · Defensive Swap → ${hero === c ? partner.name : hero.name}`);
      swap(e, c, hero === c ? partner : hero);
      return partner;
    }
  }
  if (hero === c || blow.rangeIncrement === 0 || !c.has("Standard-Bearer's Sacrifice") || !brandishes(e, c) || foe.at.feet(c.at) > blow.rangeIncrement * 6 || !e.board.lineOfEffect(foe.at, c.at) || !e.board.lineOfEffect(c.at, hero.at)) return hero;
  if (!reacts(e, c, "Standard-Bearer's Sacrifice", `${foe.name} shoots at ${hero.name}. Will save, or it aims at you instead.`, health(hero) < 0.5 && health(c) > health(hero))) return hero;
  c.reaction = false;
  e.history.push(`${c.name} · Standard-Bearer's Sacrifice → ${foe.name}`);
  const degree = resist(e, c, foe, 'will', "Standard-Bearer's Sacrifice");
  if (degree >= Degree.Success) return hero;
  if (degree === Degree.CriticalFailure) s.drawn = foe.id;
  return c;
}

// --- Rules for everyone -------------------------------------------------------------------------

/** What Unsteadying Strike takes off a foe's DC against a maneuver. */
export const unsteadied = (e: Encounter, t: Combatant, kind: Maneuver): number => (kind !== 'Trip' && e.commander.unsteady.has(t.id) ? 2 : 0);

/** Banner Twirl hides the Commander and whoever stands beside them from ranged attacks. */
export function twirled(e: Encounter, t: Combatant): boolean {
  const c = find(e);
  return c !== undefined && !t.hostile && c.level('twirled') > 0 && c.hp > 0 && (t === c || beside(t, c));
}

/** Shielded Recovery guards whoever the Commander has just treated. */
export function tend(e: Encounter, a: Combatant, t: Combatant): void {
  if (a.name === 'Commander' && a.has('Shielded Recovery') && t !== a && a.inHand?.shield) e.commander.tended.add(t.id);
}
const guarded = (e: Encounter, u: Combatant): boolean => {
  const c = find(e);
  return c !== undefined && e.commander.tended.has(u.id) && c.hp > 0 && beside(c, u);
};

function setup(e: Encounter): void {
  const c = find(e), s = e.commander;
  if (!c) return;
  const feats = c.build!.selectedFeats.map(f => f.name);
  s.folio = folioFor(e.level, feats, e.builds.Commander?.tactics);
  s.prepared = s.folio.slice(0, preparedCount(e.level, feats));
  s.squad = e.order.filter(u => !u.hostile && u !== c).sort((a, b) => a.id - b.id).slice(0, 2 + c.int).map(u => u.id);
  if (!c.has('Rapid Assessment')) return;
  // The free look goes to the creatures whose kind nobody knows, the strongest first.
  for (let n = c.has('Unrivaled Analysis') ? 4 : 1; n > 0; n--) {
    const open = recallTargets(e, c), foe = living(e, true).filter(u => open.includes(u.at) && !e.knows(u)).sort((x, y) => creatureKnowledgeDc(y.monster!.level) - creatureKnowledgeDc(x.monster!.level) || x.at.feet(c.at) - y.at.feet(c.at))[0];
    if (!foe) return;
    e.history.push(`${c.name} · Rapid Assessment → ${foe.name}`);
    recall(e, c, foe);
  }
}

function turnStart(e: Encounter, unit: Combatant): void {
  const c = find(e), s = e.commander;
  if (!c) return;
  const given = s.heartened.get(unit.id);
  if (given !== undefined) { chill(unit, given); s.heartened.delete(unit.id); }
  if (s.planted && unit !== c && !unit.hostile && unit.hp > 0 && underBanner(e, unit)) hearten(e, unit);
  if (unit !== c) return;
  s.turns++;
  s.answered.clear();
  s.spare = c.has('Drilled Reflexes') ? 2 : 1;
  s.pins.clear();
  s.pincers = [];
  for (const set of [s.open, s.marked, s.unsteady, s.tended]) set.clear();
  s.fell = [s.fell[1], downs(e)];
}

function attacked(e: Encounter, a: Combatant, t: Combatant): void {
  const s = e.commander;
  if (s.drawn === a.id) s.drawn = null;
  if (!t.hostile || a.hostile) return;
  s.noticed.set(t.id, s.turns);
  if (a.name !== 'Commander') { s.open.delete(t.id); s.marked.delete(t.id); }
}

/** The Commander's part in everything a battle resolves. */
export const commander: ClassRules = {
  setup, options, act, turnStart,
  turnEnd: (e, unit) => { if (unit.name === 'Commander' && e.commander.drill) conclude(e, unit); },
  beforeEnemy: reactiveStrike,
  surefooted: (e, unit) => unit.level('swimming') > 0 && (at => e.board.water.has(at)),
  skillBonus: (_e, a, _t, use) => (use !== 'Stealth' ? 0 : a.level('led') >= MASTER ? 3 : a.level('led') >= EXPERT ? 2 : 0),
  defend: (e, a, t) => (t.name === 'Commander' && e.commander.drawn === a.id ? 2 : guarded(e, t) ? 1 : 0),
  saveGuard: (e, unit, which) => (which === 'reflex' && guarded(e, unit) ? 1 : 0),
  opening: (e, a, t, melee) => {
    const s = e.commander;
    if (a.hostile || !t.hostile) return false;
    if (a.name !== 'Commander' && s.open.has(t.id)) return true;
    return melee && (a.name === 'Commander' || s.pincers.includes(a.id)) && (s.pins.get(t.id) ?? []).some(id => id !== a.id);
  },
  damage: (e, a, t, _blow: Blow) => (!a.hostile && a.name !== 'Commander' && e.commander.marked.has(t.id) ? find(e)?.int ?? 0 : 0),
  specializes: (e, a) => a.name === 'Commander' && e.level >= 5,
  attacked,
  harmed: (e, target) => { if (target.hostile && !e.active.hostile) e.commander.noticed.set(target.id, e.commander.turns); },
  mitigate: ward,
  // A status bonus, so it does not add to another one.
  saveBonus: (e, unit, { fear }) => (fear && underBanner(e, unit) ? Math.max(0, 1 - unit.level('saveStatus')) : 0),
};
