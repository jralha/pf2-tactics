import { Degree, signed } from './checks';
import { adjust, damage, provoke, strike, targetAt } from './combat';
import type { BattleForm, Combatant } from './combatant';
import { isAnimal } from './defenses';
import { afflict, ignite, layZone, mend } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { GRIMOIRE } from './grimoire';
import { demoralize, travel } from './maneuvers';
import { settleSave } from './saves';
import { type Cast, spell, type SpellSpec } from './spec';
import { type FreeSpell, performSpell, pushAway } from './spells';
import type { EnemyAttack, Option } from './types';
import { onStones } from './kineticist';
import { reacts } from './reactions';

const MAX_FOCUS = 3;
/** The Druid's focus pool, shape and once-a-day abilities. */
export class DruidState {
  focus = 0;
  maxFocus = 0;
  /** Turns left in a battle form. */
  formTurns = 0;
  /** Claws or jaws from Untamed Shift. */
  shift: 'Claws' | 'Jaws' | null = null;
  shiftTurns = 0;
  /** Pieces of fruit left from Cornucopia. */
  fruit = 0;
  familiarUsed = false;
  floralUsed = false;
  plantUsed = false;
  retortRound = 0;
}

const findDruid = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Druid');
/** Member of an order, through the subclass or Order Explorer. */
const inOrder = (a: Combatant, order: string): boolean => a.subclass === order || a.has(`Order Explorer (${order})`);
const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;

// --- Order spells -------------------------------------------------------------------------------

const focus = { focus: true, area: 'Single', areaFeet: 0 } as const;


const TEMPEST_SURGE = spell({ ...focus, name: 'Tempest Surge', kind: 'Electricity', traits: ['air'], baseRank: 1, rangeFeet: 30, defense: 'Reflex', dice: 1, sides: 12, heightenDice: 1,
  text: '1d12 electricity per rank to one foe. Basic Reflex save; a failure also makes it clumsy 2 for a round.',
  rider: ({ e, caster }, t, save) => { if (save <= Failure) afflict(e, t, 'clumsy', 2, 'start', { source: caster, name: 'Tempest Surge' }); } });

