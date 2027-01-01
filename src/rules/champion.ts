import { petrified } from './afflictions';
import { basicSave, Degree } from './checks';
import { adjust, canStrike, damage, provoke, strike, targetAt } from './combat';
import type { Combatant } from './combatant';
import { DOMAINS } from './domains';
import { resistanceLoss } from './domainSpells';
import { clearHead, type Condition, cure, afflict, ignite, mend, rouse, runHazards, type Span } from './effects';
import type { Encounter } from './encounter';
import { canReact, react } from './fighter';
import type { Weapon } from './gear';
import type { Square, Travel } from './grid';
import { culprit, onMoved, type Blow, type Cause, type ClassRules, type Pool } from './hooks';
import { kineticistOnMove } from './kineticist';
import { creatureKnowledgeDc } from './knowledge';
import { escape } from './maneuvers';
import { reacts } from './reactions';
import { type Cast, spell, type SpellSpec } from './spec';
import type { FreeSpell } from './spells';
import { ActionLost, type Option } from './types';

/** One blow against a hero, which can deal several kinds of damage one after the other. */
interface Hurt {
  /** The command it belongs to. */
  step: number; foe: number; target: number;
  /** Resistance from the champion's reaction. It covers every part of the blow. */
  resist: number;
  /** Parts so far, and whether the reaction has been offered. */
  parts: number; asked: boolean;
}
/** What a reaction still does once the damage has landed. */
interface Due { foe: number; target: number; holding: boolean }

/** What a battle remembers about the Champion. */
export class ChampionState implements Pool {
  focus = 0;
  maxFocus = 0;
  /** Quick Shield Block: a second reaction, only for Shield Block. */
  spareBlock = false;
  readonly spareStrike = false;
  hurt: Hurt | null = null;
  due: Due[] = [];
  /** Shield of Reckoning was used this round. */
  reckoned = false;
  /** The turn began without Focus Points, so Desperate Prayer can answer. */
  forsaken = false;
  prayed = false;
  /** The point from Desperate Prayer has not been spent. */
  borrowed = false;
  /** Foes that have hurt an ally, for Oath of the Avenger. */
  readonly avenged = new Set<number>();
  /** The last command for which Litany Against Wrath hurt each foe. */
  readonly scolded = new Map<number, number>();
}

/** Each cause's reaction, whether it answers harm to the Champion instead of an ally, and what it does. */
const CAUSES: Record<string, { reaction: string; selfish: boolean; text: string }> = {
  Justice: { reaction: 'Retributive Strike', selfish: false, text: 'If you can reach the foe, you Strike it.' },
  Liberation: { reaction: 'Liberating Step', selfish: false, text: 'Your ally can also break free and Step.' },
  Redemption: { reaction: 'Glimpse of Redemption', selfish: false, text: 'The foe can spare your ally, or be enfeebled.' },
  Grandeur: { reaction: 'Flash of Grandeur', selfish: false, text: 'The foe is dazzled by revealing light.' },
  Obedience: { reaction: 'Iron Command', selfish: true, text: 'The foe must kneel or suffer.' },
  Desecration: { reaction: 'Selfish Shield', selfish: true, text: '' },
  Iniquity: { reaction: 'Destructive Vengeance', selfish: true, text: '' },
};

const BLESSINGS = { 'Blessed Armament': 'Second Blessing (Armament)', 'Blessed Shield': 'Second Blessing (Shield)', 'Blessed Swiftness': 'Second Blessing (Swiftness)' };
type Blessing = keyof typeof BLESSINGS;
/** Whether a set of choices includes a blessing, as the first one or from Second Blessing. */
const blessed = (choices: Readonly<Record<string, string>> | undefined, feats: readonly string[], blessing: Blessing): boolean => choices?.blessing === blessing || feats.includes(BLESSINGS[blessing]);
const hasBlessing = (a: Combatant, blessing: Blessing): boolean => a.name === 'Champion' && (a.choice('blessing') === blessing || a.has(BLESSINGS[blessing]));

interface Chosen { choices?: Readonly<Record<string, string>>; feats: readonly string[]; weaponRunes?: readonly string[] }

/** The status bonus to Speed from Blessed Swiftness. */
export const blessedSpeed = ({ choices, feats }: Chosen): number => (blessed(choices, feats, 'Blessed Swiftness') ? 5 : 0);

/** Hardness and Hit Points of a shield with Blessed Shield. Reinforcing runes match the shields heroes have from level 4, which then gain 1 Hardness instead. */
export function blessedShield({ choices, feats }: Chosen, level: number, hardness: number): { hardness: number; hp: number } | null {
  if (hardness === 0 || !blessed(choices, feats, 'Blessed Shield')) return null;
  return level >= 4 ? { hardness: hardness + 1, hp: hardness * 8 } : { hardness: 8, hp: 64 };
}

/** The rune from Blessed Armament: Fearsome, or Returning when the weapon has that already. Radiant Armament prefers Astral. */
export function blessedRune({ choices, feats, weaponRunes = [] }: Chosen, weapon: Weapon): string[] {
  if (!blessed(choices, feats, 'Blessed Armament')) return [];
  const list = [feats.includes('Radiant Armament') && 'Astral', 'Fearsome', weapon.thrown > 0 && 'Returning'].filter((r): r is string => r !== false);
  return list.filter(r => !weaponRunes.includes(r)).slice(0, 1);
}

