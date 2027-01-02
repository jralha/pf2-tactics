import { basicSave, type Degree } from './checks';
import { clericIsUndead } from './cleric';
import { adjust, canStrike, damage, provoke, strike } from './combat';
import type { Combatant } from './combatant';
import { confuse, hitSelf, idle } from './confusion';
import { type DamageKind, resolveDefense } from './defenses';
import { afflict, frighten, grantTempHp, layZone, mend, runHazards, type Span, suffers, type Zone } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { approach, tripped } from './maneuvers';
import { allies, burn, burst, byDegree, CriticalFailure, CriticalSuccess, drag, drain, Failure, grant, inside, lacks, repeatAttack, resist, Success, topple } from './riders';
import { A, AD, ADO, ADP, ALL, AO, AP, APO, D, DO, DP, DPO, P, PO, boon, cantrip, type Cast, none, self, single, spell, type SpellSpec } from './spec';
import { areaSquares, pushAway } from './spells';

type Save = 'fort' | 'reflex' | 'will';
/** One kind of damage: its type, dice and die size. */
type Part = [DamageKind, number, number];
type Hazard = NonNullable<Zone['hazard']>;

// --- Helpers ------------------------------------------------------------------------------------

/** Deal spell damage of one kind and return what the target's defenses let through. */
function hurt(e: Encounter, t: Combatant, kind: DamageKind, amount: number, crit = false): number {
  const dealt = adjust(e, t, kind, amount);
  damage(e, t, dealt, false, crit);
  return dealt;
}

/** Damage every creature that fails to resist, outside the usual first casting. Returns the most one creature took. */
function rake(e: Encounter, victims: Combatant[], which: Save, dc: number, parts: Part[], then?: (t: Combatant, save: Degree) => void): number {
  const rolled = parts.map(([kind, dice, sides]) => [kind, e.roll(sides, dice)] as const);
  let most = 0;
  for (const t of victims) {
    if (t.hp <= 0) continue;
    const save = resist(e, t, which, dc);
    const taken = rolled.reduce((sum, [kind, amount]) => sum + (t.hp > 0 ? hurt(e, t, kind, basicSave(amount, save), save === CriticalFailure) : 0), 0);
    most = Math.max(most, taken);
    if (t.hp > 0) then?.(t, save);
  }
  return most;
}

/** Persistent damage that follows a save: half on a success, double on a critical failure. */
export function linger(e: Encounter, t: Combatant, kind: DamageKind, save: Degree, dice: number, sides: number, flat = 0): void {
  if (save === CriticalSuccess) return;
  if (save === CriticalFailure) burn(e, t, kind, dice * 2, sides, flat * 2);
  else if (save === Failure) burn(e, t, kind, dice, sides, flat);
  // Half of an odd number of dice is rounded to a smaller die or a flat amount.
  else if (dice === 1) burn(e, t, kind, 1, sides / 2);
  else if (dice > 0) burn(e, t, kind, Math.trunc(dice / 2), sides, dice % 2 ? Math.round(sides / 4) : 0);
  else if (flat > 1) burn(e, t, kind, 0, 0, Math.trunc(flat / 2));
}

const lay = ({ e, caster, spec, at }: Cast, zone: Partial<Zone>) =>
  layZone(e, { name: spec.name, squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, dc: caster.spellDc, ...zone });
/** An area that damages a creature, with a basic save. */
const scour = (which: Save, kind: DamageKind, dice: number, sides: number, then?: (e: Encounter, t: Combatant, save: Degree, z: Zone) => void): Hazard => (e, t, z) => {
  inside(e, t, z.name);
  const amount = e.roll(sides, dice), save = resist(e, t, which, z.dc);
  hurt(e, t, kind, basicSave(amount, save), save === CriticalFailure);
  if (t.hp > 0) then?.(e, t, save, z);
};
/** Limit a hazard to once per round for each creature. */
const oncePerRound = (run: Hazard): Hazard => (e, t, z, crossed) => {
  const key = `${e.round}:${t.id}`;
  if (z.caught?.has(key)) return;
  z.caught = new Set(z.caught).add(key);
  run(e, t, z, crossed);
};
const unitOf = (e: Encounter, id: number) => e.order.find(u => u.id === id)!;
const ownerOf = (e: Encounter, z: Zone) => unitOf(e, z.owner);
/** The creatures one caster's spell still holds. */
const held = ({ e, caster, spec }: Cast) => e.order.filter(u => u.hp > 0 && u.effects.some(x => x.name === spec.name && x.source === caster.id));
const release = (t: Combatant, name: string) => { t.effects = t.effects.filter(x => x.name !== name); };

const taken = (e: Encounter, a: Combatant) => new Set(e.order.filter(u => u !== a && (!u.hostile || u.hp > 0)).map(u => u.at));
/** Empty squares a caster can see within a distance. */
const landing = (feet: number) => (e: Encounter, a: Combatant): Square[] => {
  const full = taken(e, a);
  return e.board.cells().filter(c => c !== a.at && !full.has(c) && c.feet(a.at) <= feet && e.board.lineOfEffect(a.at, c));
};
/** Empty squares within a walk of this many feet. */
function walk(e: Encounter, a: Combatant, feet: number, light: boolean): Square[] {
  if (a.held || a.prone) return [];
  const foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at)), friends = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at));
  return [...e.board.moves(a.at, feet, false, friends, foes, light).keys()].filter(c => c !== a.at);
}
/** Put the caster in a square, which counts as entering whatever lies there. */
function land(e: Encounter, a: Combatant, to: Square): void {
  a.at = to;
  runHazards(e, a, 'enter');
}
const nimble = (squares: (e: Encounter, a: Combatant) => Square[]) => (e: Encounter, a: Combatant) => (a.held || a.prone ? [] : squares(e, a));
const space = { ...single, ...none, defense: 'None', aim: 'space', rangeFeet: 500 } as const;

const mind = (_e: Encounter, _a: Combatant, t: Combatant) => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;
const living = (e: Encounter, _a: Combatant, t: Combatant) => !clericIsUndead(e, t);
/** A foe the caster's melee weapon reaches. */
const inMelee = (e: Encounter, a: Combatant, t: Combatant) => a.rangeIncrement === 0 && canStrike(e, a, t);
const swing = (e: Encounter, a: Combatant, t: Combatant, extraDamage = 0) => {
  e.history.push(`${a.name} · Strike → ${t.name}`);
  return strike(e, t, 'Strike', { extraDamage });
};

/** Centres for several bursts that do not overlap: the aimed one, then other foes with no ally close by. */
function spread({ e, caster, at, spec }: Cast, count: number, gap: number): Square[] {
  const centres = [at];
  for (const u of e.order.filter(o => o.hostile && o.hp > 0).sort((x, y) => x.at.feet(at) - y.at.feet(at)))
    if (centres.length < count && centres.every(c => c.feet(u.at) >= gap) && u.at.feet(caster.at) <= spec.rangeFeet && e.board.lineOfEffect(caster.at, u.at) &&
      !allies(e).some(a => a.at.feet(u.at) <= spec.areaFeet)) centres.push(u.at);
  return centres;
}

interface Affliction { most: number; rounds?: number; incapacitation?: boolean; apply: (e: Encounter, t: Combatant, stage: number, caster: Combatant) => void }
/** Start a disease or poison. Its stage moves with a Fortitude save at the end of each of the victim's turns. */
function infect({ e, caster, spec, rank }: Cast, t: Combatant, first: number, { most, rounds = Infinity, incapacitation = false, apply }: Affliction): void {
  const { name } = spec, dc = caster.spellDc, source = caster.id;
  const reach = (e: Encounter, t: Combatant, next: number, left: number) => {
    const caster = unitOf(e, source), stage = Math.min(most, next);
    release(t, name);
    if (stage <= 0) { e.history.push(`${t.name} · ${name} ends`); return; }
    e.history.push(`${t.name} · ${name} stage ${stage}`);
    afflict(e, t, 'lingering', stage, 'battle', { source: caster, name, memo: { left }, pulse: (battle, unit, x, when) => {
      if (when === 'start') return;
      const rest = x.memo!.left! - 1;
      if (rest <= 0) { reach(battle, unit, 0, 0); return; }
      inside(battle, unit, name);
      let save: number = resist(battle, unit, 'fort', dc);
      if (incapacitation && (unit.monster?.level ?? battle.level) > 2 * rank) save = Math.min(CriticalSuccess, save + 1);
      reach(battle, unit, stage + [2, 1, -1, -2][save], rest);
    } });
    apply(e, t, stage, caster);
  };
  reach(e, t, first, rounds);
}

/** Put a creature to sleep until something hurts it. */
export function doze(e: Encounter, t: Combatant, source: Combatant, span: Span, light: boolean): void {
  const more = { source, name: 'Sleep', fragile: true };
  t.reaction = false;
  afflict(e, t, 'asleep', 1, span, { ...more, pulse: (battle, unit, _x, when) => {
    if (when === 'end') return;
    if (light && battle.roll(20) + (unit.monster?.perception ?? unit.wis + battle.level + 2) - 4 >= 5) {
      release(unit, 'Sleep');
      battle.history.push(`${unit.name} · Wakes up`);
    } else idle(battle, unit, 'Asleep');
  } });
  afflict(e, t, 'acPenalty', 4, span, more);
  afflict(e, t, 'reflexPenalty', 4, span, more);
  afflict(e, t, 'noReactions', 1, span, more);
}

const vigor = (u: Combatant) => u.hp + u.tempHp;
const snapshot = (e: Encounter, unit: Combatant) => new Map(e.order.filter(u => u.hostile !== unit.hostile).map(u => [u.id, vigor(u)]));
const wounded = (e: Encounter, before: Map<number, number>) => [...before].filter(([id, hp]) => vigor(unitOf(e, id)) < hp).length;

// --- Cantrips -----------------------------------------------------------------------------------

const CANTRIPS: SpellSpec[] = [
  spell({ ...cantrip, ...single, name: 'Daze', traditions: ADO, kind: 'Mental', traits: ['mental'], step: 2, rangeFeet: 60, defense: 'Will', dice: 1, sides: 6, heightenDice: 1,
    text: '1d6 mental, plus 1d6 every two ranks. Basic Will save; a critical failure also stuns 1.',
    rider: byDegree('stunned', [[1, 'minute']], 'Daze') }),
  spell({ ...cantrip, ...single, name: 'Void Warp', traditions: ADO, kind: 'Void', rangeFeet: 30, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 1, fits: living,
    text: '2d4 void to a living foe, plus 1d4 per rank. Basic Fortitude save; a critical failure also enfeebles 1 until your next turn.',
    rider: byDegree('enfeebled', [[1, 'start']], 'Void Warp') }),
  spell({ ...cantrip, ...single, name: 'Telekinetic Projectile', traditions: AO, kind: 'Physical', rangeFeet: 30, defense: 'SpellAttack', dice: 2, sides: 6, heightenDice: 1,
    text: 'Spell attack with a loose object for 2d6 physical, plus 1d6 per rank.' }),
  spell({ ...cantrip, ...single, name: 'Phase Bolt', traditions: AO, kind: 'Physical', rangeFeet: 60, defense: 'SpellAttack', dice: 3, sides: 4, heightenDice: 1, pierce: 2,
    text: 'Spell attack for 3d4 piercing, plus 1d4 per rank. It ignores 2 points of the foe’s cover or shield bonus to AC.' }),
];

