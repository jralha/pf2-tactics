import { Degree } from './checks';
import { attack, strike, targetAt } from './combat';
import type { Combatant } from './combatant';
import { type DamageKind, resolveDefense } from './defenses';
import { clericIsUndead } from './cleric';
import { afflict, type Condition, cure, frighten, grantTempHp, layZone, zoneAt } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { GRIMOIRE } from './grimoire';
import type { ClassRules } from './hooks';
import { reacts } from './reactions';
import { settleSave } from './saves';
import { type Cast, spell, type SpellSpec } from './spec';
import type { FreeSpell } from './spells';
import { attributeDamage } from './character';
import { specialize } from './arms';
import type { EnemyAttack } from './types';
import { wizardFocusPoints } from './wizard';

// The Wizard's arcane schools. Player Core pg. 198 and 387, Impossible Magic pg. 108 and 186.

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;

/** A school's focus spells and the spells its extra slots hold, by rank. Rank 0 is for cantrips. The best choices come first. */
interface School { curriculum: string[][]; initial: string[]; advanced: string[] }

const circles = (['Fire', 'Cold', 'Electricity', 'Acid', 'Sonic', 'Force'] as const);
const SCHOOLS: Record<string, School> = {
  'Battle Magic': { curriculum: [['Telekinetic Projectile', 'Shield'], ['Force Barrage', 'Breathe Fire', 'Mystic Armor'], ['Resist Energy', 'Mist'], ['Fireball', 'Earthbind'], ['Weapon Storm', 'Wall of Fire'], ['Howling Blizzard', 'Impaling Spike']],
    initial: ['Force Bolt'], advanced: ['Energy Absorption'] },
  'Ars Grammatica': { curriculum: [['Message', 'Sigil'], ['Command', 'Runic Weapon', 'Runic Body', 'Disguise Magic'], ['Dispel Magic', 'Translate'], ['Enthrall', 'Veil of Privacy'], ['Dispelling Globe', 'Suggestion'], ['Sending', 'Truespeech']],
    initial: ['Protective Wards'], advanced: ['Rune of Observation'] },
  'The Boundary': { curriculum: [['Void Warp', 'Telekinetic Hand'], ['Grim Tendrils', 'Phantasmal Minion', 'Summon Undead'], ['Darkness', 'See the Unseen'], ['Bind Undead', 'Ghostly Weapon'], ['Flicker', 'Translocate'], ['Invoke Spirits', 'Banishment']],
    initial: ['Fortify Summoning'], advanced: ['Spiral of Horrors'] },
  'Civic Wizardry': { curriculum: [['Prestidigitation', 'Read Aura'], ['Hydraulic Push', 'Pummeling Rubble', 'Summon Construct'], ['Revealing Light', 'Water Walk'], ['Cozy Cabin', 'Safe Passage'], ['Creation', 'Unfettered Movement'], ['Control Water', 'Wall of Stone']],
    initial: ['Earthworks (5 ft)', 'Earthworks (10 ft)', 'Earthworks (15 ft)'], advanced: ['Community Restoration'] },
  Mentalism: { curriculum: [['Daze', 'Figment'], ['Dizzying Colors', 'Sleep', 'Sure Strike'], ['Stupefy', 'Illusory Creature'], ['Dream Message', 'Mind Reading'], ['Vision of Death', 'Nightmare'], ['Hallucination', 'Illusory Scene']],
    initial: ['Charming Push'], advanced: ['Invisibility Cloak'] },
  'Protean Form': { curriculum: [['Gouging Claw', 'Tangle Vine'], ['Spider Sting', 'Jump', 'Pest Form'], ['Enlarge', 'Humanoid Form'], ['Vampiric Feast', 'Feet to Fins'], ['Mountain Resilience', 'Vapor Form'], ['Toxic Cloud', 'Elemental Form']],
    initial: ['Scramble Body'], advanced: ['Shifting Form (Speed)', 'Shifting Form (Claws)'] },
  'Unified Magical Theory': { curriculum: [], initial: ['Hand of the Apprentice'], advanced: ['Interdisciplinary Incantation'] },
  'Breathtaking Influence': { curriculum: [['Daze', 'Infectious Enthusiasm'], ['Fear', 'Command', 'Sleep'], ['Phantom Crowd', 'Blood Vendetta'], ['Enthrall', 'Mind of Menace'], ['Confusion', "Outcast's Curse"], ['Wave of Despair', 'Subconscious Suggestion']],
    initial: ['Appeal to Authority'], advanced: ['Hot Air'] },
  'Keen Inquiry': { curriculum: [['Detect Magic', 'Sigil'], ['Disguise Magic', 'Illusory Disguise', 'Mindlink'], ['Knock', 'See the Unseen'], ['Clairaudience', 'Locate'], ['Clairvoyance', 'Detect Scrying'], ['Mind Probe', 'Scouting Eye']],
    initial: ['Fact Check'], advanced: ['Unsettling Perspective'] },
  'Nexian Spaces': { curriculum: [['Phase Bolt', 'Warp Step'], ['Alarm', 'Pet Cache', 'Thoughtful Gift'], ['Dimensional Drop', 'Vanish Weapon'], ['Cozy Cabin', 'Far Reach'], ['Flicker', 'Liminal Doorway'], ['Banishment', 'Space Fold Gate']],
    initial: ['Extradimensional Cover'], advanced: ['Unbounded Sphere'] },
  'Quantic Control': { curriculum: [['Gale Blast', 'Scatter Scree'], ['Pummeling Rubble', 'Cradle Aloft', 'Gentle Landing'], ['Unrelenting Gravity', 'Dismantle'], ['Chosen Gravity', 'Inertia Lock'], ['Living Terrain', 'Containment'], ['Control Water', 'Wall of Stone']],
    initial: circles.map(k => `Circle of Weakness (${k.toLowerCase()})`), advanced: ['Quantic Dampening'] },
};