/** Order spells, cast with Focus Points at the Druid's highest rank. */
export const ORDER_SPELLS: SpellSpec[] = [
  TEMPEST_SURGE,
  spell({ ...focus, name: 'Cornucopia', traits: ['plant'], baseRank: 1, rangeFeet: 0, defense: 'None', dice: 0, sides: 0, aim: 'self', fits: e => e.druid.fruit === 0,
    text: 'Grow one piece of fruit per rank. The Druid, or a hero beside them, can spend an action to eat what they need. Each piece restores 1d6+4 HP.',
    effect: ({ e, rank }) => { e.druid.fruit = rank; e.history.push(`Cornucopia · ${rank} fruit`); } }),
  spell({ ...focus, name: 'Wildfire', kind: 'Fire', step: 2, baseRank: 1, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'None', dice: 0, sides: 0,
    text: 'A 10-foot burst of burning ground. Creatures that end their turn there must succeed at a Reflex save or take 1 persistent fire damage, plus 1 every two ranks. Sustain the spell to widen it by 5 feet. The damage for walking through it is left out.',
    effect: ({ e, caster, at, up }) => layZone(e, { name: 'Wildfire', squares: ground(e, at, 10), owner: caster.id, turns: 10, rank: 1 + up, dc: caster.spellDc, center: at, radius: 10,
      hazard: (battle, unit, zone) => {
        battle.history.push(`Wildfire · ${unit.name}`);
        if (settleSave(battle, unit, 'reflex', battle.check(battle.roll(20), unit.save('reflex'), zone.dc, unit, 'reflex', true)) >= Success || unit.fireDice > 0) return;
        ignite(battle, unit, { kind: 'Fire', dice: zone.rank, sides: 1, flat: 0 });
      } }),
    sustain: ({ e, caster }) => {
      const zone = e.zones.find(z => z.name === 'Wildfire' && z.owner === caster.id);
      if (!zone?.center) return;
      zone.radius += 5;
      zone.squares = ground(e, zone.center, zone.radius);
    } }),
  spell({ ...focus, name: 'Crushing Ground', kind: 'Physical', baseRank: 1, rangeFeet: 60, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 2,
    text: '2d6 bludgeoning per rank. Reflex save. A failure also leaves the foe off-guard and 10 feet slower for a round. A critical failure immobilizes it instead. The extra damage for staying trapped is left out.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      const more = { source: caster, name: 'Crushing Ground' };
      afflict(e, t, 'offGuard', 1, 'start', more);
      if (save === CriticalFailure) afflict(e, t, 'immobilized', 1, 'start', { ...more, dc: caster.spellDc });
      else afflict(e, t, 'speedPenalty', 10, 'theirs', more);
    } }),
  spell({ ...focus, name: 'Combustion', kind: 'Fire', baseRank: 3, rangeFeet: 120, defense: 'Fortitude', dice: 4, sides: 8, heightenDice: 1,
    text: '4d8 fire and 2d6 persistent fire, plus 1d8 and 1d6 per rank above 3rd. Fortitude save; a success halves the damage and stops the burning.',
    rider: ({ e, up }, t, save) => { if (save <= Failure) ignite(e, t, { kind: 'Fire', dice: (2 + up) * (save === CriticalFailure ? 2 : 1), sides: 6, flat: 0 }); } }),
  spell({ ...focus, name: 'Stone Lance', kind: 'Physical', baseRank: 3, rangeFeet: 120, defense: 'SpellAttack', dice: 6, sides: 6, heightenDice: 2,
    text: 'Spell attack for 6d6 piercing, plus 2d6 per rank above 3rd. The lance slows the foe by 10 feet until it Escapes, and pins it in place on a critical hit.',
    rider: ({ e, caster }, t, degree) => {
      if (degree < Success) return;
      const more = { source: caster, name: 'Stone Lance', dc: caster.spellDc };
      afflict(e, t, 'speedPenalty', 10, 'minute', more);
      if (degree === CriticalSuccess) afflict(e, t, 'immobilized', 1, 'minute', more);
    } }),
  spell({ ...focus, name: 'Powerful Inhalation', kind: 'Physical', traits: ['air'], baseRank: 3, rangeFeet: 0, area: 'Emanation', areaFeet: 10, defense: 'Fortitude', dice: 5, sides: 6, heightenDice: 2,
    text: '5d6 bludgeoning to every other creature within 10 feet, plus 2d6 per rank above 3rd. Basic Fortitude save.' }),
  spell({ ...focus, name: 'Pulverizing Cascade', kind: 'Physical', traits: ['water'], baseRank: 3, rangeFeet: 120, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 5, sides: 6, heightenDice: 2,
    text: '5d6 bludgeoning in a 10-foot burst, plus 2d6 per rank above 3rd. Basic Reflex save.' }),
  spell({ ...focus, name: 'Stormwind Flight', traits: ['air'], baseRank: 4, rangeFeet: 0, defense: 'None', dice: 0, sides: 0, aim: 'self', fits: (_e, a) => a.level('flying') === 0,
    text: 'You fly for a minute, so difficult terrain no longer slows you.', effect: ({ e, caster }) => afflict(e, caster, 'flying', 1, 'minute', { name: 'Stormwind Flight' }) }),
];

const ground = (e: Encounter, at: Square, feet: number): Square[] => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));

const INITIAL: Record<string, string> = { Storm: 'Tempest Surge', Untamed: 'Untamed Shift', Leaf: 'Cornucopia', Flame: 'Wildfire', Stone: 'Crushing Ground', Wave: 'Rising Surf' };
const ADVANCED: Record<string, string> = { Flame: 'Combustion', Stone: 'Stone Lance', Storm: 'Powerful Inhalation', Wave: 'Pulverizing Cascade' };
export const DRUID_ORDERS = Object.keys(INITIAL);

/** The order spells a Druid knows, including the ones that are actions of their own. */
export function orderSpells(a: Combatant): string[] {
  const known = DRUID_ORDERS.filter(o => a.subclass === o || a.has(`Order Magic (${o})`)).map(o => INITIAL[o]);
  if (inOrder(a, 'Untamed')) known.push('Untamed Form');
  const element = [a.subclass, ...DRUID_ORDERS].find(o => o in ADVANCED && inOrder(a, o));
  if (a.has('Advanced Elemental Spell') && element) known.push(ADVANCED[element]);
  if (a.has('Wind Caller')) known.push('Stormwind Flight');
  return known;
}

