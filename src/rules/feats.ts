import catalogue from '../data/feats.json';
import { attunedIn } from './apparitions';
import { chassisFor } from './chassis';
import { DOMAINS } from './domains';
import { GATE_BUILDS, gateErrors, gateFeatures, KINETICIST_SLOTS } from './gates';
import { RANK_NAMES, type Ranks, suggestSkills, rankSkills, trainedPicks } from './skills';
import { baseSubclass, choicesFor, defaultSubclass, HARMFUL, SUBCLASSES } from './subclasses';
import { CLASS_NAMES, type FeatActionCost, type FeatEffectKind } from './types';

/** What a feat changes in combat. Omitted numbers are 0 and omitted flags are false. */
export interface FeatEffect {
  kind: FeatEffectKind;
  combatRule: string;
  grantsAction?: string;
  weaponDieSteps?: number;
  weaponDamageBonus?: number;
  shieldAcBonus?: number;
  shieldHardnessBonus?: number;
  saveVsMagicBonus?: number;
  adjacentAllyReflexAuraBonus?: number;
  tauntRangeFeet?: number;
  tauntChargePenalty?: number;
  maxTauntedTargets?: number;
  healDieSides?: number;
  harmDieSides?: number;
  communalHealPerRank?: number;
  sapLifeHealPerRank?: number;
  selectiveEnergyExclusions?: number;
  spellRangeBonusFeet?: number;
  spellAreaBonusFeet?: number;
  extraCantrips?: number;
  extraFocusPoints?: number;
  temporaryScrollSlots?: number;
  persistentBleedDiceOnStratagemCrit?: number;
  interceptsEnergyDamage?: boolean;
  ignoresClumsyAcPenalty?: boolean;
  sharesOffGuardOnStratagem?: boolean;
  dealsHalfStrategicStrikeOnMiss?: boolean;
  grantsOngoingPrecision?: boolean;
  grantsBlindFight?: boolean;
  grantsTempHpOnFavoredHit?: boolean;
  expandsSpellstrikeArea?: boolean;
  triggersBurningCascade?: boolean;
  reducesTargetMagicSaveBonusByOne?: boolean;
  ignoresEnergyResistanceByLevel?: boolean;
  grantsSteadySpellcasting?: boolean;
}

/** A class feat from Archives of Nethys. */
export interface Feat {
  className: string; name: string; level: number; description: string; sourceUrl: string; sourceBook: string;
  actionCost: FeatActionCost; traits: string[]; prerequisiteText: string;
  requiredFeats: string[]; requiredFeatures: string[]; effect: FeatEffect;
}

/** The combined combat effect of a hero's chosen feats. */
export interface FeatLoadout {
  className: string; level: number; subclass: string; selectedFeats: Feat[];
  weaponDieSteps: number; weaponDamageBonus: number; shieldAcBonus: number; shieldHardnessBonus: number;
  saveVsMagicBonus: number; adjacentAllyReflexAuraBonus: number;
  tauntRangeFeet: number; tauntChargePenalty: number; maxTauntedTargets: number;
  healDieSides: number; harmDieSides: number; communalHealPerRank: number; sapLifeHealPerRank: number;
  selectiveEnergyExclusions: number; tempHpOnFavoredHit: number; tempHpOnFavoredCrit: number;
  spellRangeBonusFeet: number; spellAreaBonusFeet: number; extraCantrips: number; extraFocusPoints: number;
  temporaryScrollSlots: number; persistentBleedDiceOnStratagemCrit: number;
  ignoreEnergyResistance: number; reduceTargetMagicSaveBonus: number; burningCascadeDamage: number;
  interceptsEnergyDamage: boolean; ignoresClumsyAcPenalty: boolean; sharesOffGuardOnStratagem: boolean;
  dealsHalfStrategicStrikeOnMiss: boolean; grantsOngoingPrecision: boolean; grantsBlindFight: boolean;
  expandsSpellstrikeArea: boolean; grantsSteadySpellcasting: boolean;
  unlockedActions: string[]; unlockedReactions: string[]; unlockedFreeActions: string[]; unlockedSpellshapes: string[];
  unlockedStances: string[]; unlockedFocusSpells: string[];
}