// --- Curriculum slots ---------------------------------------------------------------------------

/** The curriculum spells this game has that fit a slot of this rank, the newest first. Rank 0 is for cantrips. */
export function curriculumFor(school: string, rank: number): SpellSpec[] {
  const names = SCHOOLS[school]?.curriculum ?? [];
  return (rank === 0 ? names.slice(0, 1) : names.slice(1, rank + 1).reverse()).flat().flatMap(name => GRIMOIRE.find(s => s.name === name) ?? []);
}

export const inCurriculum = (school: string, name: string): boolean => SCHOOLS[school]?.curriculum.some(names => names.includes(name)) ?? false;

/** The ranks, with 0 for cantrips, at which a school has an extra slot and something to put in it. */
export const schoolRanks = (className: string, school: string, level: number): number[] =>
  (className === 'Wizard' ? Array.from({ length: Math.min(5, Math.trunc((level + 1) / 2)) + 1 }, (_, rank) => rank).filter(rank => curriculumFor(school, rank).length > 0) : []);

/** What the extra slot of a rank holds: the player's choice, or the school's best spell. */
export function schoolSpell(school: string, rank: number, chosen: Readonly<Record<string, string>> = {}): SpellSpec {
  const legal = curriculumFor(school, rank);
  return legal.find(s => s.name === chosen[rank]) ?? legal.find(s => s.aim === 'foe' && s.defense !== 'None') ?? legal[0];
}

// --- Focus spells -------------------------------------------------------------------------------

const focus = { focus: true, area: 'Single', areaFeet: 0, dice: 0, sides: 0 } as const;
const own = { ...focus, defense: 'None', aim: 'self', rangeFeet: 0 } as const;
const mind = (_e: Encounter, _a: Combatant, t: Combatant) => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;
const lacks = (kind: Condition) => (_e: Encounter, _a: Combatant, t: Combatant) => t.level(kind) === 0;
const burst = (e: Encounter, at: Square, feet: number) => e.board.cells().filter(c => c.feet(at) <= feet && e.board.lineOfEffect(at, c));

/** An aura around its caster is an effect that bears the spell's name, with the radius as its value. */
const radiusOf = (unit: Combatant, aura: string): number => unit.effects.find(x => x.name === aura)?.value ?? 0;
const setAura = ({ e, caster }: Pick<Cast, 'e' | 'caster'>, aura: string, feet: number) => afflict(e, caster, 'lingering', feet, 'battle', { source: caster, name: aura });

const WARDS = 'Protective Wards', SPIRAL = 'Spiral of Horrors', PUSH = 'Charming Push', APPEAL = 'Appeal to Authority', COVER = 'Extradimensional Cover', SPHERE = 'Unbounded Sphere', DAMPENING = 'Quantic Dampening';
const SOFT: Record<(typeof circles)[number], Condition> = { Fire: 'fireWeakness', Cold: 'coldWeakness', Electricity: 'shockWeakness', Acid: 'acidWeakness', Sonic: 'sonicWeakness', Force: 'forceWeakness' };

