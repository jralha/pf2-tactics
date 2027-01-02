import { APPARITION_KEYS, APPARITIONS } from '../../src/rules/apparitions';
import { BIOMES, createBattlefield } from '../../src/rules/battlefields';
import { DIFFICULTIES, rosterFor } from '../../src/rules/bestiary';
import { resolve, startProblem } from '../../src/rules/character';
import { type Build, type Builds, Encounter } from '../../src/rules/encounter';
import { featsFor, validateSelection } from '../../src/rules/feats';
import { ARMOR_RUNES, ARMORS, otherHandChoices, WEAPON_RUNES, weaponChoices } from '../../src/rules/gear';
import { GENERAL_FEATS, HERITAGES, HUMAN_FEATS } from '../../src/rules/origins';
import { type Attribute, ATTRIBUTES, SKILLS } from '../../src/rules/skills';
import { readyChoices } from '../../src/rules/readied';
import { isSpontaneous, knownSpells, museSpell, POLYMATH, SIGNATURES_AT, studies } from '../../src/rules/repertoire';
import { curriculumFor, schoolRanks } from '../../src/rules/schools';
import { choicesFor, defaultSubclass, SUBCLASSES } from '../../src/rules/subclasses';
import { openBlends, staffCharges } from '../../src/rules/theses';
import { TACTICS } from '../../src/rules/tactics';
import { cantripChoices, cantripsFor, isCaster, slotsFor, spellsFor } from '../../src/rules/spells';
import { CLASS_NAMES, PARTY_SIZE } from '../../src/rules/types';

/** A small generator for choices, separate from the battle's own dice. */
export function chooser(seed: number): (count: number) => number {
  let state = seed >>> 0 || 1;
  return count => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % count;
  };
}

/** Five different classes. */
export function randomParty(pick: (count: number) => number): string[] {
  const left: string[] = [...CLASS_NAMES];
  return Array.from({ length: PARTY_SIZE }, () => left.splice(pick(left.length), 1)[0]);
}

/** A Wizard's curriculum spells, and what the thesis does with slots. */
function randomLessons(name: string, level: number, subclass: string, choices: Record<string, string>, pick: (count: number) => number): Partial<Build> {
  if (name !== 'Wizard') return {};
  const one = <T>(list: readonly T[]): T => list[pick(list.length)], top = Math.trunc((level + 1) / 2);
  const school = Object.fromEntries(schoolRanks(name, subclass, level).map(rank => [rank, one(curriculumFor(subclass, rank)).name]));
  const plan: Partial<Build> = { school, choices, blend: [] };
  if (choices.thesis === 'Spell Blending') for (let open = openBlends(name, level, subclass, plan); open.length > 0 && pick(3) > 0; open = openBlends(name, level, subclass, plan)) plan.blend!.push(one(open));
  else delete plan.blend;
  if (choices.thesis === 'Staff Nexus') plan.staff = { spell: one(spellsFor(name, 1)).name, cantrip: one(cantripsFor(name)).name, charge: Array.from({ length: pick(3) }, () => pick(top) + 1).slice(0, staffCharges(level)) };
  return plan;
}

/** Random spells for every slot, and random cantrips. */
function randomSpells(name: string, level: number, subclass: string, build: Build, pick: (count: number) => number): Partial<Build> {
  if (!isCaster(name)) return {};
  const spells = Object.fromEntries(Object.entries(slotsFor(name, level, subclass, build)).map(([rank, count]) => {
    const pool = spellsFor(name, Number(rank)).map(s => s.name).filter(s => s !== museSpell(name, subclass));
    // A spontaneous caster knows each spell once.
    return [rank, Array.from({ length: count }, () => (isSpontaneous(name) ? pool.splice(pick(pool.length), 1)[0] : pool[pick(pool.length)]))];
  }));
  const known = isSpontaneous(name) ? knownSpells(name, level, subclass, { ...build, spells }) : {}, study = studies(name, level);
  const repertoire: Partial<Build> = !isSpontaneous(name) ? {} : {
    ...(level >= SIGNATURES_AT && pick(3) > 0 ? { signatures: Object.fromEntries(Object.entries(known).map(([rank, names]) => [rank, names[pick(names.length)]])) } : {}),
    ...(build.feats.includes(POLYMATH) ? { studied: study[pick(study.length)] } : {}),
  };
  const pool = cantripsFor(name).map(s => s.name);
  return { spells, ...repertoire, cantrips: Array.from({ length: Math.min(pool.length, cantripChoices(name, build)) }, () => pool.splice(pick(pool.length), 1)[0]) };
}

