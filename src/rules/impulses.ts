import { treatPoison } from './afflictions';
import { basicSave, Degree } from './checks';
import type { Combatant } from './combatant';
import { sizeOf } from './defenses';
import { afflict, cure, ignite, layZone, mend, type Zone } from './effects';
import type { Encounter } from './encounter';
import type { KineticElement } from './gates';
import type { Square } from './grid';
import { besideFoe, burn, enterStance, freeSquares, grapple, harm, inMetal, inTurn, objectAt, paved, raiseWall, rebuff, resistImpulse, wear } from './kineticist';
import { type Cast, spell, type SpellSpec } from './spec';
import { inCone, inLine, performSpell, pushAway } from './spells';

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;

type Extra = 'overflow' | 'stance' | 'manipulate' | 'attack' | 'healing' | 'move' | 'composite';
type Shape = Partial<SpellSpec> & Pick<SpellSpec, 'name' | 'text'>;

/** One impulse. Its rank is its level, so `step` is the number in its "Level (+2)" line. */
function impulse(level: number, elements: KineticElement[], extras: Extra[], spec: Shape): SpellSpec {
  // Impulses need concentration, not gestures, unless they have the manipulate trait.
  const traits = ['impulse', ...elements.map(x => x.toLowerCase()), ...extras, ...(extras.includes('manipulate') ? [] : ['verbal'])];
  return spell({ baseRank: level, rangeFeet: 0, area: 'Single', areaFeet: 0, defense: 'None', dice: 0, sides: 0, step: 2, traditions: ['primal'], ...spec, traits });
}

const cone = (feet: number) => ({ area: 'Cone', rangeFeet: feet, areaFeet: feet, defense: 'Reflex' }) as const;
const burst = (feet: number, rangeFeet: number) => ({ area: 'Burst', rangeFeet, areaFeet: feet, defense: 'Reflex' }) as const;
const self = { aim: 'self' } as const;
const stance = { aim: 'self', actions: 1, effect: ({ e, caster, spec }: Cast) => enterStance(e, caster, spec.name) } as const;

const ground = (e: Encounter, at: Square, feet: number): Square[] => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));
const living = (e: Encounter): Combatant[] => e.order.filter(u => u.hp > 0);
const note = (e: Encounter, name: string, unit: Combatant) => e.history.push(`${name} · ${unit.name}`);
export function topple(e: Encounter, unit: Combatant): void {
  if (unit.hp <= 0 || unit.prone) return;
  unit.prone = true;
  e.history.push(`${unit.name} · Prone`);
}
const push = (failure: number, critical: number) => ({ e, caster }: Cast, victim: Combatant, save: Degree): void => {
  if (save <= Failure) pushAway(e, caster.at, victim, save === CriticalFailure ? critical : failure);
};
const onCriticalFailure = (then: (c: Cast, victim: Combatant) => void) => (c: Cast, victim: Combatant, save: Degree): void => { if (save === CriticalFailure) then(c, victim); };

/** Healing that a creature can only have once a battle, because the immunity lasts ten minutes. */
const once = (name: string) => (e: Encounter, _a: Combatant, t: Combatant): boolean => t.hp < t.maxHp && t.dying < 4 && !e.immune.has(`${name} ${t.id}`);

/** Every creature between two squares, from the first. */
export const between = (e: Encounter, from: Square, to: Square): Combatant[] =>
  living(e).filter(u => u.at !== from && u.at !== to && e.board.crossesCreature(from, to, new Set([u.at]))).sort((a, b) => a.at.feet(from) - b.at.feet(from) || a.id - b.id);

/** Open squares in a straight line, with nobody in the way unless `over` them. */
const straight = (e: Encounter, a: Combatant, feet: number, over: boolean): Square[] =>
  a.held || a.prone ? [] : freeSquares(e).filter(c => c.feet(a.at) <= feet && e.board.lineOfEffect(a.at, c) && (over || between(e, a.at, c).length === 0));

const lineTo = (e: Encounter, from: Square, to: Square, feet: number): Square[] =>
  from === to ? [] : e.board.cells().filter(c => inLine(from, to, c, feet) && e.board.lineOfEffect(from, c));
/** The last square of a line, where an impulse comes to rest. */
const farEnd = (from: Square, line: Square[]): Square => [...line].sort((p, q) => q.feet(from) - p.feet(from) || p.y - q.y || p.x - q.x)[0];

const DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;

/** Two 15-foot cones that don't overlap: the one aimed, and the best other one. */
function twoWaves(e: Encounter, a: Combatant, spec: SpellSpec, at: Square): Square[] {
  const open = e.board.cells().filter(c => c !== a.at && e.board.lineOfEffect(a.at, c));
  const first = at === a.at ? [] : open.filter(c => inCone(a.at, at, c, spec.areaFeet));
  const worth = (squares: Square[]) => living(e).reduce((sum, u) => sum + (squares.includes(u.at) ? (u.hostile ? 1 : -1) : 0), 0);
  const others = DIRECTIONS.map(([dx, dy]) => open.filter(c => {
    const cx = c.x - a.at.x, cy = c.y - a.at.y, dot = dx * cx + dy * cy;
    return c.feet(a.at) <= spec.areaFeet && dot > 0 && dot >= Math.abs(dx * cy - dy * cx);
  })).filter(squares => !squares.some(c => first.includes(c)) && worth(squares) > 0).sort((p, q) => worth(q) - worth(p));
  return [...first, ...(others[0] ?? [])];
}

/** The foes a flame passes on the best 30-foot path through the chosen one, going around allies. */
function flamePath(e: Encounter, a: Combatant, spec: SpellSpec, at: Square): Combatant[] {
  const foes = e.order.filter(u => u.hostile && u.hp > 0 && u.at.feet(a.at) <= spec.rangeFeet), aimed = foes.find(u => u.at === at);
  if (!aimed) return [];
  const friends = e.order.filter(u => !u.hostile && u !== a).map(u => u.at);
  let best: Combatant[] = [];
  const fly = (from: Square, left: number, odd: boolean, passed: Combatant[]) => {
    if (passed.length > best.length && passed.includes(aimed)) best = passed;
    for (const next of foes) {
      if (passed.includes(next) || next.at.feet(from) > left) continue;
      const blocked = new Set([...friends, ...foes.filter(u => u !== next && !passed.includes(u)).map(u => u.at)]);
      const way = e.board.moves(from, left, odd, new Set(), blocked, true).get(next.at);
      if (way) fly(next.at, left - way.feet, way.odd, [...passed, next]);
    }
  };
  fly(a.at, spec.rangeFeet, false, []);
  return best;
}

/** Everyone in a cone that heals, foes included. */
const inHealingCone = (e: Encounter, a: Combatant, spec: SpellSpec, at: Square): Combatant[] =>
  at === a.at ? [] : e.order.filter(u => (u.hp > 0 || !u.hostile) && u.dying < 4 && !e.immune.has(`${spec.name} ${u.id}`) && inCone(a.at, at, u.at, spec.areaFeet) && e.board.lineOfEffect(a.at, u.at));

