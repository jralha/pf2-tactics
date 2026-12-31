import { mainProfile, natural, offhandProfile } from './arms';
import { basicSave, Degree } from './checks';
import { adjust, canStrike, damage, provoke, strike, type StrikeOptions, type StrikeResult, targetAt } from './combat';
import type { Combatant } from './combatant';
import { confuse } from './confusion';
import { isAnimal } from './defenses';
import { afflict, cure, ignite, layZone, mend, runHazards, type Zone } from './effects';
import type { Encounter } from './encounter';
import { arm, type Weapon } from './gear';
import { entangle } from './grimoire';
import { type Square, sq } from './grid';
import { type Blow, type ClassRules, culprit, type Pool } from './hooks';
import { canRecall, recall, recallTargets } from './knowledge';
import { stepSquares } from './maneuvers';
import { reacts } from './reactions';
import { resist } from './riders';
import { canDazzle, dazzle } from './rogue';
import { type Cast, spell, type SpellSpec } from './spec';
import { inCone } from './spells';
import { hiddenFrom } from './stealth';
import type { EnemyAttack, Option } from './types';

const MAX_FOCUS = 3;
const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;

/** The Ranger's focus pool, stance and what they have used up. The prey is marked on the prey itself. */
export class RangerState implements Pool {
  focus = 0;
  maxFocus = 0;
  /** The round in which each hunter last dealt Precision damage, by id. */
  readonly pierced = new Map<number, number>();
  /** The round of the last weapon Strike, because Gravity Weapon only helps the first. */
  swung = 0;
  /** In Haft Striker Stance. */
  haft = false;
  /** The round Haft Beatdown was last used, or 0. */
  beaten = 0;
  /** The Strike under way uses Hunter's Aim. */
  aiming = false;
  /** Hunter's Luck waits for the next Recall Knowledge. */
  lucky = false;
  /** Creatures that Monster Hunter has already given its bonus against. */
  readonly studied = new Set<number>();
}

const findRanger = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Ranger');

/** Whether a hero hunts a creature: the Ranger, or an ally with Warden's Boon. */
export const isPrey = (a: Combatant, t: Combatant): boolean => t.level('hunted') > 0 && (a.name === 'Ranger' || a.level('hunting') > 0);
/** Whether a hero has one of the hunter's edges against a creature. */
const edges = (e: Encounter, a: Combatant, t: Combatant, edge: string): boolean => isPrey(a, t) && findRanger(e)?.subclass === edge;

// --- Warden spells ------------------------------------------------------------------------------

const focus = { focus: true, area: 'Single', areaFeet: 0, dice: 0, sides: 0 } as const;
const self = { ...focus, rangeFeet: 0, defense: 'None', aim: 'self' } as const;
const lacks = (kind: Parameters<Combatant['level']>[0]) => (_e: Encounter, a: Combatant) => a.level(kind) === 0;
const ground = (e: Encounter, at: Square, feet: number): Square[] => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));

/** One animal feature at a time: a new one replaces the last. */
const feature = (name: string, kind: 'claws' | 'jaws' | 'flying', text: string): SpellSpec => spell({ ...self, name: `Animal Feature: ${name}`, baseRank: 2, actions: 1, fits: lacks(kind), text,
  effect: ({ e, caster }) => {
    caster.effects = caster.effects.filter(x => !x.name.startsWith('Animal Feature'));
    afflict(e, caster, kind, 1, 'minute', { name: `Animal Feature: ${name}` });
  } });

