import { AERIAL_SHAPES, ANIMAL_SHAPES } from './apparitions';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import { resolveDefense, sizeOf } from './defenses';
import { transform } from './druid';
import { afflict, cure, grantTempHp, layZone, type Zone } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { raiseWall } from './kineticist';
import { burst, CriticalFailure, CriticalSuccess, Failure, inside, patch, resist, Success, topple } from './riders';
import { ADO, AO, APO, boon, cantrip, type Cast, none, O, self, single, spell, type SpellSpec } from './spec';
import { areaSquares, isCaster } from './spells';

// Spells that apparitions teach. The ones that other classes can learn as well name their traditions.

const mind = (_e: Encounter, _a: Combatant, t: Combatant) => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;
const crowd = (e: Encounter, but?: Combatant) => new Set(e.order.filter(u => u !== but && (!u.hostile || u.hp > 0)).map(u => u.at));

export const OMEN = 'Ill Omen', HYPNOTIZE = 'Hypnotize', ORB = 'Aqueous Orb', TREE = 'Protector Tree', GEOMETRY = 'Strange Geometry', CHARM = 'Charm', FRENZY = 'Moon Frenzy', SHIELD = 'Shield';
export const WALL_OF_ICE = 'Wall of Ice', WALL_OF_STONE = 'Wall of Stone';

/** Marks a hero whose Shield cantrip has been broken this battle. */
export const brokenShield = (a: Combatant): string => `Shield ${a.id}`;

// --- Aqueous Orb --------------------------------------------------------------------------------

const engulfed = (u: Combatant, caster: Combatant) => u.effects.some(x => x.name === ORB && x.source === caster.id);

/** The orb catches whoever fails to get out of its way, and carries off the ones inside it. */
function rollOrb({ e, caster, at }: Cast, caught: Combatant[]): void {
  const squares = patch(e, at);
  for (const t of e.order.filter(u => u.hp > 0 && engulfed(u, caster) && !squares.includes(u.at))) {
    const taken = crowd(e, t), spot = squares.filter(c => !taken.has(c)).sort((p, q) => p.feet(t.at) - q.feet(t.at))[0];
    if (!spot) continue;
    e.history.push(`${t.name} · Carried ${t.at.feet(spot)} ft`);
    t.at = spot;
  }
  for (const t of caught) {
    if (t.hp <= 0 || engulfed(t, caster) || sizeOf(t.monster?.speciesName ?? '') > 1) continue;
    if (resist(e, t, 'reflex', caster.spellDc) >= Success) continue;
    afflict(e, t, 'immobilized', 1, 'minute', { source: caster, name: ORB, dc: caster.spellDc });
    e.history.push(`${t.name} · Engulfed`);
  }
}

// --- Hypnotize ----------------------------------------------------------------------------------

const hypnotic = (e: Encounter) => e.zones.find(z => z.name === HYPNOTIZE);
/** Creatures in the cloud are dazzled, and see clearly again once they leave it. */
export function settleHaze(e: Encounter, unit: Combatant): void {
  const cloud = hypnotic(e), within = cloud?.squares.includes(unit.at) ?? false, dazed = unit.effects.some(x => x.name === HYPNOTIZE && x.kind === 'dazzled');
  if (within && !dazed) afflict(e, unit, 'dazzled', 1, 'battle', { source: e.order.find(u => u.id === cloud!.owner)!, name: HYPNOTIZE });
  else if (!within && dazed) cure(unit, 'dazzled', undefined, HYPNOTIZE);
}
/** The save against the cloud, for a creature that walks into it or stays. */
export function gaze(e: Encounter, unit: Combatant, { owner, dc, name }: Pick<Zone, 'owner' | 'dc' | 'name'>): void {
  if (unit.effects.some(x => x.name === HYPNOTIZE && x.kind === 'noReactions')) return;
  inside(e, unit, name);
  if (resist(e, unit, 'will', dc) === CriticalFailure) entrance(e, unit, e.order.find(u => u.id === owner)!);
}
function entrance(e: Encounter, unit: Combatant, source: Combatant): void {
  unit.reaction = false;
  afflict(e, unit, 'noReactions', 1, 'battle', { source, name: HYPNOTIZE });
}

// --- Strange Geometry ---------------------------------------------------------------------------

