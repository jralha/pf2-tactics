import { APPARITION_KEYS, apparitionNamed, attunedIn } from './apparitions';
import { attributesAt, type Chassis, chassisFor, classShape } from './chassis';
import { grantedFeats, roomFor, suggestedFeats, validateSelection } from './feats';
import {
  type Armor, armorChoices, armorLimit, armorRuneSlots, armorRunesFor, bestArmor, driveOf, type Loadout, loadoutFor, martiallyTrained, otherHandChoices, type Weapon, weaponChoices, weaponRunesFor, weaponRuneSlots, worn,
} from './gear';
import { ancestrySlots, fitOrigins, GENERAL_FEATS, generalSlots, HERITAGES, HUMAN_FEATS, skillFeats } from './origins';
import { type Attribute, ATTRIBUTES, educations, fillIncreases, potencySlots, type Ranks, rankSkills, type Skill, SKILL_ATTRIBUTE, type SkillChoices, SKILLS, suggestSkills, trainedPicks } from './skills';
import { fitReady, type Ready } from './readied';
import { fitRepertoire, isSpontaneous, museSpell } from './repertoire';
import { isCaster, slotsFor, spellsFor, validateSpells } from './spells';
import { choicesFor, defaultSubclass, SUBCLASSES } from './subclasses';
import { fitTactics } from './tactics';
import { allSlots, BLENDING, blendsOf, schoolChoices, staffOf } from './theses';

/** Everything a player chooses for a hero. Anything left out follows the class's plain defaults. */
export interface Build {
  subclass?: string; feats: string[];
  /** Class choices beside the subclass, such as a Wizard's thesis, by key. */
  choices?: Record<string, string>;
  /** Spells prepared at each rank, by name. Ranks left out use the suggested list. */
  spells?: Record<string, string[]>;
  /** Extra cantrips prepared, by name. */
  cantrips?: string[];
  /** A Bard's signature spell for each rank, and the spell studied for the day with Esoteric Polymath. */
  signatures?: Record<string, string>;
  studied?: string;
  /** A Wizard's curriculum spell for each rank. Rank 0 is the cantrip. */
  school?: Record<string, string>;
  /** Spell Blending: the rank of the two slots traded and of the one gained. */
  blend?: [from: number, to: number][];
  /** Staff Nexus: what the staff holds, and the ranks of the slots that charge it. */
  staff?: { spell?: string; cantrip?: string; charge?: number[] };
  /** Attribute modifiers at level 1, and the four boosts at levels 5 and 10. */
  start?: Record<Attribute, number>;
  five?: Attribute[];
  ten?: Attribute[];
  /** The weapon, and what the other hand holds or does. */
  weapon?: string;
  other?: string;
  armor?: string;
  /** What a Kineticist has up when a battle starts. */
  ready?: Ready;
  /** A Commander's folio of tactics, the prepared ones first. */
  tactics?: string[];
  weaponRunes?: string[];
  armorRunes?: string[];
  /** Trained skills, the skill raised at each increase, and the ones with a potency bonus. */
  trained?: Skill[];
  increases?: Skill[];
  potency?: Skill[];
  heritage?: string;
  /** The extra skill of a Skilled Human. */
  skilled?: Skill;
  general?: string[];
  ancestry?: string[];
}

/** A hero's final statistics. */
export interface Sheet extends Chassis {
  loadout: Loadout;
  armor: Armor;
  /** Penalty to Strength and Dexterity skills from armor. */
  checkPenalty: number;
  ranks: Ranks;
  /** Item bonus to skills. */
  skillItem: Ranks;
  /** Skill, general and ancestry feats. */
  extras: string[];
  /** Attribute modifier in weapon attacks, and flat weapon damage. */
  swing: number;
  damage: number;
  offhandAttack: number;
  offhandDamage: number;
}

/** What a set of choices leads to: the hero, the choices that were legal, and what was wrong with the rest. */
export interface Resolved { sheet: Sheet; build: Build; errors: string[]; /** The skills in use, chosen or suggested. */ skills: Required<SkillChoices> }

export const attributeOrder = (className: string, subclass: string) => classShape(className, subclass).attributes;

/** The attributes that can be a class's key one. */
export const keyAttributes = (className: string, subclass: string): Attribute[] => { const { keys, attributes } = classShape(className, subclass); return keys ?? [attributes[0]]; };