/** Every warden spell that is cast like a spell. Hunter's Luck is an action of its own. */
export const RANGER_SPELLS: SpellSpec[] = [
  spell({ ...self, name: 'Gravity Weapon', baseRank: 1, actions: 1, traits: ['verbal'], fits: lacks('gravity'),
    text: 'For a minute, your first weapon Strike each round deals 2 more damage for each of the weapon’s damage dice.',
    effect: ({ e, caster }) => afflict(e, caster, 'gravity', 1, 'minute', { name: 'Gravity Weapon' }) }),
  spell({ ...focus, name: 'Distracting Decoy', baseRank: 1, actions: 1, rangeFeet: 10, defense: 'Will', traits: ['verbal'],
    text: 'A colorful shape darts past a foe within 10 feet. Will save. On a failure it is off-guard until your next turn, and on a critical failure it also takes −2 to attacks.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      afflict(e, t, 'offGuard', 1, 'start', { source: caster, name: 'Distracting Decoy' });
      if (save === CriticalFailure) afflict(e, t, 'attackPenalty', 2, 'start', { source: caster, name: 'Distracting Decoy' });
    } }),
  spell({ ...focus, name: 'Slime Spit', kind: 'Poison', baseRank: 1, rangeFeet: 30, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 2,
    text: '2d6 poison per rank. Reflex save; a success halves the damage. The foe is also dazzled, and blinded for a round on a critical failure, after which it has to spend an action wiping its eyes.',
    rider: slime }),
  feature('Claws', 'claws', 'Grow claws for a minute: 1d6 slashing, agile and finesse. Replaces your last animal feature.'),
  feature('Jaws', 'jaws', 'Grow jaws for a minute: 1d8 piercing. Replaces your last animal feature.'),
  feature('Wings', 'flying', 'Fly for a minute, so difficult terrain no longer slows you. Replaces your last animal feature.'),
  spell({ ...focus, name: 'Soothing Mist', traits: ['healing'], baseRank: 2, rangeFeet: 30, defense: 'None', aim: 'ally',
    fits: (_e, _a, t) => !t.dead && (t.hp < t.maxHp || worstWound(t) !== null),
    text: 'Restore 2d8 HP to yourself or an ally, plus 1d8 per rank above 2nd, and end the worst persistent damage on them.',
    effect: soothe }),
  spell({ ...focus, name: 'Ranger’s Bramble', traits: ['plant'], baseRank: 3, rangeFeet: 100, area: 'Burst', areaFeet: 5, defense: 'None',
    text: 'Brambles fill a 5-foot burst for a minute. They are difficult terrain, and creatures that start their turn there must succeed at a Reflex save or lose 10 feet of Speed. A critical failure immobilizes them and starts 2d4 persistent bleed, plus 1d4 per rank above 3rd.',
    effect: ({ e, caster, at, rank, spec }) => layZone(e, { name: spec.name, squares: ground(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5, rank, dc: caster.spellDc, when: 'start',
      hazard: (battle, unit, zone) => { if (entangle(battle, unit, zone) === CriticalFailure) ignite(battle, unit, { kind: 'Bleed', dice: zone.rank - 1, sides: 4, flat: 0 }); } }) }),
  spell({ ...focus, name: 'Threatening Mimicry', traits: ['mental'], baseRank: 3, rangeFeet: 0, area: 'Emanation', areaFeet: 10, defense: 'Will', selective: true,
    frightenedSuccess: 1, frightenedFailure: 2, frightenedCritFailure: 3,
    text: 'You seem to grow antlers and fangs. Foes within 10 feet are frightened 2 on a failed Will save, 1 on a success and 3 on a critical failure. Their fear does not ease on turns when they hurt you.',
    rider: ({ e, caster }, t, save) => { if (save < CriticalSuccess) afflict(e, t, 'mimicry', 1, 'battle', { source: caster }); } }),
  spell({ ...self, name: 'Warning Stripes', baseRank: 3, actions: 1, traits: ['verbal'], fits: lacks('toxic'),
    text: 'For a minute, foes that hit you with claws, jaws or other parts of their body take 2d8 poison, plus 1d8 every two ranks above 3rd.',
    effect: ({ e, caster, rank }) => afflict(e, caster, 'toxic', 2 + Math.trunc((rank - 3) / 2), 'minute', { name: 'Warning Stripes' }) }),
  spell({ ...focus, name: 'Gluttonous Growth', traits: ['plant'], baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'None',
    text: 'Hungry plants fill a 20-foot burst while you Sustain the spell. It is difficult terrain, and creatures that start their turn there make a Reflex save. A success leaves them grabbed for a round, a failure until they Escape, and a critical failure restrained. Sustaining it deals 4d6 piercing to everyone it holds, plus 2d6 per rank above 5th. Spares nobody.',
    effect: ({ e, caster, at, rank, spec }) => layZone(e, { name: spec.name, squares: ground(e, at, spec.areaFeet), owner: caster.id, turns: 10, rough: 5, rank, dc: caster.spellDc, when: 'start', hazard: devour }),
    sustain: ({ e, spec, up }) => {
      const amount = e.roll(6, 4 + 2 * up);
      for (const t of [...e.order]) if (t.hp > 0 && t.holds.some(x => x.name === spec.name)) damage(e, t, amount, true, false);
    } }),
  spell({ ...focus, name: 'Hunter’s Vision', baseRank: 5, actions: 1, rangeFeet: 30, defense: 'None', traits: ['verbal'], fits: (_e, a, t) => isPrey(a, t) && t.level('revealed') === 0,
    text: 'Your prey glows to you and those who hunt it with you, so mist and other concealment no longer hide it.',
    effect: ({ e, caster, targets }) => afflict(e, targets[0], 'revealed', 1, 'battle', { source: caster, name: 'Hunter’s Vision' }) }),
  spell({ ...focus, name: 'Pack Breaker', traits: ['mental'], baseRank: 5, rangeFeet: 30, defense: 'Will', fits: (e, _a, t) => !e.immune.has(`Pack Breaker ${t.id}`),
    text: 'A foe suspects its friends. Unless it critically succeeds at a Will save, it no longer flanks with anyone for a minute, and its friends within reach must save too. A failure also confuses it for a round, or a minute on a critical failure. Works once on each creature.',
    rider: sowDoubt }),
  spell({ ...focus, name: 'Pulverizing Wake', kind: 'Sonic', traits: ['attack'], baseRank: 5, rangeFeet: 15, defense: 'None', fits: (_e, a, t) => ownMelee(a, t) !== undefined,
    text: 'Strike a foe in reach with your melee weapon or claws. A hit deals 3d8 more sonic damage. Hit or miss, a 15-foot cone behind it takes 6d8 sonic, plus 1d8 per rank above 5th (basic Fortitude). The cone spares nobody.',
    effect: pulverize }),
  spell({ ...focus, name: 'Terrain Transposition', baseRank: 5, rangeFeet: 90, defense: 'None', aim: 'space',
    text: 'Teleport to an empty square within 90 feet that you can see. This frees you from whatever holds you.',
    spaces: (e, a) => { const full = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at)); return ground(e, a.at, 90).filter(c => !full.has(c)); },
    effect: ({ e, caster, at }) => {
      caster.effects = caster.effects.filter(x => !caster.holds.includes(x));
      caster.at = at;
      runHazards(e, caster, 'enter');
    } }),
];