const weaken = (kind: (typeof circles)[number]) => ({ e, caster, spec, up }: Cast, t: Combatant, save: Degree) => {
  if (save === CriticalSuccess) return;
  const more = { source: caster, name: spec.name };
  afflict(e, t, SOFT[kind], (1 + up) * (save === Success ? 1 : 2), 'start', more);
  e.history.push(`${t.name} · Weakness ${(1 + up) * (save === Success ? 1 : 2)} to ${kind.toLowerCase()}`);
  if (save === CriticalFailure) afflict(e, t, 'immobilized', 1, 'start', { ...more, dc: caster.spellDc });
};

/** School spells, cast with Focus Points at the Wizard's highest rank. */
export const SCHOOL_SPELLS: SpellSpec[] = [
  spell({ ...own, name: WARDS, actions: 1, baseRank: 1, fits: (_e, a) => radiusOf(a, WARDS) === 0,
    text: 'You and allies within 5 feet of you gain +1 status bonus to AC. Each time you Sustain it, the ring grows by 5 feet, up to 30.',
    effect: c => setAura(c, WARDS, 5), sustain: c => setAura(c, WARDS, Math.min(30, radiusOf(c.caster, WARDS) + 5)) }),
  spell({ ...own, name: SPIRAL, traits: ['mental'], baseRank: 4, fits: (e, a) => radiusOf(a, SPIRAL) === 0 && e.order.some(u => u.hostile && u.hp > 0 && u.at.feet(a.at) <= 30),
    text: 'Foes within 30 feet of you are frightened 1, with no save, and stay frightened while they are near and you Sustain the spell.',
    effect: c => { setAura(c, SPIRAL, 30); haunt(c.e); }, sustain: c => haunt(c.e) }),
  ...[5, 10, 15].map((feet, i) => spell({ ...focus, name: `Earthworks (${feet} ft)`, traits: ['earth'], actions: (i + 1) as 1 | 2 | 3, baseRank: 1, rangeFeet: 60, area: 'Burst', areaFeet: feet, defense: 'None',
    text: `A ${feet}-foot burst of earth barriers makes difficult terrain for a minute.`,
    effect: ({ e, caster, at }: Cast) => layZone(e, { name: 'Earthworks', squares: burst(e, at, feet), owner: caster.id, turns: 10, rough: 5 }) })),
  spell({ ...focus, name: PUSH, actions: 1, traits: ['mental', 'verbal'], incapacitation: true, baseRank: 1, rangeFeet: 30, defense: 'Will', fits: mind,
    text: 'Will save. On a success the foe takes −1 to attack and damage you until your next turn. On a failure it cannot act against you at all, and a critical failure also stuns it 1.',
    rider: ({ e, caster }, t, save) => {
      const more = { source: caster, name: PUSH };
      if (save === Success) { afflict(e, t, 'cowed', 1, 'start', more); e.history.push(`${t.name} · −1 against ${caster.name}`); }
      if (save > Failure) return;
      afflict(e, t, 'charmed', 1, 'start', more);
      e.history.push(`${t.name} · Cannot act against ${caster.name}`);
      if (save === CriticalFailure) afflict(e, t, 'stunned', 1, 'minute', more);
    } }),
  spell({ ...own, name: 'Invisibility Cloak', baseRank: 4, fits: lacks('invisible'), text: 'You turn invisible for a minute, until you attack or cast at a foe. Foes are off-guard to you and need a DC 11 flat check to hit you.',
    effect: ({ e, caster }) => afflict(e, caster, 'invisible', 1, 'minute', { name: 'Invisibility' }) }),
  spell({ ...focus, name: 'Scramble Body', baseRank: 1, rangeFeet: 30, defense: 'Fortitude', fits: (e, _a, t) => !clericIsUndead(e, t),
    text: 'Fortitude save. A failure sickens a living foe 1, and a critical failure sickens it 2 and slows it 1.',
    rider: ({ e, caster }, t, save) => {
      if (save > Failure) return;
      afflict(e, t, 'sickened', 2 - save, 'minute', { source: caster, name: 'Scramble Body' });
      if (save === CriticalFailure) afflict(e, t, 'slowed', 1, 'minute', { source: caster, name: 'Scramble Body' });
    } }),
  spell({ ...own, name: 'Shifting Form (Speed)', traits: ['verbal'], actions: 1, baseRank: 4, fits: (_e, _a, t) => t.level('speedBonus') < 20, text: 'Your Speed rises by 20 feet for a minute. The forms that climb, swim or sharpen senses are left out.',
    effect: ({ e, caster }) => { cure(caster, 'clawed'); afflict(e, caster, 'speedBonus', 20, 'minute', { name: 'Shifting Form' }); } }),
  spell({ ...own, name: 'Shifting Form (Claws)', traits: ['verbal'], actions: 1, baseRank: 4, fits: lacks('clawed'), text: 'You grow agile, finesse claws for a minute. They deal 1d8 slashing, plus the extra dice of your other Strikes.',
    effect: ({ e, caster }) => { cure(caster, 'speedBonus', undefined, 'Shifting Form'); afflict(e, caster, 'clawed', 1, 'minute', { name: 'Shifting Form' }); e.history.push(`${caster.name} · Grows claws`); } }),
  spell({ ...focus, name: 'Hand of the Apprentice', actions: 1, baseRank: 1, rangeFeet: 500, defense: 'None', fits: (_e, a) => a.rangeIncrement === 0 && a.weapon !== null && !a.weapon.unarmed,
    text: 'Hurl the melee weapon in your hand with a spell attack, at any distance. It deals its usual damage with your Intelligence instead of Strength, and flies back.',
    effect: ({ e, caster, targets }) => hurl(e, caster, targets[0]) }),
  spell({ ...focus, name: APPEAL, actions: 1, traits: ['mental', 'verbal'], baseRank: 1, rangeFeet: 30, defense: 'Will', fits: (e, a, t) => mind(e, a, t) && !t.from('swayed', a),
    text: 'Will save. The foe takes −1 to saves against your emotion spells, such as Fear, for a minute, or −2 on a critical failure. After a success it can shake this off at the end of each turn. From rank 5 it reaches three more foes.',
    gather: (e, a, spec, at) => {
      const foes = e.order.filter(u => u.hostile && u.hp > 0 && u.at.feet(a.at) <= spec.rangeFeet && e.board.lineOfEffect(a.at, u.at) && mind(e, a, u));
      return foes.sort((x, y) => Number(y.at === at) - Number(x.at === at) || x.at.feet(at) - y.at.feet(at)).slice(0, foes.some(u => u.at === at) ? (e.rank >= 5 ? 4 : 1) : 0);
    },
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const dc = caster.spellDc, value = save === CriticalFailure ? 2 : 1;
      e.history.push(`${t.name} · −${value} against ${caster.name}'s emotion spells`);
      afflict(e, t, 'swayed', value, 'minute', { source: caster, name: APPEAL, ...(save === Success && { pulse: (battle: Encounter, unit: Combatant, x: { name: string }, when: 'start' | 'end') => {
        if (when === 'end' && battle.check(battle.roll(20), unit.save('will'), dc, unit, 'will', true) >= Success) cure(unit, 'swayed', undefined, x.name);
      } }) });
    } }),
  spell({ ...focus, name: 'Hot Air', actions: 1, kind: 'Fire', baseRank: 4, rangeFeet: 30, defense: 'Fortitude', dice: 4, sides: 6, heightenDice: 1,
    text: '4d6 fire, plus 1d6 per rank above 4th. Basic Fortitude save. No foe here casts spells or talks as an action, so it does not go on burning.' }),
  spell({ ...focus, name: 'Unsettling Perspective', actions: 1, kind: 'Mental', traits: ['mental', 'verbal'], step: 2, baseRank: 4, rangeFeet: 30, defense: 'Will', dice: 2, sides: 10, heightenDice: 1, fits: mind,
    text: '2d10 mental damage. Basic Will save, and a critical failure also stuns the foe 1.',
    rider: ({ e, caster }, t, save) => { if (save === CriticalFailure) afflict(e, t, 'stunned', 1, 'minute', { source: caster, name: 'Unsettling Perspective' }); } }),
  spell({ ...focus, name: COVER, baseRank: 1, rangeFeet: 30, area: 'Burst', areaFeet: 0, defense: 'None',
    text: 'Fill one square, empty or held by an ally, with drifting debris for a minute. Whoever stands there has standard cover: +2 AC, and +2 Reflex against areas. Foes cannot stop in it.',
    aims: (e, a) => { const foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at)); return e.board.cells().filter(c => c.feet(a.at) <= 30 && !foes.has(c) && e.board.lineOfEffect(a.at, c)); },
    effect: ({ e, caster, at }) => layZone(e, { name: COVER, squares: [at], owner: caster.id, turns: 10, when: 'enter', hazard: (battle, unit) => { if (unit.hostile) eject(battle, unit); } }) }),
  spell({ ...focus, name: SPHERE, baseRank: 4, rangeFeet: 30, area: 'Burst', areaFeet: 10, defense: 'None',
    text: 'A 10-foot burst of looping space. Any creature that walks in or out must make a Will save. On a failure it ends up at the edge on the side it came from. Lasts while you Sustain it.',
    effect: ({ e, caster, at, spec }) => layZone(e, { name: SPHERE, squares: burst(e, at, spec.areaFeet), owner: caster.id, turns: 10, dc: caster.spellDc }), sustain: () => {} }),
  ...circles.map(kind => spell({ ...focus, name: `Circle of Weakness (${kind.toLowerCase()})`, actions: 1, step: 2, baseRank: 1, rangeFeet: 60, area: 'Burst', areaFeet: 15, defense: 'Fortitude',
    text: `A 15-foot burst that leaves every creature inside, friend or foe, weak to ${kind.toLowerCase()} for a round. Fortitude save: weakness 1 on a success and 2 on a failure, more at higher ranks. A critical failure also immobilizes. Sustain it to repeat the save.`,
    rider: weaken(kind), sustain: c => { for (const t of c.targets) weaken(kind)(c, t, settleSave(c.e, t, 'fort', c.e.check(c.e.roll(20), t.save('fort'), c.caster.spellDc, t, 'fort', true))); } })),
  spell({ ...own, name: DAMPENING, baseRank: 4, fits: (_e, a) => radiusOf(a, DAMPENING) === 0,
    text: 'While you Sustain it, you can use your reaction when you or an ally within 15 feet makes a basic Reflex save against energy, such as a dragon’s breath. The result is one degree better.',
    effect: c => setAura(c, DAMPENING, 15), sustain: () => {} }),
];