const find = (e: Encounter): Combatant | undefined => e.order.find(u => !u.hostile && u.name === 'Champion');
const byId = (e: Encounter, id: number): Combatant | undefined => e.order.find(u => u.id === id);
const awake = (e: Encounter, c: Combatant): boolean => c.hp > 0 && !petrified(e, c);
const auraFeet = (c: Combatant): number => (c.level('wideAura') > 0 ? 30 : 15);
/** Whether a creature is in the champion's aura, which goes out when the Champion falls. */
const inAura = (e: Encounter, c: Combatant, u: Combatant): boolean => awake(e, c) && c.at.feet(u.at) <= auraFeet(c) && e.board.lineOfEffect(c.at, u.at);
/** The squares of the champion's aura, for the board. */
export function championAura(e: Encounter): Square[] {
  const c = find(e);
  return c && awake(e, c) ? e.board.cells().filter(at => c.at.feet(at) <= auraFeet(c) && e.board.lineOfEffect(c.at, at)) : [];
}

/** The only creatures here that an oath can be sworn against. */
const isDragon = (u: Combatant): boolean => /Dragon|Wyvern/.test(u.monster?.speciesName ?? '');
const shieldReady = (c: Combatant): boolean => c.shieldMax > 0 && c.shieldHp > Math.trunc(c.shieldMax / 2);

// --- The champion's reaction --------------------------------------------------------------------

/** Dice of Iron Command and Destructive Vengeance. */
const wrathDice = (e: Encounter): number => (e.level >= 9 ? 3 : e.level >= 5 ? 2 : 1);

/** How much the reaction resists. Destructive Vengeance and Iron Command resist nothing. */
function resistance(e: Encounter, c: Combatant, foe: Combatant): number {
  const half = Math.trunc(e.level / 2), sworn = c.has('Oath of the Defender') && isDragon(foe) ? 5 : 0;
  switch (c.subclass) {
    case 'Iniquity': case 'Obedience': return 0;
    case 'Desecration': return (e.level >= 9 && c.cha >= 3 ? c.cha : 2) + half + sworn;
    default: return 2 + e.level + sworn;
  }
}

/** Resist damage to the party, react to it, and block it for an ally. */
function shelter(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  const c = find(e), s = e.champion;
  if (!c || target.hostile || target.hp <= 0) return amount;
  const foe = culprit(e, target), step = e.commands.length;
  if (s.hurt?.step !== step || s.hurt.target !== target.id || (foe && s.hurt.foe !== foe.id)) s.hurt = foe && { step, foe: foe.id, target: target.id, resist: 0, parts: 0, asked: false };
  const { hurt } = s, from = hurt && byId(e, hurt.foe);
  if (!hurt || !from) return amount;

  const block = physical && canWard(e, c, target);
  let reckoning = false;
  if (foe && !hurt.asked && foe.hp > 0 && inAura(e, c, foe)) {
    hurt.asked = true;
    const { reaction, selfish, text } = CAUSES[c.subclass], resist = resistance(e, c, foe);
    if (selfish ? target === c : target !== c && inAura(e, c, target)) {
      const about = `${amount} damage to ${target === c ? 'you' : target.name} from ${foe.name}.${resist > 0 ? ` Resists ${resist}.` : ''}`;
      if (block && !selfish && !s.reckoned && c.has('Shield of Reckoning') && reacts(e, c, 'Shield of Reckoning', `${about} ${text} You also block up to ${c.hardness}.`)) {
        s.reckoned = reckoning = true;
        react(e, c, 'block');
        amount = invoke(e, c, foe, target, amount, resist);
      } else if (c.reaction && reacts(e, c, reaction, `${about} ${text || vengeance(e, c, resist)}`, safe(e, c, amount))) {
        c.reaction = false;
        amount = invoke(e, c, foe, target, amount, resist);
      }
    }
  }
  // Resistances do not add up. Oath of the Defender only softens the first and usually largest part of a blow.
  const oath = hurt.parts++ === 0 && target !== c && c.has('Oath of the Defender') && isDragon(from) && inAura(e, c, target) ? (e.level >= 7 ? 3 : 2) : 0;
  const grudge = target === c ? c.effects.find(x => x.kind === 'selfish' && x.source === from.id)?.value ?? 0 : 0, resisted = Math.min(amount, Math.max(0, Math.max(hurt.resist, oath, grudge) - resistanceLoss(e, target)));
  if (resisted > 0) e.history.push(`${target.name} · Resists ${resisted}`);
  amount -= resisted;
  if (amount <= 0 || !block) return amount;
  if (!reckoning) {
    if (!canReact(e, c, 'block') || !reacts(e, c, 'Shield Warden', `${amount} damage to ${target.name}. Blocks up to ${c.hardness}.`)) return amount;
    react(e, c, 'block');
  }
  const through = Math.max(0, amount - c.hardness);
  c.shieldHp = Math.max(0, c.shieldHp - through);
  if (!shieldReady(c)) c.shield = 0;
  e.history.push(`${c.name} · Shield Warden → ${target.name}`);
  return through;
}

const vengeance = (e: Encounter, c: Combatant, resist: number): string =>
  (resist > 0 ? 'Your Strikes against it hurt more.' : `You take ${wrathDice(e)}d6 more and deal ${wrathDice(e)}d6${c.has('Vicious Vengeance') ? `+${wrathDice(e)}` : ''}.`);
/** Destructive Vengeance is no help when its own cost could fell the Champion. */
const safe = (e: Encounter, c: Combatant, amount: number): boolean => c.subclass !== 'Iniquity' || amount + 6 * wrathDice(e) < c.hp + c.tempHp;

/** Whether the Champion's shield can stop a blow at an ally: beside them, or with Greater Security's companion shield. */
const canWard = (e: Encounter, c: Combatant, target: Combatant): boolean =>
  target !== c && awake(e, c) && c.shield >= 2 && shieldReady(c) && canReact(e, c, 'block') && culprit(e, target) !== null &&
  ((c.has('Shield Warden') && c.at.feet(target.at) <= 5) || (c.has('Greater Security') && target.from('companion', c)));