/** What Slime Spit does to a foe's eyes. */
function slime({ e, caster }: Cast, t: Combatant, save: Degree): void {
  const more = { source: caster, name: 'Slime Spit' };
  if (save === Success) afflict(e, t, 'dazzled', 1, 'start', more);
  if (save === Failure) afflict(e, t, 'dazzled', 1, 'end', more);
  if (save !== CriticalFailure) return;
  afflict(e, t, 'blinded', 1, 'start', more);
  afflict(e, t, 'dazzled', 1, 'battle', { ...more, pulse: (battle, unit, effect, when) => {
    if (when !== 'start' || battle.actions <= 0) return;
    battle.actions--;
    unit.effects = unit.effects.filter(x => x !== effect);
    battle.history.push(`${unit.name} · Wipes its eyes (−1 action)`);
  } });
}

const SOOTHED = new Set(['Acid', 'Bleed', 'Poison', 'Void']);
/** The most harmful persistent damage that Soothing Mist can end. */
function worstWound(t: Combatant): string | null {
  const wounds = t.persistent.filter(p => SOOTHED.has(p.kind)).map(p => ({ kind: p.kind as string, hurt: p.dice * (p.sides + 1) / 2 + p.flat }));
  if (t.fireDice > 0) wounds.push({ kind: 'Fire', hurt: t.fireDice * (t.fireSides + 1) / 2 });
  return wounds.sort((x, y) => y.hurt - x.hurt)[0]?.kind ?? null;
}
function soothe({ e, targets: [t], up }: Cast): void {
  const kind = worstWound(t);
  if (kind === 'Fire') t.fireDice = 0;
  t.persistent = t.persistent.filter(p => p.kind !== kind);
  if (kind) e.history.push(`${t.name} · Persistent ${kind.toLowerCase()} ends`);
  mend(e, t, e.roll(8, 2 + up));
}

/** Gluttonous Growth grabs at whoever starts a turn in it. */
function devour(e: Encounter, unit: Combatant, zone: Zone): void {
  if (unit.level('grabbed') > 0 || unit.level('restrained') > 0) return;
  e.history.push(`${zone.name} · ${unit.name}`);
  const save = resist(e, unit, 'reflex', zone.dc), source = e.order.find(u => u.id === zone.owner);
  // On a success the plants let go by themselves when the creature's next turn starts.
  if (save === Success) afflict(e, unit, 'grabbed', 1, 1, { source: unit, name: zone.name, dc: zone.dc });
  if (save <= Failure) afflict(e, unit, save === Failure ? 'grabbed' : 'restrained', 1, 'battle', { source, name: zone.name, dc: zone.dc });
}

/** Pack Breaker spreads from a foe that doubts its allies to the allies within its reach. */
function sowDoubt(c: Cast, t: Combatant, save: Degree): void {
  const { e, caster } = c, name = 'Pack Breaker';
  e.immune.add(`${name} ${t.id}`);
  if (save === CriticalSuccess) return;
  afflict(e, t, 'noFlanking', 1, 'minute', { source: caster, name });
  if (save <= Failure) confuse(e, t, caster, save === CriticalFailure ? 'minute' : 'start');
  for (const u of e.order) {
    if (u === t || u.hp <= 0 || u.hostile !== t.hostile || !t.at.inReach(u.at, t.reach) || e.immune.has(`${name} ${u.id}`)) continue;
    e.history.push(`${name} · ${u.name}`);
    sowDoubt(c, u, resist(e, u, 'will', caster.spellDc));
  }
}