/** The school spells a Wizard casts like any other. The rest are reactions, or do nothing in a battle. */
export function schoolSpells(e: Encounter, a: Combatant): FreeSpell[] {
  const school = SCHOOLS[a.subclass];
  if (a.name !== 'Wizard' || !school) return [];
  const known = [...school.initial, ...(a.has('Advanced School Spell') ? school.advanced : [])];
  return SCHOOL_SPELLS.filter(s => known.includes(s.name)).map(spec => ({ spec, rank: e.rank, focus: true }));
}

// --- What the spells do later -------------------------------------------------------------------

const wizardOf = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Wizard' && !u.hostile && u.hp > 0);
/** Whether the Wizard can answer with a school's reaction. */
const ready = (e: Encounter, school: string, advanced = false): Combatant | undefined => {
  const w = wizardOf(e);
  // A hero may react before the Wizard's first turn has set up the focus pool.
  wizardFocusPoints(e);
  return w && w.subclass === school && w.reaction && (!advanced || w.has('Advanced School Spell')) ? w : undefined;
};

/** Keep Spiral of Horrors on the foes near its caster, and only on those. */
function haunt(e: Encounter): void {
  const w = e.order.find(u => radiusOf(u, SPIRAL) > 0);
  if (!w || w.hp <= 0) return;
  for (const foe of e.order) {
    if (!foe.hostile || foe.hp <= 0) continue;
    if (foe.at.feet(w.at) > 30 || !mind(e, w, foe)) { cure(foe, 'dread', w, SPIRAL); continue; }
    if (foe.effects.some(x => x.name === SPIRAL)) continue;
    frighten(e, foe, 1);
    afflict(e, foe, 'dread', 1, 'battle', { source: w, name: SPIRAL });
  }
}