/** Use the champion's reaction. What it does to the foe waits until the damage has landed. Returns the damage before resistance. */
function invoke(e: Encounter, c: Combatant, foe: Combatant, target: Combatant, amount: number, resist: number): number {
  const s = e.champion, { reaction } = CAUSES[c.subclass], late = e.level >= 9;
  e.history.push(`${c.name} · ${reaction} → ${foe.name}`);
  s.hurt!.resist = resist;
  if (c.has('Oath of the Slayer') && isDragon(foe)) afflict(e, foe, 'sworn', 1, 'end', { source: c, name: 'Oath of the Slayer' });
  const wrath = (value: number) => afflict(e, foe, 'wrath', value, 'end', { source: c, name: reaction });
  switch (c.subclass) {
    case 'Redemption': {
      // The foe spares its victim unless refusing pays: the blow would still fell them, or keep more than half its force.
      const through = Math.max(0, amount - resist);
      if (through < target.hp + target.tempHp && through * 2 <= amount) {
        s.hurt!.resist = Infinity;
        e.history.push(`${foe.name} · Repents`);
        return amount;
      }
      e.history.push(`${foe.name} · Refuses to repent`);
      break;
    }
    case 'Desecration':
      wrath(late ? 2 : 1);
      if (c.has('Ongoing Selfishness')) afflict(e, c, 'selfish', Math.trunc(resist / 2), 'turn', { source: foe, name: 'Ongoing Selfishness' });
      return amount;
    case 'Obedience': wrath(late ? 2 : 1); break;
    case 'Iniquity': wrath(late ? 4 : 2); amount += e.roll(6, wrathDice(e)); break;
  }
  s.due.push({ foe: foe.id, target: target.id, holding: target.effects.some(x => HOLDS.has(x.kind) && x.source === foe.id) });
  return amount;
}
const HOLDS = new Set<Condition>(['grabbed', 'restrained', 'immobilized', 'paralyzed']);

/** Finish the reaction after its trigger has dealt damage, or been stopped entirely. */
function settle(e: Encounter, target: Combatant): void {
  const s = e.champion, due = s.due.filter(d => d.target === target.id), c = find(e);
  if (due.length === 0 || !c) return;
  s.due = s.due.filter(d => !due.includes(d));
  // What follows is not part of the foe's blow, but the rest of the blow may still come.
  const { hurt } = s, { blow } = e.kineticist;
  e.kineticist.blow = null;
  for (const { foe: id, holding } of due) {
    const foe = byId(e, id)!;
    if (c.subclass === 'Liberation') liberate(e, c, target, foe, holding);
    else if (foe.hp > 0) punish(e, c, foe);
    stopFallen(e, foe);
  }
  s.hurt = hurt;
  e.kineticist.blow = blow;
}

/** A foe felled on its own turn does nothing more. */
const stopFallen = (e: Encounter, foe: Combatant): void => { if (foe === e.active && foe.hp <= 0) e.actions = 0; };

/** The relentless reaction from level 9. */
const relentless = (e: Encounter, c: Combatant, foe: Combatant): void => {
  if (e.level >= 9 && c.cha > 0) ignite(e, foe, { kind: 'Spirit', dice: 0, sides: 0, flat: c.cha });
};

function punish(e: Encounter, c: Combatant, foe: Combatant): void {
  switch (c.subclass) {
    case 'Justice': if (retribution(e, c, foe)) relentless(e, c, foe); break;
    case 'Grandeur': {
      const name = 'Flash of Grandeur';
      afflict(e, foe, 'revealed', 1, 'end', { source: c, name });
      afflict(e, foe, 'dazzled', 1, 'end', { source: c, name });
      // For a round means up to the start of the foe's own next turn.
      if (c.has('Brilliant Flash')) afflict(e, foe, 'offGuard', 1, 'start', { source: foe, name: 'Brilliant Flash' });
      relentless(e, c, foe);
      break;
    }
    case 'Redemption':
      // Guilt clouds the mind of a foe that is already weak.
      afflict(e, foe, c.has('Weight of Guilt') && foe.level('enfeebled') >= 2 ? 'stupefied' : 'enfeebled', 2, 'theirs', { source: c, name: 'Glimpse of Redemption' });
      relentless(e, c, foe);
      break;
    case 'Obedience': command(e, c, foe); break;
    case 'Iniquity': {
      const dice = wrathDice(e), before = foe.hp;
      damage(e, foe, adjust(e, foe, 'Spirit', e.roll(6, dice) + (c.has('Vicious Vengeance') ? dice : 0)), false, false);
      if (foe.hp < before) relentless(e, c, foe);
      break;
    }
  }
}

/** Strike back, coming a step closer or shooting with Nimble Reprisal. Returns whether it hit. */
function retribution(e: Encounter, c: Combatant, foe: Combatant): boolean {
  if (c.hp <= 0) return false;
  const nimble = c.has('Nimble Reprisal'), reaches = (at: Square) => c.meleeReach > 0 && at.inReach(foe.at, c.meleeReach);
  if (!(nimble && c.rangeIncrement > 0 ? canStrike(e, c, foe) : reaches(c.at))) {
    const at = nimble ? steps(e, c).find(reaches) : undefined;
    if (!at) return false;
    step(e, c, at);
  }
  e.history.push(`${c.name} · Strike → ${foe.name}`);
  return strike(e, foe, 'Strike', { by: c }).degree >= Degree.Success;
}