// --- Rank 1 -------------------------------------------------------------------------------------

const RANK_1: SpellSpec[] = [
  spell({ name: 'Gravitational Pull', traditions: AO, baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Fortitude', variableActions: true,
    byCost: { 1: {}, 2: {}, 3: { rangeFeet: 0, area: 'Emanation', areaFeet: 30, selective: true, most: 5 } },
    text: 'Fortitude save or be pulled 10 feet towards you, and knocked prone on a critical failure. Two actions pull 20 feet. Three actions pull up to five foes within 30 feet by 10 feet each.',
    rider: ({ e, caster, cost }, t, save) => {
      if (save <= Failure) drag(e, t, caster.at, cost === 2 ? 4 : 2);
      if (save === CriticalFailure) topple(e, t);
    } }),
  spell({ name: 'Horizon Thunder Sphere', traditions: AP, kind: 'Electricity', baseRank: 1, rangeFeet: 30, ...single, defense: 'SpellAttack', dice: 3, sides: 6, heightenDice: 2, variableActions: true,
    byCost: { 2: {}, 3: { rangeFeet: 60 } },
    text: 'Spell attack for 3d6 electricity, plus 2d6 per rank. A critical hit also dazzles for a round. Three actions double the range to 60 feet and deal half damage on a miss. The two-round version is left out.',
    rider: ({ e, caster, cost, up }, t, degree) => {
      if (degree === CriticalSuccess) afflict(e, t, 'dazzled', 1, 1, { source: caster, name: 'Horizon Thunder Sphere' });
      else if (degree === Failure && cost === 3) hurt(e, t, 'Electricity', Math.trunc(e.roll(6, 3 + 2 * up) / 2));
    } }),
  spell({ name: 'Goblin Pox', traditions: AP, baseRank: 1, rangeFeet: 5, ...single, ...none, defense: 'Fortitude', fits: (_e, _a, t) => !/Goblin/.test(t.monster?.speciesName ?? '') && !t.effects.some(x => x.name === 'Goblin Pox'),
    text: 'A disease by touch. Fortitude save; a success sickens 1 for a minute. Otherwise the pox sickens 1 and, at stage 2, also slows 1. The foe saves again at the end of each turn. Goblins are immune.',
    rider: (c, t, save) => {
      const { e, caster } = c;
      if (save === Success) afflict(e, t, 'sickened', 1, 'minute', { source: caster, name: 'Goblin Pox rash' });
      if (save <= Failure) infect(c, t, save === Failure ? 1 : 2, { most: 3, apply: (e, t, stage, source) => {
        afflict(e, t, 'sickened', 1, 'battle', { source, name: 'Goblin Pox' });
        if (stage === 2) afflict(e, t, 'slowed', 1, 'battle', { source, name: 'Goblin Pox' });
      } });
    } }),
  spell({ name: 'Spirit Link', traditions: DO, baseRank: 1, ...boon, rangeFeet: 30, fits: (_e, a, t) => t !== a && !a.effects.some(x => x.name === 'Spirit Link'),
    text: 'Link yourself to an ally. Now and at the start of each of your turns you give them 2 HP, plus 2 per rank above 1st, if they are hurt. It never takes your last Hit Point.',
    effect: ({ e, caster, up, targets: [{ id }] }) => {
      const give = (e: Encounter, caster: Combatant) => {
        const ally = unitOf(e, id), n = Math.min(2 + 2 * up, ally.maxHp - ally.hp, caster.hp - 1);
        if (n <= 0 || ally.hp <= 0) return;
        caster.hp -= n;
        ally.hp += n;
        e.history.push(`${caster.name} −${n} HP · ${caster.hp}/${caster.maxHp}`, `${ally.name} · Restored ${n} HP`);
      };
      afflict(e, caster, 'lingering', 1, 'battle', { source: caster, name: 'Spirit Link', pulse: (battle, unit, _x, when) => { if (when === 'start') give(battle, unit); } });
      give(e, caster);
    } }),
  spell({ name: 'Camel Spit', traditions: AP, kind: 'Acid', baseRank: 1, rangeFeet: 15, ...single, defense: 'SpellAttack', dice: 1, sides: 6, heightenDice: 1, sustainAims: true, lingers: true, turns: 3,
    text: 'Spell attack within 15 feet for 1d6 acid, plus 1d6 per rank. A hit also dazzles for a round and a critical hit adds persistent acid. Sustain it to spit again on each of your next two turns.',
    rider: spat, sustain: c => repeatAttack(c, spat) }),
  spell({ name: 'Jump', traditions: AP, baseRank: 1, ...space, actions: 1, spaces: nimble(landing(30)),
    text: 'Leap to any empty square within 30 feet that you can see, over whatever is in the way. The longer rank 3 version is left out.',
    effect: ({ e, caster, at }) => land(e, caster, at) }),
  spell({ name: 'Sleep', traditions: AO, traits: ['mental'], baseRank: 1, incapacitation: true, rangeFeet: 30, area: 'Burst', areaFeet: 5, ...none, defense: 'Will',
    text: 'Will save in a 5-foot burst or fall asleep: off-guard, −4 to AC and Reflex saves, and no actions until hurt. The noise of battle usually wakes a sleeper at the start of its turn. From rank 4 noise does not, and they sleep for a round, or a minute on a critical failure. Incapacitation.',
    rider: ({ e, caster, rank }, t, save) => {
      if (save > Failure) return;
      if (rank >= 4) topple(e, t);
      doze(e, t, caster, rank >= 4 && save === Failure ? 'theirs' : 'minute', rank < 4);
    } }),
  spell({ name: 'Kinetic Ram', traditions: AO, traits: ['verbal'], baseRank: 1, rangeFeet: 15, ...single, ...none, defense: 'Fortitude', variableActions: true,
    byCost: { 1: {}, 2: { rangeFeet: 30 }, 3: { rangeFeet: 0, area: 'Emanation', areaFeet: 5 } },
    text: 'Fortitude save or be pushed 10 feet, or 20 on a critical failure. One action reaches 15 feet. Two reach 30, push twice as far, and a critical failure also knocks prone for 1d6 damage. Three push every creature beside you.',
    rider: ({ e, caster, cost }, t, save) => {
      if (save > Failure) return;
      pushAway(e, caster.at, t, (save === CriticalFailure ? 4 : 2) * (cost === 2 ? 2 : 1));
      if (cost !== 2 || save !== CriticalFailure) return;
      topple(e, t);
      hurt(e, t, 'Physical', e.roll(6));
    } }),
  spell({ name: 'Benediction', traditions: D, baseRank: 1, ...self, area: 'Emanation', areaFeet: 15, fits: lacks('acStatus'),
    text: 'You and allies within 15 feet gain a +1 status bonus to AC for a minute. Widening the area by Sustaining it is left out.',
    effect: c => { grant('acStatus', 1, 'minute', 'Benediction')(c); c.e.history.push(`Benediction · ${c.targets.length} allies`); } }),
  spell({ name: 'Malediction', traditions: D, baseRank: 1, rangeFeet: 0, area: 'Emanation', areaFeet: 10, ...none, defense: 'Will', selective: true,
    text: 'Foes within 10 feet take a −1 status penalty to AC for a minute. Will save negates. Widening the area by Sustaining it is left out.',
    rider: byDegree('acPenalty', [[1, 'minute'], [1, 'minute']], 'Malediction') }),
  spell({ name: 'Befuddle', traditions: AO, traits: ['mental'], baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: mind,
    text: 'Will save. For a round the foe is clumsy and stupefied: 1 on a success, 2 on a failure and 3 on a critical failure, which also confuses it into attacking anyone near.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Befuddle' };
      afflict(e, t, 'clumsy', 3 - save, 1, more);
      afflict(e, t, 'stupefied', 3 - save, 1, more);
      if (save === CriticalFailure) confuse(e, t, caster, 1);
    } }),
  spell({ name: 'Agitate', traditions: AO, traits: ['mental'], baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: mind,
    text: 'Will save. The foe must move on each of its turns or take 2d8 mental, plus 2d8 per rank. It lasts 1 round on a success, 2 on a failure and 4 on a critical failure.',
    rider: ({ e, caster, rank }, t, save) => {
      if (save === CriticalSuccess) return;
      afflict(e, t, 'lingering', 1, 'battle', { source: caster, name: 'Agitate', memo: { left: [4, 2, 1][save] }, pulse: (battle, unit, { memo = {} }, when) => {
        if (when === 'start') { memo.at = unit.at; return; }
        memo.left!--;
        if (memo.left! <= 0) release(unit, 'Agitate');
        if (unit.at !== memo.at) return;
        inside(battle, unit, 'Agitate');
        hurt(battle, unit, 'Mental', battle.roll(8, 2 * rank));
      } });
    } }),
  spell({ name: 'Endure', traditions: AO, baseRank: 1, ...boon, actions: 1, fits: (_e, _a, t) => t.tempHp === 0,
    text: 'An ally in reach gains 5 temporary HP, plus 5 per rank above 1st.', effect: ({ e, targets, rank }) => { for (const t of targets) grantTempHp(e, t, 5 * rank); } }),
  spell({ name: 'Acidic Burst', traditions: AP, kind: 'Acid', baseRank: 1, rangeFeet: 0, area: 'Emanation', areaFeet: 5, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 2,
    text: '2d6 acid per rank to every other creature within 5 feet. Basic Reflex save.' }),
  spell({ name: 'Shockwave', traditions: AP, baseRank: 1, rangeFeet: 15, area: 'Cone', areaFeet: 15, ...none, defense: 'Reflex', byRank: rank => ({ rangeFeet: 10 + 5 * rank, areaFeet: 10 + 5 * rank }),
    text: 'Reflex save in a 15-foot cone, 5 feet longer per rank. A success leaves the creature off-guard until its turn, and a failure knocks it prone. A critical failure also deals 1d6 bludgeoning.',
    rider: ({ e, caster }, t, save) => {
      if (save === Success) {
        afflict(e, t, 'offGuard', 1, 'theirs', { source: caster, name: 'Shockwave', pulse: (_e, unit, _x, when) => { if (when === 'start') release(unit, 'Shockwave'); } });
      }
      if (save <= Failure) topple(e, t);
      if (save === CriticalFailure) hurt(e, t, 'Physical', e.roll(6));
    } }),
];

function spat({ e, caster, up }: Cast, t: Combatant, degree: Degree): void {
  if (degree < Success) return;
  afflict(e, t, 'dazzled', 1, 1, { source: caster, name: 'Camel Spit' });
  if (degree === CriticalSuccess) burn(e, t, 'Acid', 0, 0, 1 + up);
}

// --- Rank 2 -------------------------------------------------------------------------------------