/** Whether a hero stands in the aura of Protective Wards. */
const inWards = (e: Encounter, t: Combatant): boolean => !t.hostile && e.order.some(u => u.hp > 0 && u.at.feet(t.at) <= radiusOf(u, WARDS) && radiusOf(u, WARDS) > 0);

/** The debris of Extradimensional Cover gives standard cover. */
export const debris = (e: Encounter, t: Combatant): number => (zoneAt(e, t.at, z => z.name === COVER) ? 2 : 0);

/** Extra penalty to a save against an emotion spell. It does not add to other status penalties. */
/** Spells with the emotion trait. */
export const EMOTIONS = new Set(['Agonizing Despair', 'Befuddle', 'Blistering Invective', 'Calm', 'Charm', 'Confusing Cry', 'Confusion', 'Fear', 'Invoke Spirits', 'Laughing Fit', 'Roaring Applause', 'Shock and Awe', 'Soothe', 'Threatening Mimicry', 'Unsettling Perspective', 'Vision of Death', "Warrior's Regret", 'Wave of Despair']);
export const swayedPenalty = (caster: Combatant, spec: SpellSpec, t: Combatant): number =>
  (EMOTIONS.has(spec.name) && t.from('swayed', caster) ? Math.max(0, t.level('swayed') - t.shaken) : 0);