export const MAX_FEAT_LEVEL = 10;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every feat, sorted by level and then name. */
export const FEATS = (catalogue as Feat[]).slice().sort((a, b) => a.level - b.level || compare(a.name, b.name));

/** The feats a class can take up to a level. */
export const featsFor = (className: string, level: number) => FEATS.filter(f => f.className === className && f.level <= level);

export const findFeat = (className: string, name: string) => FEATS.find(f => f.className === className && f.name === name);

/** The levels at which a class has gained a class feat. */
export function featSlots(className: string, level: number, extra = 0): number[] {
  if (className === 'Kineticist') return [...Array.from({ length: extra }, () => 1), ...KINETICIST_SLOTS.filter(slot => slot <= level)];
  const early = [...(['Guardian', 'Investigator', 'Fighter', 'Rogue', 'Champion', 'Monk', 'Ranger', 'Commander'].includes(className) ? [1] : []), ...Array.from({ length: extra }, () => 1)];
  const slots = [...early, 2, 4, 6, 8, 10].filter(slot => slot <= level);
  // Combat Flexibility: a Fighter can use one more feat of up to 8th level each day.
  if (className === 'Fighter' && level >= 9) slots.splice(slots.indexOf(8), 0, 8);
  return slots;
}

/** Class choices beside the subclass, by key. */
export type Choices = Readonly<Record<string, string>>;

/** The feat each muse grants. */
export const MUSE_FEATS: Record<string, string> = {
  Maestro: 'Lingering Composition', Warrior: 'Martial Performance', Enigma: 'Bardic Lore', Polymath: 'Versatile Performance', Trickster: 'Bamboozling Performance', Zoophonia: 'Zoophonic Communication',
};
/** The muse a Multifarious Muse feat adds. */
const secondMuse = (feat: string): string => feat.match(/^Multifarious Muse \((.+)\)$/)?.[1] ?? '';

/** Feats a choice grants outside the usual slots. Another muse grants one too, so the chosen feats count. */
export const grantedFeats = (className: string, choices: Choices = {}, subclass = '', level = 1, feats: readonly string[] = []): string[] =>
  className === 'Bard' ? [...new Set([subclass || defaultSubclass(className), ...feats.map(secondMuse)].flatMap(muse => MUSE_FEATS[muse] ?? []))] :
  (className === 'Cleric' && baseSubclass(subclass) === 'Cloistered Cleric' ? [`Domain Initiate (${domainOf(choices)})`] : className === 'Wizard' && choices.thesis === 'Improved Familiar Attunement' ? ['Familiar'] : className === 'Animist' ? (PRACTICE_FEATS[subclass] ?? []).filter(([at]) => level >= at).map(([, name]) => name) : []);
/** The domain a Cloistered Cleric starts with. */
const domainOf = (choices: Choices): string => choices.domain ?? DOMAINS[0].name;
/** The feats an Animist's practice grants, by level. */
const PRACTICE_FEATS: Record<string, [level: number, name: string][]> = {
  Liturgist: [[1, 'Circle of Spirits']], Medium: [[1, 'Relinquish Control']], Seer: [[1, 'Apparition Sense']],
  Shaman: [[1, 'Spirit Familiar (Animist)'], [2, 'Enhanced Familiar'], [9, 'Incredible Familiar (Animist)']],
};

/** Extra slots a class choice gives: ordinary ones at level 1, and ones that only hold a spellshape, by level. */
export function bonusSlots(className: string, level: number, subclass: string, choices: Choices = {}): { extra: number; shapes: number[] } {
  const extra = subclass === 'Unified Magical Theory' ? 1 : 0;
  if (className !== 'Wizard' || choices.thesis !== 'Experimental Spellshaping') return { extra, shapes: [] };
  // From level 4 it prepares a second one each day, of up to half the Wizard's level.
  return { extra, shapes: level >= 4 ? [1, Math.trunc(level / 2)] : [1] };
}

/** How many class feats a hero has room for. `ambition` counts Natural Ambition. */
export function roomFor(className: string, level: number, subclass: string, choices: Choices, ambition = 0): number {
  const { extra, shapes } = bonusSlots(className, level, subclass, choices);
  return featSlots(className, level, ambition + extra).length + shapes.length;
}