const RANK_2: SpellSpec[] = [
  spell({ name: 'Blood Runs Cold', traditions: AO, kind: 'Cold', step: 2, baseRank: 2, rangeFeet: 60, ...single, ...none, defense: 'Fortitude',
    text: '1d6 persistent cold, plus 1d6 every two ranks. Fortitude save; a success halves it. A failure also slows 1 for a round, or until the cold ends on a critical failure.',
    rider: ({ e, caster, up }, t, save) => {
      linger(e, t, 'Cold', save, 1 + up, 6);
      const more = { source: caster, name: 'Blood Runs Cold' };
      if (save === Failure) afflict(e, t, 'slowed', 1, 'theirs', more);
      if (save === CriticalFailure) afflict(e, t, 'slowed', 1, 'battle', { ...more, during: 'Cold' });
    } }),
  spell({ name: 'Bone Spray', traditions: ADO, kind: 'Physical', baseRank: 2, rangeFeet: 15, area: 'Cone', areaFeet: 15, defense: 'Reflex', dice: 2, sides: 10, heightenDice: 1,
    text: '2d10 piercing in a 15-foot cone, plus 1d10 per rank, and 1 persistent bleed, plus 1 per rank. Basic Reflex save.',
    rider: ({ e, up }, t, save) => linger(e, t, 'Bleed', save, 0, 0, 1 + up) }),
  spell({ name: 'Dimensional Drop', traditions: AO, baseRank: 2, rangeFeet: 60, ...single, ...none, defense: 'Reflex', byRank: rank => (rank >= 5 ? { rangeFeet: 0, area: 'Emanation', areaFeet: 60, selective: true, most: 5 } : {}),
    text: 'Drop a foe through a portal. Reflex save; it falls 10 feet on a success, 20 on a failure and 40 on a critical failure, takes half that as damage and lands prone. At rank 5 it takes the nearest five foes within 60 feet.',
    rider: ({ e }, t, save) => {
      if (save === CriticalSuccess) return;
      hurt(e, t, 'Physical', [20, 10, 5][save]);
      topple(e, t);
    } }),
  spell({ name: 'Disintegrating Puddle', traditions: AP, kind: 'Acid', step: 2, baseRank: 2, rangeFeet: 30, ...single, defense: 'SpellAttack', dice: 2, sides: 12, heightenDice: 2,
    text: 'Spell attack for 2d12 acid, plus 2d12 every two ranks. A hit leaves a puddle under and around the foe for a minute that deals 1d4 acid, plus 1d4 every two ranks, to creatures that enter it or start their turn there.',
    rider: (c, t, degree) => {
      if (degree >= Success) lay(c, { squares: burst(c.e, t.at, 5), when: 'both', rank: 1 + c.up, hazard: (e, unit, z) => { inside(e, unit, z.name); hurt(e, unit, 'Acid', e.roll(4, z.rank)); } });
    } }),
  spell({ name: 'Disorienting Flash', traditions: ALL, kind: 'Sonic', baseRank: 2, rangeFeet: 60, ...single, defense: 'Fortitude', dice: 1, sides: 10, heightenDice: 1, variableActions: true,
    byCost: { 1: {}, 2: { dice: 2, area: 'Burst', areaFeet: 10 }, 3: { dice: 2, area: 'Burst', areaFeet: 20 } },
    text: 'Sonic damage with a basic Fortitude save; a failure also dazzles until the end of your next turn. One action deals 1d10 to one square, two deal 2d10 in a 10-foot burst and three widen it to 20 feet. Each adds 1d10 per rank. Deafness is left out.',
    rider: byDegree('dazzled', [[1, 'end'], [1, 'end']], 'Disorienting Flash') }),
  spell({ name: 'Feral Shades', traditions: PO, kind: 'Physical', extraKind: 'Void', baseRank: 2, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Fortitude', dice: 2, sides: 4, heightenDice: 1, extraDice: 2, extraSides: 4, extraHeightenDice: 1,
    saveMod: (_e, t) => (t.prone || suffers(t, 'Bleed') ? -2 : 0),
    text: '2d4 slashing and 2d4 void in a 30-foot cone, plus 1d4 each per rank. Basic Fortitude save, at −2 for prone or bleeding creatures.' }),
  spell({ name: 'Ignite Fireworks', traditions: AP, kind: 'Fire', extraKind: 'Sonic', step: 2, baseRank: 2, rangeFeet: 60, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 1, sides: 8, heightenDice: 1, extraDice: 1, extraSides: 8, extraHeightenDice: 1,
    text: '1d8 fire and 1d8 sonic in a 10-foot burst, plus 1d8 each every two ranks. Basic Reflex save. It dazzles for 1 round on a success, 3 on a failure and a minute on a critical failure, which also burns for 1d4.',
    rider: (c, t, save) => {
      byDegree('dazzled', [[1, 'minute'], [1, 3], [1, 1]], 'Ignite Fireworks')(c, t, save);
      if (save === CriticalFailure) burn(c.e, t, 'Fire', 1 + c.up, 4);
    } }),
  spell({ name: 'Murder of Crows', traditions: PO, kind: 'Physical', baseRank: 2, rangeFeet: 60, ...single, defense: 'SpellAttack', dice: 6, sides: 4, heightenDice: 3,
    text: 'Spell attack for 6d4 piercing, plus 3d4 per rank. A hit dazzles for a round and a critical hit blinds instead.',
    rider: ({ e, caster }, t, degree) => { if (degree >= Success) afflict(e, t, degree === CriticalSuccess ? 'blinded' : 'dazzled', 1, 1, { source: caster, name: 'Murder of Crows' }); } }),
  spell({ name: 'Retrieving Hook', traditions: APO, baseRank: 2, rangeFeet: 15, ...single, ...none, defense: 'Fortitude', actions: 1, byRank: rank => (rank >= 5 ? { rangeFeet: 30 } : {}), fits: (_e, a, t) => t.at.feet(a.at) > 5,
    text: 'Hook a foe within 15 feet, or 30 at rank 5. Fortitude save; a success pulls it 5 feet and a failure all the way to you. A critical failure also leaves it off-guard for a round. Pulling allies is left out.',
    rider: ({ e, caster, spec }, t, save) => {
      if (save === CriticalSuccess) return;
      drag(e, t, caster.at, save === Success ? 1 : spec.rangeFeet / 5);
      if (save === CriticalFailure) afflict(e, t, 'offGuard', 1, 1, { source: caster, name: 'Retrieving Hook' });
    } }),
  spell({ name: 'Unrelenting Gravity', traditions: AO, baseRank: 2, rangeFeet: 30, ...single, ...none, defense: 'Fortitude', byRank: rank => (rank >= 4 ? { rangeFeet: 0, area: 'Emanation', areaFeet: 30, selective: true, most: 5 } : {}),
    text: 'Fortitude save. A success leaves the foe clumsy 1 and 10 feet slower for a round, and a failure also knocks it prone. From rank 4 it takes the nearest five foes within 30 feet.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Unrelenting Gravity' };
      afflict(e, t, 'clumsy', 1, 1, more);
      afflict(e, t, 'speedPenalty', 10, 1, more);
      if (save <= Failure) topple(e, t);
    } }),
  spell({ name: "Warrior's Regret", traditions: ADO, kind: 'Mental', traits: ['mental'], step: 2, baseRank: 2, rangeFeet: 5, ...single, ...none, defense: 'Will', fits: (e, a, t) => mind(e, a, t) && !t.effects.some(x => x.name === "Warrior's Regret"),
    text: 'A curse by touch. At the end of its next turn the foe takes 1d8 mental, plus 1d8 every two ranks, for each creature it hurt that turn, up to four. After a failed Will save this repeats until it spends a turn hurting nobody, and after a critical failure it never ends.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      afflict(e, t, 'lingering', 1, 'battle', { source: caster, name: "Warrior's Regret", memo: {}, pulse: (battle, unit, { memo = {} }, when) => {
        if (when === 'start') { memo.hp = snapshot(battle, unit); return; }
        if (!memo.hp) return;
        const hits = Math.min(4, wounded(battle, memo.hp));
        if (save === Success || (save === Failure && hits === 0)) release(unit, "Warrior's Regret");
        if (hits === 0) return;
        inside(battle, unit, "Warrior's Regret");
        hurt(battle, unit, 'Mental', battle.roll(8, hits * (1 + up)));
      } });
    } }),
  spell({ name: 'Calm', traditions: DO, traits: ['mental'], baseRank: 2, incapacitation: true, rangeFeet: 120, area: 'Burst', areaFeet: 10, ...none, defense: 'Will', sustain: () => {},
    text: 'Will save in a 10-foot burst while you Sustain it. A success gives −1 to attack rolls. A failure makes the creature waste its turns until something hurts it, and a critical failure even then. Incapacitation.',
    // Lasts only while someone is still calmed.
    after: () => {},
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Calm' };
      if (save === Success) { afflict(e, t, 'attackPenalty', 1, 'minute', more); return; }
      const fragile = save === Failure;
      t.reaction = false;
      afflict(e, t, 'calm', 1, 'minute', { ...more, fragile, pulse: (battle, unit, _x, when) => { if (when === 'start') idle(battle, unit, 'Calmed'); } });
      afflict(e, t, 'noReactions', 1, 'minute', { ...more, fragile });
    } }),
  spell({ name: 'Enlarge', traditions: AP, baseRank: 2, ...boon, rangeFeet: 30, fits: (_e, _a, t) => t.rangeIncrement === 0 && t.level('longReach') === 0,
    text: 'An ally with a melee weapon grows: 5 feet more reach and +2 status bonus to damage, but clumsy 1. From rank 4 it is 10 feet and +4. They still fill one square here.',
    effect: c => {
      const huge = c.rank >= 4;
      grant('longReach', huge ? 10 : 5, 'battle', 'Enlarge')(c);
      grant('damageStatus', huge ? 4 : 2, 'battle', 'Enlarge')(c);
      grant('clumsy', 1, 'battle', 'Enlarge')(c);
      for (const t of c.targets) c.e.history.push(`${t.name} · Enlarge`);
    } }),
  spell({ name: 'Floating Flame', traditions: AP, kind: 'Fire', baseRank: 2, rangeFeet: 30, ...single, defense: 'Reflex', dice: 3, sides: 6, heightenDice: 1, sustainAims: true, sustainFeet: 10, roams: true,
    text: '3d6 fire to one square, plus 1d6 per rank. Basic Reflex save. Sustain the spell to float the flame up to 10 feet and burn a foe there.',
    sustain: ({ e, caster, up, targets }) => { rake(e, targets, 'reflex', caster.spellDc, [['Fire', 3 + up, 6]]); } }),
  spell({ name: 'Revealing Light', traditions: ALL, baseRank: 2, rangeFeet: 120, area: 'Burst', areaFeet: 10, ...none, defense: 'Reflex',
    text: 'Reflex save in a 10-foot burst or be dazzled for a minute. A success still dazzles for 2 rounds.', rider: byDegree('dazzled', [[1, 'battle'], [1, 'minute'], [1, 2]], 'Revealing Light') }),
  spell({ name: 'Telekinetic Maneuver', traditions: AO, baseRank: 2, rangeFeet: 60, ...single, ...none, defense: 'SpellAttack', against: 'reflex', fits: (_e, _a, t) => !t.prone,
    text: 'Trip a foe with a spell attack against its Reflex DC. A critical hit also deals 1d6, and a critical miss knocks you prone instead. Its other maneuvers are left out.',
    rider: ({ e, caster }, t, degree) => tripped(e, caster, t, degree) }),
  spell({ name: 'Fungal Infestation', traditions: P, kind: 'Poison', step: 2, baseRank: 2, rangeFeet: 15, area: 'Cone', areaFeet: 15, ...none, defense: 'Fortitude',
    text: '2d6 persistent poison in a 15-foot cone, plus 2d6 every two ranks. Fortitude save; a success halves it. After a failure the creature is weak to fire 1 while it lasts, or 2 on a critical failure, and that also grows. The slashing weakness is left out.',
    rider: ({ e, caster, up }, t, save) => {
      linger(e, t, 'Poison', save, 2 + 2 * up, 6);
      if (save <= Failure) afflict(e, t, 'fireWeakness', (save === Failure ? 1 : 2) * (1 + up), 'battle', { source: caster, name: 'Fungal Infestation', during: 'Poison' });
    } }),
  spell({ name: 'Sticky Fire', traditions: AP, kind: 'Fire', step: 2, baseRank: 2, rangeFeet: 60, ...single, defense: 'SpellAttack', dice: 1, sides: 8, heightenDice: 1,
    text: 'Spell attack for 1d8 fire and 1d8 persistent fire, plus 1d8 each every two ranks. The foe is enfeebled 1 until the fire goes out.',
    rider: ({ e, caster, up }, t, degree) => {
      if (degree < Success) return;
      burn(e, t, 'Fire', (1 + up) * (degree === CriticalSuccess ? 2 : 1), 8);
      afflict(e, t, 'enfeebled', 1, 'battle', { source: caster, name: 'Sticky Fire', during: 'Fire' });
    } }),
  spell({ name: 'Ash Cloud', traditions: AP, baseRank: 2, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'A 20-foot burst of hot ash for a minute. Creatures that start their turn there take 2d4 fire, plus 1d4 per rank, with a basic Fortitude save. A failure also dazzles for a round, or blinds on a critical failure.',
    effect: c => lay(c, { when: 'start', hazard: scour('fort', 'Fire', 2 + c.up, 4, (e, t, save, z) => {
      if (save <= Failure) afflict(e, t, save === Failure ? 'dazzled' : 'blinded', 1, 'theirs', { source: ownerOf(e, z), name: z.name });
    }) }) }),
  spell({ name: 'Draw Blood', traditions: PO, kind: 'Physical', baseRank: 2, rangeFeet: 5, ...single, defense: 'SpellAttack', dice: 4, sides: 4, heightenDice: 2, fits: living,
    text: 'Melee spell attack for 4d4 piercing and 2 persistent bleed, plus 2d4 and 1 per rank. While the foe bleeds you regain 2 HP, plus 1 per rank, at the end of each of its turns.',
    rider: ({ e, caster, up }, t, degree) => {
      if (degree < Success) return;
      burn(e, t, 'Bleed', 0, 0, (2 + up) * (degree === CriticalSuccess ? 2 : 1));
      afflict(e, t, 'lingering', 1, 'minute', { source: caster, name: 'Draw Blood', during: 'Bleed', pulse: (battle, _u, x, when) => {
        const caster = unitOf(battle, x.source);
        if (when === 'end' && caster.hp > 0 && caster.hp < caster.maxHp) mend(battle, caster, 2 + up);
      } });
    } }),
];