/** Improve a basic Reflex save against energy through Quantic Dampening. */
export function dampen(e: Encounter, hero: Combatant, kind: DamageKind): number {
  const w = ready(e, 'Quantic Control', true);
  if (!w || radiusOf(w, DAMPENING) === 0 || hero.at.feet(w.at) > 15 || !(kind in SOFT)) return 0;
  if (!reacts(e, w, DAMPENING, `${hero.name} is about to make a Reflex save against ${kind.toLowerCase()} damage. Makes the result one degree better.`)) return 0;
  w.reaction = false;
  e.history.push(`${w.name} · ${DAMPENING} → ${hero.name}`);
  return 1;
}

/** Fact Check: try a failed Recall Knowledge again with the Wizard's skill. Returns whether it finds the answer. */
export function factCheck(e: Encounter, a: Combatant, skill: string, trained: (w: Combatant) => boolean, check: (w: Combatant) => Degree): boolean {
  const w = ready(e, 'Keen Inquiry');
  if (!w || e.wizard.focus <= 0 || w.at.feet(a.at) > 30 || !trained(w)) return false;
  if (!reacts(e, w, 'Fact Check', `${a.name} failed to Recall Knowledge with ${skill}. Tries again with your own ${skill}, for a Focus Point.`)) return false;
  w.reaction = false;
  e.wizard.focus--;
  e.history.push(`${w.name} · Fact Check`);
  return check(w) >= Success;
}

/** Community Restoration: temporary Hit Points after a spell from a slot helps an ally. */
export function restoreCommunity(e: Encounter, a: Combatant, helped: Combatant[], rank: number): void {
  const w = ready(e, 'Civic Wizardry', true), friends = helped.filter(u => u !== a && !u.hostile && u.hp > 0);
  if (!w || w !== a || e.wizard.focus <= 0 || friends.length === 0) return;
  if (!reacts(e, w, 'Community Restoration', `Your spell helped ${friends.map(u => u.name).join(', ')}. Gives you ${2 * rank} temporary HP, and as many to an ally, for a Focus Point.`)) return;
  w.reaction = false;
  e.wizard.focus--;
  e.history.push(`${w.name} · Community Restoration`);
  grantTempHp(e, w, 2 * rank);
  grantTempHp(e, friends.sort((x, y) => x.tempHp - y.tempHp || x.hp - y.hp)[0], 2 * rank);
}

/** Interdisciplinary Incantation: learn a spell as another hero casts it. It lasts until the end of the Wizard's next turn. */
export function overhear(e: Encounter, caster: Combatant, spec: SpellSpec, rank: number): void {
  const w = ready(e, 'Unified Magical Theory', true), state = e.wizard;
  if (!w || w === caster || state.focus <= 0 || state.overheard.has(caster.name) || !spec.traditions.includes('arcane') || w.at.feet(caster.at) > 30 || w.slots[rank] <= 0) return;
  if (!reacts(e, w, 'Interdisciplinary Incantation', `${caster.name} casts ${spec.name}. Lets you cast it from a slot of rank ${rank} until the end of your next turn, for a Focus Point.`)) return;
  w.reaction = false;
  state.focus--;
  state.overheard.add(caster.name);
  state.echo = { name: spec.name, rank };
  e.history.push(`${w.name} · Interdisciplinary Incantation · ${spec.name}`);
}