/** A 10-foot-wide line: a central line and the squares along one side of it. */
function wideLine(e: Encounter, a: Combatant, spec: SpellSpec, at: Square): Square[] {
  if (at === a.at) return [];
  const dx = at.x - a.at.x, dy = at.y - a.at.y, [sx, sy] = Math.abs(dx) >= Math.abs(dy) ? [0, 1] : [1, 0];
  const line = lineTo(e, a.at, at, spec.areaFeet), all = e.board.cells();
  return [...new Set([...line, ...all.filter(c => c !== a.at && c.feet(a.at) <= spec.areaFeet && line.some(p => p.x + sx === c.x && p.y + sy === c.y) && e.board.lineOfEffect(a.at, c))])];
}

/** Move a creature to the nearest open square outside an area. */
function clearOut(e: Encounter, unit: Combatant, area: readonly Square[]): void {
  const home = unit.at, exit = freeSquares(e).filter(c => !area.includes(c) && c.feet(home) <= 15 && e.board.lineOfEffect(home, c)).sort((p, q) => p.feet(home) - q.feet(home))[0];
  if (!exit) return;
  unit.at = exit;
  e.history.push(`${unit.name} · Pushed ${exit.feet(home)} ft`);
}

/** Set an object down beside a foe, or leave it where it is when already there. */
function setDown(e: Encounter, a: Combatant, name: string, at: Square, turns = 99): void {
  layZone(e, { name, squares: [at], center: at, owner: a.id, turns });
}

/** Bring an object to a foe and let it act from there. Moving takes the whole Sustain when `rolls` is false. */
function send(c: Cast, feet: number, act: (at: Square) => void, both: boolean): void {
  const { e, caster, spec, at } = c, here = objectAt(e, caster, spec.name), foe = e.order.find(u => u.hostile && u.hp > 0 && u.at === at);
  if (!here || !foe) return;
  let from = here;
  if (here.feet(at) > 5) {
    const near = freeSquares(e).filter(q => q.feet(at) <= 5 && q.feet(here) <= feet && e.board.lineOfEffect(here, q)).sort((p, q) => p.feet(here) - q.feet(here))[0];
    if (!near) return;
    setDown(e, caster, spec.name, from = near);
    e.history.push(`${spec.name} moves ${here.feet(near)} ft`);
    if (!both) return;
  }
  act(from);
}
/** Foes an object can reach by moving, or 0 feet for its neighbours alone. */
const reachable = (feet: number, first: number) => (e: Encounter, a: Combatant, spec: SpellSpec): Square[] => {
  const here = objectAt(e, a, spec.name), kept = e.sustained.some(s => s.name === spec.name && s.caster === a.id && !s.fresh);
  const foes = e.order.filter(u => u.hostile && u.hp > 0 && (!spec.fits || spec.fits(e, a, u)));
  if (here && kept) return foes.filter(u => u.at.feet(here) <= 5 || freeSquares(e).some(q => q.feet(u.at) <= 5 && q.feet(here) <= feet && e.board.lineOfEffect(here, q))).map(u => u.at);
  return foes.filter(u => besideFoe(e, a, u, first)).map(u => u.at);
};

/** Repeat a spell's own roll from an object's square, without starting it again. */
const again = (c: Cast, from: Square): void => inTurn(c.caster, from, () => { performSpell(c.e, c.caster, { ...c.spec, aims: null, after: null, sustain: null, rangeFeet: 500 }, c.rank, c.spec.actions, c.at); }, c.e);

const ownerOf = (e: Encounter, zone: Zone) => e.order.find(u => u.id === zone.owner)!;
const zoneFrom = (c: Cast, more: Partial<Zone> = {}): void => layZone(c.e, {
  name: c.spec.name, owner: c.caster.id, turns: 99, rank: c.up, dc: c.caster.spellDc,
  squares: c.spec.squares?.(c.e, c.caster, c.spec, c.at) ?? (c.spec.area === 'Patch' ? c.e.board.cells().filter(q => q.x >= c.at.x && q.x <= c.at.x + 1 && q.y >= c.at.y && q.y <= c.at.y + 1) : ground(c.e, c.at, c.spec.areaFeet)), ...more,
});

// --- Impulses -----------------------------------------------------------------------------------