function pulverize({ e, caster: a, targets: [t], up, spec }: Cast): void {
  const { degree } = strike(e, t, 'Strike', { profile: ownMelee(a, t) });
  if (degree >= Success && t.hp > 0) damage(e, t, adjust(e, t, 'Sonic', e.roll(8, 3) * (degree === CriticalSuccess ? 2 : 1)), false, degree === CriticalSuccess);
  const from = t.at, aim = sq(2 * from.x - a.at.x, 2 * from.y - a.at.y), amount = e.roll(8, 6 + up);
  for (const u of e.order.filter(x => x.hp > 0 && inCone(from, aim, x.at, 15) && e.board.lineOfEffect(from, x.at))) {
    e.history.push(`${spec.name} · ${u.name}`);
    const save = resist(e, u, 'fort', a.spellDc);
    damage(e, u, adjust(e, u, 'Sonic', basicSave(amount, save)), false, save === CriticalFailure);
  }
}

/** The warden spells a Ranger has learned, from feats such as "Initiate Warden (Gravity Weapon)". */
const wardenSpells = (a: Combatant): string[] => a.build!.selectedFeats.flatMap(f => f.name.match(/ Warden \((.+)\)$/)?.[1].replace("'", '’') ?? []);

// --- Weapons ------------------------------------------------------------------------------------

const CLAWS = arm('Claws', 6, 'brawling', { type: 'S', agile: true, finesse: true, unarmed: true }), JAWS = arm('Jaws', 8, 'brawling', { type: 'P', unarmed: true });
const HAFT = arm('Haft', 4, 'club', { type: 'B', simple: true, agile: true, finesse: true, plain: true });
/** Two-handed weapons with a haft to strike with. */
const hafted = (a: Combatant): boolean => a.weapon?.hands === 2 && ['hammer', 'spear', 'polearm'].includes(a.weapon.group);

/** A melee attack with something other than the main weapon. It shares that weapon's proficiency and potency. */
const improvised = (a: Combatant, weapon: Weapon): EnemyAttack => ({
  ...mainProfile(a), name: weapon.name, attackBonus: a.attack - a.swing + (weapon.finesse ? Math.max(a.str, a.dex) : a.str), sides: weapon.sides, bonus: a.str + (a.build!.level >= 7 ? 2 : 0),
  reach: 5 + a.level('longReach'), rangeIncrement: 0, isAgile: weapon.agile, weapon,
});

/** Claws or jaws from Animal Feature. */
const grown = (a: Combatant): EnemyAttack | null => (a.level('claws') > 0 ? improvised(a, CLAWS) : a.level('jaws') > 0 ? improvised(a, JAWS) : null);
/** The weapon in the other hand, or the haft of a long one in the right stance. */
const second = (e: Encounter, a: Combatant): EnemyAttack | null => (a.offhand ? offhandProfile(a) : e.ranger.haft ? improvised(a, HAFT) : null);
const isFeature = ({ profile }: Blow): boolean => profile?.weapon === CLAWS || profile?.weapon === JAWS;

/** What a Ranger strikes a foe in reach with: null for the main weapon, undefined when nothing reaches. */
function ownMelee(a: Combatant, t: Combatant): EnemyAttack | null | undefined {
  if (a.rangeIncrement === 0 && a.at.inReach(t.at, a.reach)) return null;
  const limb = grown(a);
  return limb && a.at.inReach(t.at, limb.reach) ? limb : undefined;
}
/** What a Ranger answers a foe with. Snap Shot lets a bow stand in for a blade, but only beside the foe. */
function atHand(a: Combatant, t: Combatant): EnemyAttack | null | undefined {
  const own = ownMelee(a, t);
  return own === undefined && a.rangeIncrement > 0 && a.has('Snap Shot') && a.at.feet(t.at) <= 5 ? null : own;
}

// --- Hunting ------------------------------------------------------------------------------------

/** Mark a new prey in place of the last. Monster Hunter looks it over as part of that. */
function hunt(e: Encounter, a: Combatant, t: Combatant, name = 'Hunt Prey'): void {
  for (const u of e.order) cure(u, 'hunted', a);
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  afflict(e, t, 'hunted', 1, 'battle', { source: a, name: 'Hunted Prey' });
  if (!a.has('Monster Hunter') || !canRecall(e, a, t) || (e.knows(t) && e.ranger.studied.has(t.id))) return;
  e.history.push(`${a.name} · Recall Knowledge → ${t.name}`);
  recall(e, a, t);
}