/** Order spells and innate spells that work like any other spell. */
export function druidSpells(e: Encounter, a: Combatant): FreeSpell[] {
  const known = orderSpells(a);
  const list: FreeSpell[] = ORDER_SPELLS.filter(s => known.includes(s.name)).map(spec => ({ spec, rank: e.rank, focus: true }));
  const oak = GRIMOIRE.find(s => s.name === 'Oaken Resilience')!;
  if (a.has('Grown of Oak')) list.push({ spec: { ...oak, aim: 'self', rangeFeet: 0, cantrip: true }, rank: Math.max(1, e.rank - 1), focus: false });
  return list;
}

// --- Battle forms -------------------------------------------------------------------------------

type Attack = [name: string, dice: number, sides: number, type: 'bludgeoning' | 'piercing' | 'slashing', more?: { agile?: boolean; reach?: number; effect?: string }];
interface Shape { speed: number; flying?: boolean; strikes: Attack[] }
/** What a rank of a form spell gives: AC above level, temporary HP, attack modifier, damage bonus and reach. */
type Step = [ac: number, tempHp: number, attack: number, damage: number, reach: number, double?: boolean];
interface Family { feat: string; steps: Record<number, Step>; shapes: Record<string, Shape> }

const FAMILIES: Family[] = [
  { feat: '', steps: { 2: [16, 5, 9, 1, 5], 3: [17, 10, 14, 5, 5], 4: [18, 15, 16, 9, 10], 5: [18, 20, 18, 7, 15, true] }, shapes: {
    Bear: { speed: 30, strikes: [['Jaws', 2, 8, 'piercing'], ['Claw', 1, 8, 'slashing', { agile: true }]] },
    Wolf: { speed: 40, strikes: [['Jaws', 2, 8, 'piercing']] },
    Cat: { speed: 40, strikes: [['Claw', 1, 10, 'slashing', { agile: true }], ['Jaws', 2, 6, 'piercing']] },
    Bull: { speed: 30, strikes: [['Horn', 2, 8, 'piercing']] },
    Ape: { speed: 25, strikes: [['Fist', 2, 6, 'bludgeoning']] },
    Snake: { speed: 20, strikes: [['Fangs', 2, 4, 'piercing', { effect: 'plus 1d6 poison' }]] },
  } },
  { feat: 'Insect Shape', steps: { 3: [18, 10, 13, 2, 5], 4: [18, 15, 16, 6, 10], 5: [18, 20, 18, 2, 15, true] }, shapes: {
    Beetle: { speed: 25, strikes: [['Mandible', 2, 10, 'bludgeoning']] },
    Mantis: { speed: 40, strikes: [['Foreleg', 2, 8, 'bludgeoning']] },
    Scorpion: { speed: 40, strikes: [['Stinger', 1, 8, 'piercing', { effect: 'plus 1d4 persistent poison' }], ['Pincer', 1, 6, 'bludgeoning', { agile: true }]] },
  } },
  { feat: 'Ferocious Shape', steps: { 4: [18, 15, 16, 9, 5], 5: [18, 20, 18, 6, 10, true] }, shapes: {
    Triceratops: { speed: 30, strikes: [['Horn', 2, 8, 'piercing']] },
    Tyrannosaurus: { speed: 30, strikes: [['Jaws', 1, 12, 'piercing', { reach: 5 }], ['Tail', 1, 10, 'bludgeoning', { reach: 5 }]] },
    Deinonychus: { speed: 40, strikes: [['Talon', 2, 4, 'piercing', { agile: true, effect: 'plus 1 persistent bleed' }], ['Jaws', 1, 10, 'piercing']] },
    Stegosaurus: { speed: 30, strikes: [['Tail', 2, 8, 'piercing', { reach: 5 }]] },
  } },
  { feat: 'Soaring Shape', steps: { 4: [18, 5, 16, 5, 5], 5: [18, 10, 18, 8, 10] }, shapes: {
    Bat: { speed: 30, flying: true, strikes: [['Fangs', 2, 8, 'piercing'], ['Wing', 1, 6, 'bludgeoning', { agile: true }]] },
    Eagle: { speed: 50, flying: true, strikes: [['Beak', 2, 8, 'piercing'], ['Talon', 1, 10, 'slashing', { agile: true }]] },
  } },
  { feat: 'Elemental Shape', steps: { 5: [19, 10, 18, 9, 5] }, shapes: {
    'Earth Elemental': { speed: 20, strikes: [['Fist', 2, 10, 'bludgeoning']] },
    'Fire Elemental': { speed: 50, strikes: [['Tendril', 1, 8, 'bludgeoning', { effect: 'plus 1d4 persistent fire' }]] },
    'Water Elemental': { speed: 20, strikes: [['Wave', 1, 12, 'bludgeoning']] },
    'Air Elemental': { speed: 80, flying: true, strikes: [['Gust', 1, 4, 'bludgeoning', { agile: true }]] },
  } },
  { feat: 'Plant Shape', steps: { 5: [19, 12, 17, 11, 10] }, shapes: {
    Arboreal: { speed: 30, strikes: [['Branch', 2, 10, 'bludgeoning', { reach: 5 }]] },
    Flytrap: { speed: 15, strikes: [['Leaf', 2, 8, 'piercing']] },
  } },
];