const AIR: SpellSpec[] = [
  impulse(1, ['Air'], [], { name: 'Aerial Boomerang', kind: 'Physical', area: 'Line', rangeFeet: 60, areaFeet: 60, defense: 'Reflex', dice: 2, sides: 4, heightenDice: 1,
    text: '2d4 slashing in a 60-foot line, plus 1d4 every two levels. Basic Reflex save. The boomerang whirls in the last square and hurts whoever ends their turn there. On your next turn, spend an action to call it back along a line to you.',
    after: c => {
      const { e, caster, at, spec, up } = c, end = farEnd(caster.at, lineTo(e, caster.at, at, spec.areaFeet));
      zoneFrom(c, { squares: [end], center: end, rank: 2 + up, hazard: (battle, unit, zone) => { note(battle, spec.name, unit); harm(battle, ownerOf(battle, zone), ['air'], unit, 'Physical', battle.roll(4, zone.rank), 'reflex'); } });
    },
    sustain: ({ e, caster, spec, up }) => {
      const from = objectAt(e, caster, spec.name);
      e.sustained = e.sustained.filter(s => s.caster !== caster.id || s.name !== spec.name);
      e.zones = e.zones.filter(z => z.name !== spec.name || z.owner !== caster.id);
      if (!from || from.feet(caster.at) > 60 || !e.board.lineOfEffect(from, caster.at)) return;
      const path = [from, ...lineTo(e, from, caster.at, from.feet(caster.at))], amount = e.roll(4, 2 + up);
      for (const unit of living(e)) if (unit !== caster && path.includes(unit.at)) harm(e, caster, ['air'], unit, 'Physical', amount, 'reflex');
    } }),
  impulse(1, ['Air'], [], { name: 'Four Winds', ...self, text: 'Up to four heroes within 30 feet can each Stride up to half their Speed, or their full Speed from level 10. Choose who moves after using it.',
    effect: ({ e, caster }) => { e.kineticist.follow = { ...rebuff(), winds: e.order.filter(u => !u.hostile && u.hp > 0 && u.at.feet(caster.at) <= 30 && e.board.lineOfEffect(caster.at, u.at)).map(u => u.id), left: 4 }; } }),
  impulse(4, ['Air'], ['overflow', 'move'], { name: 'Lightning Dash', kind: 'Electricity', area: 'Line', rangeFeet: 30, areaFeet: 30, defense: 'Reflex', step: 3, dice: 2, sides: 12, heightenDice: 1,
    text: 'Turn into lightning and fly up to 30 feet in a line, plus 5 feet every three levels. Creatures you pass take 2d12 electricity, plus 1d12 every three levels. Basic Reflex save. Doesn’t trigger reactions.',
    aims: (e, a, spec) => straight(e, a, spec.rangeFeet, true), squares: (e, a, _spec, at) => lineTo(e, a.at, at, at.feet(a.at)), gather: (e, a, _spec, at) => between(e, a.at, at), after: c => { c.caster.at = c.at; } }),
  impulse(4, ['Air'], ['stance'], { name: 'Air Shroud', ...stance, text: 'Stance. Ranged weapon attacks that pass through your aura take −1.' }),
  impulse(6, ['Air'], ['overflow'], { name: 'Clear as Air', ...self, text: 'You are invisible until the end of your next turn, and can Sustain it. A hostile action ends it. From level 10 you become concealed until your next turn instead. After the first use in a battle you are only concealed.',
    effect: ({ e, caster, spec }) => {
      const used = e.immune.has(spec.name);
      e.immune.add(spec.name);
      cure(caster, 'invisible', undefined, spec.name);
      cure(caster, 'concealed', undefined, spec.name);
      afflict(e, caster, used ? 'concealed' : 'invisible', 1, 'battle', { name: spec.name });
    }, sustain: () => {} }),
  impulse(6, ['Air'], [], { name: 'Flinging Updraft', rangeFeet: 60, text: 'A creature within 60 feet jumps up to 30 feet, plus 15 feet every two levels. A foe makes a Reflex save: it jumps half as far on a failure, and not at all on a success. Choose where it lands.',
    aims: (e, a, spec) => living(e).filter(u => u !== a && u.at.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, u.at)).map(u => u.at),
    effect: ({ e, caster, at, up }) => {
      const unit = living(e).find(u => u.at === at), far = 30 + 15 * up;
      if (!unit) return;
      const save = unit.hostile ? resistImpulse(e, caster, unit, 'reflex') : CriticalFailure;
      if (save <= Failure) e.kineticist.follow = { ...rebuff(), fling: { id: unit.id, feet: save === CriticalFailure ? far : Math.trunc(far / 10) * 5 } };
    } }),
  impulse(8, ['Air'], [], { name: 'Cyclonic Ascent', ...self, fits: (_e, a) => a.level('flying') === 0, text: 'You fly for the rest of the battle, at 30 feet or your Speed if higher. Difficult terrain no longer slows you.',
    effect: ({ e, caster, spec }) => afflict(e, caster, 'flying', 1, 'battle', { name: spec.name }) }),
  impulse(8, ['Air'], ['overflow'], { name: 'Storm Spiral', actions: 3, kind: 'Electricity', extraKind: 'Sonic', ...burst(20, 60), step: 3, dice: 3, sides: 12, heightenDice: 1, extraDice: 1, extraSides: 10,
    text: '3d12 electricity and 1d10 sonic in a 20-foot burst, plus 1d12 electricity every three levels. Basic Reflex save, at −1 for foes in metal armor. Deafness has no effect here.' }),
];

const EARTH: SpellSpec[] = [
  impulse(1, ['Earth'], [], { name: 'Armor in Earth', ...self, actions: 1, fits: e => e.kineticist.armor !== 'Armor in Earth',
    text: 'Stone armor with +4 AC and a Dexterity cap of +1, or +5 AC from level 3. It resists slashing damage but slows you by 10 feet.', effect: ({ e, caster, spec }) => wear(e, caster, spec.name, 0) }),
  impulse(1, ['Earth'], ['overflow'], { name: 'Tremor', kind: 'Physical', ...burst(10, 30), defense: 'Fortitude', dice: 1, sides: 8, heightenDice: 1,
    text: '1d8 bludgeoning in a 10-foot burst, plus 1d8 every two levels. Basic Fortitude save; a critical failure knocks prone. The ground is difficult terrain until your next turn.',
    rider: onCriticalFailure(({ e }, t) => topple(e, t)), after: c => zoneFrom(c, { turns: 1, rough: 5 }) }),
  impulse(1, ['Earth'], ['manipulate'], { name: 'Stepping Stones', area: 'Line', rangeFeet: 60, areaFeet: 20, text: 'A path of stones 20 feet long, plus 10 feet every two levels, from beside you. Nobody on it is slowed by difficult terrain or hurt by hazardous ground. Lasts until the end of your next turn, and you can Sustain it.',
    aims: (e, a, spec) => e.board.cells().filter(c => c !== a.at && c.feet(a.at) <= spec.areaFeet && e.board.lineOfEffect(a.at, c)), squares: (e, a, spec, at) => lineTo(e, a.at, at, spec.areaFeet),
    effect: c => zoneFrom(c), sustain: () => {} }),
  impulse(6, ['Earth'], [], { name: 'Sand Snatcher', rangeFeet: 35, traits: ['attack'], sustainAims: true, fits: (_e, _a, t) => sizeOf(t.monster?.speciesName ?? '') <= 1,
    text: 'A figure of sand rises beside a foe within 30 feet, flanks it and tries to grab it with your impulse attack against its Fortitude DC. Sustain it to grab again, or to move up to 20 feet to another foe. It can’t grab Huge creatures.',
    aims: reachable(20, 30),
    effect: c => {
      const { e, caster, spec, at } = c, foe = e.order.find(u => u.hostile && u.hp > 0 && u.at === at), near = foe && besideFoe(e, caster, foe, 30);
      if (!foe || !near) return;
      setDown(e, caster, spec.name, near);
      grapple(e, caster, foe, spec.name);
    },
    sustain: c => send(c, 20, () => { const foe = c.e.order.find(u => u.hostile && u.hp > 0 && u.at === c.at); if (foe) grapple(c.e, c.caster, foe, c.spec.name); }, false) }),
  impulse(6, ['Earth'], ['overflow'], { name: 'Weight of Stone', actions: 3, kind: 'Physical', ...burst(10, 120), dice: 4, sides: 8, heightenDice: 1,
    text: '4d8 bludgeoning in a 10-foot burst within 120 feet, plus 1d8 every two levels. Basic Reflex save. A failure brings a flying creature down.', rider: (_c, t, save) => { if (save <= Failure) cure(t, 'flying'); } }),
  impulse(8, ['Earth'], [], { name: 'Spike Skin', aim: 'ally', rangeFeet: 5, fits: (e, _a, t) => t.hp > 0 && !e.immune.has(`Spike Skin ${t.id}`),
    text: 'You or an ally in reach resists 4 physical damage, plus 2 every two levels. Foes that hit them with unarmed attacks or weapons without reach take half as much piercing damage. Ends after ten hits. Once per hero.',
    effect: ({ e, caster, spec, targets: [t], up }) => {
      e.immune.add(`${spec.name} ${t.id}`);
      for (const unit of e.order) unit.effects = unit.effects.filter(x => x.name !== spec.name);
      e.kineticist.spikes = 10;
      afflict(e, t, 'resistPhysical', 4 + 2 * up, 'battle', { source: caster, name: spec.name });
      afflict(e, t, 'spikeSkin', 2 + 2 * up, 'battle', { source: caster, name: spec.name });
    } }),
];

