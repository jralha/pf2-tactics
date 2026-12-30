import catalogue from '../data/feats.json';
import { chassisFor } from './chassis';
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
export function featSlots(className: string, level: number): number[] {
  const slots = className === 'Guardian' || className === 'Investigator' ? [1, 2, 4, 6, 8, 10] : [2, 4, 6, 8, 10];
  return slots.filter(slot => slot <= level);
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
  'Twofold Tine': ['Force Fang', 'Running Recharge', 'Reactive Strike', 'Capture Magic', 'Split Spellstrike'],
};

/** A ready-made build that fills every slot at this level. */
export const suggestedFeats = (className: string, level: number, subclass = defaultSubclass(className)) =>
  (SUGGESTED_FOR[subclass] ?? SUGGESTED[className]).slice(0, featSlots(className, level).length);

/** Features and proficiencies that count towards feat prerequisites. */
export function defaultFeatures(className: string, level: number, subclass = defaultSubclass(className)): string[] {
  const features = [...chassisFor(className, level, subclass).features];
  switch (className) {
    case 'Guardian': features.push('Trained in Athletics'); break;
    case 'Investigator':
      features.push('Strategic Strike', 'Trained in Athletics');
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
    case 'Wizard': 
      features.push('Focus Pool', 'Trained in Arcana');
      if (level >= 3) features.push('Expert in Deception');
      break;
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
  for (const name of feat.requiredFeats)
    if (!otherFeats.includes(name) && !hasFeature(features, name)) return `Requires feat: ${name}.`;
  for (const name of feat.requiredFeatures)
    if (!hasFeature(features, name)) return `Requires feature or proficiency: ${name}.`;
  return null;
}

/** Check a set of feat choices: real feats, no duplicates, enough slots, prerequisites met. */
export function validateSelection(className: string, level: number, names: string[], subclass = defaultSubclass(className)): { valid: boolean; errors: string[] } {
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
  const slots = featSlots(className, level);
  // Give each feat the lowest slot that can hold it.
  const free = [...slots];
  for (const feat of [...feats].sort((a, b) => a.level - b.level)) {
    const slot = free.findIndex(s => s >= feat.level);
    if (slot < 0) { errors.push(`No class feat slot is left for ${feat.name}.`); break; }
    free.splice(slot, 1);
  }
  const features = defaultFeatures(className, level, subclass);
  for (const feat of feats) {
    const reason = unmetPrerequisite(feat, level, feats.filter(f => f !== feat).map(f => f.name), features);
    if (reason) errors.push(`${feat.name}: ${reason}`);
  }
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