/** What the Ranger learns about the prey helps the party, and may lead to another creature. */
function learn(e: Encounter, a: Combatant, t: Combatant, degree: Degree): void {
  if (a.name !== 'Ranger' || degree < Success || !isPrey(a, t)) return;
  if (a.has('Monster Hunter') && !e.ranger.studied.has(t.id) && (degree === CriticalSuccess || a.has('Master Monster Hunter'))) {
    e.ranger.studied.add(t.id);
    e.history.push(`${a.name} · Monster Hunter · The party has +1 to its next attacks on ${t.name}`);
    for (const u of e.order.filter(x => !x.hostile && x.hp > 0)) {
      afflict(e, t, 'studied', 1, 'battle', { source: u });
      if (a.has('Monster Warden')) afflict(e, t, 'guarded', 2, 'battle', { source: u });
    }
  }
  if (!a.has('Additional Recollection')) return;
  const next = e.order.filter(u => u.hostile && u.hp > 0 && u !== t && !e.knows(u) && canRecall(e, a, u) && e.board.lineOfEffect(a.at, u.at)).sort((x, y) => x.at.feet(a.at) - y.at.feet(a.at))[0];
  if (!next) return;
  e.history.push(`${a.name} · Additional Recollection → ${next.name}`);
  recall(e, a, next);
}

const BEASTS = new Set(['Gargoyle', 'Minotaur Hunter', 'Witchwarg']), DRAGONS = new Set(['Wyvern', 'Young Cinder Dragon']);
/** The creatures each kind of Favored Prey covers. */
const FAVORED: Record<string, (species: string) => boolean> = { Animals: isAnimal, Beasts: s => BEASTS.has(s), Dragons: s => DRAGONS.has(s) };

/** Fill the focus pool, warn the party and mark a favored prey, as initiative is rolled. */
function setup(e: Encounter): void {
  const a = findRanger(e);
  if (!a) return;
  e.ranger.maxFocus = e.ranger.focus = Math.min(MAX_FOCUS, wardenSpells(a).length);
  if (a.has("Scout's Warning")) {
    e.history.push(`${a.name} · Scout's Warning`);
    // Circumstance bonuses to initiative do not add up.
    for (const u of e.order) if (!u.hostile && u !== a && !u.has('Incredible Initiative') && !(u.name === 'Fighter' && e.level >= 7)) u.initiative++;
    e.order.sort((x, y) => y.initiative - x.initiative || Number(y.hostile) - Number(x.hostile));
  }
  const favored = Object.keys(FAVORED).filter(kind => a.has(`Favored Prey (${kind})`));
  const t = e.order.filter(u => u.hostile && favored.some(kind => FAVORED[kind](u.monster!.speciesName))).sort((x, y) => x.at.feet(a.at) - y.at.feet(a.at))[0];
  if (t) hunt(e, a, t, 'Favored Prey');
}

// --- Actions ------------------------------------------------------------------------------------

const foesOf = (e: Encounter): Combatant[] => e.order.filter(u => u.hostile && u.hp > 0);
const spots = (list: (Combatant | undefined)[]): Square[] => list.flatMap(u => u?.at ?? []);

/** Foes between a shooter and the prey that give it lesser cover. */
const screens = (e: Encounter, a: Combatant, prey: Combatant): Combatant[] =>
  foesOf(e).filter(u => u !== prey && canStrike(e, a, u, 6) && e.board.crossesCreature(a.at, prey.at, new Set([u.at])));

/** Where a Step brings a foe within reach. */
const stepTo = (e: Encounter, a: Combatant, t: Combatant): Square | undefined => (a.rangeIncrement > 0 ? undefined : stepSquares(e, a).find(c => c.inReach(t.at, a.reach)));

/** Whether Hunter's Luck would have a check to improve. */
const curious = (e: Encounter, a: Combatant): boolean =>
  recallTargets(e, a).length > 0 || (a.has('Monster Hunter') && foesOf(e).some(u => !u.from('hunted', a) && canRecall(e, a, u) && !e.ranger.studied.has(u.id)));