const FIRE: SpellSpec[] = [
  impulse(1, ['Fire'], ['move'], { name: 'Burning Jet', rangeFeet: 40, aim: 'self', text: 'Shoot forward up to 40 feet in a straight line, ignoring difficult terrain and without triggering reactions. From level 6 the distance is 60 feet, or you can leap up to 40 feet over others.',
    aims: (e, a) => (e.level < 6 ? straight(e, a, 40, false) : [...new Set([...straight(e, a, 60, false), ...straight(e, a, 40, true)])]),
    effect: ({ e, caster, at }) => { const feet = at.feet(caster.at); caster.at = at; e.history.push(`${caster.name} · Stride ${feet} ft`); } }),
  impulse(1, ['Fire'], [], { name: 'Flying Flame', kind: 'Fire', rangeFeet: 30, defense: 'Reflex', dice: 1, sides: 6, heightenDice: 1, gather: flamePath,
    aims: (e, a, spec) => e.order.filter(u => u.hostile && flamePath(e, a, spec, u.at).length > 0).map(u => u.at),
    text: 'A small flame flies up to 30 feet and burns every foe on its path for 1d6 fire, plus 1d6 every two levels. Basic Reflex save. It takes the path through your target that passes the most foes and goes around allies.' }),
  impulse(1, ['Fire'], ['overflow'], { name: 'Scorching Column', actions: 3, kind: 'Fire', area: 'Patch', rangeFeet: 60, areaFeet: 10, defense: 'Reflex', step: 3, dice: 1, sides: 6, heightenDice: 1,
    text: '1d6 fire in a block of four squares, plus 1d6 every three levels. Basic Reflex save. The flames stay until the end of your next turn, and you can Sustain them. Creatures take 1 fire for each burning square they enter, plus 2 every three levels.',
    after: c => zoneFrom(c, { when: 'enter', rank: 1 + 2 * c.up, hazard: (e, unit, zone) => { if (paved(e, unit.at)) return; note(e, c.spec.name, unit); burn(e, ownerOf(e, zone), ['fire'], unit, 'Fire', zone.rank); } }), sustain: () => {} }),
  impulse(4, ['Fire'], ['overflow'], { name: 'Blazing Wave', kind: 'Fire', ...cone(30), dice: 4, sides: 6, heightenDice: 1,
    text: '4d6 fire in a 30-foot cone, plus 1d6 every two levels. Basic Reflex save; a critical failure knocks prone.', rider: onCriticalFailure(({ e }, t) => topple(e, t)) }),
  ...(['Fire', 'Cold'] as const).map(kind => impulse(4, ['Fire'], ['stance'], { name: `Thermal Nimbus (${kind})`, ...stance,
    text: `Stance. You and allies in your aura resist ${kind.toLowerCase()} damage equal to your level. Creatures that start their turn in the aura or move into it take ${kind.toLowerCase()} damage equal to half your level.` })),
  impulse(6, ['Fire'], ['manipulate'], { name: 'Crawling Fire', area: 'Burst', rangeFeet: 30, sustainAims: true, sustainFeet: 40, text: 'A beast of flame appears within 30 feet. Your other fire impulses can start from it instead of you. Lasts until the end of your next turn. Sustain it to move it up to 40 feet. Foes here ignore it.',
    aims: e => freeSquares(e), squares: (_e, _a, _spec, at) => [at], gather: () => [], effect: c => setDown(c.e, c.caster, c.spec.name, c.at), sustain: c => setDown(c.e, c.caster, c.spec.name, c.at) }),
  impulse(8, ['Fire'], ['stance'], { name: 'Kindle Inner Flames', ...stance, text: 'Stance. You and allies in your aura gain +1 to Reflex saves and a free Step at the start of each turn. After moving, their Strikes deal 2 more fire damage that turn.' }),
  impulse(8, ['Fire'], ['overflow'], { name: 'Solar Detonation', actions: 3, kind: 'Fire', ...burst(20, 60), incapacitation: true, dice: 6, sides: 6, heightenDice: 1,
    text: '6d6 fire in a 20-foot burst, plus 1d6 every two levels. Basic Reflex save. A success dazzles until your next turn, a failure blinds until then and a critical failure blinds for a minute. Each creature can be dazzled or blinded by it once.',
    rider: ({ e, caster, spec }, t, save) => {
      if (e.immune.has(`${spec.name} ${t.id}`)) return;
      if (save < CriticalSuccess) afflict(e, t, save === Success ? 'dazzled' : 'blinded', 1, save === CriticalFailure ? 'minute' : 'start', { source: caster, name: spec.name });
      e.immune.add(`${spec.name} ${t.id}`);
    } }),
];