/** The cube at a square and three more, apart from each other, that catch the most foes. */
function cubes(e: Encounter, a: Combatant, at: Square): Square[] {
  const foes = e.order.filter(u => u.hostile && u.hp > 0), corners = [at];
  const worth = (c: Square) => { const squares = patch(e, c); return foes.filter(u => squares.includes(u.at)).length * 10 - e.order.filter(u => !u.hostile && squares.includes(u.at)).length * 5 + squares.length; };
  const apart = (c: Square) => corners.every(o => Math.abs(c.x - o.x) > 2 || Math.abs(c.y - o.y) > 2);
  while (corners.length < 4) {
    const next = e.board.cells().filter(c => c.feet(a.at) <= 60 && apart(c) && patch(e, c).length === 4 && e.board.lineOfEffect(a.at, c)).sort((p, q) => worth(q) - worth(p) || p.feet(at) - q.feet(at))[0];
    if (!next) break;
    corners.push(next);
  }
  return corners;
}
/** The squares of each cube, in groups of four or fewer. */
function cubesIn(z: Zone): Square[][] {
  const left = [...z.squares], groups: Square[][] = [];
  while (left.length > 0) { const [first] = left, group = left.filter(c => c.feet(first) <= 5); groups.push(group); for (const c of group) left.splice(left.indexOf(c), 1); }
  return groups;
}
function bend(e: Encounter, unit: Combatant, z: Pick<Zone, 'owner' | 'dc' | 'name'>, save = resist(e, unit, 'will', z.dc)): void {
  if (save >= Success) return;
  afflict(e, unit, 'warped', 1, 'battle', { source: e.order.find(u => u.id === z.owner)!, name: GEOMETRY });
  e.history.push(`${unit.name} · Lost in the geometry`);
}
/** Whoever is fooled leaves a cube through a random one. */
export function leaveCube(e: Encounter, unit: Combatant, from: Square): void {
  const z = e.zones.find(o => o.name === GEOMETRY);
  if (!z || unit.hp <= 0 || unit.level('warped') === 0 || !z.squares.includes(from) || z.squares.includes(unit.at)) return;
  const groups = cubesIn(z), exit = groups[e.roll(groups.length) - 1];
  if (exit.includes(from)) return;
  const taken = crowd(e, unit), rivals = e.order.filter(u => u.hostile !== unit.hostile && u.hp > 0), near = (c: Square) => Math.min(...rivals.map(u => u.at.feet(c)), 999);
  const spot = e.board.cells().filter(c => !taken.has(c) && !z.squares.includes(c) && exit.some(s => s.feet(c) === 5)).sort((p, q) => near(p) - near(q))[0];
  if (!spot) return;
  unit.at = spot;
  e.history.push(`${unit.name} · Comes out of another cube`);
}

// --- Moon Frenzy --------------------------------------------------------------------------------

/** Heroes whose own magic a frenzy would silence. */
const casts = (u: Combatant) => isCaster(u.name) || u.name === 'Kineticist';

/** Raise a wall in 10-foot sections. A broken one leaves rubble, which deals `cold` dice of damage. */
const raise = ({ e, caster, spec, at }: Cast, hp: number, hardness: number, cold = 0) => raiseWall(e, caster, spec.name, areaSquares(e, caster, spec, at), 2, hp, 0, { hardness, cold });

const shapeSpell = (family: string, shape: string, baseRank: number): SpellSpec => spell({ ...self, name: `${family} (${shape})`, baseRank, fits: (_e, a) => a.form === null,
  text: `Turn into a ${shape.toLowerCase()} for a minute, with the shape’s own AC, Speed and attacks. You cannot cast spells in it, but you can Sustain them.`,
  effect: ({ e, caster, rank }) => { transform(e, caster, shape, false, rank); (caster.name === 'Bard' ? e.bard : e.animist).formTurns = 10; } });

