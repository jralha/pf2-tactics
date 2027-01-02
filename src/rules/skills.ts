/** Every skill but Lore. */
export const SKILLS = ['Acrobatics', 'Arcana', 'Athletics', 'Crafting', 'Deception', 'Diplomacy', 'Intimidation', 'Medicine', 'Nature', 'Occultism', 'Performance', 'Religion', 'Society', 'Stealth', 'Survival', 'Thievery'] as const;
export type Skill = (typeof SKILLS)[number];
/** Skills in the order suggestions use them up. These two do nothing in a fight. */
const SPARE: Skill[] = [...SKILLS.filter(s => s !== 'Crafting' && s !== 'Survival'), 'Crafting', 'Survival'];
export type Attribute = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export const ATTRIBUTES: Attribute[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export const SKILL_ATTRIBUTE: Record<Skill, Attribute> = {
  Acrobatics: 'dex', Arcana: 'int', Athletics: 'str', Crafting: 'int', Deception: 'cha', Diplomacy: 'cha', Intimidation: 'cha', Medicine: 'wis', Nature: 'wis', Occultism: 'int', Performance: 'cha', Religion: 'wis', Society: 'int',
  Stealth: 'dex', Survival: 'wis', Thievery: 'dex',
};
export const SKILL_TEXT: Record<Skill, string> = {
  Acrobatics: 'Tumble Through a foe’s space and Escape.', Arcana: 'Recall Knowledge about dragons, elementals and magical creatures.', Athletics: 'Trip, Shove, Grapple, Disarm, Reposition and Escape.',
  Crafting: 'No use here: repairs take too long.', Deception: 'Feint, or Create a Diversion.', Diplomacy: 'Bon Mot weakens a foe’s Will.', Intimidation: 'Demoralize foes.', Medicine: 'Battle Medicine and first aid.', Nature: 'Recall Knowledge about animals and beasts.',
  Occultism: 'Disturbing Knowledge, once a master.', Performance: 'Distracting Performance, once an expert.', Religion: 'No use against the creatures here.', Society: 'Recall Knowledge about people and giants.',
  Stealth: 'Hide and Sneak, and a Rogue’s initiative.', Survival: 'No use here: it is for travel.', Thievery: 'Dirty Trick hinders a foe.',
};

/** Proficiency ranks. */
export const UNTRAINED = 0, TRAINED = 1, EXPERT = 2, MASTER = 3;
export const RANK_NAMES = ['Untrained', 'Trained', 'Expert', 'Master', 'Legendary'];
export type Ranks = Partial<Record<Skill, number>>;

/** Skills each class starts trained in, and how many more it picks before Intelligence. */
const TRAINING: Record<string, [fixed: Skill[], extra: number]> = {
  Guardian: [['Athletics'], 3], Investigator: [['Society'], 4], Cleric: [['Religion'], 3], Magus: [['Arcana'], 2], Wizard: [['Arcana'], 2],
  // The Fighter picks Acrobatics or Athletics.
  Fighter: [[], 4], Rogue: [['Stealth'], 7], Druid: [['Nature'], 2], Kineticist: [['Nature'], 3],
  // A Champion's third pick stands for the skill of their deity.
  Champion: [['Religion'], 3], Monk: [[], 4], Ranger: [['Nature', 'Survival'], 4],
  // One of the Animist's picks stands for Nature or Occultism.
  Animist: [['Religion'], 3],
  // Warfare Lore rises on its own, outside these skills.
  Commander: [['Society'], 2],
  Bard: [['Occultism', 'Performance'], 4],
};
const SUBCLASS_TRAINING: Record<string, [fixed: Skill[], extra: number]> = {
  Thief: [['Thievery'], 0], Scoundrel: [['Deception', 'Diplomacy'], 0], Ruffian: [['Intimidation'], 0], Mastermind: [['Society'], 1],
  Storm: [['Acrobatics'], 0], Untamed: [['Intimidation'], 0], Leaf: [['Diplomacy'], 0], Flame: [['Acrobatics'], 0], Wave: [['Medicine'], 0],
  'Forensic Medicine': [['Medicine'], 0], Empiricism: [[], 1], Interrogation: [['Diplomacy'], 0], 'Alchemical Sciences': [['Crafting'], 0],
};
/** The skills a build raises first, then the ones it trains. */
const PLANS: Record<string, Skill[]> = {
  Guardian: ['Athletics', 'Intimidation', 'Medicine', 'Society'],
  Investigator: ['Medicine', 'Arcana', 'Nature', 'Society', 'Deception', 'Athletics', 'Acrobatics', 'Diplomacy', 'Stealth', 'Thievery', 'Intimidation', 'Occultism'],
  Cleric: ['Medicine', 'Diplomacy', 'Nature', 'Intimidation', 'Athletics'],
  Magus: ['Arcana', 'Athletics', 'Acrobatics', 'Intimidation', 'Society', 'Nature'],
  Wizard: ['Arcana', 'Society', 'Nature', 'Occultism', 'Deception', 'Medicine', 'Acrobatics', 'Diplomacy', 'Stealth'],
  Fighter: ['Athletics', 'Intimidation', 'Medicine', 'Acrobatics', 'Nature'],
  Archer: ['Acrobatics', 'Medicine', 'Athletics', 'Deception', 'Nature'],
  Thief: ['Acrobatics', 'Stealth', 'Thievery', 'Deception', 'Athletics', 'Medicine', 'Intimidation', 'Diplomacy', 'Nature', 'Society'],
  Scoundrel: ['Deception', 'Acrobatics', 'Diplomacy', 'Intimidation', 'Thievery', 'Athletics', 'Medicine', 'Society', 'Nature', 'Stealth'],
  Ruffian: ['Athletics', 'Intimidation', 'Medicine', 'Acrobatics', 'Deception', 'Thievery', 'Diplomacy', 'Nature', 'Society', 'Stealth'],
  Mastermind: ['Society', 'Arcana', 'Nature', 'Stealth', 'Deception', 'Acrobatics', 'Medicine', 'Diplomacy', 'Athletics', 'Thievery', 'Intimidation', 'Occultism'],
  Druid: ['Nature', 'Medicine', 'Athletics', 'Intimidation', 'Acrobatics', 'Diplomacy'],
  Interrogation: ['Diplomacy', 'Society', 'Arcana', 'Nature', 'Medicine', 'Deception', 'Athletics', 'Acrobatics', 'Stealth', 'Thievery', 'Intimidation', 'Occultism'],
  Empiricism: ['Arcana', 'Nature', 'Society', 'Medicine', 'Deception', 'Athletics', 'Acrobatics', 'Diplomacy', 'Stealth', 'Thievery', 'Intimidation', 'Occultism'],
  Champion: ['Athletics', 'Intimidation', 'Medicine', 'Diplomacy', 'Religion', 'Society'],
  Monk: ['Athletics', 'Acrobatics', 'Medicine', 'Stealth', 'Intimidation', 'Nature'],
  Dragon: ['Intimidation', 'Athletics', 'Medicine', 'Acrobatics', 'Stealth', 'Nature'],
  Ranger: ['Nature', 'Stealth', 'Athletics', 'Medicine', 'Acrobatics', 'Intimidation', 'Survival'],
  Kineticist: ['Nature', 'Athletics', 'Medicine', 'Intimidation', 'Acrobatics'],
  Animist: ['Nature', 'Religion', 'Medicine', 'Athletics', 'Occultism', 'Diplomacy', 'Intimidation'],
  Commander: ['Athletics', 'Medicine', 'Intimidation', 'Society', 'Diplomacy', 'Acrobatics', 'Arcana', 'Nature', 'Deception', 'Stealth'],
  Bard: ['Performance', 'Occultism', 'Intimidation', 'Diplomacy', 'Acrobatics', 'Deception', 'Medicine', 'Nature', 'Society', 'Arcana', 'Stealth'],
  Trickster: ['Performance', 'Deception', 'Occultism', 'Intimidation', 'Acrobatics', 'Diplomacy', 'Stealth', 'Medicine', 'Nature', 'Society'],
  Enigma: ['Occultism', 'Performance', 'Arcana', 'Nature', 'Society', 'Religion', 'Intimidation', 'Medicine', 'Diplomacy', 'Acrobatics'],
};

/** The skill choices of a build. */
export interface SkillChoices { trained?: Skill[]; increases?: Skill[]; potency?: Skill[] }

/** The skill of each element's skill junction, from Rage of Elements. */
export const JUNCTION_SKILLS: Record<string, Skill> = { Air: 'Stealth', Earth: 'Athletics', Fire: 'Intimidation', Metal: 'Crafting', Water: 'Athletics', Wood: 'Survival' };
/** Feats of a Commander that train or raise skills. */
const MEDICAL = "Officer's Medical Training", EDUCATION = ["Officer's Education", "Officer's Education (Again)"];
export const educations = (feats: readonly string[]): number => feats.filter(f => EDUCATION.includes(f)).length;
const junctionSkill = (feat: string): Skill | undefined => JUNCTION_SKILLS[feat.match(/^Expand the Portal \((\w+) Skill\)$/)?.[1] ?? ''];
/** Skills a hero is trained in without choosing them. A Kineticist's skill junctions add to these. */
export const fixedSkills = (className: string, subclass: string, feats: readonly string[] = []): Skill[] =>
  [...new Set([...(TRAINING[className]?.[0] ?? []), ...(SUBCLASS_TRAINING[subclass]?.[0] ?? []), ...feats.flatMap(f => junctionSkill(f) ?? (f === MEDICAL ? ['Medicine' as const] : []))])];
/** How many skills a hero picks to be trained in. One comes from the background. */
export const trainedPicks = (className: string, subclass: string, int: number, bonus = 0): number =>
  (TRAINING[className]?.[1] ?? 2) + (SUBCLASS_TRAINING[subclass]?.[1] ?? 0) + Math.max(0, int) + 1 + bonus;

/** The levels at which a class raises a skill. Each Officer's Education adds one more, which makes an expert and no master. */
export function increaseLevels(className: string, level: number, feats: readonly string[] = []): number[] {
  const every = className === 'Rogue' || className === 'Investigator';
  return [...Array.from({ length: level }, (_, i) => i + 1).filter(at => (every ? at >= 2 : at >= 3 && at % 2 === 1)), ...Array.from({ length: educations(feats) }, () => 6)];
}

/** Skills with a potency bonus, best first. Automatic Bonus Progression, GM Core pg. 83. */
export const potencySlots = (level: number): number[] => (level >= 13 ? [2, 2, 1] : level >= 9 ? [2, 1] : level >= 6 ? [1, 1] : level >= 3 ? [1] : []);

export const planFor = (className: string, subclass: string): Skill[] => PLANS[subclass] ?? PLANS[className] ?? PLANS.Fighter;

/** The suggested skills: trained ones, then an increase for each level that grants one. Follows the trained skills a player chose. */
export function suggestSkills(className: string, subclass: string, level: number, picks: number, chosen?: readonly Skill[], expert: Skill | null = null, feats: readonly string[] = []): Required<SkillChoices> {
  const fixed = fixedSkills(className, subclass, feats), plan = planFor(className, subclass);
  const trained = [...new Set([...(chosen ?? plan), ...(chosen ? [] : SKILLS)])].filter(s => !fixed.includes(s)).slice(0, picks);
  const known = [...new Set([...plan, ...SPARE])].filter(s => fixed.includes(s) || trained.includes(s));
  const ranks: Ranks = Object.fromEntries(known.map(s => [s, s === expert ? EXPERT : TRAINED]));
  return { trained, increases: fillIncreases(className, subclass, level, ranks, [], feats), potency: known.slice(0, potencySlots(level).length) };
}

/** Add a suggested increase for every level that has none. `ranks` already counts the ones chosen. */
export function fillIncreases(className: string, subclass: string, level: number, ranks: Ranks, chosen: readonly Skill[], feats: readonly string[] = []): Skill[] {
  const now = { ...ranks }, increases = [...chosen], order = [...new Set([...planFor(className, subclass), ...SPARE])];
  for (const at of increaseLevels(className, level, feats).slice(chosen.length)) {
    const next = order.find(s => (now[s] ?? 0) >= TRAINED && now[s]! < (at >= 7 ? MASTER : EXPERT));
    if (!next) break;
    now[next]!++;
    increases.push(next);
  }
  return increases;
}

/** Why a skill cannot rise at a level, or null. */
export const increaseProblem = (rank: number, at: number): string | null =>
  rank >= MASTER ? 'Already a master.' : rank === EXPERT && at < 7 ? 'Becomes a master from level 7.' : null;

/** Ranks from a set of choices, dropping any that do not fit. Reports what it dropped. */
export function rankSkills(className: string, subclass: string, level: number, picks: number, chosen: Required<SkillChoices>, expert: Skill | null = null, feats: readonly string[] = []): { ranks: Ranks; kept: Required<SkillChoices>; errors: string[] } {
  const errors: string[] = [], ranks: Ranks = {};
  for (const s of fixedSkills(className, subclass, feats)) ranks[s] = TRAINED;
  const trained: Skill[] = [], increases: Skill[] = [];
  for (const s of chosen.trained) {
    if (!SKILLS.includes(s)) errors.push(`'${s}' is not a skill.`);
    else if (ranks[s]) errors.push(`${s} is already trained.`);
    else if (trained.length >= picks) errors.push(`${className} picks ${picks} trained skills.`);
    else { ranks[s] = TRAINED; trained.push(s); }
  }
  if (expert && (ranks[expert] ?? 0) < EXPERT) ranks[expert] = EXPERT;
  const levels = increaseLevels(className, level, feats);
  for (const s of chosen.increases) {
    const at = levels[increases.length], rank = ranks[s] ?? UNTRAINED;
    if (!SKILLS.includes(s)) errors.push(`'${s}' is not a skill.`);
    else if (at === undefined) errors.push(`${className} has ${levels.length} skill increases at level ${level}.`);
    else if (increaseProblem(rank, at)) errors.push(`${s} cannot rise again at level ${at}.`);
    else { ranks[s] = rank + 1; increases.push(s); }
  }
  const potency = [...new Set(chosen.potency)].filter(s => SKILLS.includes(s)).slice(0, potencySlots(level).length);
  if (potency.length < chosen.potency.length) errors.push(`${className} has ${potencySlots(level).length} skill potency bonuses at level ${level}.`);
  return { ranks, kept: { trained, increases, potency }, errors };
}