const SUGGESTED: Record<string, string[]> = {
  Guardian: ['Reactive Shield', 'Taunting Strike', 'Shielded Attrition', 'Reactive Strike', 'Group Taunt', 'Tough Cookie'],
  Investigator: ['Known Weaknesses', 'Shared Stratagem', 'Strategic Assessment', 'Thorough Research', 'Defensive Stratagem', 'Ongoing Strategy'],
  Cleric: ['Healing Hands', 'Divine Infusion', 'Selective Energy', 'Advanced Domain', 'Shield of Faith'],
  Bard: ['Reach Spell', 'Rallying Anthem', 'Dirge of Doom', 'Accompany', 'Quickened Casting'],
  Commander: ['Combat Assessment', 'Set-up Strike', 'Banner Twirl', 'Reactive Strike', 'Rallying Banner', 'Targeting Strike'],
  Wizard: ['Reach Spell', 'Bespell Strikes', 'Split Slot', 'Knowledge Is Power', 'Quickened Casting'],
};

const SUGGESTED_FOR: Record<string, string[]> = {
  Warpriest: ["Warpriest's Armor", 'Channel Smite', 'Divine Weapon', 'Zealous Rush', 'Replenishment of War'],
  [`Cloistered Cleric ${HARMFUL}`]: ['Harming Hands', 'Sap Life', 'Cast Down', 'Advanced Domain', 'Shield of Faith'],
  [`Warpriest ${HARMFUL}`]: ["Warpriest's Armor", 'Channel Smite', 'Harming Hands', 'Sap Life', 'Replenishment of War'],
  'Laughing Shadow': ['Force Fang', 'Distracting Spellstrike', 'Spell Retaliation', 'Capture Magic', 'Rapid Recharge'],
  'Inexorable Iron': ['Force Fang', 'Devastating Spellstrike', 'Reactive Strike', 'Spell Swipe', 'Sustaining Steel'],
  'Sparkling Targe': ['Force Fang', 'Emergency Targe', 'Spell Retaliation', 'Capture Magic', 'Dazzling Block'],
  'Starlit Span': ['Familiar', "Striker's Scroll", 'Spell Retaliation', 'Standby Spell', 'Meteoric Spellstrike'],
  'Twisting Tree': ['Force Fang', 'Student of the Staff', 'Reactive Strike', 'Fused Staff', 'Lunging Spellstrike'],
  'Sword and shield': ['Reactive Shield', 'Aggressive Block', 'Shielded Stride', 'Shield Warden', 'Quick Shield Block', 'Reflexive Shield', 'Tactical Reflexes'],
  Greatsword: ['Vicious Swing', 'Intimidating Strike', 'Slam Down', 'Furious Focus', 'Positioning Assault', 'Advantageous Assault', 'Crashing Slam'],
  'Twin blades': ['Double Slice', 'Intimidating Strike', 'Twin Parry', 'Shatter Defenses', 'Disorienting Opening', 'Blind-Fight', 'Agile Grace'],
  'Free hand': ['Snagging Strike', 'Combat Grab', 'Dual-Handed Assault', 'Dazing Blow', 'Disorienting Opening', 'Advantageous Assault', 'Tactical Reflexes'],
  Polearm: ['Vicious Swing', 'Sleek Reposition', 'Slam Down', 'Spear Dancer', 'Disorienting Opening', 'Furious Focus', 'Tactical Reflexes'],
  Archer: ['Point Blank Stance', 'Assisting Shot', 'Double Shot', 'Triple Shot', 'Mobile Shot Stance', 'Incredible Aim', 'Debilitating Shot'],
  Thief: ['Twin Feint', 'Mobility', 'Dread Striker', 'Gang Up', 'Opportune Backstab', 'Precise Debilitations'],
  Scoundrel: ['Nimble Dodge', 'Distracting Feint', 'Dread Striker', 'Skirmish Strike', 'Opportune Backstab', 'Tactical Debilitations'],
  Ruffian: ["You're Next", 'Brutal Beating', 'Dread Striker', 'Gang Up', 'Opportune Backstab', 'Vicious Debilitations'],
  Mastermind: ['Nimble Dodge', 'Mobility', 'Poison Weapon', 'Analyze Weakness', 'Sly Striker', 'Methodical Debilitations'],
  Storm: ['Reach Spell', 'Snowdrift Spell', 'Storm Retribution', 'Wind Caller', 'Thunderclap Spell'],
  Untamed: ['Order Explorer (Stone)', 'Rip and Tear', 'Insect Shape', 'Ferocious Shape', 'Elemental Shape'],
  Leaf: ['Reach Spell', 'Forest Passage', 'Grown of Oak', 'Floral Restoration', 'Plant Shape'],
  Flame: ['Widen Spell', 'Fire Resistance', 'Advanced Elemental Spell', 'Fiery Retort', 'Steady Spellcasting'],
  Stone: ['Reach Spell', 'Order Explorer (Storm)', 'Advanced Elemental Spell', 'Steady Spellcasting', 'Harden Flesh'],
  Wave: ['Reach Spell', 'Widen Spell', 'Advanced Elemental Spell', 'Steady Spellcasting', 'Current Spell'],
  'Twofold Tine': ['Force Fang', 'Running Recharge', 'Reactive Strike', 'Capture Magic', 'Split Spellstrike'],
  'Forensic Medicine': ['Known Weaknesses', 'Shared Stratagem', "Scalpel's Point", 'Thorough Research', 'Defensive Stratagem', 'Ongoing Strategy'],
  'Alchemical Sciences': ['Known Weaknesses', 'Shared Stratagem', 'Strategic Assessment', 'Predictive Purchase', 'Defensive Stratagem', 'Ongoing Strategy'],
  ...Object.fromEntries(['The Boundary', 'Civic Wizardry', 'Mentalism', 'Protean Form', 'Breathtaking Influence', 'Nexian Spaces', 'Quantic Control'].map(school =>
    [school, ['Familiar', 'Linked Focus', 'Split Slot', 'Advanced School Spell', 'Quickened Casting']])),
  'Ars Grammatica': ['Familiar', 'Linked Focus', 'Split Slot', 'Knowledge Is Power', 'Quickened Casting'],
  'Keen Inquiry': ['Reach Spell', 'Bespell Strikes', 'Split Slot', 'Advanced School Spell', 'Quickened Casting'],
  'Unified Magical Theory': ['Familiar', 'Reach Spell', 'Bespell Strikes', 'Split Slot', 'Advanced School Spell', 'Quickened Casting'],
  // Champion
  Justice: ['Nimble Reprisal', 'Defensive Advance', 'Aura of Courage', 'Reactive Strike', 'Quick Shield Block', 'Litany Against Sloth'],
  Liberation: ['Unimpeded Step', 'Defensive Advance', 'Aura of Courage', 'Expand Aura', 'Quick Shield Block', 'Litany Against Sloth'],
  Redemption: ['Weight of Guilt', 'Divine Health', 'Aura of Courage', 'Shield Warden', 'Quick Shield Block', 'Litany Against Sloth'],
  Grandeur: ['Brilliant Flash', 'Divine Health', 'Aura of Courage', 'Litany Against Wrath', 'Quick Shield Block', 'Litany Against Sloth'],
  Obedience: ['Iron Repercussions', 'Defensive Advance', 'Aura of Courage', 'Smite', 'Quick Shield Block', 'Reactive Strike'],
  Desecration: ['Ongoing Selfishness', 'Defensive Advance', 'Aura of Despair', 'Smite', 'Quick Shield Block', 'Reactive Strike'],
  Iniquity: ['Vicious Vengeance', 'Defensive Advance', 'Aura of Despair', 'Smite', 'Quick Shield Block', 'Reactive Strike'],

  // Monk
  Tiger: ['Tiger Stance', 'Stunning Blows', 'Stand Still', 'Tiger Slash', 'Mixed Maneuver', 'Winding Flow'],
  Dragon: ['Dragon Stance', 'Stunning Blows', 'Stand Still', 'Dragon Roar', 'Ironblood Stance', 'Knockback Strike'],
  Crane: ['Crane Stance', 'Stunning Blows', 'Deflect Projectile', 'Crane Flutter', 'Projectile Snatching', 'Winding Flow'],
  Wolf: ['Wolf Stance', 'Stunning Blows', 'Flurry of Maneuvers', 'Wolf Drag', 'Mixed Maneuver', 'Winding Flow'],
  Mountain: ['Mountain Stance', 'Crushing Grab', 'Stand Still', 'Mountain Stronghold', 'Mixed Maneuver', 'Knockback Strike'],
  'Open Hand': ['Reflective Ripple Stance', 'Crushing Grab', 'Flurry of Maneuvers', 'Whirling Throw', 'Rippling Spin', 'Sleeper Hold'],
  'Qi Adept': ['Qi Spells (Inner Upheaval)', 'Elemental Fist', 'Harmonize Self', 'Advanced Qi Spells (Qi Blast)', 'Wild Winds Initiate', 'Wind Jump'],
  'Monastic Weapons': ['Monastic Weaponry', 'Stunning Blows', 'Stand Still', 'One-inch Punch', 'Guarded Movement', 'Winding Flow'],

  // Ranger
  Flurry: ['Twin Takedown', 'Initiate Warden (Gravity Weapon)', 'Disrupt Prey', 'Advanced Warden (Soothing Mist)', "Warden's Boon", 'Peerless Warden (Pulverizing Wake)'],
  Precision: ['Hunted Shot', 'Initiate Warden (Gravity Weapon)', 'Advanced Warden (Soothing Mist)', 'Skirmish Strike', 'Deadly Aim', 'Penetrating Shot'],
  Outwit: ['Monster Hunter', 'Monster Warden', 'Disrupt Prey', 'Additional Recollection', "Warden's Boon", 'Master Monster Hunter'],

  // Animist
  Liturgist: ["Channeler's Stance", 'Channeled Protection', 'Blazing Spirit', "Apparition's Reflection", "Apparition's Quickening"],
  Medium: ['Embodiment of the Balance', "Apparition's Enhancement", 'Grudge Strike', 'Instinctive Maneuvers', "Apparition's Quickening"],
  Seer: ["Channeler's Stance", 'Channeled Protection', 'Apparition Stabilization', "Apparition's Reflection", "Apparition's Quickening"],
  Shaman: ['Embodiment of the Balance', "Apparition's Enhancement", 'Blazing Spirit', "Apparition's Reflection", 'Fly on Shadowed Wings'],

  // Bard
  Maestro: ['Hymn of Healing', 'Rallying Anthem', 'Dirge of Doom', 'Fortissimo Composition', 'House of Imaginary Walls'],
  Warrior: ['Hymn of Healing', 'Rallying Anthem', 'Dirge of Doom', 'Reflexive Courage', 'Courageous Assault'],
  Enigma: ["Loremaster's Etude", 'Combat Reading', 'Dirge of Doom', 'Accompany', 'Quickened Casting'],
  Polymath: ['Esoteric Polymath', 'Rallying Anthem', 'Dirge of Doom', 'Accompany', 'Quickened Casting'],
  Trickster: ['Emotional Push', 'Misdirecting Composition', 'Dirge of Doom', 'Faceless Trickster', 'Theatrical Throwdown'],
  Zoophonia: ['Bestial Snarling', 'Rallying Anthem', 'Dirge of Doom', "Songbird's Call", 'Symphony of the Unfettered Heart'],

  ...GATE_BUILDS,
};
/** What stands in for a suggested Animist feat when the attuned apparitions do not allow it. */
const SPARE_ANIMIST = ["Channeler's Stance", 'Embodiment of the Balance', "Apparition's Enhancement", 'Spiritual Expansion Spell', 'Grasping Spirits Spell'];
/** What fills the slots a Wizard's school or thesis adds. */
const SPARE_WIZARD = ['Widen Spell', 'Reach Spell', 'Energy Ablation', 'Elemental Defense', 'Cantrip Expansion', 'Linked Focus', 'Detonating Spell'];