/** The battle form a shape gives at this rank. An Animist or a Bard uses their own attack modifier when it is better, without the Druid's bonus. */
function formOf(e: Encounter, a: Combatant, name: string, own: boolean, rank = e.rank): BattleForm & { tempHp: number } {
  const family = FAMILIES.find(f => name in f.shapes)!, shape = family.shapes[name];
  const [ac, tempHp, attack, bonus, reach, double] = family.steps[Math.min(rank, 5)];
  // The Druid's own attack modifier earns a +2 status bonus from Untamed Form.
  const better = own ? a.attack + 2 > attack : (a.name === 'Animist' || a.name === 'Bard') && a.mainAttack > attack;
  const strikes = shape.strikes.map(([strikeName, dice, sides, damageType, more = {}]): EnemyAttack => ({
    name: strikeName, attackBonus: better ? (own ? a.attack : a.mainAttack) : attack, dice: double ? dice * 2 : dice, sides, bonus, damageType, reach: reach + (more.reach ?? 0), rangeIncrement: 0, isAgile: more.agile ?? false, actionCost: 1, effect: more.effect ?? null,
  }));
  return { name, ac: ac + e.level, speed: shape.speed, flying: shape.flying ?? false, strikes, status: better && own ? 2 : 0, tempHp };
}

/** What a battle form offers, for players to read. */
export function describeForm(e: Encounter, a: Combatant, name: string, rank = e.rank): string {
  const { ac, speed, flying, strikes, tempHp } = formOf(e, a, name, a.name === 'Druid', rank);
  const attacks = strikes.map(s => `${s.name} ${signed(s.attackBonus)} for ${s.dice}d${s.sides}${signed(s.bonus)}${s.effect ? ` ${s.effect}` : ''}`);
  return `AC ${ac}, ${tempHp} temporary HP, ${flying ? 'fly ' : ''}Speed ${speed}. ${attacks.join('; ')}. You cannot cast spells in this shape.`;
}

function shapesFor(e: Encounter, a: Combatant): string[] {
  return FAMILIES.filter(f => (f.feat === '' || a.has(f.feat)) && e.rank in f.steps).flatMap(f => Object.keys(f.shapes));
}

export function transform(e: Encounter, a: Combatant, name: string, own: boolean, rank = e.rank): void {
  const { tempHp, ...form } = formOf(e, a, name, own, rank);
  a.form = form;
  a.shield = 0;
  a.tempHp = Math.max(a.tempHp, tempHp);
  if (a.name === 'Druid') { e.druid.formTurns = 10; e.druid.shift = null; }
  if (own && a.has('Elemental Shape')) afflict(e, a, 'resistFire', 5, 'battle', { name: 'Untamed Form' });
  if (own && a.has('Plant Shape')) afflict(e, a, 'resistPoison', 5, 'battle', { name: 'Untamed Form' });
  if (e.shape === 'Healing Transformation') mend(e, a, e.roll(6, e.rank));
  e.history.push(`${a.name} · Becomes ${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`);
}

export function revert(e: Encounter, a: Combatant): void {
  if (!a.form) return;
  a.form = null;
  a.tempHp = 0;
  a.effects = a.effects.filter(x => x.name !== 'Untamed Form');
  e.history.push(`${a.name} · Returns to their own shape`);
}

