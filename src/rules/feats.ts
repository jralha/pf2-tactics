import catalogue from '../data/feats.json';
import { chassisFor } from './chassis';
import { GATE_BUILDS, gateErrors, gateFeatures, KINETICIST_SLOTS } from './gates';
import { RANK_NAMES, type Ranks, suggestSkills, rankSkills, trainedPicks } from './skills';
import { baseSubclass, defaultSubclass, HARMFUL, SUBCLASSES } from './subclasses';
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
  const early = [...(['Guardian', 'Investigator', 'Fighter', 'Rogue'].includes(className) ? [1] : []), ...Array.from({ length: extra }, () => 1)];
  const slots = [...early, 2, 4, 6, 8, 10].filter(slot => slot <= level);
  // Combat Flexibility: a Fighter can use one more feat of up to 8th level each day.
  if (className === 'Fighter' && level >= 9) slots.splice(slots.indexOf(8), 0, 8);
  return slots;
}

const SUGGESTED: Record<string, string[]> = {
  Guardian: ['Reactive Shield', 'Taunting Strike', 'Shielded Attrition', 'Reactive Strike', 'Group Taunt', 'Tough Cookie'],
  Investigator: ['Known Weaknesses', 'Shared Stratagem', 'Strategic Assessment', 'Thorough Research', 'Defensive Stratagem', 'Ongoing Strategy'],
  Cleric: ['Healing Hands', 'Domain Initiate', 'Selective Energy', 'Advanced Domain', 'Shield of Faith'],
  Wizard: ['Reach Spell', 'Bespell Strikes', 'Split Slot', 'Knowledge Is Power', 'Quickened Casting'],
};

const SUGGESTED_FOR: Record<string, string[]> = {
  Warpriest: ["Warpriest's Armor", 'Channel Smite', 'Divine Weapon', 'Zealous Rush', 'Replenishment of War'],
  [`Cloistered Cleric ${HARMFUL}`]: ['Harming Hands', 'Sap Life', 'Cast Down', 'Domain Initiate', 'Advanced Domain'],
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
  ...GATE_BUILDS,
};

/** A ready-made build that fills every slot at this level. */
export const suggestedFeats = (className: string, level: number, subclass = defaultSubclass(className)) =>
  (SUGGESTED_FOR[subclass] ?? SUGGESTED[className]).slice(0, featSlots(className, level).length);

/** Skill ranks a class has when the player has chosen none. */
function usualRanks(className: string, level: number, subclass: string): Ranks {
  const picks = trainedPicks(className, subclass, chassisFor(className, level, subclass).int);
  return rankSkills(className, subclass, level, picks, suggestSkills(className, subclass, level, picks)).ranks;
}

/** Features and proficiencies that count towards feat prerequisites. */
export function defaultFeatures(className: string, level: number, subclass = defaultSubclass(className), ranks = usualRanks(className, level, subclass)): string[] {
  const features = [...chassisFor(className, level, subclass).features];
  for (const [skill, rank] of Object.entries(ranks)) for (let r = 1; r <= rank; r++) features.push(`${RANK_NAMES[r]} in ${skill}`);
  switch (className) {
    case 'Investigator':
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
    case 'Magus': features.push('Focus Pool', `${subclass} Hybrid Study`); break;
    case 'Wizard': features.push('Focus Pool'); break;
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
export function validateSelection(className: string, level: number, names: string[], subclass = defaultSubclass(className), ranks?: Ranks, extra = 0): { valid: boolean; errors: string[] } {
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
  const slots = featSlots(className, level, extra);
  // Give each feat the lowest slot that can hold it.
  const free = [...slots];
  if (className !== 'Kineticist') for (const feat of [...feats].sort((a, b) => a.level - b.level)) {
    const slot = free.findIndex(s => s >= feat.level);
    if (slot < 0) { errors.push(`No class feat slot is left for ${feat.name}.`); break; }
    free.splice(slot, 1);
  }
  const features = defaultFeatures(className, level, subclass, ranks);
  if (className === 'Druid') for (const { name } of feats) {
    // Joining another order counts as belonging to it.
    const order = name.match(/^Order Explorer \((.+)\)$/)?.[1];
    if (order === subclass) errors.push(`${name}: you already belong to that order.`);
    if (order) features.push(`${order} order`);
    if (name === 'Order Magic (Storm)') features.push('Tempest Surge');
  }
  if (className === 'Kineticist') features.push(...gateFeatures(subclass, names));
  for (const feat of feats) {
    const reason = unmetPrerequisite(feat, level, feats.filter(f => f !== feat).map(f => f.name), features);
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