/** The key attribute of a build: of the ones allowed, the one that starts highest. */
export function keyOf(className: string, subclass: string, start?: Record<Attribute, number>): Attribute {
  const [usual] = attributeOrder(className, subclass);
  return start ? keyAttributes(className, subclass).reduce((best, a) => (start[a] > start[best] ? a : best), usual) : usual;
}

/** The heaviest armor a class trains in. */
export const armorTraining = (className: string, subclass: string) => classShape(className, subclass).armorType;

/** Whether boosts from ancestry, background, class and level 1 can add up to these modifiers. Player Core pg. 23. */
export function startProblem(className: string, subclass: string, start: Record<Attribute, number>): string | null {
  const key = keyOf(className, subclass, start), left = { ...start };
  if (ATTRIBUTES.some(a => !Number.isInteger(start[a]) || start[a] < 0)) return 'Modifiers start between +0 and +4.';
  if (start[key] < 1) return `A ${className} boosts ${keyAttributes(className, subclass).map(a => a.toUpperCase()).join(' or ')} at least once.`;
  left[key]--;
  const counts = ATTRIBUTES.map(a => left[a]).sort((a, b) => b - a), total = counts.reduce((sum, n) => sum + n, 0);
  if (total !== 8) return total < 8 ? `${8 - total} more boost${total === 7 ? '' : 's'} to spend.` : `${total - 8} too many boosts.`;
  if (counts[0] > 3) return `Only ${key.toUpperCase()} can start at +4, and nothing above that.`;
  // Two boosts come from ancestry, two from background and four from level 1, each to different attributes.
  return counts[0] + counts[1] + counts[2] > 7 ? 'The four boosts at level 1 go to four different attributes.' : null;
}

/** Raise a modifier. From +4 upwards that takes two boosts, and the first leaves a half. */
function boost(modifiers: Record<Attribute, number>, halves: Set<Attribute>, attribute: Attribute): void {
  if (modifiers[attribute] >= 4 && !halves.has(attribute)) halves.add(attribute);
  else { modifiers[attribute]++; halves.delete(attribute); }
}

/** The modifiers at a level, and which of them are halfway to the next. */
export function attributesOf(className: string, subclass: string, level: number, { start, five, ten }: Pick<Build, 'start' | 'five' | 'ten'>): { modifiers: Record<Attribute, number>; halves: Set<Attribute> } {
  const usual = attributeOrder(className, subclass), modifiers = { ...(start ?? attributesAt(usual, 1)) }, halves = new Set<Attribute>();
  for (let at = 5; at <= level; at += 5) for (const attribute of (at === 5 ? five : at === 10 ? ten : null) ?? usual) boost(modifiers, halves, attribute);
  if (level >= 17) modifiers[keyOf(className, subclass, start)]++;
  return { modifiers, halves };
}

/** The attribute a weapon attacks with. */
const swingOf = (w: Weapon, { str, dex }: Record<Attribute, number>): number => (w.rangeIncrement > 0 ? dex : w.finesse ? Math.max(str, dex) : str);
/** Flat damage from attributes. A Thief can add Dexterity with finesse weapons. */
export const attributeDamage = (w: Weapon, { str, dex }: { str: number; dex: number }, subclass: string): number =>
  w.rangeIncrement === 0 && w.finesse && subclass === 'Thief' ? Math.max(str, dex) : driveOf(w, { str, dex });

/** The item bonus to attacks from automatic bonus progression. */
const potencyAt = (level: number): number => (level >= 16 ? 3 : level >= 10 ? 2 : level >= 2 ? 1 : 0);

/** Weapon specialization: 2 damage as an expert, 3 as a master, doubled by the greater version. */
function specialization({ features, weaponBase, level }: Chassis): number {
  const rank = (weaponBase - potencyAt(level) - level) / 2;
  return !features.includes('Weapon Specialization') || rank < 2 ? 0 : rank * (features.includes('Greater Weapon Specialization') ? 2 : 1);
}

const CANNY: Record<string, 'fort' | 'reflex' | 'will' | 'perception'> = { Fortitude: 'fort', Reflex: 'reflex', Will: 'will', Perception: 'perception' };

const PARAGON = 'Ancestral Paragon';