// --- Rank 3 -------------------------------------------------------------------------------------

const RANK_3: SpellSpec[] = [
  spell({ name: 'Blazing Dive', traditions: AP, kind: 'Fire', traits: ['air'], baseRank: 3, ...space, spaces: nimble(landing(60)),
    text: 'Fly to an empty square within 60 feet and land in a blast: 3d4 bludgeoning and 3d6 fire to every other creature within 10 feet, plus 1d4 and 1d6 per rank. Basic Reflex save.',
    effect: ({ e, caster, at, up }) => {
      land(e, caster, at);
      if (caster.hp > 0) rake(e, e.order.filter(u => u !== caster && u.hp > 0 && u.at.feet(at) <= 10 && e.board.lineOfEffect(at, u.at)), 'reflex', caster.spellDc, [['Physical', 3 + up, 4], ['Fire', 3 + up, 6]]);
    } }),
  spell({ name: "Bone Moth's Kiss", traditions: PO, baseRank: 3, rangeFeet: 60, ...single, ...none, defense: 'Fortitude', fits: (_e, _a, t) => !t.effects.some(x => x.name === "Bone Moth's Kiss") && !/Elemental|Ooze/.test(t.monster?.speciesName ?? ''),
    text: 'A disease that melts bones. Fortitude save; a success sickens 1 for a minute. Otherwise it drains 1, 2 or 3 by stage, and also sickens 1 at the first. The foe saves again at the end of each turn.',
    rider: (c, t, save) => {
      const { e, caster } = c;
      if (save === Success) afflict(e, t, 'sickened', 1, 'minute', { source: caster, name: 'Moth dust' });
      if (save <= Failure) infect(c, t, save === Failure ? 1 : 2, { most: 3, apply: (e, t, stage, caster) => {
        if (stage === 1) afflict(e, t, 'sickened', 1, 'battle', { source: caster, name: "Bone Moth's Kiss" });
        drain(e, t, stage, caster, 'Soft bones');
      } });
    } }),
  spell({ name: 'Blister Bomb', traditions: AP, baseRank: 3, rangeFeet: 100, area: 'Burst', areaFeet: 5, ...none, defense: 'Fortitude',
    text: 'A disease in a 5-foot burst. Fortitude save; a success sickens 2 for a minute. Otherwise it sickens 2, bleeds for 1d6 or 2d6 from stage 2 and sickens 3 at stage 4. The creature saves again at the end of each turn.',
    rider: (c, t, save) => {
      const { e, caster } = c;
      if (save === Success) afflict(e, t, 'sickened', 2, 'minute', { source: caster, name: 'Sores' });
      if (save <= Failure) infect(c, t, save === Failure ? 1 : 2, { most: 4, apply: (e, t, stage, caster) => {
        afflict(e, t, 'sickened', stage === 4 ? 3 : 2, 'battle', { source: caster, name: 'Blister Bomb' });
        if (stage > 1) burn(e, t, 'Bleed', stage === 2 ? 1 : 2, 6);
      } });
    } }),
  spell({ name: 'Corpse Bloom', traditions: P, baseRank: 3, actions: 3, rangeFeet: 60, area: 'Burst', areaFeet: 5, ...none, defense: 'None',
    text: 'Three 5-foot bursts of fungus for a minute. Once a round, a creature that enters one or starts its turn there takes 3d4 poison, plus 1d4 per rank, with a basic Fortitude save, and is sickened 1, or 2 on a critical failure. The second and third land on other foes away from your allies.',
    effect: c => lay(c, { squares: spread(c, 3, 15).flatMap(at => burst(c.e, at, 5)), when: 'both', hazard: oncePerRound(scour('fort', 'Poison', 3 + c.up, 4, (e, t, save, z) => {
      if (save < CriticalSuccess) afflict(e, t, 'sickened', save === CriticalFailure ? 2 : 1, 'minute', { source: ownerOf(e, z), name: z.name });
    })) }) }),
  spell({ name: "Day's Weight", traditions: APO, baseRank: 3, rangeFeet: 120, ...single, ...none, defense: 'Fortitude', fits: living,
    text: 'Fortitude save. The foe is fatigued, for −1 to AC and saves, and enfeebled 1. It lasts a round on a success and a minute on a failure. A critical failure enfeebles 2.',
    rider: (c, t, save) => {
      byDegree('fatigued', [[1, 'battle'], [1, 'minute'], [1, 1]], "Day's Weight")(c, t, save);
      byDegree('enfeebled', [[2, 'minute'], [1, 'minute'], [1, 1]], "Day's Weight")(c, t, save);
    } }),
  spell({ name: 'Ghost Rush', traditions: ADO, baseRank: 3, ...space, spaces: (e, a) => walk(e, a, 2 * (e.speedOf(a) + Math.max(0, 10 - a.level('speedBonus'))), true),
    text: 'Stride twice with 10 feet more Speed, ignoring difficult terrain. Passing through barriers is left out.',
    effect: ({ e, caster, at }) => { if (!provoke(e, caster, false, false, true)) land(e, caster, at); } }),
  spell({ name: 'Gravity Wave', traditions: AO, kind: 'Physical', baseRank: 3, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Fortitude', dice: 6, sides: 4, heightenDice: 2,
    text: '6d4 bludgeoning in a 30-foot cone, plus 2d4 per rank. Basic Fortitude save; a failure also knocks prone.', rider: ({ e }, t, save) => { if (save <= Failure) topple(e, t); } }),
  spell({ name: 'Iron Rain', traditions: AP, kind: 'Physical', baseRank: 3, rangeFeet: 60, area: 'Burst', areaFeet: 20, defense: 'Reflex', dice: 6, sides: 4, heightenDice: 2,
    text: '6d4 piercing in a 20-foot burst, plus 2d4 per rank, and 3 persistent bleed, plus 1 per rank. Basic Reflex save. The ground is difficult terrain for a minute.',
    rider: ({ e, up }, t, save) => linger(e, t, 'Bleed', save, 0, 0, 3 + up), after: c => lay(c, { rough: 5 }) }),
  spell({ name: 'Lightning Lasso', traditions: AP, kind: 'Electricity', baseRank: 3, rangeFeet: 30, ...single, ...none, defense: 'Reflex',
    text: '2d12 electricity, plus 1d12 per rank, in full unless the Reflex save critically succeeds. A failure also immobilizes the foe until it Escapes, and a critical failure grabs it. Sustain the spell to hold on and deal 2 more, plus 2 per rank.',
    rider: ({ e, caster, up }, t, save) => {
      if (save < CriticalSuccess) hurt(e, t, 'Electricity', e.roll(12, 2 + up));
      if (save > Failure || t.hp <= 0) return;
      const more = { source: caster, name: 'Lightning Lasso', dc: caster.spellDc };
      afflict(e, t, 'immobilized', 1, 'minute', more);
      if (save === CriticalFailure) afflict(e, t, 'grabbed', 1, 'minute', more);
    },
    sustain: c => { for (const t of held(c)) hurt(c.e, t, 'Electricity', 2 + 2 * c.up); } }),
  spell({ name: 'Lively Flight', traditions: D, traits: ['healing'], baseRank: 3, ...boon, rangeFeet: 60, fits: (_e, _a, t) => t.hp < t.maxHp && t.dying < 4,
    text: 'An ally within 60 feet regains 6d8 HP, plus 2d8 per rank. Their free flight is left out.', effect: ({ e, targets, up }) => { for (const t of targets) mend(e, t, e.roll(8, 6 + 2 * up)); } }),
  spell({ name: 'Rend Magic', traditions: A, kind: 'Force', step: 2, baseRank: 3, rangeFeet: 5, ...single, defense: 'SpellAttack', dice: 3, sides: 10, heightenDice: 2,
    text: 'Melee spell attack for 3d10 force, plus 2d10 every two ranks. The extra damage when the target casts spells is left out, because no foe here casts them.' }),
  spell({ name: 'Roaring Applause', traditions: ADO, traits: ['mental'], baseRank: 3, rangeFeet: 60, ...single, ...none, defense: 'Will', fits: mind, sustain: () => {},
    text: 'Will save. The foe applauds you while you Sustain the spell: a success costs its reactions and a failure also slows it 1. Being fascinated on a critical failure is left out.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Roaring Applause' };
      t.reaction = false;
      afflict(e, t, 'noReactions', 1, 'minute', more);
      if (save <= Failure) afflict(e, t, 'slowed', 1, 'minute', more);
    } }),
  spell({ name: 'Skyglass Prison', traditions: APO, traits: ['air'], baseRank: 3, rangeFeet: 30, ...single, ...none, defense: 'Fortitude', fits: lacks('immobilized'),
    text: 'Fortitude save or be immobilized for a minute or until it Escapes, and grabbed on a critical failure. A success holds it only until your next turn. Leaving the cage cuts for 3d4 slashing, plus 1d4 per rank. Breaking the cage is left out.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Skyglass Prison', dc: caster.spellDc };
      afflict(e, t, 'immobilized', 1, save === Success ? 'start' : 'minute', more);
      if (save === CriticalFailure) afflict(e, t, 'grabbed', 1, 'minute', more);
      afflict(e, t, 'lingering', 1, 'battle', { source: caster, name: 'Skyglass shards', pulse: (battle, unit) => {
        if (unit.effects.some(x => x.name === 'Skyglass Prison')) return;
        release(unit, 'Skyglass shards');
        inside(battle, unit, 'Skyglass shards');
        hurt(battle, unit, 'Physical', battle.roll(4, 3 + up));
      } });
    } }),
  spell({ name: 'Soul Cutter', traditions: DO, kind: 'Spirit', baseRank: 3, rangeFeet: 5, ...single, defense: 'SpellAttack', dice: 6, sides: 6, heightenDice: 2, variableActions: true,
    byCost: { 1: { dice: 3, heightenDice: 1 }, 2: {}, 3: { rangeFeet: 30 } },
    text: 'Spell attack with a spirit blade. One action deals 3d6 to a foe beside you, plus 1d6 per rank. Two deal 6d6, plus 2d6 per rank, and enfeeble 1 for a round. Three also reach 30 feet and deal half damage and enfeeble on a miss.',
    rider: ({ e, caster, cost, up }, t, degree) => {
      if (degree === CriticalFailure || cost === 1 || (degree === Failure && cost === 2)) return;
      if (degree === Failure) hurt(e, t, 'Spirit', Math.trunc(e.roll(6, 6 + 2 * up) / 2));
      if (t.hp > 0) afflict(e, t, 'enfeebled', 1, 1, { source: caster, name: 'Soul Cutter' });
    } }),
  spell({ name: 'Spectral Blade', traditions: DO, kind: 'Spirit', baseRank: 3, rangeFeet: 20, ...single, defense: 'SpellAttack', dice: 3, sides: 6, heightenDice: 1, pierce: 99, sustainAims: true, lingers: true, sustain: repeatAttack,
    text: 'Throw a spirit blade within 20 feet: a spell attack for 3d6, plus 1d6 per rank, that ignores cover and shields. For a minute you can Sustain the spell once a turn to throw it again.' }),
  spell({ name: 'Time Jump', traditions: AO, traits: ['verbal'], baseRank: 3, ...space, actions: 1, spaces: (e, a) => walk(e, a, 2 * e.speedOf(a), a.level('flying') > 0),
    text: 'Stop time and move up to twice your Speed. Nothing can react. Using it again in the same battle leaves you stupefied 4 for a minute.',
    effect: ({ e, caster, at }) => {
      land(e, caster, at);
      if (e.immune.has(`Time Jump ${caster.id}`)) afflict(e, caster, 'stupefied', 4, 'minute', { source: caster, name: 'Time Jump' });
      e.immune.add(`Time Jump ${caster.id}`);
    } }),
  spell({ name: 'Warding Aggression', traditions: ADP, baseRank: 3, rangeFeet: 10, ...single, ...none, defense: 'None', fits: inMelee,
    text: 'Make a melee Strike. You gain a status bonus to AC against that foe: +1 on a miss, +2 on a hit and +3 for a round on a critical hit. The ward ends when you finish a turn without hurting the foe.',
    effect: ({ e, caster, targets: [foe] }) => {
      const hp = new Map([[foe.id, vigor(foe)]]);
      const { degree } = swing(e, caster, foe);
      if (degree === CriticalFailure || foe.hp <= 0 || caster.hp <= 0) return;
      afflict(e, caster, 'warded', degree, 'battle', { source: foe, name: 'Warding Aggression', memo: { left: 10, hp }, pulse: (battle, unit, x, when) => {
        const target = unitOf(battle, x.source), memo = x.memo!;
        if (when === 'start') { memo.hp = new Map([[target.id, vigor(target)]]); x.value = Math.min(x.value, 2); return; }
        memo.left!--;
        if (target.hp <= 0 || memo.left! <= 0 || vigor(target) >= memo.hp!.get(target.id)!) release(unit, 'Warding Aggression');
      } });
      e.history.push(`${caster.name} · Warded against ${foe.name}`);
    } }),
  spell({ name: 'Weapon Tide', traditions: AD, kind: 'Physical', step: 2, baseRank: 3, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 4, sides: 6, heightenDice: 4, variableActions: true, byCost: { 2: {}, 3: {} },
    text: '4d6 physical in a 30-foot cone, plus 4d6 every two ranks. Basic Reflex save. Three actions also leave the area difficult terrain for a minute. The two-round version is left out.',
    after: c => { if (c.cost === 3) lay(c, { squares: areaSquares(c.e, c.caster, c.spec, c.at), rough: 5 }); } }),
  spell({ name: "Widow's Bite", traditions: AP, kind: 'Physical', traits: ['verbal'], step: 2, baseRank: 3, rangeFeet: 5, ...single, defense: 'SpellAttack', dice: 1, sides: 4, heightenDice: 1,
    text: 'Melee spell attack for 1d4 piercing and 3d4 persistent poison, plus 1d4 and 2d4 every two ranks. The foe is enfeebled 1 until the poison ends.',
    rider: ({ e, caster, up }, t, degree) => {
      if (degree < Success) return;
      burn(e, t, 'Poison', (3 + 2 * up) * (degree === CriticalSuccess ? 2 : 1), 4);
      afflict(e, t, 'enfeebled', 1, 'battle', { source: caster, name: "Widow's Bite", during: 'Poison' });
    } }),
  spell({ name: 'Wall of Thorns', traditions: AP, traits: ['plant'], baseRank: 3, actions: 3, rangeFeet: 60, area: 'Wall', areaFeet: 60, clear: true, ...none, defense: 'None',
    text: 'A straight wall of brambles across your view for a minute, up to 60 feet long and stopping at creatures and obstacles. It is difficult terrain, and walking into or through it deals 3d4 piercing, plus 1d4 per rank. Its cover and Hit Points are left out.',
    effect: c => lay(c, { squares: areaSquares(c.e, c.caster, c.spec, c.at), rough: 5, when: 'enter', crossing: true, rank: 3 + c.up,
      hazard: (e, t, z) => { inside(e, t, z.name); hurt(e, t, 'Physical', e.roll(4, z.rank)); } }) }),
  spell({ name: 'Curse of Lost Time', traditions: APO, baseRank: 3, rangeFeet: 5, ...single, ...none, defense: 'Fortitude', fits: (e, a, t) => living(e, a, t) && t.level('clumsy') === 0,
    text: 'Fortitude save by touch. The foe is clumsy 1 and enfeebled 1, for a round on a success and for the rest of the battle on a failure. The damage to constructs is left out.',
    rider: (c, t, save) => { for (const kind of ['clumsy', 'enfeebled'] as const) byDegree(kind, [[1, 'battle'], [1, 'battle'], [1, 1]], 'Curse of Lost Time')(c, t, save); } }),
  spell({ name: 'Gravity Well', traditions: AO, baseRank: 3, rangeFeet: 120, area: 'Burst', areaFeet: 30, ...none, defense: 'None',
    text: 'Every creature in a 30-foot burst is dragged towards its center: 5 feet on a successful Reflex save, 15 on a failure and 30 on a critical failure.',
    effect: ({ e, caster, at, targets }) => {
      for (const t of targets.sort((x, y) => x.at.feet(at) - y.at.feet(at))) {
        inside(e, t, 'Gravity Well');
        const save = resist(e, t, 'reflex', caster.spellDc);
        if (save < CriticalSuccess) drag(e, t, at, [6, 3, 1][save]);
      }
    } }),
  spell({ name: 'Rouse Skeletons', traditions: ADO, kind: 'Physical', step: 2, baseRank: 3, rangeFeet: 60, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 2, sides: 6, heightenDice: 1, sustainAims: true, sustainFeet: 20,
    text: '2d6 slashing in a 10-foot burst, plus 1d6 every two ranks, and difficult terrain. Basic Reflex save. Sustain the spell to move the skeletons up to 20 feet and claw again.',
    after: c => lay(c, { rough: 5 }),
    sustain: c => { lay(c, { rough: 5 }); rake(c.e, c.targets, 'reflex', c.caster.spellDc, [['Physical', 2 + c.up, 6]]); } }),
  spell({ name: 'Antlion Trap', traditions: P, step: 2, baseRank: 3, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 15, ...none, defense: 'None', byRank: rank => ({ areaFeet: 15 + 5 * Math.max(0, Math.trunc((rank - 3) / 2)) }),
    text: 'A 15-foot burst of loose sand for a minute, difficult terrain. Creatures that enter or start their turn there slide 5 feet to its center on a successful Reflex save and 10 on a failure. A critical failure also immobilizes until they Escape. At rank 5 the area and the slide grow by 5 feet.',
    effect: c => lay(c, { rough: 5, when: 'both', center: c.at, hazard: (e, t, z) => {
      inside(e, t, z.name);
      const save = resist(e, t, 'reflex', z.dc);
      if (save === CriticalSuccess) return;
      drag(e, t, c.at, save === Success ? 1 : 2 + c.up);
      if (save === CriticalFailure) afflict(e, t, 'immobilized', 1, 'minute', { source: ownerOf(e, z), name: z.name, dc: z.dc });
    } }) }),
  spell({ name: 'Moonlight Ray', traditions: DP, kind: 'Cold', baseRank: 3, rangeFeet: 120, ...single, defense: 'SpellAttack', dice: 5, sides: 6, heightenDice: 2,
    text: 'Spell attack for 5d6 cold, plus 2d6 per rank. The extra spirit damage to unholy creatures is left out.' }),
];