/** Random legal attributes, gear, skills, general and ancestry feats. About a third of each is left to the defaults. */
function randomTraining(name: string, level: number, subclass: string, pick: (count: number) => number): Partial<Build> {
  const one = <T>(list: readonly T[]): T => list[pick(list.length)];
  const some = <T>(list: readonly T[], count: number): T[] => { const left = [...list]; return Array.from({ length: Math.min(count, left.length) }, () => left.splice(pick(left.length), 1)[0]); };
  const maybe = <K extends keyof Build>(key: K, make: () => Build[K]): Partial<Build> => (pick(3) === 0 ? {} : { [key]: make() });
  const start = (): Record<Attribute, number> => {
    for (;;) {
      const boosts = Object.fromEntries(ATTRIBUTES.map(a => [a, 0])) as Record<Attribute, number>;
      for (let i = 0; i < 9; i++) boosts[one(ATTRIBUTES)]++;
      if (!startProblem(name, subclass, boosts)) return boosts;
    }
  };
  const raw: Partial<Build> = {
    ...maybe('start', start), ...maybe('five', () => some(ATTRIBUTES, 4)), ...maybe('ten', () => some(ATTRIBUTES, 4)), heritage: one(HERITAGES).name, skilled: one(SKILLS),
    ...maybe('ancestry', () => [...some(HUMAN_FEATS, 6).map(f => f.name)]), ...maybe('general', () => some(GENERAL_FEATS, 9).map(f => f.name)),
    ...maybe('trained', () => some(SKILLS, 14)), ...maybe('increases', () => Array.from({ length: 20 }, () => one(SKILLS))), ...maybe('potency', () => some(SKILLS, 2)),
    ...maybe('armor', () => one(ARMORS).name), ...maybe('weaponRunes', () => some(WEAPON_RUNES, 12).map(r => r.name)), ...maybe('armorRunes', () => some(ARMOR_RUNES, 8).map(r => r.name)),
  };
  const weapons = weaponChoices(name, level, subclass, resolve(name, level, { ...raw, subclass, feats: [] }).build.general ?? []);
  raw.weapon = one(weapons);
  raw.other = one(otherHandChoices(name, subclass, raw.weapon, weapons));
  return raw;
}

/** Random legal choices for every class. */
export function randomBuilds(level: number, pick: (count: number) => number): Builds {
  return Object.fromEntries(CLASS_NAMES.map(name => {
    const subclasses = SUBCLASSES[name];
    const subclass = subclasses ? subclasses[pick(subclasses.length)].name : defaultSubclass(name);
    const training = randomTraining(name, level, subclass, pick), feats: string[] = [];
    const choices = Object.fromEntries(choicesFor(name, subclass, level).map(c => [c.key, c.options[pick(c.options.length)].name]));
    // An apparition can only be attuned once.
    for (const [i, key] of APPARITION_KEYS.entries()) if (choices[key]) {
      const free = APPARITIONS.filter(a => !APPARITION_KEYS.slice(0, i).some(k => choices[k] === a.name));
      choices[key] = free[pick(free.length)].name;
    }
    const { ranks } = resolve(name, level, { ...training, subclass, choices, feats }).sheet;
    // Sample high-level feats first so they are not crowded out.
    const pool = featsFor(name, level).map(f => ({ f, key: pick(1000) + f.level * 60 })).sort((a, b) => b.key - a.key).map(x => x.f.name);
    for (let pass = 0; pass < 2; pass++)
      for (const feat of pool) if (!feats.includes(feat) && validateSelection(name, level, [...feats, feat], subclass, ranks, 0, choices).valid) feats.push(feat);
    // Some class feats open more weapons.
    const opened = weaponChoices(name, level, subclass, feats).filter(w => !weaponChoices(name, level, subclass).includes(w));
    if (opened.length > 0 && pick(3) > 0) { training.weapon = opened[pick(opened.length)]; delete training.other; }
    // A Kineticist can start a battle without some of what they know.
    if (name === 'Kineticist' && pick(2) > 0) {
      const { armors, buffs } = readyChoices(name, feats);
      training.ready = { aura: pick(3) > 0, armor: ['', ...armors][pick(armors.length + 1)], down: buffs.filter(() => pick(2) === 0) };
    }
    // A shuffled folio, of which only what fits is kept.
    if (name === 'Commander' && pick(4) > 0) training.tactics = TACTICS.map(t => ({ n: t.name, key: pick(1000) })).sort((a, b) => a.key - b.key).map(t => t.n);
    // Keep only what is legal.
    const { build } = resolve(name, level, { ...training, subclass, choices, feats, ...randomLessons(name, level, subclass, choices, pick) });
    return [name, resolve(name, level, { ...build, ...randomSpells(name, level, subclass, build, pick) }).build];
  }));
}