/** Work out a hero from their choices, dropping any that are not legal. */
export function resolve(className: string, level: number, chosen: Build): Resolved {
  const errors: string[] = [], subclass = chosen.subclass ?? defaultSubclass(className);
  const build: Build = { subclass, feats: [] };

  // Attributes
  const problem = chosen.start && startProblem(className, subclass, chosen.start);
  if (problem) errors.push(problem); else if (chosen.start) build.start = { ...chosen.start };
  for (const [key, at] of [['five', 5], ['ten', 10]] as const) {
    const picks = chosen[key];
    if (!picks || level < at) continue;
    if (picks.length !== 4 || new Set(picks).size !== 4 || picks.some(a => !ATTRIBUTES.includes(a))) errors.push(`Level ${at} boosts four different attributes.`);
    else build[key] = [...picks];
  }
  const { modifiers } = attributesOf(className, subclass, level, build);

  // Class choices. The first option stands in for one the player has not made.
  const choices: Record<string, string> = {};
  for (const { key, label, options } of choicesFor(className, subclass, level)) {
    const wanted = chosen.choices?.[key];
    if (wanted && !options.some(o => o.name === wanted)) errors.push(`${label}: '${wanted}' is not an option.`);
    choices[key] = options.find(o => o.name === wanted)?.name ?? options[0].name;
  }
  if (className === 'Animist') attunedIn(chosen.choices ?? {}, level).forEach(({ name }, i) => {
    const key = APPARITION_KEYS[i], wanted = chosen.choices?.[key];
    if (wanted && wanted !== name && apparitionNamed(wanted)) errors.push(`You are already attuned to ${wanted}.`);
    choices[key] = name;
  });
  if (Object.keys(choices).length > 0) build.choices = choices;

  // Heritage, ancestry and general feats. Each kind can add slots to the other.
  const heritage = HERITAGES.some(h => h.name === chosen.heritage) ? chosen.heritage! : '';
  if (chosen.heritage && !heritage) errors.push(`'${chosen.heritage}' is not a heritage.`);
  if (heritage) build.heritage = heritage;
  const caster = isCaster(className), fit = (wanted: string[]) => {
    const ancestry = fitOrigins(HUMAN_FEATS, chosen.ancestry ?? [], ancestrySlots(level, wanted), modifiers, {}, caster);
    return { ancestry, general: fitOrigins(GENERAL_FEATS, wanted, generalSlots(level, heritage, ancestry.kept, educations(chosen.feats)), modifiers, {}, caster) };
  };
  let { ancestry, general } = fit(chosen.general ?? []);
  if (chosen.general?.includes(PARAGON) && !general.kept.includes(PARAGON)) {
    const why = general.errors.filter(text => text.includes(PARAGON));
    ({ ancestry, general } = fit(chosen.general.filter(n => n !== PARAGON)));
    errors.push(...why);
  }
  errors.push(...ancestry.errors, ...general.errors);
  if (chosen.ancestry) build.ancestry = ancestry.kept;
  if (chosen.general) build.general = general.kept;
  const has = (name: string) => general.kept.includes(name) || ancestry.kept.includes(name);

  // Skills
  const picks = skillPicks(className, { subclass, ancestry: ancestry.kept, heritage, feats: chosen.feats }, modifiers.int);
  const expert = heritage === 'Skilled Human' && level >= 5 && chosen.skilled ? chosen.skilled : null;
  // Only feats of a Kineticist and a Commander train skills, and none of those need one.
  const plan = suggestSkills(className, subclass, level, picks, chosen.trained, expert, chosen.feats);
  const skills = rankSkills(className, subclass, level, picks, {
    trained: chosen.trained ?? plan.trained, increases: chosen.increases ?? plan.increases, potency: chosen.potency ?? plan.potency,
  }, expert, chosen.feats);
  if (chosen.skilled && heritage === 'Skilled Human') build.skilled = chosen.skilled;
  errors.push(...skills.errors);
  for (const key of ['trained', 'increases', 'potency'] as const) if (chosen[key]) build[key] = skills.kept[key];
  const { ranks } = skills, steps = potencySlots(level), skillItem: Ranks = {};
  skills.kept.potency.forEach((s, i) => { skillItem[s] = steps[i]; });

  // Class feats and spells
  const ambition = has('Natural Ambition') ? 1 : 0;
  for (const name of chosen.feats) {
    const verdict = validateSelection(className, level, [...build.feats, name], subclass, ranks, ambition, choices);
    if (verdict.valid) build.feats.push(name); else errors.push(...verdict.errors);
  }
  if (className === 'Wizard') {
    const taught = schoolChoices(className, level, subclass, chosen), blends = blendsOf(className, level, subclass, { choices, blend: chosen.blend }), { staff, errors: wrong } = staffOf(className, level, { ...chosen, choices });
    errors.push(...taught.errors, ...blends.errors, ...wrong);
    if (chosen.school) build.school = taught.kept;
    if (chosen.blend && choices.thesis === BLENDING) build.blend = blends.kept;
    if (chosen.staff && staff) build.staff = { ...(chosen.staff.spell === staff.spell && { spell: staff.spell }), ...(chosen.staff.cantrip === staff.cantrip && { cantrip: staff.cantrip }), ...(chosen.staff.charge && { charge: staff.charge }) };
  }
  errors.push(...validateSpells(className, level, subclass, build.feats, chosen.spells, chosen.cantrips, adaptedCantrips({ extras: ancestry.kept }), build));
  if (chosen.spells) build.spells = chosen.spells;
  if (chosen.cantrips) build.cantrips = chosen.cantrips;
  if (chosen.signatures || chosen.studied) {
    const { kept, errors: wrong } = fitRepertoire(className, level, subclass, { ...build, signatures: chosen.signatures, studied: chosen.studied });
    errors.push(...wrong);
    Object.assign(build, kept);
  }

  if (className === 'Commander' && chosen.tactics) {
    const { kept, errors: wrong } = fitTactics(level, build.feats, chosen.tactics);
    errors.push(...wrong);
    build.tactics = kept;
  }
  if (chosen.ready) {
    const { kept, errors: wrong } = fitReady(className, build.feats, chosen.ready);
    errors.push(...wrong);
    if (Object.keys(kept).length > 0) build.ready = kept;
  }

  // Gear
  const opening = [...general.kept, ...build.feats], trained = weaponChoices(className, level, subclass, opening);
  const loadout = loadoutFor(className, level, subclass, { weapon: chosen.weapon, other: chosen.other, general: opening });
  if (chosen.weapon) { if (loadout.weapon.name === chosen.weapon) build.weapon = chosen.weapon; else errors.push(`${className} cannot use a ${chosen.weapon}.`); }
  if (chosen.other) {
    if (otherHandChoices(className, subclass, loadout.weapon.name, trained).includes(chosen.other)) build.other = chosen.other;
    else errors.push(`A ${loadout.weapon.name} does not go with ${chosen.other}.`);
  }
  const limit = armorLimit(classShape(className, subclass).armorType, general.kept), suits = armorChoices(limit, level);
  const armor = suits.find(a => a.name === chosen.armor) ?? bestArmor(limit, level, modifiers.str, modifiers.dex);
  if (chosen.armor) { if (armor.name === chosen.armor) build.armor = chosen.armor; else errors.push(`${className} cannot wear ${chosen.armor}.`); }
  const runes = (names: string[] | undefined, legal: { name: string }[], slots: number, item: string) => {
    const kept: string[] = [];
    for (const name of names ?? []) {
      if (kept.includes(name)) errors.push(`${name} is already on the ${item}.`);
      else if (!legal.some(r => r.name === name)) errors.push(`${name} does not fit the ${item} at level ${level}.`);
      else if (kept.length >= slots) errors.push(`The ${item} has room for ${slots} property runes.`);
      else kept.push(name);
    }
    return kept;
  };
  if (chosen.weaponRunes) build.weaponRunes = runes(chosen.weaponRunes, weaponRunesFor(level, loadout), weaponRuneSlots(level), 'weapon');
  if (chosen.armorRunes) build.armorRunes = runes(chosen.armorRunes, armorRunesFor(level, armor), armorRuneSlots(level), 'armor');

  const suit = worn(armor, modifiers.str, modifiers.dex);
  const chassis = chassisFor(className, level, subclass, { attributes: modifiers, armor: suit, key: keyOf(className, subclass, build.start), master: className === 'Monk' && choices.path ? [CANNY[choices.path] as 'fort' | 'reflex' | 'will'] : [], expert: general.kept.flatMap(n => CANNY[n.match(/^Canny Acumen \((.+)\)$/)?.[1] ?? ''] ?? []) });
  const { weapon, offhand } = loadout, special = specialization(chassis);
  // A Fighter masters one weapon group at level 5, that of the main weapon.
  const skilled = martiallyTrained(className, level, subclass, opening) || offhand?.group !== 'shield', bash = skilled ? chassis.weaponBase : potencyAt(level);
  const awkward = className === 'Fighter' && level >= 5 && offhand && offhand.group !== weapon.group ? 1 : 0;
  const sheet: Sheet = {
    ...chassis, ...(className === 'Wizard' && { spellSlots: allSlots(className, level, subclass, build) }), loadout, armor, checkPenalty: suit.check, ranks, skillItem,
    extras: [...general.kept, ...ancestry.kept, ...(has('Clever Improviser') && !has('Untrained Improvisation') ? ['Untrained Improvisation'] : []), ...skillFeats(level, versed(className, subclass, build.feats, ranks), modifiers)],
    maxHp: chassis.maxHp + (has('Toughness') ? level : 0), speed: chassis.speed + (has('Fleet') ? 5 : 0),
    swing: swingOf(weapon, modifiers), attack: chassis.weaponBase + swingOf(weapon, modifiers), damage: special + attributeDamage(weapon, modifiers, subclass),
    offhandAttack: offhand ? bash + swingOf(offhand, modifiers) - awkward * 2 : 0, offhandDamage: offhand ? (skilled ? Math.max(0, special - awkward) : 0) + attributeDamage(offhand, modifiers, subclass) : 0,
  };
  return { sheet, build, errors: [...new Set(errors)], skills: skills.kept };
}