/** Iron Command. A foe kneels when the worst the pain can do is at least half its remaining Hit Points, and refuses when it is healthy or already prone. */
function command(e: Encounter, c: Combatant, foe: Combatant): void {
  const dice = wrathDice(e), worst = dice * 6;
  if (!foe.prone && worst * 2 >= foe.hp) {
    foe.prone = true;
    e.history.push(`${foe.name} · Kneels`);
    return;
  }
  e.history.push(`${foe.name} · Refuses to kneel`);
  // Lasting pain hurts more in the end, unless a single burst could finish the foe.
  if (c.has('Iron Repercussions') && worst < foe.hp) ignite(e, foe, { kind: 'Mental', dice, sides: 6, flat: 0 });
  else damage(e, foe, adjust(e, foe, 'Mental', e.roll(6, dice)), false, false);
  relentless(e, c, foe);
}

/** Liberating Step: the ally tries to break free, then Steps to where the fewest foes reach. */
function liberate(e: Encounter, c: Combatant, ally: Combatant, foe: Combatant, holding: boolean): void {
  if (holding && foe.hp > 0) relentless(e, c, foe);
  if (ally.hp <= 0 || petrified(e, ally)) return;
  if (ally.holds.length > 0) {
    // The foe's own attacks do not make the Escape harder.
    const { attacks } = e;
    e.attacks = 0;
    escape(e, ally);
    e.attacks = attacks;
  }
  const threat = (at: Square) => e.order.filter(u => u.hostile && u.hp > 0 && at.inReach(u.at, u.reach)).length;
  const best = steps(e, ally, c.has('Unimpeded Step')).filter(at => threat(at) < threat(ally.at)).sort((p, q) => threat(p) - threat(q) || p.feet(c.at) - q.feet(c.at))[0];
  if (best) step(e, ally, best);
}

/** Where a hero can Step to outside their turn. */
function steps(e: Encounter, unit: Combatant, light = false): Square[] {
  if (unit.prone || unit.held) return [];
  const allies = new Set(e.order.filter(u => !u.hostile && u !== unit).map(u => u.at)), foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return [...e.board.moves(unit.at, 5, false, allies, foes, light || unit.has('Feather Step')).keys()];
}
function step(e: Encounter, unit: Combatant, at: Square): void {
  const from = unit.at;
  unit.at = at;
  e.history.push(`${unit.name} · Step 5 ft`);
  onMoved(e, unit, from, true);
}

// --- What foes suffer and allies gain ---------------------------------------------------------------

/** Dice of spirit damage from the shields around a hero, or 0 without one. */
const shieldDice = (e: Encounter, c: Combatant, t: Combatant): number =>
  Math.max(t.level('companion'), t !== c && c.shield > 0 && inAura(e, c, t) ? c.level('spiritShield') : 0);

/** A foe has attacked a hero, hit or miss. */
function assailed(e: Encounter, c: Combatant, foe: Combatant, t: Combatant): void {
  // The next attack is a new blow.
  if (e.champion.hurt?.target === t.id) e.champion.hurt = null;
  prolongSmite(e, c, foe);
  const dice = shieldDice(e, c, t);
  if (dice === 0 || foe.hp <= 0) return;
  e.history.push(`${c.name} · Shields of the Spirit → ${foe.name}`);
  damage(e, foe, adjust(e, foe, 'Spirit', e.roll(4, dice)), false, false);
  stopFallen(e, foe);
}

/** Smite goes on while its target keeps attacking the party. */
function prolongSmite(e: Encounter, c: Combatant, foe: Combatant): void {
  if (foe.from('smitten', c)) afflict(e, foe, 'smitten', 1, 'theirs', { source: c, name: 'Smite' });
}

function hurtByFoe(e: Encounter, target: Combatant): void {
  const c = find(e), foe = c && !target.hostile ? culprit(e, target) : null;
  if (!c || !foe) return;
  prolongSmite(e, c, foe);
  if (target !== c) e.champion.avenged.add(foe.id);
  const litany = foe.effects.find(x => x.kind === 'litany' && x.source === c.id), now = e.commands.length;
  if (!litany || foe.hp <= 0 || e.champion.scolded.get(foe.id) === now) return;
  e.champion.scolded.set(foe.id, now);
  if (litany.value === ONCE) cure(foe, 'litany', c);
  e.history.push(`${c.name} · Litany Against Wrath → ${foe.name}`);
  damage(e, foe, adjust(e, foe, 'Spirit', e.roll(6, e.rank)), false, false);
  stopFallen(e, foe);
}
/** Values of a litany's effect: it punishes the first harmful action, or each one. */
const ONCE = 1, EACH = 2;

/** Extra spirit damage from Oath of the Slayer. */
const oathDamage = (e: Encounter, c: Combatant, t: Combatant): number =>
  (c.has('Oath of the Slayer') && isDragon(t) ? (e.level >= 7 ? 2 : 1) * (t.from('sworn', c) ? 2 : 1) : 0);

function strikeDamage(e: Encounter, a: Combatant, t: Combatant, { weapon }: Blow): number {
  if (a.name !== 'Champion' || !weapon) return 0;
  const wrath = Math.max(0, ...t.effects.filter(x => x.kind === 'wrath' && x.source === a.id).map(x => x.value));
  // Smite is a status bonus, so it does not add to another one.
  return wrath + oathDamage(e, a, t) + (t.from('smitten', a) ? Math.max(0, 3 - a.level('damageStatus')) : 0);
}

/** Status bonus to AC from spirit shields, and from Blessed Swiftness as an ally moves away. */
function guard(e: Encounter, a: Combatant, t: Combatant, blow: Blow): number {
  const c = a.hostile && !t.hostile ? find(e) : undefined;
  if (!c) return 0;
  const slips = blow.moving && !blow.own && t !== c && hasBlessing(c, 'Blessed Swiftness') && inAura(e, c, t);
  return Math.max(slips ? 2 : 0, shieldDice(e, c, t) > 0 ? 1 : 0);
}