export const APPARITION_SPELLS: SpellSpec[] = [
  spell({ ...cantrip, ...boon, name: 'Rousing Splash', traits: ['water'], rangeFeet: 60, fits: (e, _a, t) => t.hp > 0 && !e.immune.has(`Rousing Splash ${t.id}`),
    text: 'Cold water gives an ally 1d4 temporary HP per rank, once per battle, and a DC 10 flat check to end persistent acid or fire damage.',
    effect: ({ e, rank, targets }) => {
      for (const t of targets) {
        e.immune.add(`Rousing Splash ${t.id}`);
        grantTempHp(e, t, e.roll(4, rank));
        const acid = t.persistent.find(p => p.kind === 'Acid');
        if ((t.fireDice === 0 && !acid) || e.roll(20) < 10) continue;
        const burning = t.fireDice > 0;
        if (burning) t.fireDice = 0; else t.persistent = t.persistent.filter(p => p !== acid);
        e.history.push(`${t.name} · ${burning ? 'The fire goes out' : 'The acid washes off'}`);
      }
    } }),
  spell({ ...cantrip, ...self, name: SHIELD, traditions: ADO, traits: ['verbal'], actions: 1, fits: (e, a) => !e.immune.has(brokenShield(a)) && !a.effects.some(x => x.name === SHIELD),
    text: 'A shield of force gives +1 AC until your next turn. You can Shield Block a Strike with it: Hardness 5, plus 5 every two ranks. Blocking ends it, and you cannot cast it again this battle.',
    effect: ({ e, caster }) => afflict(e, caster, 'acCircumstance', 1, 'start', { name: SHIELD }) }),
  spell({ ...single, ...none, name: 'Interposing Earth', traits: ['earth'], baseRank: 1, rangeFeet: 0, defense: 'None', aim: 'self', fits: () => false,
    text: 'Reaction, when a foe Strikes you or an area calls for a Reflex save. A slab of earth gives you +2 against it. If you are hurt anyway, the slab breaks and takes 2 of the damage, or 8 from rank 4. It uses your lowest apparition slot. A slab that holds for longer is left out.' }),
  spell({ ...single, ...none, name: TREE, traits: ['plant', 'wood'], baseRank: 1, rangeFeet: 30, defense: 'None',
    aims: (e, a) => { const taken = crowd(e); return e.board.cells().filter(c => !taken.has(c) && c.feet(a.at) <= 30 && e.board.lineOfEffect(a.at, c)); },
    text: 'A tree grows in an empty square for a minute. It takes the damage of Strikes that hit heroes beside it, up to 10 HP per rank. Anyone can walk through its square.',
    effect: ({ e, caster, at, rank }) => layZone(e, { name: TREE, squares: [at], owner: caster.id, turns: 10, rank: rank * 10 }) }),
  spell({ ...single, ...none, name: OMEN, traditions: O, traits: ['curse'], baseRank: 1, rangeFeet: 30, defense: 'Will', fits: (_e, _a, t) => t.level('misfortune') === 0,
    text: 'Will save. On a failure the foe rolls its next attack before your next turn twice and keeps the worse die. On a critical failure it does so for every attack.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      afflict(e, t, 'misfortune', save === CriticalFailure ? 2 : 1, 'start', { source: caster, name: OMEN });
      e.history.push(`${t.name} · Ill-fated`);
    } }),
  spell({ ...single, ...none, name: CHARM, traditions: APO, traits: ['mental', 'emotion'], incapacitation: true, baseRank: 1, rangeFeet: 30, defense: 'Will', saveMod: () => 4, fits: (e, a, t) => mind(e, a, t) && !t.from('charmed', a),
    text: 'Will save, at +4 because of the fight. On a failure the foe cannot act against you for the rest of the battle, but still can against your allies. It ends if you act against the foe. Incapacitation.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      afflict(e, t, 'charmed', 1, 'battle', { source: caster, name: CHARM });
      e.history.push(`${t.name} · Cannot act against ${caster.name}`);
    } }),
  spell({ ...single, name: 'Exploding Earth', traits: ['earth'], kind: 'Physical', baseRank: 2, step: 2, rangeFeet: 120, defense: 'SpellAttack', dice: 4, sides: 6, heightenDice: 2,
    text: 'Spell attack for 4d6 bludgeoning, plus 1d6 splash to the target and everyone beside it. Every two ranks add 2d6, and 1d6 splash. After a critical hit the foe must succeed at a Fortitude save or fall prone.',
    rider: ({ e, caster, up }, t, degree) => {
      if (degree < Success) return;
      const amount = e.roll(6, 1 + up);
      for (const u of e.order.filter(o => o.hp > 0 && o.at.feet(t.at) <= 5)) damage(e, u, adjust(e, u, 'Physical', amount), false, false);
      if (degree === CriticalSuccess && t.hp > 0 && resist(e, t, 'fort', caster.spellDc) < Success) topple(e, t);
    } }),
  spell({ ...none, name: ORB, traits: ['water'], baseRank: 3, rangeFeet: 60, area: 'Patch', areaFeet: 10, defense: 'None', sustainAims: true, sustainFeet: 10, roams: true,
    text: 'A 10-foot orb of water engulfs each creature it rolls over that fails a Reflex save. Those inside cannot move until they Escape. Sustain it to roll it up to 10 feet, with everyone inside. Huge creatures are too big, and the need to hold your breath is left out.',
    effect: c => rollOrb(c, c.targets), sustain: c => rollOrb(c, c.targets) }),
  spell({ ...none, name: HYPNOTIZE, traditions: AO, traits: ['mental', 'verbal'], baseRank: 3, rangeFeet: 120, area: 'Burst', areaFeet: 10, defense: 'Will', sustain: () => {},
    text: 'A 10-foot burst of shifting patterns dazzles everyone inside while you Sustain it. A creature that critically fails a Will save there also loses its reactions. Being fascinated changes nothing here.',
    rider: ({ e, caster }, t, save) => { if (save === CriticalFailure) entrance(e, t, caster); },
    after: ({ e, caster, at, spec }) => {
      layZone(e, { name: HYPNOTIZE, squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 11, dc: caster.spellDc, when: 'end', hazard: gaze });
      for (const u of e.order) if (u.hp > 0) settleHaze(e, u);
    } }),
  spell({ ...single, name: 'Grasp of the Deep', traits: ['mental', 'water'], kind: 'Physical', baseRank: 4, rangeFeet: 60, defense: 'Will', dice: 6, sides: 6, fits: mind,
    text: 'The weight of the deep sea deals 6d6 bludgeoning. Basic Will save; a failure also grabs the foe for a minute, until it Escapes.',
    rider: ({ e, caster }, t, save) => { if (save <= Failure) afflict(e, t, 'grabbed', 1, 'minute', { source: caster, name: 'Grasp of the Deep', dc: caster.spellDc }); } }),
  spell({ ...none, name: WALL_OF_ICE, traits: ['water'], kind: 'Cold', baseRank: 5, step: 2, actions: 3, rangeFeet: 120, area: 'Wall', areaFeet: 60, clear: true, defense: 'None',
    text: 'A straight wall of ice across your view for a minute, up to 60 feet long and stopping at creatures and obstacles. It blocks movement and sight. Foes can break each 10-foot section (Hardness 10, 40 HP), which leaves difficult terrain that deals 2d6 cold to whoever crosses it. The dome shape is left out.',
    effect: c => { raise(c, 40 + 10 * c.up, 10, 2 + c.up); c.e.animist.iceTurns = 10; } }),
  spell({ ...none, name: WALL_OF_STONE, traits: ['earth'], baseRank: 5, step: 2, actions: 3, rangeFeet: 120, area: 'Wall', areaFeet: 120, clear: true, defense: 'None',
    text: 'A straight wall of stone across your view for the rest of the battle, up to 120 feet long and stopping at creatures and obstacles. It blocks movement and sight. Foes can break each 10-foot section (Hardness 14, 50 HP), which leaves difficult terrain. Other shapes are left out.',
    effect: c => raise(c, 50 + 15 * c.up, 14) }),
  spell({ ...none, name: FRENZY, baseRank: 5, rangeFeet: 0, area: 'Emanation', areaFeet: 30, defense: 'None', aim: 'ally', most: 5, fits: (_e, _a, t) => t.hp > 0 && !casts(t) && !t.form && t.level('frenzied') === 0,
    text: 'Allies within 30 feet who do not cast spells turn feral for a minute: 5 temporary HP, +10 feet of Speed, and fangs (2d8 piercing) and agile claws (2d6 slashing) that bleed for 1d4 on a critical hit. They should not be able to concentrate, so casters are spared and other limits are left out.',
    effect: ({ e, caster, targets }) => {
      for (const t of targets.slice(0, 5)) {
        grantTempHp(e, t, 5);
        afflict(e, t, 'speedBonus', 10, 'minute', { source: caster, name: FRENZY });
        afflict(e, t, 'frenzied', 1, 'minute', { source: caster, name: FRENZY });
        e.history.push(`${t.name} · Grows fangs and claws`);
      }
    } }),
  spell({ ...none, name: GEOMETRY, traditions: O, traits: ['mental'], baseRank: 5, actions: 3, rangeFeet: 60, area: 'Patch', areaFeet: 10, defense: 'None', aims: (e, a) => e.board.cells().filter(c => c.feet(a.at) <= 60 && e.board.lineOfEffect(a.at, c) && patch(e, c).length === 4),
    squares: (e, a, _spec, at) => cubes(e, a, at).flatMap(c => patch(e, c)),
    text: 'Four 10-foot cubes twist into each other for a minute: the one you choose, and three more that catch the most foes. A creature inside that fails a Will save finds them hard to cross, and comes out of a random one when it leaves.',
    effect: ({ e, caster, spec, at, targets }) => {
      const zone = { name: GEOMETRY, owner: caster.id, dc: caster.spellDc };
      layZone(e, { ...zone, squares: spec.squares!(e, caster, spec, at), turns: 10, rough: 5, when: 'enter',
        hazard: (battle, unit, z) => {
          if (z.caught?.has(`${unit.id}`) || unit.level('warped') > 0) return;
          z.caught = new Set(z.caught).add(`${unit.id}`);
          inside(battle, unit, z.name);
          bend(battle, unit, z);
        } });
      const laid = e.zones.find(z => z.name === GEOMETRY)!;
      laid.caught = new Set(targets.map(t => `${t.id}`));
      for (const t of targets) { inside(e, t, GEOMETRY); bend(e, t, zone); }
    } }),
  ...ANIMAL_SHAPES.map(shape => shapeSpell('Animal Form', shape, 2)), ...AERIAL_SHAPES.map(shape => shapeSpell('Aerial Form', shape, 4)),
];