/** One of the level's battles, with a random party on a random map. */
export function battle(level: number, seed: number): { e: Encounter; pick: (count: number) => number } {
  const pick = chooser(seed);
  const builds = randomBuilds(level, pick), party = randomParty(pick);
  const difficulty = DIFFICULTIES[pick(3)], variant = pick(3);
  const field = createBattlefield(BIOMES[pick(BIOMES.length)].name, BigInt(seed), rosterFor(level, difficulty, variant).enemies);
  const e = new Encounter(level, BigInt(seed), builds, party, difficulty, variant, field);
  for (let i = pick(6); i > 0; i--) e.place(e.order[pick(e.order.length)].id, field.zone[pick(field.zone.length)]);
  e.begin();
  return { e, pick };
}

/** Let a random player take legal actions until the battle ends or the limit is reached. Returns every action used. */
export function playRandom(battle: Encounter, pick: (count: number) => number, limit = 400): Set<string> {
  const used = new Set<string>();
  for (let step = 0; step < limit && !battle.result; step++) {
    if (battle.active.hostile) { battle.enemyStep(); continue; }
    const options = battle.options().filter(o => o.targets.length > 0);
    // Prefer anything over walking, so rare actions come up.
    const special = options.filter(o => !/^(Stride|Step|Take Cover|Leave Cover|Demoralize)$/.test(o.name));
    const pool = special.length > 0 && pick(4) > 0 ? special : options;
    if (pool.length === 0 || pick(12) === 0) { battle.endTurn(); continue; }
    const option = pool[pick(pool.length)], at = option.targets[pick(option.targets.length)];
    used.add(option.name);
    const limitAt = battle.targetLimit(option.name);
    let accepted: boolean;
    if (limitAt > 1) {
      const aims = Array.from({ length: limitAt }, () => option.targets[pick(option.targets.length)]);
      const targets = option.name.includes('Force Barrage') ? aims : [...new Set(aims)];
      accepted = battle.castAt(option.name, ...targets);
    } else accepted = battle.act(option.name, at);
    if (!accepted) throw new Error(`${battle.active.name} was offered ${option.name} at ${at.x},${at.y}, but it was refused.`);
  }
  return used;
}

/** Problems with a battle's state that no legal play should cause. */
export function faults(battle: Encounter): string[] {
  const found: string[] = [];
  const squares = new Map<object, string>();
  for (const u of battle.order) {
    if (!Number.isInteger(u.hp) || u.hp < 0 || u.hp > u.maxHp) found.push(`${u.name} has ${u.hp} of ${u.maxHp} HP`);
    if (u.slots.some(n => n < 0) || u.font < 0) found.push(`${u.name} has negative slots`);
    if (battle.board.walls.has(u.at) || u.at.x < 0 || u.at.y < 0 || u.at.x >= battle.board.width || u.at.y >= battle.board.depth) found.push(`${u.name} stands in a wall or off the board`);
    if (u.hp <= 0) continue;
    if (squares.has(u.at)) found.push(`${u.name} shares a square with ${squares.get(u.at)}`);
    squares.set(u.at, u.name);
  }
  for (const pool of [battle.cleric, battle.magus, battle.wizard, battle.druid, battle.champion, battle.monk, battle.ranger, battle.animist, battle.bard]) if (pool.focus < 0) found.push('negative Focus Points');
  if (battle.animist.slots.some(n => n < 0)) found.push('negative apparition slots');
  if (battle.actions < 0) found.push(`${battle.actions} actions`);
  if (battle.index < 0 || battle.index >= battle.order.length) found.push('no active combatant');
  if (battle.history.some(line => /undefined|NaN|null/.test(line))) found.push(`bad log line: ${battle.history.find(line => /undefined|NaN|null/.test(line))}`);
  return found;
}