function reactiveStrike(e: Encounter, foe: Combatant, cause: Cause): boolean {
  const c = find(e);
  if (!c || !c.has('Reactive Strike') || !awake(e, c) || !c.reaction || c.meleeReach === 0 || !c.at.inReach(foe.at, c.meleeReach)) return false;
  const doing = { move: 'move', ranged: 'shoot', cast: 'cast a spell', handle: 'handle its weapon' }[cause];
  if (!reacts(e, c, 'Reactive Strike', `${foe.name} is about to ${doing} within reach.`)) return false;
  c.reaction = false;
  e.history.push(`${c.name} · Reactive Strike → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: c });
  stopFallen(e, foe);
  return foe.hp <= 0 || (cause === 'cast' && degree === Degree.CriticalSuccess);
}

// --- Actions ------------------------------------------------------------------------------------

function* options(e: Encounter, a: Combatant): Generator<Option> {
  if (a.name !== 'Champion') return;
  const s = e.champion, foes = e.order.filter(u => u.hostile && u.hp > 0);
  if (a.has('Desperate Prayer') && s.forsaken && !s.prayed && s.focus === 0) yield { name: 'Desperate Prayer', cost: 0, targets: [a.at] };
  if (a.has('Expand Aura') && a.level('wideAura') === 0) yield { name: 'Expand Aura', cost: 1, targets: [a.at] };
  if (a.has('Smite')) yield { name: 'Smite', cost: 1, targets: foes.filter(u => e.board.lineOfEffect(a.at, u.at)).map(u => u.at) };
  if (a.has('Defensive Advance') && !e.flourished && shieldReady(a)) yield { name: 'Defensive Advance', cost: 2, targets: a.prone ? [] : [...e.moves().keys()] };
}

function act(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, s = e.champion;
  if (a.name !== 'Champion') return false;
  switch (name) {
    case 'Desperate Prayer':
      s.prayed = s.borrowed = true;
      s.focus = 1;
      e.history.push(`${a.name} · ${name}`);
      return true;
    case 'Expand Aura':
      e.history.push(`${a.name} · ${name}`);
      afflict(e, a, 'wideAura', 1, e.level >= 10 ? 'minute' : 'start', { name });
      return true;
    case 'Smite': {
      const t = targetAt(e, at);
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      for (const u of e.order) cure(u, 'smitten', a);
      afflict(e, t, 'smitten', 1, 'start', { name });
      return true;
    }
    case 'Defensive Advance': {
      e.history.push(`${a.name} · ${name}`);
      e.flourished = true;
      a.shield = 2;
      if (provoke(e, a, false, false, true)) return true;
      const way = e.moves().get(at);
      if (!way) throw new ActionLost();
      stride(e, a, at, way);
      const t = a.hp > 0 ? e.order.filter(u => u.hostile && u.hp > 0 && a.meleeReach > 0 && a.at.inReach(u.at, a.meleeReach)).sort((x, y) => x.hp - y.hp)[0] : undefined;
      if (!t) return true;
      e.history.push(`${a.name} · Strike → ${t.name}`);
      strike(e, t, 'Strike');
      return true;
    }
    default: return false;
  }
}

/** Move and set off whatever lies on the way. */
function stride(e: Encounter, a: Combatant, at: Square, { feet, odd }: Travel): void {
  const from = a.at;
  a.at = at;
  e.odd = odd;
  e.history.push(`${a.name} · Stride ${feet} ft`);
  runHazards(e, a, 'enter', from);
  kineticistOnMove(e, a, from, false);
  onMoved(e, a, from, false);
}

// --- Devotion spells ----------------------------------------------------------------------------

const TOUCH = { baseRank: 1, area: 'Single', areaFeet: 0, focus: true, rangeFeet: 5 } as const;
const healable = (e: Encounter, u: Combatant): boolean => !u.dead && !petrified(e, u);

/** Lay on Hands: 6 Hit Points per rank, and a better guard for someone else. */
function layHands({ e, caster, rank, targets: [t] }: Cast): void {
  const hurt = t.hp < t.maxHp, name = 'Lay on Hands', add = (kind: Condition, value: number, span: Span) => afflict(e, t, kind, value, span, { source: caster, name });
  if (hurt) mend(e, t, 6 * rank);
  if (t !== caster) add('acStatus', 2, 'start');
  if (hurt && caster.has('Accelerating Touch')) add('speedBonus', 10, 'theirs');
  if (hurt && t !== caster && caster.has('Resilient Touch')) add('saveStatus', 1, 'theirs');
}

/** What the harmful touches do on a failed save, and what Oath of the Slayer adds. */
function sear({ e, caster, spec }: Cast, t: Combatant, save: Degree): void {
  const extra = basicSave(oathDamage(e, caster, t), save);
  if (extra > 0) damage(e, t, adjust(e, t, spec.kind, extra), false, false);
  if (save <= Degree.Failure) afflict(e, t, 'acPenalty', 2, 'start', { source: caster, name: spec.name });
}
const harm = { ...TOUCH, defense: 'Fortitude', dice: 1, sides: 6, heightenDice: 1, rider: sear } as const;

const VOID = '1d6 void to a creature you touch, plus 1d6 per rank. Basic Fortitude save. On a failure it also takes −2 to AC for a round.';
/** Each condition the Cruelty feats can add. */
const CRUELTIES = { Enfeeble: 'enfeebled', Clumsy: 'clumsy', Stupefy: 'stupefied' } as const;

/** Conditions that Mercy can lift, by type. Greater Mercy adds the second list. */
type Woe = Condition | 'frightened';
const MERCIES: Record<string, [first: Woe[], greater: Woe[]]> = {
  Body: [['blinded', 'dazzled', 'enfeebled', 'sickened'], ['drained', 'slowed']],
  Grace: [['clumsy', 'grabbed', 'paralyzed'], ['immobilized', 'restrained', 'slowed']],
  Mind: [['fleeing', 'frightened', 'stupefied'], ['confused', 'slowed']],
};
const LIFTED = [...new Set(Object.values(MERCIES).flat(2))];
const mercyName = (kind: Woe): string => `Mercy: ${kind[0].toUpperCase()}${kind.slice(1)}`;

/** Whether a hero has a condition, wherever the battle keeps it. */
function bears(e: Encounter, u: Combatant, kind: Woe): boolean {
  if (kind === 'frightened') return u.frightened > 0;
  switch (kind) {
    case 'slowed': if (e.afflictions.gazeSlowedRounds.has(u.id)) return true; break;
    case 'blinded': if (u.blinded) return true; break;
    case 'dazzled': if (u.dazzled > 0) return true; break;
  }
  return u.level(kind) > 0;
}

/** Counteract a condition: a check against its DC, which also has to match the rank of what caused it. Player Core pg. 431. */
function counteract({ e, caster, rank, targets: [t] }: Cast, kind: Woe): void {
  if (!bears(e, t, kind)) return;
  const worst = t.effects.filter(x => x.kind === kind).sort((x, y) => y.value - x.value)[0];
  // Fear and a medusa's gaze keep no record of their source, so the strongest foe stands in for it.
  const level = byId(e, worst?.source ?? -1)?.monster?.level ?? Math.max(...e.order.map(u => u.monster?.level ?? 0));
  const degree = e.check(e.roll(20), caster.spellDc - 10, worst && worst.dc > 0 ? worst.dc : creatureKnowledgeDc(level));
  if (Math.ceil(level / 2) > rank + [-99, -1, 1, 3][degree]) return;
  if (kind === 'confused') { clearHead(e, t); return; }
  if (kind === 'slowed') e.afflictions.gazeSlowedRounds.delete(t.id);
  if (kind === 'blinded') t.blinded = false;
  if (kind === 'dazzled') t.dazzled = 0;
  if (kind === 'frightened') t.frightened = 0; else cure(t, kind);
  e.history.push(`${t.name} · No longer ${kind}`);
}

/** Raise the shield and set spirit shields around the party. */
function spiritShields({ e, caster, rank }: Cast): void {
  caster.shield = 2;
  afflict(e, caster, 'spiritShield', shieldRank(rank), 'start', { name: 'Shields of the Spirit' });
}
/** One die, and one more every two ranks. */
const shieldRank = (rank: number): number => 1 + Math.trunc((rank - 1) / 2);

/** Heal the chosen ally and the most hurt ones after them, one for each action. */
function rebuke({ e, caster, cost, rank, targets: [first] }: Cast): void {
  const others = e.order.filter(u => u !== first && !u.hostile && u.hp < u.maxHp && healable(e, u) && u.at.feet(caster.at) <= 20 && e.board.lineOfEffect(caster.at, u.at)).sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp);
  const amount = e.roll(6, Math.max(3, rank - 1));
  // Waking up this way leaves nobody more wounded.
  for (const u of [first, ...others.slice(0, cost - 1)]) mend(e, u, amount + rouse(e, u, { spell: false, wound: false }));
}
const REBUKES = ['Rebuke Death', 'Rebuke Death (2 actions)', 'Rebuke Death (3 actions)'];

/** Squares next to a foe within a number of Strides, whatever the ground is like. */
function spectralSquares(e: Encounter, a: Combatant, strides: number): Square[] {
  if (a.prone || a.held) return [];
  const allies = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at)), foes = e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at);
  return [...e.board.moves(a.at, e.speedOf(a) * strides, e.odd, allies, new Set(foes), true).keys()].filter(at => foes.some(f => f.feet(at) <= 5));
}

const LITANY = { area: 'Single', areaFeet: 0, focus: true, rangeFeet: 30, defense: 'Will', dice: 0, sides: 0, actions: 1, traits: ['verbal'], fits: (e: Encounter, _a: Combatant, u: Combatant) => !e.immune.has(`Litany ${u.id}`) } as const;

/** Focus spells from feats and features. The ones cast with more actions are entries of their own. */
export const CHAMPION_SPELLS: SpellSpec[] = [
  spell({ ...TOUCH, name: 'Lay on Hands', defense: 'None', dice: 0, sides: 0, actions: 1, aim: 'ally', traits: ['healing'], effect: layHands, fits: (e, a, u) => healable(e, u) && (u !== a || u.hp < u.maxHp),
    text: 'Restore 6 HP per rank by touch. Anyone but you also gains +2 to AC for a round.' }),
  spell({ ...harm, name: 'Lay on Hands: Avenge', kind: 'Spirit', actions: 1, fits: (e, _a, u) => e.champion.avenged.has(u.id),
    text: '1d6 spirit to a creature you touch that has hurt an ally, plus 1d6 per rank. Basic Fortitude save. On a failure it also takes −2 to AC for a round.' }),
  ...LIFTED.map(kind => spell({ ...TOUCH, name: mercyName(kind), defense: 'None', dice: 0, sides: 0, aim: 'ally', traits: ['healing'], fits: (e, _a, u) => healable(e, u) && bears(e, u, kind),
    effect: c => { layHands(c); counteract(c, kind); }, text: `Lay on Hands with two actions, and a counteract check that can end the ${kind} condition.` })),
  spell({ ...harm, name: 'Touch of the Void', kind: 'Void', actions: 1, text: VOID }),
  ...Object.entries(CRUELTIES).map(([word, kind]) => spell({ ...harm, name: `Cruelty: ${word}`, kind: 'Void', rider: (c, t, save) => {
    sear(c, t, save);
    if (save <= Degree.Failure) afflict(c.e, t, kind, save === Degree.CriticalFailure ? 2 : 1, 'minute', { source: c.caster, name: 'Cruelty' });
  }, text: `${VOID} It is also ${kind} 1 for a minute, or ${kind} 2 on a critical failure.` })),
  spell({ ...TOUCH, name: 'Shields of the Spirit', defense: 'None', dice: 0, sides: 0, actions: 1, aim: 'self', traits: ['verbal'], fits: (_e, a) => shieldReady(a), effect: spiritShields,
    text: 'Raise your shield. Until your next turn, allies in your aura gain +1 to AC, and foes that attack them take 1d4 spirit, hit or miss. One more d4 every two ranks.' }),
  spell({ ...TOUCH, name: 'Security', rangeFeet: 30, defense: 'None', dice: 0, sides: 0, aim: 'ally', traits: ['verbal'], fits: (e, a, u) => u !== a && shieldReady(a) && inAura(e, a, u), effect: c => {
    spiritShields(c);
    for (const u of c.e.order) cure(u, 'companion', c.caster);
    afflict(c.e, c.targets[0], 'companion', shieldRank(c.rank), 'minute', { name: 'Spirit shield' });
  }, text: 'Shields of the Spirit with two actions. One ally in your aura also keeps a spirit shield of their own for a minute, wherever they go.' }),
  spell({ ...TOUCH, name: "Healer's Blessing", rangeFeet: 30, defense: 'None', dice: 0, sides: 0, actions: 1, aim: 'ally', traits: ['verbal'], fits: (e, _a, u) => (e.cleric.healersBlessingRank.get(u.id) ?? 0) < e.rank,
    effect: ({ e, rank, targets: [t] }) => { e.cleric.healersBlessingRank.set(t.id, rank); }, text: 'For a minute, an ally regains 2 more HP per rank from every healing spell.' }),
  ...REBUKES.map((name, i) => spell({ ...TOUCH, name, baseRank: 4, rangeFeet: 20, defense: 'None', dice: 0, sides: 0, actions: (i + 1) as 1 | 2 | 3, aim: 'ally', traits: ['healing'], fits: (e, _a, u) => healable(e, u) && u.hp < u.maxHp, effect: rebuke,
    text: `Restore 3d6 HP to ${['one ally', 'two allies', 'three allies'][i]} within 20 feet, plus 1d6 per rank above 4${i > 0 ? '. The most hurt come after the one you choose' : ''}. Waking up this way does not add to wounded.` })),
  spell({ ...LITANY, name: 'Litany Against Wrath', baseRank: 3, rider: ({ e, caster }, t, save) => {
    e.immune.add(`Litany ${t.id}`);
    if (save < Degree.CriticalSuccess) afflict(e, t, 'litany', save === Degree.Success ? ONCE : EACH, 'start', { source: caster, name: 'Litany Against Wrath' });
    if (save === Degree.CriticalFailure) afflict(e, t, 'enfeebled', 2, 'start', { source: caster, name: 'Litany Against Wrath' });
  }, text: 'Will save. For a round, the foe takes 1d6 spirit per rank whenever an action of its hurts someone, or only the first time on a success. A critical failure also makes it enfeebled 2. Each foe hears one of your litanies per battle.' }),
  spell({ ...LITANY, name: 'Litany Against Sloth', baseRank: 5, rider: ({ e, caster }, t, save) => {
    e.immune.add(`Litany ${t.id}`);
    if (save === Degree.CriticalSuccess) return;
    t.reaction = false;
    afflict(e, t, 'noReactions', 1, 'start', { source: caster, name: 'Litany Against Sloth' });
    afflict(e, t, 'slowed', Degree.Success - save, 'start', { source: caster, name: 'Litany Against Sloth' });
  }, text: 'Will save. For a round, the foe can’t use reactions. It is also slowed 1 on a failure, or slowed 2 on a critical failure. Each foe hears one of your litanies per battle.' }),
  ...['Spectral Advance', 'Spectral Advance (2 actions)'].map((name, i) => spell({ ...TOUCH, name, baseRank: 5, rangeFeet: 200, defense: 'None', dice: 0, sides: 0, actions: (i + 1) as 1 | 2, aim: 'space', traits: ['verbal'],
    spaces: (e, a) => spectralSquares(e, a, i + 1), effect: ({ e, caster, at }) => stride(e, caster, at, { feet: caster.at.feet(at), odd: false }),
    text: `Become spirit and Stride${i > 0 ? ' twice' : ''} to a square next to a foe. Reactions and difficult terrain do not hinder you.` })),
];

const DEVOTIONS = ['Lay on Hands', 'Shields of the Spirit', 'Touch of the Void'];
/** The devotion spell a Champion chose. */
const devotionOf = (a: Combatant): string => DEVOTIONS.find(name => name === a.choice('devotion')) ?? DEVOTIONS[0];
/** Focus spells from feats. Each adds a point to the pool. */
const GIFTS: Record<string, string[]> = {
  // The spells of other domains are in domainSpells.ts.
  ...Object.fromEntries(DOMAINS.flatMap(({ name }) => [[`Deity's Domain (${name})`, []], [`Advanced Deity's Domain (${name})`, []]])),
  "Deity's Domain (Healing)": ["Healer's Blessing"], "Advanced Deity's Domain (Healing)": REBUKES, 'Litany Against Wrath': ['Litany Against Wrath'], 'Litany Against Sloth': ['Litany Against Sloth'],
  'Spectral Advance': ['Spectral Advance', 'Spectral Advance (2 actions)'],
};

function spells(e: Encounter, a: Combatant): FreeSpell[] {
  if (a.name !== 'Champion') return [];
  const devotion = devotionOf(a), names = [devotion], greater = a.has('Greater Mercy');
  if (devotion === 'Lay on Hands') {
    if (a.has('Oath of the Avenger') && e.champion.avenged.size > 0) names.push('Lay on Hands: Avenge');
    const kinds = new Set(Object.entries(MERCIES).filter(([type]) => a.has(`Mercy (${type})`)).flatMap(([, [first, more]]) => (greater ? [...first, ...more] : first)));
    // Only the conditions someone has now, to keep the list short.
    for (const kind of kinds) if (e.order.some(u => !u.hostile && bears(e, u, kind))) names.push(mercyName(kind));
  }
  if (devotion === 'Touch of the Void' && a.has('Cruelty')) names.push('Cruelty: Enfeeble', ...(a.has('Greater Cruelty') ? ['Cruelty: Clumsy', 'Cruelty: Stupefy'] : []));
  if (devotion === 'Shields of the Spirit' && a.has('Security')) names.push('Security');
  for (const [feat, given] of Object.entries(GIFTS)) if (a.has(feat)) names.push(...given);
  return names.map(name => ({ spec: CHAMPION_SPELLS.find(s => s.name === name)!, rank: e.rank, focus: true }));
}

// --- Hooks --------------------------------------------------------------------------------------

function turnEnd(e: Encounter, unit: Combatant): void {
  const c = find(e), s = e.champion;
  if (!c) return;
  if (unit === c) {
    if (s.borrowed && s.focus > 0) { s.focus = 0; e.history.push(`${c.name} · Desperate Prayer goes unanswered`); }
    s.borrowed = s.forsaken = false;
    if (c.has('Aura of Courage')) for (const ally of e.order) if (!ally.hostile && ally !== c && ally.frightened > 0 && inAura(e, c, ally)) {
      ally.frightened--;
      e.history.push(`${ally.name} · Aura of Courage · Frightened ${ally.frightened}`);
    }
  } else if (unit.hostile && unit.frightened > 0 && c.has('Aura of Despair') && inAura(e, c, unit)) afflict(e, unit, 'dread', 1, 'turn', { source: c, name: 'Aura of Despair' });
}

export const champion: ClassRules = {
  setup: e => {
    const c = find(e);
    if (c) e.champion.focus = e.champion.maxFocus = Math.min(3, 1 + Object.keys(GIFTS).filter(feat => c.has(feat)).length);
  },
  options, act, spells,
  focus: (e, unit) => (unit.name === 'Champion' ? e.champion : null),
  turnStart: (e, unit) => {
    if (unit.name === 'Champion') Object.assign(e.champion, { spareBlock: unit.has('Quick Shield Block'), reckoned: false, forsaken: e.champion.focus === 0 });
  },
  turnEnd,
  beforeEnemy: reactiveStrike,
  // The +5 feet are a status bonus, like Lay on Hands and Heroic Recovery.
  speed: (_e, unit) => (hasBlessing(unit, 'Blessed Swiftness') ? Math.max(0, 5 - Math.max(unit.level('speedBonus'), unit.heroic ? 5 : 0)) : 0),
  guard,
  // Greater Security lends the Champion's own shield to the ally with the companion shield.
  defend: (e, a, t) => {
    const c = a.hostile && t.level('companion') > 0 ? find(e) : undefined;
    return c?.has('Greater Security') && awake(e, c) ? c.shield : 0;
  },
  // Deific Weapon: a simple weapon stands for the deity's favored one, and deals a larger die.
  dieSides: (_e, a, blow, sides) => (a.name === 'Champion' && blow.weapon && a.weapon?.simple && (!blow.profile || blow.profile.weapon === a.weapon) ? Math.min(12, sides + 2) : sides),
  damage: strikeDamage,
  specializes: (_e, a, _t, w) => hasBlessing(a, 'Blessed Armament') && w === a.weapon,
  attacked: (e, a, t) => { const c = a.hostile && !t.hostile ? find(e) : undefined; if (c) assailed(e, c, a, t); },
  mitigate: shelter,
  harmed: hurtByFoe,
  settled: settle,
  saveBonus: (e, unit, { spell: magic, fear, poison }) => {
    const c = find(e);
    if (!c) return 0;
    let bonus = 0;
    if (poison && !unit.hostile) bonus += Math.max(0, health(e, c, unit) - unit.level('saveStatus'));
    if (fear && unit.hostile && c.has('Aura of Despair') && inAura(e, c, unit)) bonus--;
    if (magic && unit === c && c.has('Divine Grace') && c.reaction && reacts(e, c, 'Divine Grace', 'You are caught in a spell. +2 to the save.')) {
      c.reaction = false;
      e.history.push(`${c.name} · Divine Grace`);
      bonus += 2;
    }
    return bonus;
  },
  saved: (e, unit, { poison }, degree) => {
    if (!poison || unit.name !== 'Champion' || !unit.has('Divine Health')) return degree;
    return degree === Degree.Success ? Degree.CriticalSuccess : degree === Degree.CriticalFailure && e.level >= 9 ? Degree.Failure : degree;
  },
  quench: (e, unit, kind) => {
    const c = find(e);
    // Nobody shakes off the relentless reaction while revealing light shines on them.
    if (kind === 'Spirit' && unit.level('revealed') > 0) return -Infinity;
    return c && kind === 'Poison' && !unit.hostile ? health(e, c, unit) : 0;
  },
};

/** Divine Health's status bonus against poison. */
const health = (e: Encounter, c: Combatant, unit: Combatant): number => (!c.has('Divine Health') ? 0 : unit === c ? 2 : inAura(e, c, unit) ? 1 : 0);