/** The Strike from Untamed Shift. */
function shifted(e: Encounter, a: Combatant): EnemyAttack {
  const claws = e.druid.shift === 'Claws';
  return { name: claws ? 'Claws' : 'Jaws', attackBonus: a.attack, dice: a.dice, sides: claws ? 6 : 8, bonus: a.bonus, damageType: claws ? 'slashing' : 'piercing', reach: 5 + a.level('longReach'), rangeIncrement: 0, isAgile: claws, actionCost: 1, effect: null };
}

// --- Turns --------------------------------------------------------------------------------------

/** Fill the focus pool and apply lasting resistances. */
export function druidSetup(e: Encounter): void {
  const a = findDruid(e);
  if (!a) return;
  e.druid.maxFocus = e.druid.focus = Math.min(MAX_FOCUS, orderSpells(a).length);
  const half = Math.trunc(e.level / 2);
  const lasting = (kind: 'resistPoison' | 'resistFire', name: string) => {
    if (a.has(name)) a.effects.push({ kind, value: half, name, source: a.id, owner: a.id, at: 'start', turns: Infinity, dc: 0 });
  };
  lasting('resistPoison', 'Poison Resistance');
  lasting('resistFire', 'Fire Resistance');
}

export function druidTurnStart(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Druid') return;
  const d = e.druid;
  if (unit.form && --d.formTurns <= 0) revert(e, unit);
  if (d.shift && --d.shiftTurns <= 0) d.shift = null;
}

const ICY = new Set(['Howling Blizzard', 'Ice Storm', 'Snowdrift', 'Winter’s Clutch']);

/** Whether a creature ignores difficult terrain, everywhere or only in some squares. */
export function ignoresRough(unit: Combatant, e: Encounter): boolean | ((at: Square) => boolean) {
  if (unit.flies || unit.has('Light Step')) return true;
  // Ice Stride: a frost giant walks over ice and snow freely.
  if (unit.ability('Ice Stride')) {
    const others = new Set(e.zones.filter(z => z.rough > 0 && !ICY.has(z.name)).flatMap(z => z.squares));
    return at => !e.board.rough.has(at) && !others.has(at);
  }
  if (unit.cascade && unit.has('Convergent Tides')) return at => e.board.water.has(at);
  if (unit.name !== 'Druid') return onStones(e);
  const shore = inOrder(unit, 'Wave'), forest = unit.has('Forest Passage');
  if (!shore && !forest) return false;
  const vines = e.zones.filter(z => z.name === 'Entangling Flora').flatMap(z => z.squares);
  return at => (e.board.water.has(at) ? shore : forest && (e.board.rough.has(at) || vines.includes(at)));
}

/** Eating fruit from Cornucopia, offered to the Druid and heroes beside them. */
export function* fruitOptions(e: Encounter): Generator<Option> {
  const a = e.active, d = findDruid(e);
  if (e.druid.fruit > 0 && d && d.hp > 0 && a.hp < a.maxHp && a.at.feet(d.at) <= 5) yield { name: 'Eat Fruit', cost: 1, targets: [a.at] };
}
export function eatFruit(e: Encounter): void {
  const a = e.active;
  e.history.push(`${a.name} · Eat Fruit`);
  let healed = 0;
  while (e.druid.fruit > 0 && a.hp + healed < a.maxHp) { e.druid.fruit--; healed += e.roll(6) + 4; }
  mend(e, a, healed);
}