function* options(e: Encounter, a: Combatant): Generator<Option> {
  if (a.name !== 'Ranger') return;
  const r = e.ranger, foes = foesOf(e), prey = foes.find(u => u.from('hunted', a)), other = second(e, a);
  const bow = a.rangeIncrement > 0, fresh = !e.flourished, has = (name: string) => a.has(name);
  const reached = (u: Combatant, reach: number) => !bow && a.at.inReach(u.at, reach);
  const pair = other ? Math.min(a.reach, other.reach) : 0;
  const shot = spots([prey && bow && canStrike(e, a, prey, 6) ? prey : undefined]);
  yield { name: 'Hunt Prey', cost: 1, targets: spots(foes.filter(u => u !== prey && e.board.lineOfEffect(a.at, u.at))) };
  const limb = grown(a);
  if (limb) yield { name: `${limb.name} Strike`, cost: 1, targets: spots(foes.filter(u => a.at.inReach(u.at, limb.reach))) };
  if (r.haft) yield { name: 'Haft Strike', cost: 1, targets: spots(foes.filter(u => reached(u, other!.reach))) };
  if (has('Twin Takedown') && fresh) yield { name: 'Twin Takedown', cost: 1, targets: spots([prey && other && reached(prey, pair) ? prey : undefined]) };
  if (has('Hunted Shot') && fresh) yield { name: 'Hunted Shot', cost: 1, targets: shot };
  if (has("Hunter's Aim")) yield { name: "Hunter's Aim", cost: 2, targets: shot };
  if (has('Deadly Aim') && fresh) yield { name: 'Deadly Aim', cost: 1, targets: shot };
  if (has('Penetrating Shot')) yield { name: 'Penetrating Shot', cost: 2, targets: shot.length > 0 ? spots(screens(e, a, prey!)) : [] };
  if (has('Skirmish Strike') && fresh) yield { name: 'Skirmish Strike', cost: 1, targets: spots(foes.filter(u => canStrike(e, a, u, 6) || stepTo(e, a, u))) };
  if (has('Haft Striker Stance') && !r.haft) yield { name: 'Haft Striker Stance', cost: 1, targets: hafted(a) ? [a.at] : [] };
  if (has('Haft Beatdown') && r.haft && (r.beaten === 0 || e.round - r.beaten >= 10)) yield { name: 'Haft Beatdown', cost: 3, targets: spots(foes.filter(u => reached(u, pair))) };
  if (has('Twin Parry') && !parries(a)) yield { name: 'Twin Parry', cost: 1, targets: other && !bow ? [a.at] : [] };
  if (has("Warden's Boon")) yield { name: "Warden's Boon", cost: 1, targets: prey ? spots(e.order.filter(u => !u.hostile && u !== a && u.hp > 0 && u.level('hunting') === 0)) : [] };
  if (has('Dazzling Display')) yield { name: 'Dazzling Display', cost: 1, targets: foes.some(u => canDazzle(e, a, u)) ? [a.at] : [] };
  if (has("Advanced Warden (Hunter's Luck)") && r.focus > 0 && !r.lucky && e.actions > 0) yield { name: "Hunter's Luck", cost: 0, targets: curious(e, a) ? [a.at] : [] };
}

const parries = (a: Combatant): boolean => a.effects.some(x => x.name === 'Twin Parry');
const TARGETED = new Set(['Hunt Prey', 'Claws Strike', 'Jaws Strike', 'Haft Strike', 'Twin Takedown', 'Hunted Shot', "Hunter's Aim", 'Deadly Aim', 'Penetrating Shot', 'Skirmish Strike', 'Haft Beatdown', "Warden's Boon"]);
const FLOURISHES = new Set(['Twin Takedown', 'Hunted Shot', 'Deadly Aim', 'Skirmish Strike']);

/** Resolve a Ranger action. Returns false for anything else. */
function act(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, r = e.ranger;
  if (a.name !== 'Ranger') return false;
  if (!TARGETED.has(name)) return prepare(e, a, name);
  if (name === 'Hunt Prey') { hunt(e, a, targetAt(e, at)); return true; }
  const t = targetAt(e, at);
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  if (name === "Warden's Boon") { afflict(e, t, 'hunting', 1, 'theirs', { source: a, name }); return true; }
  if (FLOURISHES.has(name)) e.flourished = true;
  if (name === 'Skirmish Strike') { skirmish(e, a, t); return true; }
  // Shooting beside an enemy can provoke.
  if (a.rangeIncrement > 0 && !/^(Claws|Jaws) Strike$/.test(name) && provoke(e, a, false)) return true;
  const hit = (extra: StrikeOptions = {}, foe = t) => strike(e, foe, 'Strike', extra);
  switch (name) {
    case 'Claws Strike': case 'Jaws Strike': hit({ profile: grown(a) }); break;
    case 'Haft Strike': hit({ profile: second(e, a) }); break;
    case 'Twin Takedown': twice(e, t, second(e, a)); break;
    case 'Hunted Shot': twice(e, t, null); break;
    case "Hunter's Aim":
      r.aiming = true;
      try { hit({ keen: true, pastCover: true }); } finally { r.aiming = false; }
      break;
    case 'Deadly Aim': hit({ bonus: -2, extraDamage: 4 }); break;
    case 'Penetrating Shot': {
      const prior = e.attacks, { swung } = r, prey = foesOf(e).find(u => u.from('hunted', a)), die = e.roll(20), damageRoll = { amount: null };
      hit({ die, damageRoll, counts: 0 });
      // Both are hit by the same arrow, so what helps the first hit helps the other.
      r.swung = swung;
      if (prey) hit({ die, damageRoll, counts: 0, pastCover: true }, prey);
      e.attacks = prior + 2;
      break;
    }
    case 'Haft Beatdown':
      r.beaten = e.round;
      for (let pass = 0; pass < 2; pass++) {
        const prior = e.attacks;
        for (const profile of [null, second(e, a)]) if (t.hp > 0) hit({ profile, counts: 0 });
        e.attacks = prior + 2;
      }
      break;
  }
  return true;
}