/** A ready-made build that fills every slot at this level. */
export const suggestedFeats = (className: string, level: number, subclass = defaultSubclass(className), choices: Choices = {}): string[] => {
  const list = SUGGESTED_FOR[subclass] ?? SUGGESTED[className] ?? [];
  if (className !== 'Wizard' && className !== 'Animist') return list.slice(0, featSlots(className, level).length).map(name => (name === 'Advanced Domain' ? `${name} (${domainOf(choices)})` : name));
  const picks: string[] = [], room = roomFor(className, level, subclass, choices);
  for (const name of [...list, ...(className === 'Animist' ? SPARE_ANIMIST : SPARE_WIZARD)]) if (picks.length < room && validateSelection(className, level, [...picks, name], subclass, undefined, 0, choices).valid) picks.push(name);
  return picks;
}

/** Skill ranks a class has when the player has chosen none. */
function usualRanks(className: string, level: number, subclass: string): Ranks {
  const picks = trainedPicks(className, subclass, chassisFor(className, level, subclass).int);
  return rankSkills(className, subclass, level, picks, suggestSkills(className, subclass, level, picks)).ranks;
}

/** Features and proficiencies that count towards feat prerequisites. */
export function defaultFeatures(className: string, level: number, subclass = defaultSubclass(className), ranks = usualRanks(className, level, subclass), choices: Choices = {}): string[] {
  const features = [...chassisFor(className, level, subclass).features];
  for (const [skill, rank] of Object.entries(ranks)) for (let r = 1; r <= rank; r++) features.push(`${RANK_NAMES[r]} in ${skill}`);
  features.push(...Object.values(choices));
  switch (className) {
    case 'Investigator':
      features.push(`${subclass} Methodology`);
      features.push('Strategic Strike');
      if (level >= 7) features.push('Master in Perception');
      break;
    case 'Cleric':
      if (baseSubclass(subclass) === 'Warpriest') {
        features.push('Warpriest Doctrine');
        if (level >= 7) features.push("Expert in Deity's Favored Weapon");
      }
      features.push(subclass.endsWith(HARMFUL) ? 'Harmful Font' : 'Healing Font', 'Holy or Unholy Trait', 'Deity With Simple or Unarmed Favored Weapon', "Trained in Deity's Favored Weapon");
      break;
    case 'Bard': features.push('Focus Pool', `${subclass} muse`); break;
    case 'Magus': features.push('Focus Pool', `${subclass} Hybrid Study`); break;
    case 'Wizard': features.push('Focus Pool', `School of ${subclass}`); break;
    case 'Champion':
      features.push('Focus Pool', `${subclass} Cause`, ...choicesFor(className, subclass, level).filter(c => !choices[c.key]).map(c => c.options[0].name));
      // Some causes belong to one side. The others can be sworn to either.
      if (!['Desecration', 'Iniquity'].includes(subclass)) features.push('Holy');
      if (!['Redemption', 'Grandeur'].includes(subclass)) features.push('Unholy');
      break;
    case 'Ranger': features.push(`${subclass} Edge`); if (level >= 7) features.push('Master in Perception'); break;
    case 'Animist': {
      const attuned = attunedIn(choices, level);
      features.push('Focus Pool', `${subclass} Practice`, ...attuned.flatMap(a => [a.name, ...a.lores.map(lore => `${lore} Lore`)]));
      break;
    }
    case 'Fighter':
      if (level >= 7) features.push('Master in Perception');
      break;
    case 'Rogue':
      features.push(`${subclass} racket`);
      if (level >= 5) features.push('Sneak attack 2d6');
      if (level >= 7) features.push('Master in Perception');
      break;
    case 'Druid': features.push(`${subclass} order`); if (subclass === 'Storm') features.push('Tempest Surge'); break;
  }
  return features;
}