/** Actions from the Druid's order and feats. */
export function* druidOptions(e: Encounter): Generator<Option> {
  const a = e.active, d = e.druid, last = e.recent;
  const foes = e.order.filter(u => u.hostile && u.hp > 0);
  if (a.name !== 'Druid') return;
  const again = (sharp: boolean) => foes.filter(u => last && u.id === last.id && last.natural !== '' && (last.natural !== 'bludgeoning') === sharp && last.dealt > 0 && a.at.inReach(u.at, natural(e, a)?.reach ?? 0)).map(u => u.at);
  if (a.has('Rip and Tear')) yield { name: 'Rip and Tear', cost: 1, targets: again(true) };
  if (a.has('Brutal Crush')) yield { name: 'Brutal Crush', cost: 1, targets: again(false) };
  if (a.has('Deimatic Display')) yield { name: 'Deimatic Display', cost: 1, targets: foes.some(u => cowed(e, a, u)) ? [a.at] : [] };
  if (a.form) { yield { name: 'Dismiss Form', cost: 1, targets: [a.at] }; return; }
  if (d.shift) { const s = shifted(e, a); yield { name: `${s.name} Strike`, cost: 1, targets: foes.filter(u => a.at.inReach(u.at, s.reach)).map(u => u.at) }; }
  const known = orderSpells(a);
  if (d.focus > 0) {
    if (known.includes('Rising Surf')) yield { name: 'Rising Surf', cost: 1, targets: a.prone || a.level('immobilized') > 0 || a.level('grabbed') > 0 ? [] : surf(e, a) };
    if (known.includes('Untamed Form')) for (const name of shapesFor(e, a)) yield { name: `Untamed Form: ${name}`, cost: 2, targets: [a.at] };
    if (known.includes('Untamed Shift')) {
      if (d.shift !== 'Claws') yield { name: 'Untamed Shift: Claws', cost: 1, targets: [a.at] };
      if (a.has('Insect Shape') && d.shift !== 'Jaws') yield { name: 'Untamed Shift: Jaws', cost: 1, targets: [a.at] };
      if (a.has('Plant Shape') && a.level('longReach') === 0) yield { name: 'Untamed Shift: Vines', cost: 1, targets: [a.at] };
      if (a.has('Soaring Shape') && a.level('flying') === 0) yield { name: 'Untamed Shift: Wings', cost: 2, targets: [a.at] };
    }
  }
  if (a.has('Plant Shape') && !known.includes('Untamed Form') && !d.plantUsed)
    for (const name of ['Arboreal', 'Flytrap']) yield { name: `Plant Form: ${name}`, cost: 2, targets: e.rank >= 5 ? [a.at] : [] };
  if (inOrder(a, 'Leaf') && !d.familiarUsed && d.focus < d.maxFocus) yield { name: 'Familiar Focus', cost: 1, targets: [a.at] };
  if (a.has('Harden Flesh') && a.level('resistPhysical') < 3) yield { name: 'Harden Flesh', cost: 1, targets: [a.at] };
  if (a.has('Floral Restoration') && !d.floralUsed && a.hp < a.maxHp) yield { name: 'Floral Restoration', cost: 1, targets: [a.at] };
}

const cowed = (e: Encounter, a: Combatant, u: Combatant): boolean => !u.demoralizedBy.has(a.id) && u.at.feet(a.at) <= 30 && e.board.lineOfEffect(a.at, u.at);

/** The unarmed Strike a Druid would follow up with. */
const natural = (e: Encounter, a: Combatant): EnemyAttack | null => a.form?.strikes[0] ?? (e.druid.shift ? shifted(e, a) : null);

function surf(e: Encounter, a: Combatant): Square[] {
  const allies = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at)), foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return [...e.board.moves(a.at, 35 + 5 * Math.trunc((e.rank - 1) / 2), false, allies, foes, true).keys()];
}

/** Resolve a Druid action. Returns false for anything else. */
export function druidAct(e: Encounter, name: string, at: Square): boolean {
  const a = e.active, d = e.druid;
  const [kind, choice] = name.split(': ');
  const log = () => e.history.push(`${a.name} · ${name}`);
  switch (kind) {
    case 'Untamed Form':
      log();
      d.focus--;
      if (!provoke(e, a, true)) transform(e, a, choice, true);
      return true;
    case 'Plant Form':
      log();
      d.plantUsed = true;
      if (!provoke(e, a, true)) transform(e, a, choice, false);
      return true;
    case 'Untamed Shift':
      log();
      d.focus--;
      if (provoke(e, a, true)) return true;
      if (choice === 'Vines') afflict(e, a, 'longReach', 5, 'minute', { name: kind });
      else if (choice === 'Wings') afflict(e, a, 'flying', 1, 'minute', { name: kind });
      else { d.shift = choice as 'Claws' | 'Jaws'; d.shiftTurns = 10; }
      return true;
    case 'Dismiss Form': log(); revert(e, a); return true;
    case 'Rising Surf': log(); d.focus--; travel(e, a, at); return true;
    case 'Familiar Focus':
      d.familiarUsed = true;
      d.focus++;
      e.history.push(`${a.name} · Familiar Focus · Focus ${d.focus}/${d.maxFocus}`);
      return true;
    case 'Harden Flesh': log(); afflict(e, a, 'resistPhysical', 3, 'start', { name }); return true;
    case 'Floral Restoration':
      log();
      d.floralUsed = true;
      d.focus = Math.min(d.maxFocus, d.focus + 1);
      mend(e, a, e.roll(8, 4 + Math.trunc((e.level - 7) / 2)));
      return true;
    case 'Deimatic Display': {
      log();
      const die = e.roll(20);
      for (const u of e.order.filter(x => x.hostile && x.hp > 0 && cowed(e, a, x))) demoralize(e, a, u, isAnimal(u.monster?.speciesName ?? '') ? 2 : -2, die);
      return true;
    }
    case 'Rip and Tear': case 'Brutal Crush': {
      const t = targetAt(e, at), sharp = kind === 'Rip and Tear';
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      const profile = a.form?.strikes.find(s => (s.damageType !== 'bludgeoning') === sharp) ?? natural(e, a)!;
      const { degree } = strike(e, t, 'Strike', { profile });
      if (degree < Success || t.hp <= 0) return true;
      if (sharp) ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: 0 });
      else afflict(e, t, 'stupefied', degree === CriticalSuccess ? 3 : 2, 'start', { name });
      return true;
    }
  }
  if (d.shift && !a.form && name === `${shifted(e, a).name} Strike`) {
    const t = targetAt(e, at);
    e.history.push(`${a.name} · ${name} → ${t.name}`);
    strike(e, t, 'Strike', { profile: shifted(e, a) });
    return true;
  }
  return false;
}