/** Versatile Performance: for the prerequisites of skill feats, Performance counts as three other skills. */
function versed(className: string, subclass: string, feats: readonly string[], ranks: Ranks): Ranks {
  if (className !== 'Bard' || !grantedFeats(className, {}, subclass, 1, feats).includes('Versatile Performance')) return ranks;
  return { ...ranks, ...Object.fromEntries((['Deception', 'Diplomacy', 'Intimidation'] as const).map(s => [s, Math.max(ranks[s] ?? 0, ranks.Performance ?? 0)])) };
}

// --- Suggestions --------------------------------------------------------------------------------

const GENERAL_PLAN = ['Toughness', 'Fleet', 'Incredible Initiative', 'Diehard', 'Robust Health', 'Numb to Death', 'Untrained Improvisation'];
const GENERAL_FIRST: Record<string, string[]> = {
  Wizard: ['Armor Proficiency', 'Toughness'], Cleric: ['Armor Proficiency', 'Toughness'], Rogue: ['Fleet', 'Incredible Initiative'], Magus: ['Fleet'],
};
const WEAPON_RUNE_PLAN = ['Frost', 'Shock', 'Flaming', 'Wounding', 'Fearsome', 'Returning'];
const ARMOR_RUNE_PLAN = ['Energy-Resistant (fire)', 'Unnerving', 'Moonweave'];