function hurl(e: Encounter, a: Combatant, t: Combatant): void {
  const w = a.weapon!, imbued = e.imbueSides;
  const thrown: EnemyAttack = { name: w.name, attackBonus: a.spellDc - 10, dice: a.dice, sides: a.sides, bonus: a.bonus - attributeDamage(w, a, a.subclass) + a.int, damageType: w.type.startsWith('S') ? 'slashing' : w.type.startsWith('P') ? 'piercing' : 'bludgeoning', reach: 0, rangeIncrement: 500, isAgile: false, actionCost: 1, effect: null };
  // It is a spell attack, so nothing that adds to Strikes applies.
  e.imbueSides = 0;
  const result = strike(e, t, 'Strike', { profile: thrown });
  e.imbueSides = imbued;
  if (result.degree === CriticalSuccess && t.hp > 0) specialize(e, a, t, w, result);
}

/** Empty squares, nearest first. */
const gaps = (e: Encounter, unit: Combatant, test: (c: Square) => boolean): Square[] => {
  const full = new Set(e.order.filter(u => u !== unit && (!u.hostile || u.hp > 0)).map(u => u.at));
  return e.board.cells().filter(c => !full.has(c) && test(c) && !e.board.raised.has(c));
};

/** Push a foe out of Extradimensional Cover, to one of the nearest empty squares. */
function eject(e: Encounter, unit: Combatant): void {
  const from = unit.at, open = gaps(e, unit, c => c !== from), near = Math.min(...open.map(c => c.feet(from)));
  if (open.length === 0) return;
  const choices = open.filter(c => c.feet(from) === near);
  unit.at = choices[e.roll(choices.length) - 1];
  e.history.push(`${unit.name} · Pushed out of the debris`);
}

/** Unbounded Sphere: walking in or out takes a Will save. */
function warp(e: Encounter, unit: Combatant, from: Square): void {
  const z = zoneAt(e, unit.at, x => x.name === SPHERE) ?? zoneAt(e, from, x => x.name === SPHERE);
  if (!z || unit.hp <= 0 || z.squares.includes(unit.at) === z.squares.includes(from)) return;
  const key = `${e.round}:${unit.id}`, barred = z.caught?.has(key) ?? false;
  e.history.push(`${SPHERE} · ${unit.name}`);
  const save = barred ? Failure : settleSave(e, unit, 'will', e.check(e.roll(20), unit.save('will'), z.dc, unit, 'will', true));
  if (save === CriticalFailure) z.caught = new Set(z.caught).add(key);
  if (save === CriticalSuccess) return;
  // On a success it still crosses, but comes out anywhere along the edge.
  const side = save === Success ? unit.at : from, inside = z.squares.includes(side), wanted = new Set(z.squares);
  const edge = gaps(e, unit, c => wanted.has(c) === inside && e.board.cells().some(o => wanted.has(o) !== inside && o.feet(c) <= 5));
  unit.at = edge.length > 0 ? edge[e.roll(edge.length) - 1] : from;
  e.history.push(`${unit.name} · ${save === Success ? 'Comes out elsewhere' : 'Loops back'}`);
}

const CLAW = 'Shifted Claw';

/** How the schools plug into a battle. */
export const school: ClassRules = {
  spells: schoolSpells,
  *options(e, a) {
    if (a.name !== 'Wizard') return;
    if (a.level('clawed') > 0) yield { name: CLAW, cost: 1, targets: e.order.filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, 5)).map(u => u.at) };
  },
  act(e, name, at) {
    const a = e.active;
    if (a.name !== 'Wizard' || name !== CLAW) return false;
    const t = targetAt(e, at), usual = a.weapon ? attributeDamage(a.weapon, a, a.subclass) : a.str;
    e.history.push(`${a.name} · ${CLAW} → ${t.name}`);
    attack(e, t, 'Strike', { name: 'Claw', attackBonus: a.attack - a.swing + Math.max(a.str, a.dex), dice: a.dice, sides: 8, bonus: a.bonus - usual + a.str, damageType: 'slashing', reach: 5, rangeIncrement: 0, isAgile: true, actionCost: 1, effect: null });
    return true;
  },
  guard: (e, _, t) => (inWards(e, t) ? 1 : 0),
  moved(e, unit, from) { warp(e, unit, from); haunt(e); },
  turnEnd(e, unit) {
    if (unit.name === 'Wizard' && e.wizard.echo) e.wizard.echo = null;
  },
};