function hasFeature(owned: string[], required: string): boolean {
  const wanted = required.toLowerCase();
  return owned.some(o => o.toLowerCase() === wanted || o.toLowerCase().startsWith(`${wanted} (`));
}

/** Why a feat cannot be taken, or null when it can. */
function unmetPrerequisite(feat: Feat, level: number, otherFeats: string[], features: string[]): string | null {
  if (level < feat.level) return `Requires level ${feat.level} (current level ${level}).`;
  // A prerequisite such as "A|B" is met by either.
  const any = (names: string, test: (name: string) => boolean) => names.split('|').some(test);
  for (const names of feat.requiredFeats)
    if (!any(names, name => otherFeats.includes(name) || hasFeature(features, name))) return `Requires feat: ${names.replaceAll('|', ' or ')}.`;
  for (const names of feat.requiredFeatures)
    if (!any(names, name => hasFeature(features, name))) return `Requires feature or proficiency: ${names.replaceAll('|', ' or ')}.`;
  return null;
}

/** Check a set of feat choices: real feats, no duplicates, enough slots, prerequisites met. */
export function validateSelection(className: string, level: number, names: string[], subclass = defaultSubclass(className), ranks?: Ranks, extra = 0, choices: Choices = {}): { valid: boolean; errors: string[] } {
  if (!(CLASS_NAMES as readonly string[]).includes(className)) throw new Error(`Unknown class '${className}'.`);
  const errors: string[] = [];
  if (subclass !== defaultSubclass(className) && !SUBCLASSES[className]?.some(s => s.name === subclass))
    errors.push(`'${subclass}' is not a ${className} subclass.`);
  const feats: Feat[] = [];
  for (const name of names) {
    const feat = findFeat(className, name);
    if (!feat) errors.push(`'${name}' is not a ${className} class feat.`);
    else if (feats.includes(feat)) errors.push(`${name} is already selected.`);
    else feats.push(feat);
  }
  const bonus = bonusSlots(className, level, subclass, choices), granted = grantedFeats(className, choices, subclass, level, names);
  for (const name of granted) if (names.includes(name)) errors.push(`You already have ${name}.`);
  const slots = featSlots(className, level, extra + bonus.extra);
  // Give each feat the lowest slot that can hold it.
  const free = [...slots];
  const placed = new Set<Feat>();
  // A slot for spellshapes takes the highest one that fits, which leaves the most room elsewhere.
  for (const slot of bonus.shapes) {
    const shape = feats.filter(f => f.traits.includes('Spellshape') && f.level <= slot && !placed.has(f)).sort((a, b) => b.level - a.level)[0];
    if (shape) placed.add(shape);
  }
  if (className !== 'Kineticist') for (const feat of feats.filter(f => !placed.has(f)).sort((a, b) => a.level - b.level)) {
    const slot = free.findIndex(s => s >= feat.level);
    if (slot < 0) { errors.push(`No class feat slot is left for ${feat.name}.`); break; }
    free.splice(slot, 1);
  }
  const features = defaultFeatures(className, level, subclass, ranks, choices);
  if (className === 'Druid') for (const { name } of feats) {
    // Joining another order counts as belonging to it.
    const order = name.match(/^Order Explorer \((.+)\)$/)?.[1];
    if (order === subclass) errors.push(`${name}: you already belong to that order.`);
    if (order) features.push(`${order} order`);
    if (name === 'Order Magic (Storm)') features.push('Tempest Surge');
  }
  if (className === 'Bard') for (const { name } of feats) {
    const muse = secondMuse(name);
    if (muse === subclass) errors.push(`${name}: that is already your muse.`);
    if (muse) features.push(`${muse} muse`);
  }
  if (feats.filter(f => f.traits.includes('Oath')).length > 1) errors.push('You can swear only one oath.');
  if (['Holy', 'Unholy'].every(side => feats.some(f => f.requiredFeatures.includes(side)))) errors.push('You can be holy or unholy, not both.');
  if (feats.filter(f => f.name.startsWith('Second Blessing')).length > 1) errors.push('You can gain only one second blessing.');
  if (feats.filter(f => f.name.startsWith("Deity's Domain")).length > 1) errors.push('A Champion follows only one domain.');
  if (className === 'Kineticist') features.push(...gateFeatures(subclass, names));
  for (const feat of feats) {
    const reason = unmetPrerequisite(feat, level, [...granted, ...feats.filter(f => f !== feat).map(f => f.name)], features);
    if (reason) errors.push(`${feat.name}: ${reason}`);
  }
  if (className === 'Kineticist' && errors.length === 0) errors.push(...gateErrors(level, subclass, feats, extra, FEATS.filter(f => f.className === className && f.traits.includes('Impulse'))));
  return { valid: errors.length === 0, errors };
}