/** Fill in everything the player has not chosen with a sensible pick. */
export function suggestBuild(className: string, level: number, chosen: Build): Build {
  const subclass = chosen.subclass ?? defaultSubclass(className), heritage = chosen.heritage ?? HERITAGES[0].name;
  const ancestry = chosen.ancestry ?? ancestrySlots(level, chosen.general ?? []).map(() => 'General Training');
  const slots = generalSlots(level, heritage, ancestry, educations(chosen.feats));
  const lightly = className === 'Cleric' && !subclass.startsWith('Cloistered') ? [] : GENERAL_FIRST[className] ?? [];
  const general = chosen.general ?? [];
  if (!chosen.general) for (const name of [...lightly, ...GENERAL_PLAN]) {
    const feat = GENERAL_FEATS.find(f => f.name === name)!;
    if (general.length < slots.length && !general.includes(name) && feat.level <= level && fitOrigins(GENERAL_FEATS, [...general, name], slots, { str: 9, dex: 9, con: 9, int: 9, wis: 9, cha: 9 }, {}, true).errors.length === 0) general.push(name);
  }
  const { sheet: { loadout, armor, ranks }, build } = resolve(className, level, { ...chosen, subclass, heritage, ancestry, general });
  const fill = (chosen: string[] = [], plan: string[], legal: { name: string }[], count: number) => [...new Set([...chosen, ...plan])].filter(n => legal.some(r => r.name === n)).slice(0, count);
  build.weaponRunes = fill(build.weaponRunes, WEAPON_RUNE_PLAN, weaponRunesFor(level, loadout), weaponRuneSlots(level));
  build.armorRunes = fill(build.armorRunes, ARMOR_RUNE_PLAN, armorRunesFor(level, armor), armorRuneSlots(level));
  if (build.increases) build.increases = fillIncreases(className, subclass, level, ranks, build.increases, build.feats);
  if (build.potency) build.potency = [...new Set([...build.potency, ...SKILLS.filter(s => ranks[s]).sort((a, b) => ranks[b]! - ranks[a]!)])].slice(0, potencySlots(level).length);
  return build;
}