/** Actions without a target. */
function prepare(e: Encounter, a: Combatant, name: string): boolean {
  const r = e.ranger;
  if (!['Haft Striker Stance', 'Twin Parry', 'Dazzling Display', "Hunter's Luck"].includes(name)) return false;
  e.history.push(`${a.name} · ${name}`);
  if (name === 'Haft Striker Stance') r.haft = true;
  if (name === 'Twin Parry') afflict(e, a, 'acCircumstance', a.weapon?.parry || a.offhand?.parry ? 2 : 1, 'start', { name });
  if (name === 'Dazzling Display') dazzle(e, a);
  if (name === "Hunter's Luck") { r.focus--; r.lucky = true; }
  return true;
}

/** Two Strikes at the prey, one after the other. If both hit, resistance and weakness apply once. */
function twice(e: Encounter, t: Combatant, other: EnemyAttack | null): void {
  const hits: StrikeResult[] = [strike(e, t, 'Strike', { hold: true })];
  if (t.hp > 0) hits.push(strike(e, t, 'Strike', { profile: other, hold: true }));
  const landed = hits.filter(h => h.degree >= Success), total = landed.reduce((sum, h) => sum + h.dealt, 0);
  if (total > 0 && t.hp > 0) damage(e, t, total, true, landed.some(h => h.degree === CriticalSuccess));
  if (e.recent) e.recent.felled = t.hp <= 0;
}

/** Strike and then Step, or Step first when the foe is out of reach. */
function skirmish(e: Encounter, a: Combatant, t: Combatant): void {
  const near = canStrike(e, a, t, 6), to = near ? undefined : stepTo(e, a, t);
  if (to) { a.at = to; e.history.push(`${a.name} · Step 5 ft`); }
  if (a.rangeIncrement > 0 && provoke(e, a, false)) return;
  strike(e, t, 'Strike');
  if (near) e.freeStep = true;
}

// --- Reactions ----------------------------------------------------------------------------------