// --- Rank 4 -------------------------------------------------------------------------------------

const RANK_4: SpellSpec[] = [
  spell({ name: 'Coral Eruption', traditions: AP, step: 2, baseRank: 4, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 10, ...none, defense: 'None',
    text: 'Two 10-foot bursts of coral: 6d6 piercing with a basic Reflex save, and 1d6 persistent bleed on a critical failure. The ground is difficult terrain for a minute and cuts for 3 for each square walked through. The second burst lands on other foes away from your allies.',
    effect: c => {
      const { e, caster, up } = c, squares = spread(c, 2, 25).flatMap(at => burst(e, at, 10));
      rake(e, e.order.filter(u => u.hp > 0 && squares.includes(u.at)), 'reflex', caster.spellDc, [['Physical', 6 + 3 * up, 6]], (t, save) => { if (save === CriticalFailure) burn(e, t, 'Bleed', 1, 6); });
      lay(c, { squares, rough: 5, when: 'enter', crossing: true, hazard: (battle, t, z, crossed) => { inside(battle, t, z.name); hurt(battle, t, 'Physical', (3 + up) * crossed.length); } });
    } }),
  spell({ name: 'Elemental Gift', traditions: P, traits: ['air'], baseRank: 4, ...boon, rangeFeet: 30, fits: lacks('speedBonus'),
    text: 'Give an ally the gift of air for a minute: +30 feet of Speed and flight over difficult terrain. The other elements are left out.',
    effect: c => { grant('speedBonus', 30, 'minute', 'Elemental Gift')(c); grant('flying', 1, 'minute', 'Elemental Gift')(c); } }),
  spell({ name: 'Force Rain', traditions: AO, kind: 'Force', baseRank: 4, rangeFeet: 60, ...single, defense: 'Reflex', dice: 4, sides: 6, heightenDice: 1, variableActions: true,
    byCost: { 1: {}, 2: { area: 'Burst', areaFeet: 10, dice: 8, heightenDice: 2 }, 3: { area: 'Burst', areaFeet: 10, dice: 0, heightenDice: 0, defense: 'None' } },
    text: 'One action deals 4d6 force to one square, plus 1d6 per rank, and two deal 8d6 in a 10-foot burst, plus 2d6 per rank, with a basic Reflex save. Three deal 20 in the burst, plus 5 per rank, with no save.',
    effect: ({ e, targets, up }) => { for (const t of targets) hurt(e, t, 'Force', 20 + 5 * up); } }),
  spell({ name: 'Freezing Touch', traditions: AP, kind: 'Cold', baseRank: 4, rangeFeet: 5, ...single, ...none, defense: 'Fortitude',
    text: '5d4 persistent cold by touch, plus 1d4 per rank. Fortitude save; a success halves it. A failure also immobilizes for a minute or until the foe Escapes, and a critical failure leaves it off-guard. Thawing with fire is left out.',
    rider: ({ e, caster, up }, t, save) => {
      linger(e, t, 'Cold', save, 5 + up, 4);
      const more = { source: caster, name: 'Freezing Touch', dc: caster.spellDc };
      if (save <= Failure) afflict(e, t, 'immobilized', 1, 'minute', more);
      if (save === CriticalFailure) afflict(e, t, 'offGuard', 1, 'minute', more);
    } }),
  spell({ name: 'Fulminating Impact', traditions: AP, kind: 'Electricity', extraKind: 'Sonic', traits: ['verbal'], baseRank: 4, rangeFeet: 10, ...single, ...none, defense: 'None', fits: inMelee,
    text: 'Make a melee Strike. A hit adds 1d6 electricity and 1d6 sonic. For a minute your Strikes deal 2 more damage, standing in for 1 electricity and 1 sonic.',
    effect: c => {
      const { e, caster, targets: [foe] } = c, { degree } = swing(e, caster, foe);
      if (degree >= Success) for (const kind of ['Electricity', 'Sonic'] as const) if (foe.hp > 0) hurt(e, foe, kind, e.roll(6) * (degree === CriticalSuccess ? 2 : 1));
      if (caster.hp > 0) afflict(e, caster, 'damageStatus', 2, 'minute', { source: caster, name: 'Fulminating Impact' });
    } }),
  spell({ name: 'Living Terrain', traditions: AP, kind: 'Physical', baseRank: 4, rangeFeet: 45, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 4, sides: 6, heightenDice: 1, sustainAims: true, sustainFeet: 15,
    text: 'A 10-foot burst of earth appears 30 feet away and rolls up to 15 feet further. It deals 4d6 bludgeoning, plus 1d6 per rank, with a basic Reflex save where it stops. A success leaves clumsy 1 for a round and a failure knocks prone. Sustain the spell to roll it again.',
    rider: churn, sustain: c => { rake(c.e, c.targets, 'reflex', c.caster.spellDc, [['Physical', 4 + c.up, 6]], (t, save) => churn(c, t, save)); } }),
  spell({ name: 'Murderous Vine', traditions: P, kind: 'Physical', traits: ['plant'], baseRank: 4, rangeFeet: 60, ...single, defense: 'SpellAttack', against: 'fort', dice: 3, sides: 6, extraDice: 2, extraSides: 8,
    text: 'Spell attack against the foe’s Fortitude DC for 3d6 bludgeoning and 2d8 piercing. A hit also grabs it for a minute or until it Escapes, and crushes it for 2d6 at the end of each of its turns. Cutting the vine is left out.',
    rider: ({ e, caster }, t, degree) => {
      if (degree < Success) return;
      const more = { source: caster, name: 'Murderous Vine', dc: caster.spellDc };
      afflict(e, t, 'grabbed', 1, 'minute', { ...more, pulse: (battle, unit, _x, when) => {
        if (when === 'start') return;
        inside(battle, unit, 'Murderous Vine');
        hurt(battle, unit, 'Physical', battle.roll(6, 2));
      } });
    } }),
  spell({ name: 'Pernicious Poltergeist', traditions: DO, step: 2, baseRank: 4, rangeFeet: 60, area: 'Burst', areaFeet: 10, ...none, defense: 'None', sustain: haunt,
    text: 'A poltergeist haunts a 10-foot burst. It deals 4d8 force to everyone there with a basic Reflex save or, when only one creature is there, 4d10 void with a basic Fortitude save. Sustain the spell for another round of it. Its choice to frighten is left out.',
    effect: haunt }),
  spell({ name: 'Petal Storm', traditions: P, traits: ['air', 'plant'], step: 2, baseRank: 4, rangeFeet: 120, area: 'Burst', areaFeet: 15, ...none, defense: 'None',
    text: 'A 15-foot burst of razor petals for a minute. Once a round, a creature that enters it or starts its turn there takes 2d10 slashing with a basic Reflex save.',
    effect: c => lay(c, { when: 'both', hazard: oncePerRound(scour('reflex', 'Physical', 2 + c.up, 10)) }) }),
  spell({ name: 'Sanguine Mist', traditions: ADO, kind: 'Void', baseRank: 4, rangeFeet: 60, area: 'Burst', areaFeet: 10, defense: 'Fortitude', dice: 6, sides: 6, heightenDice: 2,
    text: '6d6 void in a 10-foot burst, plus 2d6 per rank, and a concealing mist. Basic Fortitude save. Sustain the spell to deal 2d6 more there, plus 1d6 per rank, and gain half the most one creature took as temporary HP.',
    after: c => lay(c, { hides: true }),
    sustain: ({ e, caster, up, targets }) => { grantTempHp(e, caster, Math.trunc(rake(e, targets.filter(t => t !== caster && !clericIsUndead(e, t)), 'fort', caster.spellDc, [['Void', 2 + up, 6]]) / 2)); } }),
  spell({ name: 'Shadow Strike', traditions: AO, kind: 'Void', baseRank: 4, actions: 3, rangeFeet: 30, ...single, defense: 'SpellAttack', dice: 5, sides: 10, heightenDice: 1,
    text: 'Spell attack for 5d10 void, plus 1d10 per rank. A hit pulls the foe up to 10 feet towards you and a critical hit up to 20.',
    rider: ({ e, caster }, t, degree) => { if (degree >= Success) drag(e, t, caster.at, degree === CriticalSuccess ? 4 : 2); } }),
  spell({ name: 'Tortoise and the Hare', traditions: PO, baseRank: 4, rangeFeet: 30, ...single, ...none, defense: 'Fortitude',
    text: 'Fortitude save. A success slows the foe 1 for a round. A failure slows it for 3 rounds and hastens the ally nearest to it for a round, and on a critical failure both last a minute. The extra action is for a Strike or a Stride.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Tortoise and the Hare' };
      afflict(e, t, 'slowed', 1, save === Success ? 'theirs' : save === Failure ? 3 : 'minute', more);
      const hare = save <= Failure && allies(e).filter(u => u.level('quickened') === 0 && u.at.feet(caster.at) <= 30).sort((x, y) => x.at.feet(t.at) - y.at.feet(t.at))[0];
      if (!hare) return;
      afflict(e, hare, 'quickened', 1, save === Failure ? 1 : 'minute', more);
      if (hare === e.active) e.extraAction = true;
    } }),
  spell({ name: 'Vital Seed', traditions: DO, step: 2, baseRank: 4, ...boon, rangeFeet: 120, fits: (e, a, t) => !clericIsUndead(e, t) && e.order.some(u => u.hostile !== a.hostile && u.hp > 0 && u.at.feet(t.at) <= 15),
    text: 'Plant a seed in a willing ally within 120 feet. It drains every other creature within 15 feet of them for 2d12 void with a basic Fortitude save, and heals the ally for twice the most one creature took. Planting it in a foe is left out.',
    effect: ({ e, caster, up, targets: [ally] }) => {
      const near = e.order.filter(u => u !== ally && u.hp > 0 && u.at.feet(ally.at) <= 15 && e.board.lineOfEffect(ally.at, u.at));
      const most = rake(e, near, 'fort', caster.spellDc, [['Void', 2 + up, 12]]);
      if (most > 0 && ally.hp < ally.maxHp) mend(e, ally, most * 2);
    } }),
  spell({ name: 'Winning Streak', traditions: AO, traits: ['verbal'], baseRank: 4, ...boon, rangeFeet: 20, actions: 1, fits: lacks('quickened'),
    text: 'An ally within 20 feet gains one extra action on their next turn, for a Strike or a Stride. Extending it with critical hits is left out.',
    effect: c => { grant('quickened', 1, 1, 'Winning Streak')(c); if (c.targets.includes(c.caster)) c.e.extraAction = true; } }),
  spell({ name: 'Confusion', traditions: AO, traits: ['mental'], baseRank: 4, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: (e, a, t) => mind(e, a, t) && t.level('confused') === 0,
    text: 'Will save. A success stuns the foe 1. A failure confuses it for a minute: it is off-guard, cannot react and attacks whoever is near, friend or foe. It can save again at the end of each turn, unless it critically failed, and damage may clear its head.',
    rider: ({ e, caster }, t, save) => {
      if (save === Success) afflict(e, t, 'stunned', 1, 'minute', { source: caster, name: 'Confusion' });
      if (save <= Failure) confuse(e, t, caster, 'minute', save === Failure ? caster.spellDc : 0);
    } }),
  spell({ name: 'Flicker', traditions: AO, step: 2, baseRank: 4, ...self, fits: lacks('resistAll'),
    text: 'For a minute you resist 5 of all damage except force, plus 3 every two ranks, and teleport 10 feet in a random direction at the end of each of your turns.',
    effect: flicker }),
  spell({ name: 'Translocate', traditions: AO, baseRank: 4, ...space, spaces: (e, a) => (e.immune.has(`Translocate ${a.id}`) ? [] : landing(120)(e, a)),
    text: 'Teleport to an empty square within 120 feet that you can see. The rank 5 version works once per battle.',
    effect: ({ e, caster, at, rank }) => {
      for (const kind of ['grabbed', 'immobilized'] as const) caster.effects = caster.effects.filter(x => x.kind !== kind);
      land(e, caster, at);
      if (rank >= 5) e.immune.add(`Translocate ${caster.id}`);
    } }),
  spell({ name: 'Wall of Fire', traditions: AP, kind: 'Fire', baseRank: 4, actions: 3, rangeFeet: 120, area: 'Wall', areaFeet: 60, ...none, defense: 'None',
    text: 'A straight wall of flame across your view for a minute, up to 60 feet long. Creatures that cross it or start their turn in it take 4d6 fire, plus 1d6 per rank. The ring shape and hiding what is behind it are left out.',
    effect: c => lay(c, { squares: areaSquares(c.e, c.caster, c.spec, c.at), when: 'both', crossing: true, rank: 4 + c.up,
      hazard: (e, t, z) => { inside(e, t, z.name); hurt(e, t, 'Fire', e.roll(6, z.rank)); } }) }),
];