/** The spells and cantrips that still fit a level and subclass. Empty slots are filled with suggestions later. */
function fitSpells(className: string, level: number, subclass: string, { spells = {}, cantrips, signatures, studied }: Partial<Build>, plan: Build, adapted: number): Pick<Build, 'spells' | 'cantrips' | 'signatures' | 'studied'> {
  if (!isCaster(className)) return {};
  const once = isSpontaneous(className), taught = museSpell(className, subclass);
  const kept = Object.entries(slotsFor(className, level, subclass, plan)).map(([rank, slots]): [string, string[]] => {
    const legal = new Set(spellsFor(className, Number(rank)).map(s => s.name));
    return [rank, (spells[rank] ?? []).filter((s, i, all) => legal.has(s) && !(once && (all.indexOf(s) < i || (rank === '1' && s === taught)))).slice(0, slots)];
  }).filter(([, list]) => list.length > 0);
  const known: string[] = [];
  for (const name of cantrips ?? []) if (validateSpells(className, level, subclass, [], {}, [...known, name], adapted, plan).length === 0) known.push(name);
  const list = kept.length > 0 ? { spells: Object.fromEntries(kept) } : {};
  return { ...list, ...(cantrips && { cantrips: known }), ...fitRepertoire(className, level, subclass, { ...list, feats: plan.feats, signatures, studied }).kept };
}

/** Cantrips a hero can take from another tradition. */
export const adaptedCantrips = ({ extras }: Pick<Sheet, 'extras'>): number => ['Adapted Cantrip', 'Adaptive Adept'].filter(n => extras.includes(n)).length;

/** A legal hero for a level from whatever the player chose at any level. `feats` is null to use the suggested class feats. */
export function completeBuild(className: string, level: number, chosen: Partial<Build>, feats: string[] | null): Build {
  const subclass = SUBCLASSES[className]?.some(s => s.name === chosen.subclass) ? chosen.subclass! : defaultSubclass(className);
  const { spells: _spells, cantrips: _cantrips, signatures: _signatures, studied: _studied, ...rest } = chosen;
  const build = suggestBuild(className, level, { ...rest, subclass, feats: feats ?? suggestedFeats(className, level, subclass, chosen.choices) });
  return { ...build, ...fitSpells(className, level, subclass, chosen, build, adaptedCantrips(resolve(className, level, build).sheet)) };
}

/** Slots a build has left open: class, ancestry and general feats, and trained skills. */
export function openChoices(className: string, level: number, build: Build): { feats: number; ancestry: number; general: number; trained: number } {
  const { sheet } = resolve(className, level, build), { ancestry = [], general = [], heritage = '' } = build;
  return {
    feats: roomFor(className, level, build.subclass!, build.choices ?? {}, ancestry.includes('Natural Ambition') ? 1 : 0) - build.feats.length,
    ancestry: ancestrySlots(level, general).length - ancestry.length,
    general: generalSlots(level, heritage, ancestry, educations(build.feats)).length - general.length,
    trained: build.trained ? skillPicks(className, build, sheet.int) - build.trained.length : 0,
  };
}

/** How many skills a build picks to be trained in. */
export const skillPicks = (className: string, { subclass = defaultSubclass(className), ancestry, heritage, feats }: Build, int: number): number =>
  trainedPicks(className, subclass, int, (ancestry?.includes('Natural Skill') ? 2 : 0) + 2 * educations(feats) + (heritage === 'Skilled Human' ? 1 : 0));

/** A skill modifier outside battle. */
export function skillBonus(sheet: Sheet, skill: Skill): number {
  const attribute = SKILL_ATTRIBUTE[skill], rank = sheet.ranks[skill] ?? 0, { level } = sheet;
  const proficiency = rank > 0 ? rank * 2 + level : sheet.extras.includes('Untrained Improvisation') ? Math.max(0, level - (level >= 7 ? 0 : level >= 5 ? 1 : 2)) : 0;
  return sheet[attribute] + proficiency + (sheet.skillItem[skill] ?? 0) - (attribute === 'str' || attribute === 'dex' ? sheet.checkPenalty : 0);
}