/** Disrupt Prey: Strike the prey as it moves or handles something. A critical hit stops it. */
function disrupt(e: Encounter, foe: Combatant, cause: string): boolean {
  const a = findRanger(e);
  if (!a || a.hp <= 0 || !a.reaction || cause === 'ranged' || !a.has('Disrupt Prey') || !isPrey(a, foe)) return false;
  const profile = atHand(a, foe);
  if (profile === undefined) return false;
  if (!reacts(e, a, 'Disrupt Prey', `${foe.name} ${cause === 'move' ? 'is about to move' : cause === 'handle' ? 'is about to handle its weapon' : 'is casting'} within reach. A critical hit stops it.`)) return false;
  a.reaction = false;
  e.history.push(`${a.name} · Disrupt Prey → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: a, profile });
  if (foe.hp <= 0) { e.actions = 0; return true; }
  if (degree < CriticalSuccess) return false;
  e.history.push(`${foe.name} · Action disrupted`);
  return true;
}

/** What a foe's attack on the Ranger brings on: poison from Warning Stripes, and Twin Riposte. */
function answer(e: Encounter, foe: Combatant, a: Combatant, blow: Blow, degree: Degree): void {
  if (a.level('toxic') > 0 && degree >= Success && blow.profile && natural(blow.profile)) {
    e.history.push(`${foe.name} · Warning Stripes`);
    damage(e, foe, adjust(e, foe, 'Poison', e.roll(8, a.level('toxic'))), false, false);
  }
  if (degree === CriticalFailure && foe.hp > 0 && a.hp > 0 && a.reaction && a.has('Twin Riposte') && parries(a) && a.at.inReach(foe.at, a.reach) &&
    reacts(e, a, 'Twin Riposte', `${foe.name} critically missed you. Strike it.`)) {
    a.reaction = false;
    e.history.push(`${a.name} · Twin Riposte → ${foe.name}`);
    strike(e, foe, 'Strike', { by: a });
  }
  if (foe.hp <= 0 && foe === e.active) e.actions = 0;
}

const OUTWITTED = new Set<string>(['Deception', 'Intimidation', 'Stealth', 'Recall Knowledge']);

export const ranger: ClassRules = {
  setup, options, act,
  spells(e, unit) {
    if (unit.name !== 'Ranger') return [];
    const known = wardenSpells(unit);
    return RANGER_SPELLS.filter(s => known.some(name => s.name === name || s.name.startsWith(`${name}: `)) && (s.name !== 'Animal Feature: Wings' || e.rank >= 4)).map(spec => ({ spec, rank: e.rank, focus: true }));
  },
  focus: (e, unit) => (unit.name === 'Ranger' ? e.ranger : null),
  turnStart(e, unit) {
    const prey = unit.name === 'Ranger' && unit.has('Nature Prowler') ? foesOf(e).find(u => u.from('hunted', unit) && hiddenFrom(u, unit)) : undefined;
    if (!prey) return;
    afflict(e, prey, 'offGuardTo', 1, 'turn', { source: unit, name: 'Nature Prowler' });
    e.history.push(`${prey.name} · Off-guard to ${unit.name}`);
  },
  beforeEnemy: disrupt,
  // Favored Terrain covers the map's own water and thorns, but nothing that magic made.
  surefooted: (e, unit) => unit.name === 'Ranger' && unit.has('Favored Terrain') && (at => e.board.rough.has(at) && !e.board.mire.has(at)),
  steady: (_e, a, t) => isPrey(a, t),
  sees: (_e, a, t) => t.level('revealed') > 0 && isPrey(a, t),
  attackPenalty: (e, a, t, agile, attacks) => (edges(e, a, t, 'Flurry') ? -Math.min(2, attacks) * (agile ? 2 : 3) : null),
  attackBonus(e, a, t) {
    const read = t.from('studied', a) ? 1 : 0;
    if (read > 0) cure(t, 'studied', a);
    return a.name === 'Ranger' && e.ranger.aiming ? 2 : read;
  },
  defend(e, a, t) {
    if (!a.hostile) return 0;
    const guard = a.from('guarded', t) ? a.level('guarded') : 0;
    if (guard > 0) cure(a, 'guarded', t);
    return Math.max(guard, edges(e, t, a, 'Outwit') ? 1 : 0);
  },
  skillBonus: (e, a, t, use) => (OUTWITTED.has(use) && edges(e, a, t, 'Outwit') ? 2 : 0),
  lucky(e, a) {
    if (a.name !== 'Ranger' || !e.ranger.lucky) return false;
    e.ranger.lucky = false;
    return true;
  },
  recalled: learn,
  // Nature's Edge.
  opening: (e, a, t) => a.name === 'Ranger' && e.level >= 9 && t.hostile && (e.board.rough.has(t.at) || e.board.mire.has(t.at)),
  damage(e, a, t, blow) {
    if (!blow.weapon || a.hostile) return 0;
    let extra = 0;
    if (edges(e, a, t, 'Precision') && e.ranger.pierced.get(a.id) !== e.round) {
      e.ranger.pierced.set(a.id, e.round);
      extra += e.roll(8, e.level >= 11 ? 2 : 1);
    }
    // Gravity Weapon is a status bonus, so only what exceeds another one counts.
    if (a.name === 'Ranger' && a.level('gravity') > 0 && e.ranger.swung !== e.round && !isFeature(blow)) extra += Math.max(0, 2 * (blow.profile?.dice ?? a.dice) - a.level('damageStatus'));
    return extra;
  },
  specializes: (e, a, t) => a.name === 'Ranger' && e.level >= 5 && isPrey(a, t),
  attacked(e, a, t, blow, degree) {
    if (a.name === 'Ranger' && blow.weapon) {
      if (!isFeature(blow)) e.ranger.swung = e.round;
      else if (degree === CriticalSuccess && a.has('Animal Strength')) ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: 0 });
    }
    if (a.hostile && t.name === 'Ranger' && !blow.ranged) answer(e, a, t, blow, degree);
  },
  harmed(e, target) {
    const foe = target.name === 'Ranger' ? culprit(e, target) : null;
    if (foe && foe === e.active && foe.frightened > 0 && foe.level('mimicry') > 0) afflict(e, foe, 'dread', foe.frightened, 'turn', { source: target, name: 'Threatening Mimicry' });
  },
};