const METAL: SpellSpec[] = [
  impulse(1, ['Metal'], ['overflow', 'attack'], { name: 'Magnetic Pinions', actions: 3, kind: 'Physical', rangeFeet: 60, defense: 'SpellAttack', dice: 2, sides: 4, heightenDice: 2,
    text: 'Impulse attacks against up to three foes within 60 feet for 2d4 physical damage each, plus 2d4 every two levels. +1 against metal armor. The multiple attack penalty grows only after all three.',
    gather: (e, a, spec, at) => {
      const foes = e.order.filter(u => u.hostile && u.hp > 0 && u.at.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, u.at)), first = foes.find(u => u.at === at);
      if (!first) return [];
      return [first, ...foes.filter(u => u !== first && (e.aims === null || e.aims.includes(u.at))).sort((p, q) => p.at.feet(a.at) - q.at.feet(a.at) || p.id - q.id)].slice(0, 3);
    } }),
  impulse(1, ['Metal'], [], { name: 'Metal Carapace', ...self, actions: 1, fits: e => e.kineticist.armor !== 'Metal Carapace' || !e.order.some(u => u.name === 'Kineticist' && u.shieldMax > 0), step: 3,
    text: 'Rusted armor with +3 AC and a Dexterity cap of +2, 5 feet slower, and a steel shield you can raise and block with. The shield gains 1 Hardness and 4 HP every three levels. Damage from a critical hit shatters everything.',
    effect: ({ e, caster, spec, up }) => wear(e, caster, spec.name, up) }),
  impulse(1, ['Metal'], [], { name: 'Shard Strike (Shards)', kind: 'Physical', ...cone(15), dice: 1, sides: 6, heightenDice: 1, text: '1d6 slashing in a 15-foot cone, plus 1d6 every two levels. Basic Reflex save; a critical failure adds 1d6 persistent bleed.',
    rider: onCriticalFailure(({ e }, t) => ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: 0 })) }),
  impulse(1, ['Metal'], [], { name: 'Shard Strike (Spines)', kind: 'Physical', area: 'Line', rangeFeet: 30, areaFeet: 30, defense: 'Reflex', dice: 1, sides: 6, heightenDice: 1, text: '1d6 piercing in a 30-foot line, plus 1d6 every two levels. Basic Reflex save; a critical failure makes the foe clumsy 1 until your next turn.',
    rider: onCriticalFailure(({ e, caster, spec }, t) => afflict(e, t, 'clumsy', 1, 'start', { source: caster, name: spec.name })) }),
  ...(['Attract', 'Repel'] as const).map(way => impulse(4, ['Metal'], ['stance'], { name: `Magnetic Field (${way})`, ...stance,
    text: `Stance. Your aura is difficult terrain for creatures in metal armor that move ${way === 'Attract' ? 'away from' : 'towards'} you.` })),
  impulse(6, ['Metal'], ['manipulate', 'overflow'], { name: 'Scrap Barricade', actions: 3, area: 'Line', rangeFeet: 120, areaFeet: 30, text: 'A wall across your line of sight, 30 feet long plus 10 feet every two levels. Each 10-foot section has 20 HP, plus 10 every two levels, and Hardness 10. When one breaks, the whole wall falls and creatures beside it take 2d8 slashing, plus 1d8 every two levels (basic Reflex). Lasts until the end of your next turn, and you can Sustain it. Here it fills a row of squares.',
    aims: freeWithin, squares: wallLine, gather: () => [], effect: c => raiseWall(c.e, c.caster, c.spec.name, wallLine(c.e, c.caster, c.spec, c.at), 2, 20 + 10 * c.up, 2 + c.up), sustain: () => {} }),
  impulse(8, ['Metal'], ['manipulate'], { name: 'Conductive Sphere', kind: 'Electricity', rangeFeet: 35, defense: 'Reflex', step: 3, dice: 1, sides: 12, heightenDice: 1, sustainAims: true,
    text: 'A crackling ball appears beside a foe within 30 feet and deals 1d12 electricity, plus 1d12 every three levels. Basic Reflex save. Allies beside it resist electricity equal to your level, and their Strikes with metal weapons deal 1d6 more electricity. Sustain it to zap a neighbour, or to fly 20 feet to another foe.',
    aims: reachable(20, 30), after: ({ e, caster, spec, at, targets: [t] }) => { const near = t && besideFoe(e, caster, t, 30, at); if (near) setDown(e, caster, spec.name, near); }, sustain: c => send(c, 20, from => again(c, from), false) }),
  impulse(8, ['Metal'], ['overflow'], { name: 'Retch Rust', kind: 'Physical', ...cone(30), defense: 'Fortitude', dice: 4, sides: 10, heightenDice: 1, text: '4d10 slashing in a 30-foot cone, plus 1d10 every two levels. Basic Fortitude save. The lasting damage only affects metal creatures, and there are none here.' }),
];

const WATER: SpellSpec[] = [
  impulse(1, ['Water'], ['manipulate', 'healing'], { name: 'Ocean’s Balm', actions: 1, aim: 'ally', rangeFeet: 5, fits: once('Ocean’s Balm'),
    text: 'You or an ally in reach regains 1d8 HP and resists 2 fire damage for a minute, plus 1d8 and 1 every two levels. It may also put out persistent fire. Once per hero.',
    effect: ({ e, caster, spec, targets: [t], up }) => {
      e.immune.add(`${spec.name} ${t.id}`);
      mend(e, t, e.roll(8, 1 + up));
      afflict(e, t, 'resistFire', 2 + up, 'minute', { source: caster, name: spec.name });
      if (t.fireDice > 0 && e.roll(20) >= 10) { t.fireDice = 0; e.history.push(`${spec.name} puts out the fire`); }
    } }),
  impulse(1, ['Water'], ['overflow'], { name: 'Tidal Hands (One Wave)', kind: 'Physical', ...cone(30), dice: 1, sides: 8, heightenDice: 1, text: '1d8 bludgeoning in a 30-foot cone, plus 1d8 every two levels. Basic Reflex save; a critical failure also pushes 5 feet.', rider: push(0, 1) }),
  impulse(1, ['Water'], ['overflow'], { name: 'Tidal Hands (Two Waves)', kind: 'Physical', ...cone(15), dice: 1, sides: 8, heightenDice: 1, squares: twoWaves, text: '1d8 bludgeoning in two 15-foot cones that don’t overlap, plus 1d8 every two levels. Aim one, and the other goes where it helps most. Basic Reflex save; a critical failure also pushes 5 feet.', rider: push(0, 1) }),
  impulse(1, ['Water'], [], { name: 'Winter’s Clutch', kind: 'Cold', ...burst(10, 60), dice: 2, sides: 4, heightenDice: 1, text: '2d4 cold in a 10-foot burst, plus 1d4 every two levels. Basic Reflex save. Leaves snow, which is difficult terrain until fire damage melts it.',
    after: c => { const old = c.e.zones.find(z => z.name === c.spec.name && z.owner === c.caster.id)?.squares ?? []; zoneFrom(c, { turns: Infinity, rough: 5, squares: [...new Set([...old, ...ground(c.e, c.at, 10)])] }); } }),
  impulse(4, ['Water'], ['stance'], { name: 'Winter Sleet', ...stance, text: 'Stance. Your aura is slippery ice. Creatures that move on it, except by Stepping or Crawling, fall unless they succeed at a Reflex save at DC −2. This includes allies. A foe on the ice that critically fails against your water impulses is slowed 1.' }),
  impulse(6, ['Water'], ['overflow'], { name: 'Driving Rain', actions: 3, kind: 'Physical', ...burst(15, 120), dice: 3, sides: 8, heightenDice: 1, text: '3d8 bludgeoning in a 15-foot burst, plus 1d8 every two levels. Basic Reflex save. Until your next turn, creatures inside and outside the rain are concealed from each other.',
    after: c => zoneFrom(c, { turns: 1, hides: true }) }),
  impulse(6, ['Water'], ['manipulate', 'overflow', 'healing'], { name: 'Torrent in the Blood', area: 'Cone', rangeFeet: 30, areaFeet: 30, aim: 'ally', gather: inHealingCone,
    text: 'Every creature in a 30-foot cone regains 3d8 HP, plus 1d8 every two levels, and can save again against a poison. This includes foes. Once per creature.',
    aims: (e, a, spec) => e.board.cells().filter(c => c !== a.at && c.feet(a.at) <= 30 && e.board.lineOfEffect(a.at, c) && inHealingCone(e, a, spec, c).some(u => !u.hostile && u.hp < u.maxHp)),
    effect: ({ e, spec, targets, up }) => {
      const amount = e.roll(8, 3 + up);
      for (const t of targets) { e.immune.add(`${spec.name} ${t.id}`); mend(e, t, amount); treatPoison(e, t); }
    } }),
  impulse(8, ['Water'], ['overflow'], { name: 'Call the Hurricane', kind: 'Physical', area: 'Emanation', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 8, heightenDice: 1, text: '6d8 bludgeoning to every other creature within 20 feet, plus 1d8 every two levels. Basic Reflex save; a failure pushes 10 feet and a critical failure 20.', rider: push(2, 4) }),
  impulse(8, ['Water'], ['manipulate', 'overflow'], { name: 'Impenetrable Fog', actions: 3, area: 'Burst', rangeFeet: 120, areaFeet: 10, text: 'Dense fog in a 10-foot burst. Creatures inside and outside are concealed from each other, and the area is difficult terrain. Lasts until the end of your next turn, and you can Sustain it.',
    effect: c => zoneFrom(c, { rough: 5, hides: true }), sustain: () => {} }),
];