function churn({ e, caster }: Cast, t: Combatant, save: Degree): void {
  if (save === CriticalSuccess) return;
  afflict(e, t, 'clumsy', save === CriticalFailure ? 2 : 1, 'start', { source: caster, name: 'Living Terrain' });
  if (save <= Failure) topple(e, t);
}

function haunt({ e, caster, up, targets }: Cast): void {
  if (targets.length === 1) rake(e, targets, 'fort', caster.spellDc, [['Void', 4 + up, 10]]);
  else rake(e, targets, 'reflex', caster.spellDc, [['Force', 4 + up, 8]]);
}

function flicker({ e, caster, up }: Cast): void {
  afflict(e, caster, 'resistAll', 5 + 3 * up, 'minute', { source: caster, name: 'Flicker', pulse: (battle, unit, _x, when) => {
    if (when === 'start') return;
    const full = taken(battle, unit), open = battle.board.cells().filter(c => c.feet(unit.at) === 10 && !full.has(c));
    if (open.length === 0) return;
    land(battle, unit, open[battle.roll(open.length) - 1]);
    battle.history.push(`${unit.name} · Flickers away`);
  } });
  e.history.push(`${caster.name} · Flicker`);
}

// --- Rank 5 -------------------------------------------------------------------------------------

const RANK_5: SpellSpec[] = [
  spell({ name: 'Blazing Fissure', traditions: AP, kind: 'Physical', extraKind: 'Fire', baseRank: 5, rangeFeet: 120, area: 'Line', areaFeet: 120, defense: 'Reflex', dice: 4, sides: 6, heightenDice: 1, extraDice: 6, extraSides: 6, extraHeightenDice: 1,
    text: '4d6 bludgeoning and 6d6 fire in a 120-foot line, plus 1d6 each per rank. Basic Reflex save; a failure also knocks prone.', rider: ({ e }, t, save) => { if (save <= Failure) topple(e, t); } }),
  spell({ name: 'Blink Charge', traditions: ADO, kind: 'Force', baseRank: 5, rangeFeet: 60, ...single, ...none, defense: 'None', fits: (e, a, t) => beside(e, a, t) !== undefined,
    text: 'Teleport beside a foe within 60 feet and Strike it, for 2d8 extra force on a hit. A miss still deals 1d8, but a critical miss deals it to you. Moving the foe on a critical hit is left out.',
    effect: ({ e, caster, targets: [foe] }) => {
      const to = beside(e, caster, foe)!;
      if (to !== caster.at) land(e, caster, to);
      if (caster.hp <= 0) return;
      const { degree } = swing(e, caster, foe);
      if (degree === CriticalFailure) hurt(e, caster, 'Force', e.roll(8));
      else if (foe.hp > 0) hurt(e, foe, 'Force', degree === Failure ? e.roll(8) : e.roll(8, 2) * (degree === CriticalSuccess ? 2 : 1), degree === CriticalSuccess);
    } }),
  spell({ name: 'Calcium Rain', traditions: ADO, kind: 'Physical', baseRank: 5, rangeFeet: 60, area: 'Burst', areaFeet: 30, defense: 'Reflex', dice: 10, sides: 4, heightenDice: 2,
    text: '10d4 piercing in a 30-foot burst, plus 2d4 per rank, and 5 persistent bleed. Basic Reflex save.', rider: ({ e, up }, t, save) => linger(e, t, 'Bleed', save, 0, 0, 5 + up) }),
  spell({ name: 'Crucible of Iron', traditions: APO, kind: 'Fire', step: 2, baseRank: 5, rangeFeet: 60, ...single, ...none, defense: 'Reflex',
    text: 'Molten iron. Unless its Reflex save critically succeeds, the foe burns for 1d10 persistent fire and is dazzled for a round. After a failure it is dazzled and enfeebled 1 for a minute. A critical failure enfeebles 2 and immobilizes it until it Escapes.',
    rider: ({ e, caster, up }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Crucible of Iron', dc: caster.spellDc };
      burn(e, t, 'Fire', 1 + up, 10);
      afflict(e, t, 'dazzled', 1, save === Success ? 1 : 'minute', more);
      if (save <= Failure) afflict(e, t, 'enfeebled', save === Failure ? 1 : 2, 'minute', more);
      if (save === CriticalFailure) afflict(e, t, 'immobilized', 1, 'minute', more);
    } }),
  spell({ name: 'Flowing Strike', traditions: AP, kind: 'Physical', traits: ['water'], baseRank: 5, actions: 3, rangeFeet: 60, ...single, ...none, defense: 'None', fits: (e, a, t) => a.rangeIncrement === 0 && approach(e, a, t, 50) !== undefined,
    text: 'Ride a wave up to 50 feet to a foe, without triggering reactions, and Strike it. A hit also deals 2d10 bludgeoning and pushes it 10 feet. You stop beside the foe instead of moving on.',
    effect: ({ e, caster, targets: [foe] }) => {
      const to = approach(e, caster, foe, 50);
      if (!to) return;
      if (to !== caster.at) {
        e.history.push(`${caster.name} · Stride ${caster.at.feet(to)} ft`);
        land(e, caster, to);
      }
      if (caster.hp <= 0) return;
      const { degree, dealt } = swing(e, caster, foe);
      if (degree < Success || dealt <= 0 || foe.hp <= 0) return;
      hurt(e, foe, 'Physical', e.roll(10, 2));
      if (foe.hp > 0) pushAway(e, caster.at, foe, 2);
    } }),
  spell({ name: 'Geyser', traditions: AP, kind: 'Physical', extraKind: 'Fire', traits: ['water'], baseRank: 5, rangeFeet: 500, area: 'Burst', areaFeet: 10, defense: 'Reflex', dice: 3, sides: 6, heightenDice: 1, extraDice: 4, extraSides: 6, extraHeightenDice: 1,
    text: '3d6 bludgeoning and 4d6 fire in a 10-foot burst, plus 1d6 each per rank. Basic Reflex save. A failure also throws the creature up to fall for 10 damage and land prone, or 20 on a critical failure. Steam conceals the area for a round.',
    rider: ({ e }, t, save) => {
      if (save > Failure) return;
      hurt(e, t, 'Physical', save === Failure ? 10 : 20);
      topple(e, t);
    },
    after: c => lay(c, { turns: 1, hides: true }) }),
  spell({ name: 'Glacial Skewer', traditions: AP, kind: 'Cold', extraKind: 'Physical', baseRank: 5, rangeFeet: 60, ...single, defense: 'SpellAttack', dice: 4, sides: 10, heightenDice: 1, extraDice: 4, extraSides: 4, extraHeightenDice: 1,
    text: 'Spell attack for 4d10 cold and 4d4 piercing. A hit pushes the foe 10 feet, or 20 on a critical hit. A foe pushed against an obstacle is pinned: immobilized for a minute or until it Escapes.',
    rider: ({ e, caster }, t, degree) => {
      if (degree < Success) return;
      const steps = degree === CriticalSuccess ? 4 : 2, from = t.at;
      pushAway(e, caster.at, t, steps);
      if (from.feet(t.at) < steps * 5 && [...e.board.barriers()].some(w => w.feet(t.at) <= 5 && w.feet(caster.at) > t.at.feet(caster.at)))
        afflict(e, t, 'immobilized', 1, 'minute', { source: caster, name: 'Glacial Skewer', dc: caster.spellDc });
    } }),
  spell({ name: "Horizon's Veil", traditions: AO, baseRank: 5, actions: 3, rangeFeet: 60, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'A 20-foot burst of warped distance for a minute. It is difficult terrain, and creatures that end their turn there must succeed at a Will save or be slowed 1 on their next turn. The penalty to ranged attacks is left out.',
    effect: c => lay(c, { rough: 5, when: 'end', hazard: (e, t, z) => {
      inside(e, t, z.name);
      if (resist(e, t, 'will', z.dc) <= Failure) afflict(e, t, 'slowed', 1, 'theirs', { source: ownerOf(e, z), name: z.name });
    } }) }),
  spell({ name: 'Inevitable Disaster', traditions: DO, baseRank: 5, rangeFeet: 60, ...single, ...none, defense: 'None', fits: (_e, _a, t) => !t.effects.some(x => x.name === 'Inevitable Disaster'),
    text: 'Doom a foe. After 1 to 4 rounds, at the start of its turn, an accident deals it 55 damage, plus 10 per rank, with a basic Fortitude save.',
    effect: ({ e, caster, up, targets }) => {
      const dc = caster.spellDc;
      for (const t of targets) {
        const left = e.roll(4);
        e.history.push(`${t.name} · Doomed to an accident`);
        afflict(e, t, 'lingering', 1, 'battle', { source: caster, name: 'Inevitable Disaster', memo: { left }, pulse: (battle, unit, { memo = {} }, when) => {
          if (when === 'end') return;
          memo.left!--;
          if (memo.left! > 0) return;
          release(unit, 'Inevitable Disaster');
          inside(battle, unit, 'Inevitable Disaster');
          const save = resist(battle, unit, 'fort', dc);
          hurt(battle, unit, 'Physical', basicSave(55 + 10 * up, save), save === CriticalFailure);
        } });
      }
    } }),
  spell({ name: 'Mirror Malefactors', traditions: ADO, kind: 'Mental', traits: ['mental'], baseRank: 5, rangeFeet: 30, ...single, defense: 'Will', dice: 7, sides: 8, heightenDice: 1,
    text: '7d8 mental, plus 1d8 per rank. Basic Will save. The foe stays frightened 1 while you Sustain the spell, which attacks it again each time. A critical success ends it.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      frighten(e, t, 1);
      afflict(e, t, 'dread', 1, 'minute', { source: caster, name: 'Mirror Malefactors' });
    },
    sustain: c => { rake(c.e, held(c), 'will', c.caster.spellDc, [['Mental', 7 + c.up, 8]], (t, save) => { if (save === CriticalSuccess) release(t, 'Mirror Malefactors'); }); } }),
  spell({ name: 'Plasma Whirl', traditions: AP, kind: 'Electricity', extraKind: 'Fire', step: 2, baseRank: 5, rangeFeet: 30, area: 'Cone', areaFeet: 30, defense: 'Reflex', dice: 5, sides: 6, heightenDice: 2, extraDice: 5, extraSides: 6, extraHeightenDice: 2, variableActions: true,
    byCost: { 1: { rangeFeet: 15, areaFeet: 15, dice: 2, extraDice: 2, heightenDice: 1, extraHeightenDice: 1 }, 2: {}, 3: { rangeFeet: 60, areaFeet: 60 } },
    text: 'Electricity and fire in a cone, with a basic Reflex save. One action deals 2d6 of each in 15 feet and two deal 5d6 of each in 30 feet. Three reach 60 feet and sicken 1 on a failure, or 2 on a critical failure.',
    rider: (c, t, save) => { if (c.cost === 3) byDegree('sickened', [[2, 'minute'], [1, 'minute']], 'Plasma Whirl')(c, t, save); } }),
  spell({ name: 'Spiked Carapace', traditions: PO, kind: 'Physical', step: 2, baseRank: 5, rangeFeet: 5, ...single, defense: 'SpellAttack', dice: 5, sides: 8, heightenDice: 2,
    text: 'Melee spell attack for 5d8 piercing and 1d8 persistent bleed. You also gain a +1 circumstance bonus to AC until your next turn.',
    rider: ({ e, up }, t, degree) => { if (degree >= Success) burn(e, t, 'Bleed', (1 + up) * (degree === CriticalSuccess ? 2 : 1), 8); },
    after: ({ e, caster }) => afflict(e, caster, 'acCircumstance', 1, 'start', { source: caster, name: 'Spiked Carapace' }) }),
  spell({ name: 'Tornadic Gale', traditions: AP, kind: 'Physical', traits: ['air'], baseRank: 5, rangeFeet: 120, area: 'Line', areaFeet: 120, defense: 'Reflex', dice: 5, sides: 12, heightenDice: 1,
    text: '5d12 bludgeoning in a 120-foot line, plus 1d12 per rank. Basic Reflex save. A failure also pushes 5 feet, and a critical failure pushes 10 and knocks prone. Pulling in creatures beside the line is left out.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      pushAway(e, caster.at, t, save === CriticalFailure ? 2 : 1);
      if (save === CriticalFailure) topple(e, t);
    } }),
  spell({ name: 'Tree of Life and Death', traditions: DPO, traits: ['plant'], baseRank: 5, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 10, clear: true, ...none, defense: 'None',
    text: 'Two trees for a minute, at least 20 feet apart. Once a round, creatures that enter or start their turn within 10 feet take 5d4 void at the Tree of Death, with a basic Fortitude save, or regain 5d4 HP at the Tree of Life. The second grows where it helps your side most. The trees cannot be felled or block the way here.',
    effect: c => {
      const { e, caster, at, up } = c, full = taken(e, caster).add(caster.at);
      const worth = (spot: Square) => e.order.reduce((sum, u) => sum + (u.hp > 0 && u.at.feet(spot) <= 10 ? (u.hostile ? -1 : 1) : 0), 0);
      const grove = e.board.cells().filter(s => s.feet(at) >= 20 && s.feet(caster.at) <= 120 && !full.has(s) && e.board.lineOfEffect(caster.at, s)).sort((p, q) => worth(q) - worth(p) || p.feet(caster.at) - q.feet(caster.at))[0];
      lay(c, { name: 'Tree of Death', when: 'both', hazard: oncePerRound((battle, t, z, crossed) => { if (!clericIsUndead(battle, t)) scour('fort', 'Void', 5 + up, 4)(battle, t, z, crossed); }) });
      if (grove) lay(c, { name: 'Tree of Life', squares: burst(e, grove, 10), when: 'both', hazard: oncePerRound((battle, t, z) => {
        if (clericIsUndead(battle, t) || t.hp >= t.maxHp) return;
        inside(battle, t, z.name);
        mend(battle, t, battle.roll(4, 5 + up));
      }) });
    } }),
  spell({ name: 'Unravel Existence', traditions: AD, kind: 'Force', step: 2, baseRank: 5, actions: 3, rangeFeet: 120, area: 'Burst', areaFeet: 20, defense: 'Fortitude', dice: 5, sides: 10, heightenDice: 1,
    text: '5d10 force in a 20-foot burst. Basic Fortitude save. Sustain the spell to deal it again in the same place. The extra effect on creatures from other planes is left out.',
    sustain: c => { rake(c.e, c.targets, 'fort', c.caster.spellDc, [['Force', 5 + c.up, 10]]); } }),
  spell({ name: 'Warshard Shot', traditions: D, kind: 'Physical', extraKind: 'Spirit', baseRank: 5, rangeFeet: 60, ...single, defense: 'SpellAttack', dice: 5, sides: 6, heightenDice: 1, extraDice: 5, extraSides: 6, extraHeightenDice: 1,
    text: 'Spell attack for 5d6 piercing and 5d6 spirit, plus 1d6 each per rank. A miss still deals the spirit damage, unless it is a critical miss. A critical hit adds 5 persistent spirit damage, with −1 to AC while it lasts.',
    rider: ({ e, caster, up }, t, degree) => {
      if (degree === Failure) hurt(e, t, 'Spirit', e.roll(6, 5 + up));
      if (degree !== CriticalSuccess) return;
      burn(e, t, 'Spirit', 0, 0, 5 + up);
      afflict(e, t, 'acPenalty', 1, 'battle', { source: caster, name: 'Warshard Shot', during: 'Spirit' });
    } }),
  spell({ name: 'Weight of the World', traditions: AO, kind: 'Physical', step: 2, baseRank: 5, rangeFeet: 120, ...single, defense: 'Fortitude', dice: 2, sides: 12, heightenDice: 1,
    text: '2d12 bludgeoning and 1d12 persistent bleed. Basic Fortitude save. A success still stuns 1 and dazzles for a round, a failure stuns 2 and dazzles for a minute, and a critical failure stuns 3.',
    rider: (c, t, save) => {
      linger(c.e, t, 'Bleed', save, 1 + c.up, 12);
      byDegree('dazzled', [[1, 'minute'], [1, 'minute'], [1, 1]], 'Weight of the World')(c, t, save);
      byDegree('stunned', [[3, 'minute'], [2, 'minute'], [1, 'minute']], 'Weight of the World')(c, t, save);
    } }),
  spell({ name: 'Shock and Awe', traditions: AO, traits: ['mental'], baseRank: 5, actions: 3, rangeFeet: 100, area: 'Burst', areaFeet: 50, ...none, defense: 'Will', selective: true,
    text: 'Will save for every foe in a 50-foot burst. A success frightens 1. A failure frightens 2 and stuns 1, and a critical failure frightens 3 and stuns 2.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      frighten(e, t, 3 - save);
      if (save <= Failure) afflict(e, t, 'stunned', 2 - save, 'minute', { source: caster, name: 'Shock and Awe' });
    } }),
  spell({ name: 'Instant Minefield', traditions: AO, baseRank: 5, actions: 3, rangeFeet: 100, area: 'Burst', areaFeet: 10, ...none, defense: 'None',
    text: 'Hide six mines in the empty squares nearest the center of a 10-foot burst. Walking onto one sets it off for 3d6 fire and 3d6 piercing, plus 1d6 each per rank, to everyone within 5 feet. Basic Reflex save. Foes never look for them.',
    effect: c => {
      const { e, caster, at, up, spec } = c, full = taken(e, caster).add(caster.at);
      const mines = burst(e, at, spec.areaFeet).filter(s => !full.has(s)).sort((p, q) => p.feet(at) - q.feet(at)).slice(0, 6);
      lay(c, { squares: mines, when: 'enter', crossing: true, hazard: (battle, t, z, [mine]) => {
        z.squares = z.squares.filter(s => s !== mine);
        inside(battle, t, z.name);
        rake(battle, battle.order.filter(u => u.hp > 0 && (u === t || u.at.feet(mine) <= 5)), 'reflex', z.dc, [['Fire', 3 + up, 6], ['Physical', 3 + up, 6]]);
      } });
    } }),
  spell({ name: 'Blinding Bottle', traditions: AO, kind: 'Poison', baseRank: 5, rangeFeet: 100, area: 'Burst', areaFeet: 30, ...none, defense: 'Fortitude',
    text: 'A poison in a 30-foot burst. Fortitude save; a success takes 3d6 poison. Otherwise it blinds and deals 3d6 to 6d6 by stage each round for up to 4 rounds. The creature saves again at the end of each turn.',
    rider: (c, t, save) => {
      const { e } = c;
      if (save === Success) hurt(e, t, 'Poison', e.roll(6, 3));
      if (save <= Failure) infect(c, t, save === Failure ? 1 : 2, { most: 4, rounds: 4, incapacitation: true, apply: (e, t, stage, caster) => {
        afflict(e, t, 'blinded', 1, stage === 4 ? 'minute' : 'theirs', { source: caster, name: stage === 4 ? 'Blinding poison' : 'Blinding Bottle' });
        hurt(e, t, 'Poison', e.roll(6, 2 + stage));
      } });
    } }),
  spell({ name: 'Confusing Cry', traditions: DP, traits: ['mental'], baseRank: 5, incapacitation: true, rangeFeet: 0, area: 'Emanation', areaFeet: 20, ...none, defense: 'Will',
    text: 'Will save for every other creature within 20 feet, allies included. A success stuns 1. A failure confuses for a minute, with a new save at the end of each turn, and on a critical failure the creature also hits itself. Confused heroes lose their turns. Incapacitation.',
    rider: ({ e, caster }, t, save) => {
      if (save === Success) afflict(e, t, 'stunned', 1, 'minute', { source: caster, name: 'Confusing Cry' });
      // The blow comes first, so that it cannot clear the creature's head.
      if (save === CriticalFailure) hitSelf(e, t);
      if (save <= Failure && t.hp > 0) confuse(e, t, caster, 'minute', caster.spellDc);
    } }),
  spell({ name: 'Acid Storm', traditions: AP, step: 2, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'Acid rain over a 20-foot burst for a minute. Creatures that start their turn there take 3d8 acid with a basic Reflex save.', effect: c => lay(c, { when: 'start', hazard: scour('reflex', 'Acid', 3 + c.up, 8) }) }),
  spell({ name: 'Stagnate Time', traditions: AO, baseRank: 5, rangeFeet: 120, area: 'Burst', areaFeet: 20, ...none, defense: 'None',
    text: 'Time thickens in a 20-foot burst for a minute. Creatures that start their turn there lose an action on a failed Will save, or two on a critical failure.',
    effect: c => lay(c, { when: 'start', hazard: (e, t, z) => {
      inside(e, t, z.name);
      const save = resist(e, t, 'will', z.dc), slow = save === CriticalFailure ? 2 : 1;
      // Being slowed twice counts only once.
      const lost = Math.min(e.actions, Math.max(0, slow - t.level('slowed')));
      if (save > Failure || lost === 0) return;
      e.actions -= lost;
      e.history.push(`${t.name} · Slowed ${slow} (−${lost} actions)`);
    } }) }),
];

/** The nearest empty square from which a caster can Strike a foe up close, or the one they are in. */
function beside(e: Encounter, a: Combatant, t: Combatant): Square | undefined {
  if (a.at.feet(t.at) <= 5) return a.at;
  const full = taken(e, a);
  return e.board.cells().filter(c => c.feet(t.at) === 5 && !full.has(c) && e.board.lineOfEffect(a.at, c) && e.board.lineOfEffect(c, t.at)).sort((p, q) => p.feet(a.at) - q.feet(a.at))[0];
}

/** Spells of ranks 1 to 5 added after the first list, checked against Archives of Nethys. */
export const MORE_SPELLS: SpellSpec[] = [...CANTRIPS, ...RANK_1, ...RANK_2, ...RANK_3, ...RANK_4, ...RANK_5];