/** What Druid spellshapes add to a spell. */
export function druidShapeSpell({ e, caster, spec, targets }: Cast): void {
  if (caster.name !== 'Druid') return;
  const wind = spec.traits.includes('air') || spec.traits.includes('water');
  if (e.shape === 'Current Spell' && wind) afflict(e, caster, 'acCircumstance', 1, 'start', { name: 'Current Spell' });
  const first = targets.find(t => t.hp > 0);
  if (e.shape === 'Snowdrift Spell' && first && (wind || spec.kind === 'Cold' || spec.extraKind === 'Cold') && spec.kind !== 'Fire')
    layZone(e, { name: 'Snowdrift', squares: ground(e, first.at, 5), owner: caster.id, turns: 1, rough: 5 });
}

/** Thunderclap Spell knocks down creatures that badly fail a save against lightning. */
export function druidThunderclap(e: Encounter, caster: Combatant, spec: SpellSpec, victim: Combatant, save: Degree): void {
  if (e.shape !== 'Thunderclap Spell' || caster.name !== 'Druid' || spec.kind !== 'Electricity' || spec.sustain || save !== CriticalFailure || victim.prone) return;
  victim.prone = true;
  e.history.push(`${victim.name} · Prone`);
}

/** Storm Retribution and Fiery Retort against a foe that hits the Druid in melee. */
export function druidOnStruck(e: Encounter, a: Combatant, t: Combatant, melee: boolean, degree: Degree): void {
  if (t.name !== 'Druid' || !melee || !a.hostile || a !== e.active || t.hp <= 0 || !t.reaction || a.hp <= 0 || a.at.feet(t.at) > 5) return;
  const surge = orderSpells(t).includes('Tempest Surge');
  if (degree === CriticalSuccess && t.has('Storm Retribution') && surge && !t.form && e.druid.focus > 0 &&
    reacts(e, t, 'Storm Retribution', `${a.name} critically hit you. Casts Tempest Surge on it for a Focus Point.`)) {
    t.reaction = false;
    e.druid.focus--;
    e.history.push(`${t.name} · Storm Retribution → ${a.name}`);
    performSpell(e, t, { ...TEMPEST_SURGE, rider: (c, victim, save) => {
      TEMPEST_SURGE.rider!(c, victim, save);
      if (save <= Failure) pushAway(e, t.at, victim, save === CriticalFailure ? 2 : 1);
    } }, e.rank, 2, a.at);
  } else if (t.has('Fiery Retort') && (e.druid.retortRound === 0 || e.round - e.druid.retortRound >= 10) &&
    reacts(e, t, 'Fiery Retort', `${a.name} attacked you in melee. Deals ${e.level} fire damage to it.`)) {
    t.reaction = false;
    e.druid.retortRound = e.round;
    e.history.push(`${t.name} · Fiery Retort → ${a.name}`);
    damage(e, a, adjust(e, a, 'Fire', e.level), false, false);
  }
  if (a.hp <= 0) e.actions = 0;
}