const WOOD: SpellSpec[] = [
  impulse(1, ['Wood'], ['healing'], { name: 'Fresh Produce', actions: 1, aim: 'ally', rangeFeet: 20, text: 'Grow food for someone in your aura. Until your next turn they can spend an action to eat it and regain 1d4+1 HP, plus 1d4+5 every two levels. Once per hero.',
    fits: (e, a, t) => t.hp > 0 && once('Fresh Produce')(e, a, t) && t.level('produce') === 0 && t.at.feet(a.at) <= e.kineticist.radius,
    effect: ({ e, caster, spec, targets: [t], up }) => { afflict(e, t, 'produce', 1 + up, 'start', { source: caster, name: spec.name }); note(e, spec.name, t); } }),
  impulse(1, ['Wood'], ['overflow'], { name: 'Hail of Splinters', kind: 'Physical', ...cone(30), dice: 1, sides: 4, heightenDice: 1, text: '1d4 piercing and 1d4 persistent bleed in a 30-foot cone, plus 1d4 each every two levels. Basic Reflex save; a success halves the damage and the bleed dice.',
    rider: ({ e, up }, t, save) => { const dice = basicSave(1 + up, save); if (dice > 0) ignite(e, t, { kind: 'Bleed', dice, sides: 4, flat: 0 }); } }),
  impulse(1, ['Wood'], [], { name: 'Hardwood Armor', ...self, actions: 1, fits: e => e.kineticist.armor !== 'Hardwood Armor' || !e.order.some(u => u.name === 'Kineticist' && u.shieldMax > 0), step: 3,
    text: 'Bark armor with +3 AC and a Dexterity cap of +2, 5 feet slower, and a wooden shield you can raise and block with. The shield gains 1 Hardness and 4 HP every three levels.', effect: ({ e, caster, spec, up }) => wear(e, caster, spec.name, up) }),
  impulse(1, ['Wood'], [], { name: 'Timber Sentinel', rangeFeet: 30, area: 'Burst', aim: 'self', text: 'Grow a tree within 30 feet for a minute. When a Strike hits a hero beside it, the tree takes the damage first. It has 10 HP, plus 10 every two levels. A new tree replaces the last.',
    aims: freeWithin, squares: (_e, _a, _spec, at) => [at], gather: () => [], effect: ({ e, caster, spec, at }) => { setDown(e, caster, spec.name, at, 10); e.kineticist.tree = 10 * Math.ceil(e.level / 2); } }),
  impulse(4, ['Wood'], ['stance'], { name: 'Ravel of Thorns', ...stance, text: 'Stance. Thorns cover your aura. Creatures that start their turn there are 10 feet slower, and each square of it they enter deals 2 piercing damage, plus 1 every four levels, doubled if any of it is water. This includes allies.' }),
  impulse(4, ['Wood'], [], { name: 'Tumbling Lumber', kind: 'Physical', area: 'Line', rangeFeet: 30, areaFeet: 30, defense: 'Reflex', step: 3, dice: 2, sides: 8, heightenDice: 1, squares: wideLine,
    text: '2d8 bludgeoning in a line 30 feet long and 10 feet wide, plus 1d8 every three levels. Basic Reflex save; a failure pushes the foe out of the way and a critical failure knocks it prone. Flattening difficult terrain is left out.',
    rider: (c, t, save) => { if (save === CriticalFailure) topple(c.e, t); else if (save === Failure) clearOut(c.e, t, wideLine(c.e, c.caster, c.spec, c.at)); } }),
  impulse(6, ['Wood'], ['healing'], { name: 'Dash of Herbs (Injuries)', aim: 'ally', rangeFeet: 30, fits: once('Dash of Herbs'), text: 'You or an ally within 30 feet regains 2d10+4 HP, plus 1d10 every two levels. Once per hero.',
    effect: ({ e, targets: [t], up }) => { e.immune.add(`Dash of Herbs ${t.id}`); mend(e, t, e.roll(10, 2 + up) + 4); } }),
  impulse(6, ['Wood'], ['healing'], { name: 'Dash of Herbs (Poison)', aim: 'ally', rangeFeet: 30, fits: (e, _a, t) => t.dying < 4 && !e.immune.has(`Dash of Herbs ${t.id}`) && (e.afflictions.activePoisons.get(t.id)?.length ?? 0) > 0, text: 'A poisoned hero within 30 feet regains 2d8+4 HP, plus 1d8 every two levels, and saves again against the poison. Once per hero.',
    effect: ({ e, targets: [t], up }) => { e.immune.add(`Dash of Herbs ${t.id}`); mend(e, t, e.roll(8, 2 + up) + 4); treatPoison(e, t); } }),
  impulse(6, ['Wood'], ['manipulate', 'overflow'], { name: 'Wooden Palisade', actions: 3, area: 'Line', rangeFeet: 120, areaFeet: 30, text: 'A wall across your line of sight, 30 feet long plus 10 feet every two levels. Each 10-foot section has 20 HP, plus 10 every two levels, and Hardness 10. Lasts until the end of your next turn, and you can Sustain it. Here it fills a row of squares.',
    aims: freeWithin, squares: wallLine, gather: () => [], effect: c => raiseWall(c.e, c.caster, c.spec.name, wallLine(c.e, c.caster, c.spec, c.at), 2, 20 + 10 * c.up, 0), sustain: () => {} }),
  impulse(8, ['Wood'], ['stance'], { name: 'Drifting Pollen', ...stance, text: 'Stance. Creatures in your aura now, or that later enter it or end their turn there, make a Fortitude save. A failure sickens them 1 and dazzles them, and a critical failure sickens them 2. This includes allies.' }),
  impulse(8, ['Wood'], ['overflow'], { name: 'Sanguivolent Roots', actions: 3, kind: 'Physical', ...burst(15, 120), defense: 'Fortitude', selective: true, dice: 3, sides: 6, heightenDice: 1,
    text: 'Roots drain foes in a 15-foot burst for 3d6 piercing, plus 1d6 every two levels. Basic Fortitude save. Heroes in the area regain half the most damage dealt to one foe. Lasts until the end of your next turn. Sustain it to drain again.',
    after: c => { zoneFrom(c); drink(c); }, sustain: c => { performSpell(c.e, c.caster, { ...c.spec, after: drink, sustain: null }, c.rank, 3, c.at); } }),
];