/** Combine the effects of a hero's feats. */
export function evaluateFeats(className: string, level: number, names: string[], subclass = defaultSubclass(className)): FeatLoadout {
  const selected = [...new Set(names)].map(name => {
    const feat = findFeat(className, name);
    if (!feat) throw new Error(`Unknown ${className} feat '${name}'.`);
    return feat;
  });
  type NumberKey = { [K in keyof FeatEffect]-?: FeatEffect[K] extends number | undefined ? K : never }[keyof FeatEffect];
  type FlagKey = { [K in keyof FeatEffect]-?: FeatEffect[K] extends boolean | undefined ? K : never }[keyof FeatEffect];
  const best = (key: NumberKey, base = 0) => selected.reduce((value, f) => Math.max(value, f.effect[key] ?? 0), base);
  const total = (key: NumberKey) => selected.reduce((sum, f) => sum + (f.effect[key] ?? 0), 0);
  const any = (key: FlagKey) => selected.some(f => f.effect[key]);
  const granted = (when: (f: Feat) => boolean) =>
    [...new Set(selected.filter(f => f.effect.grantsAction && when(f)).map(f => f.effect.grantsAction!))];
  const kind = (...kinds: FeatEffectKind[]) => (f: Feat) => kinds.includes(f.effect.kind);
  const trigger = (f: Feat) => f.effect.kind === 'TriggerModifier';
  return {
    className, level, subclass, selectedFeats: selected,
    // A warpriest has Deadly Simplicity already, and it applies once.
    weaponDieSteps: baseSubclass(subclass) === 'Warpriest' ? 1 : total('weaponDieSteps'),
    weaponDamageBonus: total('weaponDamageBonus'),
    shieldAcBonus: best('shieldAcBonus'),
    shieldHardnessBonus: best('shieldHardnessBonus'),
    saveVsMagicBonus: best('saveVsMagicBonus'),
    adjacentAllyReflexAuraBonus: best('adjacentAllyReflexAuraBonus'),
    tauntRangeFeet: best('tauntRangeFeet', 30),
    tauntChargePenalty: selected.reduce((value, f) => Math.min(value, f.effect.tauntChargePenalty ?? 0), -1),
    maxTauntedTargets: best('maxTauntedTargets', 1),
    healDieSides: best('healDieSides', 8),
    harmDieSides: best('harmDieSides', 8),
    communalHealPerRank: total('communalHealPerRank'),
    sapLifeHealPerRank: total('sapLifeHealPerRank'),
    selectiveEnergyExclusions: best('selectiveEnergyExclusions'),
    tempHpOnFavoredHit: any('grantsTempHpOnFavoredHit') ? Math.trunc(level / 2) : 0,
    tempHpOnFavoredCrit: any('grantsTempHpOnFavoredHit') ? level : 0,
    spellRangeBonusFeet: best('spellRangeBonusFeet'),
    spellAreaBonusFeet: best('spellAreaBonusFeet'),
    extraCantrips: total('extraCantrips'),
    extraFocusPoints: total('extraFocusPoints'),
    temporaryScrollSlots: total('temporaryScrollSlots'),
    persistentBleedDiceOnStratagemCrit: total('persistentBleedDiceOnStratagemCrit'),
    ignoreEnergyResistance: any('ignoresEnergyResistanceByLevel') ? level : 0,
    reduceTargetMagicSaveBonus: any('reducesTargetMagicSaveBonusByOne') ? 1 : 0,
    burningCascadeDamage: any('triggersBurningCascade') ? (level >= 7 ? 2 : 1) : 0,
    interceptsEnergyDamage: any('interceptsEnergyDamage'),
    ignoresClumsyAcPenalty: any('ignoresClumsyAcPenalty'),
    sharesOffGuardOnStratagem: any('sharesOffGuardOnStratagem'),
    dealsHalfStrategicStrikeOnMiss: any('dealsHalfStrategicStrikeOnMiss'),
    grantsOngoingPrecision: any('grantsOngoingPrecision'),
    grantsBlindFight: any('grantsBlindFight'),
    expandsSpellstrikeArea: any('expandsSpellstrikeArea'),
    grantsSteadySpellcasting: any('grantsSteadySpellcasting'),
    unlockedActions: granted(f => kind('ActionGrant', 'Stance')(f) || (trigger(f) && f.actionCost !== 'Free' && f.actionCost !== 'Reaction')),
    unlockedReactions: granted(f => kind('ReactionGrant')(f) || (trigger(f) && f.actionCost === 'Reaction')),
    unlockedFreeActions: granted(f => f.actionCost === 'Free' && kind('Spellshape', 'TriggerModifier')(f)),
    unlockedSpellshapes: granted(kind('Spellshape')),
    unlockedStances: granted(kind('Stance')),
    unlockedFocusSpells: granted(kind('FocusSpell')),
  };
}