const COMPOSITE: SpellSpec[] = [
  impulse(4, ['Water', 'Wood'], ['composite'], { name: 'Ambush Bladderwort', actions: 3, area: 'Burst', rangeFeet: 30, aims: freeWithin, squares: (_e, _a, _spec, at) => [at], gather: () => [],
    text: 'Plant a seed in an open square within 30 feet. The first creature to enter it makes a Reflex save or is trapped inside the plant until it Escapes. Stays until used, or until you plant another. The healing fruit is left out.',
    effect: c => { setDown(c.e, c.caster, c.spec.name, c.at, Infinity); } }),
  impulse(4, ['Earth', 'Fire'], ['composite', 'overflow', 'move'], { name: 'Lava Leap', kind: 'Physical', extraKind: 'Fire', area: 'Burst', areaFeet: 10, defense: 'Reflex', step: 3, dice: 1, sides: 6, heightenDice: 1, extraDice: 2, extraSides: 6, extraHeightenDice: 1,
    text: 'Leap up to your Speed. Every creature within 10 feet of where you land takes 1d6 bludgeoning and 2d6 fire, plus 1d6 each every three levels. Basic Reflex save. You gain +2 AC until your next turn.',
    aims: (e, a) => [...(a.held || a.prone ? [] : [a.at]), ...straight(e, a, e.speedOf(a), true)], squares: (e, _a, spec, at) => ground(e, at, spec.areaFeet).filter(c => c !== at),
    gather: (e, a, spec, at) => living(e).filter(u => u !== a && u.at !== at && u.at.feet(at) <= spec.areaFeet && e.board.lineOfEffect(at, u.at)),
    after: ({ e, caster, spec }) => afflict(e, caster, 'acCircumstance', 2, 'start', { name: spec.name }) }),
  impulse(4, ['Fire', 'Wood'], ['composite'], { name: 'Living Bonfire', area: 'Patch', rangeFeet: 30, areaFeet: 10, gather: () => [], text: 'Grow a bonfire on four open squares within 30 feet. Your ranged wood blasts can come from it, for 1d6 more fire damage, plus 1d6 every five levels. Each one uses up a square.',
    aims: (e, a, spec) => { const open = new Set(freeSquares(e)); return freeWithin(e, a, spec).filter(c => patchOf(e, c).length === 4 && patchOf(e, c).every(q => open.has(q))); },
    effect: c => zoneFrom(c, { turns: Infinity }) }),
  impulse(4, ['Metal', 'Water'], ['composite'], { name: 'Rain of Rust', actions: 3, area: 'Burst', rangeFeet: 60, areaFeet: 10, text: 'Rusty rain in a 10-foot burst for a minute. Creatures in metal armor are clumsy 1 inside, and take 3d6 damage when they start their turn there, plus 1d6 every two levels (basic Fortitude). A failure adds 1d6 persistent damage.',
    aims: (e, a, spec) => e.board.cells().filter(c => c.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, c) && e.order.some(u => u.hp > 0 && u.hostile && inMetal(u) && u.at.feet(c) <= 10 && e.board.lineOfEffect(c, u.at))),
    effect: c => zoneFrom(c, { turns: 10, when: 'start', hazard: (e, unit, zone) => {
      if (!inMetal(unit)) return;
      note(e, zone.name, unit);
      if (harm(e, ownerOf(e, zone), ['metal', 'water'], unit, 'Other', e.roll(6, 3 + zone.rank), 'fort') <= Failure) ignite(e, unit, { kind: 'Other', dice: 1, sides: 6, flat: 0 });
    } }) }),
  impulse(4, ['Earth', 'Metal'], ['composite', 'attack'], { name: 'Whirling Grindstone', kind: 'Physical', extraKind: 'Fire', rangeFeet: 35, defense: 'SpellAttack', step: 5, dice: 2, sides: 6, heightenDice: 1, extraDice: 1, extraSides: 6, extraHeightenDice: 1, sustainAims: true,
    text: 'A grindstone appears beside a foe within 30 feet. Impulse attack for 2d6 slashing and 1d6 fire, plus 1d6 each every five levels. Lasts until the end of your next turn. Sustain it to roll 20 feet and attack again.',
    aims: reachable(20, 30), after: ({ e, caster, spec, targets: [t] }) => { const near = t && besideFoe(e, caster, t, 30); if (near) setDown(e, caster, spec.name, near); }, sustain: c => send(c, 20, from => again(c, from), true) }),
  impulse(6, ['Air', 'Fire'], ['composite', 'overflow', 'move'], { name: 'Ash Strider', kind: 'Fire', defense: 'Reflex', dice: 3, sides: 6, heightenDice: 1, text: 'Stride as a cloud of ash through creatures and rough ground, without triggering reactions. The first foe on a straight path takes 3d6 fire, plus 1d6 every two levels (basic Reflex). You are concealed until your next turn.',
    aims: (e, a) => { const open = new Set(freeSquares(e)); return a.held || a.prone ? [] : [...e.board.moves(a.at, e.speedOf(a), false, new Set(e.order.filter(u => u !== a && u.hp > 0).map(u => u.at)), new Set(), true).keys()].filter(c => open.has(c)); },
    gather: (e, a, _spec, at) => between(e, a.at, at).filter(u => u.hostile).slice(0, 1), after: ({ e, caster, spec, at }) => { caster.at = at; afflict(e, caster, 'concealed', 1, 'start', { name: spec.name }); } }),
  impulse(6, ['Air', 'Earth'], ['composite', 'stance'], { name: 'Desert Wind', ...stance, text: 'Stance. Creatures inside and outside your aura are concealed from each other, but you see out clearly. Your air impulses deal 1 more damage when they hit someone in the aura, or 2 with a single target, and as much again every two levels.' }),
  impulse(6, ['Metal', 'Wood'], ['composite', 'attack'], { name: 'Elemental Artillery', actions: 3, kind: 'Physical', rangeFeet: 120, defense: 'SpellAttack', step: 3, dice: 3, sides: 12, heightenDice: 1,
    text: 'Build a ballista beside you and shoot a foe within 120 feet. Impulse attack for 3d12 piercing, plus 1d12 every three levels. It needs two actions to reload before it can shoot again: Sustain it, or reload it by hand while beside it.',
    after: ({ e, caster, spec }) => {
      const at = freeSquares(e).filter(c => c.feet(caster.at) <= 30).sort((p, q) => p.feet(caster.at) - q.feet(caster.at) || p.x - q.x || p.y - q.y)[0];
      if (at) setDown(e, caster, spec.name, at);
      e.kineticist.loaded = 0;
    },
    sustain: ({ e, spec }) => { e.kineticist.loaded = Math.min(2, e.kineticist.loaded + 1); e.history.push(`${spec.name} · ${e.kineticist.loaded === 2 ? 'loaded' : 'half loaded'}`); } }),
  impulse(6, ['Earth', 'Wood'], ['composite', 'overflow'], { name: 'Jagged Berms', actions: 3, area: 'Line', rangeFeet: 120, areaFeet: 30, aims: freeWithin, squares: wallLine, gather: () => [],
    text: 'Raise a row of up to six mounds that block the way for the rest of the battle. Each has 20 HP, plus 10 every two levels, and Hardness 10. Stakes stick out on their far side: 2d6 piercing for each such square a creature enters, plus 1d6 every two levels.',
    effect: ({ e, caster, spec, at, up }) => {
      const row = wallLine(e, caster, spec, at), stakes = e.board.cells().filter(c => !row.includes(c) && row.some(r => r.feet(c) <= 5 && c.feet(caster.at) > r.feet(caster.at)));
      raiseWall(e, caster, spec.name, row, 1, 20 + 10 * up, 0);
      layZone(e, { name: 'Stakes', squares: stakes, owner: caster.id, turns: Infinity, when: 'enter', rank: 2 + up, hazard: (battle, unit, zone) => { if (paved(battle, unit.at)) return; note(battle, 'Stakes', unit); burn(battle, caster, ['earth', 'wood'], unit, 'Physical', battle.roll(6, zone.rank)); } });
    } }),
  impulse(6, ['Air', 'Water'], ['composite', 'overflow'], { name: 'Rising Hurricane', actions: 3, kind: 'Physical', ...burst(15, 120), defense: 'Fortitude', step: 3, dice: 2, sides: 6, heightenDice: 1,
    text: '2d6 bludgeoning in a 15-foot burst, plus 1d6 every three levels. Basic Fortitude save. A foe that fails is lifted 40 feet, plus 5 every three levels, and dropped: it takes half that in damage and lands prone, unless it can fly.',
    rider: ({ e, caster, up }, t, save) => {
      if (save > Failure || !t.hostile || t.level('flying') > 0 || FLYERS.has(t.monster?.speciesName ?? '')) return;
      e.history.push(`${t.name} · Falls ${40 + 5 * up} ft`);
      burn(e, caster, [], t, 'Physical', Math.trunc((40 + 5 * up) / 2));
      topple(e, t);
    } }),
  impulse(6, ['Earth', 'Water'], ['composite'], { name: 'Roiling Mudslide', kind: 'Physical', ...cone(30), defense: 'Fortitude', step: 4, dice: 2, sides: 8, heightenDice: 1,
    text: '2d8 bludgeoning in a 30-foot cone, plus 1d8 every four levels. Basic Fortitude save. A failure pushes 5 feet, or 10 on a critical failure, and coats the foe in mud until the end of its next turn. Muddy creatures fall after moving unless they succeed at a Reflex save.',
    rider: (c, t, save) => { if (save > Failure) return; push(1, 2)(c, t, save); afflict(c.e, t, 'muddy', 1, 'theirs', { source: c.caster, name: c.spec.name }); } }),
  impulse(6, ['Fire', 'Metal'], ['composite', 'attack'], { name: 'Molten Wire', kind: 'Physical', rangeFeet: 15, defense: 'SpellAttack', step: 4, dice: 2, sides: 6, heightenDice: 1,
    text: 'Impulse attack within 15 feet for 2d6 slashing, plus 1d6 every four levels. A hit wraps the foe in wire for a minute: it is clumsy 1 and takes 2d4 fire at the start of each turn, plus 1d4 every four levels (basic Reflex).',
    rider: ({ e, caster, spec }, t, degree) => { if (degree >= Success) afflict(e, t, 'clumsy', 1, 'minute', { source: caster, name: spec.name, dc: caster.spellDc }); } }),
  impulse(6, ['Fire', 'Water'], ['composite', 'stance'], { name: 'Steam Knight', ...stance, text: 'Stance. +10 feet to Speed. You can leap as far as your Speed, scalding foes you jump over. At the start of your turn you can release steam: 2d6 fire to everyone else in your aura, plus 1d6 every five levels (basic Reflex), and a failure pushes 5 feet.' }),
  impulse(6, ['Air', 'Wood'], ['composite'], { name: 'Tree of Duality', actions: 3, area: 'Burst', rangeFeet: 60, areaFeet: 10, aims: freeWithin, gather: () => [], text: 'A floating tree within 60 feet affects everyone within 10 feet of it. Heroes there regain 3d4 HP once, plus 1d4 every two levels, and foes there are dazzled. Lasts until the end of your next turn, and you can Sustain it.',
    effect: c => zoneFrom(c, { center: c.at, rank: 3 + c.up }), sustain: () => {} }),
];

const FLYERS = new Set(['Gargoyle', 'Wyvern', 'Young Cinder Dragon']);

function patchOf(e: Encounter, at: Square): Square[] { return e.board.cells().filter(c => c.x >= at.x && c.x <= at.x + 1 && c.y >= at.y && c.y <= at.y + 1); }

/** Heroes among the roots heal for half the worst damage dealt to one foe. */
function drink({ e, spec, at }: Cast): void {
  const start = e.history.findLastIndex(line => line.startsWith(`${spec.name} · ${spec.areaFeet} ft`)), foes = new Set(e.order.filter(u => u.hostile).map(u => u.name));
  const worst = Math.max(0, ...e.history.slice(start).map(line => line.match(/^(.+) −(\d+) HP · /)).map(m => (m && foes.has(m[1]) ? Number(m[2]) : 0)));
  if (worst < 2) return;
  for (const hero of e.order) if (!hero.hostile && hero.dying < 4 && hero.hp < hero.maxHp && hero.at.feet(at) <= spec.areaFeet && e.board.lineOfEffect(at, hero.at)) mend(e, hero, Math.trunc(worst / 2));
}

function freeWithin(e: Encounter, a: Combatant, spec: SpellSpec): Square[] { return freeSquares(e).filter(c => c.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, c)); }

/** A row of open squares through a point, across the line from the Kineticist to it. */
function wallLine(e: Encounter, a: Combatant, spec: SpellSpec, at: Square): Square[] {
  const dx = at.x - a.at.x, dy = at.y - a.at.y, open = new Map(freeSquares(e).map(c => [`${c.x},${c.y}`, c]));
  const [sx, sy] = Math.abs(dx) >= 2 * Math.abs(dy) ? [0, 1] : Math.abs(dy) >= 2 * Math.abs(dx) ? [1, 0] : [-Math.sign(dy), Math.sign(dx)];
  const row = [at], ends = [1, -1].filter(() => open.has(`${at.x},${at.y}`));
  for (let i = 1; ends.length > 0 && row.length * 5 < spec.areaFeet; i++)
    for (const way of [...ends]) {
      const next = open.get(`${at.x + sx * i * way},${at.y + sy * i * way}`);
      if (!next) ends.splice(ends.indexOf(way), 1);
      else if (row.length * 5 < spec.areaFeet) row.push(next);
    }
  return row;
}

/** Every impulse used as an action. Reactions are in kineticist.ts. */
export const IMPULSES: SpellSpec[] = [...AIR, ...EARTH, ...FIRE, ...METAL, ...WATER, ...WOOD, ...COMPOSITE];
