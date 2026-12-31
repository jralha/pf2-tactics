import { CLASS_TEXT } from '../data/actions';
import { adaptedCantrips, armorTraining, attributeOrder, attributesOf, completeBuild, openChoices, resolve, type Resolved, skillBonus, skillPicks, startProblem } from '../rules/character';
import { attributesAt, automaticBonuses } from '../rules/chassis';
import { signed } from '../rules/checks';
import type { Build, Builds } from '../rules/encounter';
import { featsFor, featSlots, MAX_FEAT_LEVEL, validateSelection } from '../rules/feats';
import {
  type Armor, armorChoices, armorLimit, armorRunesFor, BOSS, BOTH_HANDS, describeWeapon, FREE_HAND, otherHandChoices, STEEL_SHIELD, type Weapon, weaponChoices, weaponRunesFor, WEAPONS, worn,
} from '../rules/gear';
import { ancestrySlots, GENERAL_FEATS, generalSlots, HERITAGES, HUMAN_FEATS, type OriginFeat, placeOrigins, SKILL_FEATS } from '../rules/origins';
import { type Attribute, ATTRIBUTES, fixedSkills, increaseLevels, increaseProblem, potencySlots, RANK_NAMES, type Ranks, type Skill, SKILL_TEXT, SKILLS, TRAINED } from '../rules/skills';
import { adaptable, builtInCantrips, cantripChoices, cantripList, cantripsFor, isCaster, slotList, slotsFor, spellNamed, type SpellSpec, spellsFor } from '../rules/spells';
import { SUBCLASSES } from '../rules/subclasses';
import { CLASS_NAMES, type ClassName, type FeatActionCost } from '../rules/types';
import { spellText } from './describe';
import { h, pips } from './dom';
import { closeDialog, dialogScroll, heading, openDialog, stat } from './sheets';

/** Feats that are legal choices but have nothing to act on in a single battle. */
const NO_EFFECT: Record<string, string> = {
  'Magnetic Field': 'Little effect here: only orc veterans, frost giants and fire giants wear metal armor.',
  'Rain of Rust': 'Little effect here: only orc veterans, frost giants and fire giants wear metal armor.',
  'Expand the Portal (Metal Skill)': 'Little effect here: Crafting has no use in a fight.',
  'Expand the Portal (Wood Skill)': 'Little effect here: Survival has no use in a fight.',
  'Magic Hands': 'No effect here: Treat Wounds takes ten minutes.',
  'Spellbook Prodigy': 'No effect here: it speeds up learning spells between battles.',
  'Convincing Illusion': 'No effect here: the Wizard prepares no illusions.',
  'Explosive Arrival': 'No effect here: the Wizard prepares no summoning spells.',
  'Conceal Spell': 'Little effect here: enemies do not react to visible casting.',
  'Nonlethal Spell': 'Little effect here: foes are defeated either way.',
  'Overwhelming Energy': 'No effect here: no enemy has energy resistance.',
  'Irresistible Magic': 'No effect here: no enemy has a bonus against magic.',
  Counterspell: 'No effect here: no enemy casts spells.',
  'Divine Castigation': 'No effect here: no enemy is undead, holy or unholy.',
  'Castigating Weapon': 'No effect here: no enemy is undead, holy or unholy.',
  'Sanctify Armament': 'No effect here: no enemy is undead, holy or unholy.',
  'Blind-Fight': 'Little effect here: it only helps you see through your own party’s mist.',
  'Shield your Eyes': 'Only a medusa uses visual effects.',
  'Person of Interest': 'Little effect here: it only names a lead, because Devise a Stratagem is always free.',
};

const COSTS: Record<FeatActionCost, string | number> = { Passive: 'Passive', Free: 0, Reaction: 'Reaction', OneAction: 1, TwoActions: 2, ThreeActions: 3 };
const costMark = (cost: FeatActionCost) => (typeof COSTS[cost] === 'number' ? pips(COSTS[cost] as number) : h('span', { className: 'cost' }, COSTS[cost]));

/** A legal hero for every class: hand-picked where the player chose, suggested otherwise. */
export const partyBuilds = (level: number, builds: Builds, custom: readonly string[]): Builds =>
  Object.fromEntries(CLASS_NAMES.map(name => [name, completeBuild(name, level, builds[name] ?? {}, custom.includes(name) ? builds[name]?.feats ?? [] : null)]));

const openIn = (name: string, level: number, build: Build): number => Object.values(openChoices(name, level, build)).reduce((sum, n) => sum + n, 0);
/** Feats and skills the party has not chosen yet. */
export const openSlots = (level: number, builds: Builds, party: readonly string[]): number => party.reduce((sum, name) => sum + openIn(name, level, builds[name]), 0);

const TABS = { attributes: 'Attributes', gear: 'Gear', skills: 'Skills', origins: 'Other feats', feats: 'Class feats', spells: 'Spells', progress: 'Features' } as const;
type Tab = keyof typeof TABS;
/** The choices each tab's reset button clears. */
const RESETS: Partial<Record<Tab, (keyof Build)[]>> = {
  attributes: ['start', 'five', 'ten'], gear: ['weapon', 'other', 'armor', 'weaponRunes', 'armorRunes'], skills: ['trained', 'increases', 'potency'], origins: ['heritage', 'skilled', 'ancestry', 'general'], spells: ['spells', 'cantrips'],
};
const LABELS: Record<string, string> = { Magus: 'Hybrid study', Cleric: 'Doctrine and font', Fighter: 'Fighting style', Rogue: 'Racket', Druid: 'Order', Kineticist: 'Kinetic gate' };
const ATTRIBUTE_TEXT: Record<Attribute, [string, string]> = {
  str: ['Strength', 'Melee attacks and damage, Athletics, and wearing heavier armor without penalties.'], dex: ['Dexterity', 'AC, Reflex saves, ranged and finesse attacks, Acrobatics, Stealth and Thievery.'],
  con: ['Constitution', 'Hit Points and Fortitude saves.'], int: ['Intelligence', 'More trained skills, Arcana, Occultism and Society.'],
  wis: ['Wisdom', 'Will saves, Perception, Medicine, Nature and Religion.'], cha: ['Charisma', 'Deception, Diplomacy, Intimidation and Performance.'],
};

interface PartyOptions { level: number; builds: Builds; custom: string[]; party: string[]; hero: ClassName; onApply: (builds: Builds, custom: string[], party: string[]) => void; portrait: (name: string) => HTMLElement; /** Set while preparing a battle, to return there instead of restarting one. */ onBack?: () => void }

/** A drop-down list. Groups become headings inside it. */
function picker(label: string, value: string, groups: [title: string, options: [value: string, text: string][]][], onPick: (value: string) => void): HTMLElement {
  const option = ([key, text]: [string, string]) => h('option', { value: key, selected: key === value }, text);
  return h('select', { ariaLabel: label, onChange: (event: Event) => onPick((event.target as HTMLSelectElement).value) },
    groups.filter(([, options]) => options.length > 0).flatMap(([title, options]) => (title ? [h('optgroup', { label: title }, options.map(option))] : options.map(option))));
}
const plain = (names: readonly string[]): [string, [string, string][]][] => [['', names.map(n => [n, n])]];

/** Everything a player can choose for each hero. */
export function openParty({ level, builds, custom, party, hero, onApply, portrait, onBack }: PartyOptions): void {
  // The player's own choices. Everything else is suggested, and follows from them.
  const draft: Record<string, Partial<Build>> = structuredClone(builds), picked = new Set(custom), members = [...party];
  let current: string = hero, preview = level, tab: Tab = 'gear', changed = false;
  let build: Build, now: Resolved;

  const own = () => (draft[current] ??= {});
  const complete = (at: number) => completeBuild(current, at, draft[current] ?? {}, picked.has(current) ? draft[current]?.feats ?? [] : null);
  /** Record a choice and redraw. */
  const choose = (change: Partial<Build>) => { Object.assign(own(), change); changed = true; draw(); };

  const draw = () => {
    const scroll = dialogScroll('.feat-list');
    build = complete(level);
    now = resolve(current, level, build);
    const c = preview === level ? now.sheet : resolve(current, preview, complete(preview)).sheet;
    const slots = Object.values(c.spellSlots), open = openChoices(current, level, build);
    if (tab === 'spells' && !isCaster(current)) tab = 'feats';
    const waiting: Partial<Record<Tab, number>> = { feats: open.feats, origins: open.ancestry + open.general, skills: open.trained };
    const { weapon, offhand } = c.loadout, dice = automaticBonuses(preview).dice;
    const strike = (w: Weapon, attack: number, flat: number) => h('p', {}, h('b', {}, w.name), ` ${signed(attack)}, ${dice}d${w.sides}${flat ? signed(flat) : ''}`);
    const reset = RESETS[tab];
    openDialog(`sheet party${onBack ? ' first' : ''}`,
      heading('Party', h('div', { className: 'tabs', role: 'tablist' }, CLASS_NAMES.map(name =>
        h('button', { className: `${name === current ? 'on' : ''}${members.includes(name) ? '' : ' away'}`, title: members.includes(name) ? '' : 'Not in the party', role: 'tab', ariaSelected: String(name === current), onClick: () => { current = name; draw(); } }, name)))),
      h('div', { className: 'sheet-body' },
        h('section', { className: 'summary' },
          h('div', { className: 'identity' }, portrait(current), h('div', {}, h('h3', {}, current), h('p', {}, CLASS_TEXT[current as ClassName]))),
          membership(),
          SUBCLASSES[current] && subclassPicker(),
          h('div', { className: 'stepper' },
            h('button', { ariaLabel: 'Lower level', disabled: preview === 1, onClick: () => { preview--; draw(); } }, '−'),
            h('strong', {}, `Level ${preview}`),
            h('button', { ariaLabel: 'Higher level', disabled: preview === 20, onClick: () => { preview++; draw(); } }, '+')),
          h('dl', { className: 'stats' }, stat('HP', c.maxHp), stat('AC', c.ac), stat('Speed', c.speed), stat('Class DC', c.classDc),
            stat('Fortitude', signed(c.fort)), stat('Reflex', signed(c.reflex)), stat('Will', signed(c.will)), stat('Perception', signed(c.perception))),
          h('dl', { className: 'stats abilities' }, ATTRIBUTES.map(a => stat(a[0].toUpperCase() + a.slice(1), signed(c[a])))),
          h('div', { className: 'strikes' }, strike(weapon, c.attack, c.damage), offhand && strike(offhand, c.offhandAttack, c.offhandDamage), h('p', {}, `Wears ${c.armor.name.toLowerCase()}.`)),
          c.spellDc > 0 && slots.length > 0 && h('p', { className: 'slots' }, `Spell DC ${c.spellDc}, spell attack ${signed(c.spellAttack)}. Slots by rank: ${slots.join(', ')}.`)),
        h('section', { className: 'choices' },
          h('div', { className: 'tabs small' }, (Object.keys(TABS) as Tab[]).filter(t => t !== 'spells' || isCaster(current)).map(t =>
            h('button', { className: tab === t ? 'on' : '', onClick: () => { tab = t; draw(); } }, TABS[t], (waiting[t] ?? 0) > 0 && h('small', { title: `${waiting[t]} left to choose` }, ` +${waiting[t]}`)))),
          h('div', { className: `feat-list ${tab}` }, PAGES[tab](),
            reset && h('button', { className: 'reset', disabled: !reset.some(key => draft[current]?.[key]), onClick: () => { for (const key of reset) delete own()[key]; changed = true; draw(); } }, 'Use the suggestions'),
            tab === 'feats' && h('button', { className: 'reset', disabled: !picked.has(current), onClick: () => { picked.delete(current); changed = true; draw(); } }, 'Use the suggestions')))),
      h('footer', { className: 'sheet-foot' },
        onBack && h('button', { onClick: onBack }, 'Back'),
        h('button', { onClick: () => { picked.clear(); for (const name of Object.keys(draft)) draft[name] = { subclass: draft[name].subclass }; changed = true; draw(); } }, 'Use suggestions for everyone'),
        h('span', { className: 'spacer' }),
        h('button', { className: 'primary', disabled: !changed, onClick: () => { if (!onBack) closeDialog(); onApply(draft as Builds, [...picked], members); } }, onBack ? 'Save' : 'Save and restart battle')));
    if (onBack) document.querySelector('#dialog .close')!.remove();
    scroll();
  };

  /** Whether this class is in the party, and who it would replace. */
  const membership = () => {
    if (members.includes(current)) return h('p', { className: 'member' }, 'In the party.');
    const out = h('select', { ariaLabel: 'Hero to replace' }, members.map(name => h('option', { value: name }, name)));
    return h('div', { className: 'member' }, h('span', {}, 'Replace'), out,
      h('button', { onClick: () => { members[members.indexOf(out.value)] = current; changed = true; draw(); } }, 'Join party'));
  };

  const subclassPicker = () => h('label', { className: 'subclass' }, h('span', {}, LABELS[current]),
    picker(LABELS[current], build.subclass!, plain(SUBCLASSES[current].map(s => s.name)), subclass => choose({ subclass })),
    h('small', {}, SUBCLASSES[current].find(s => s.name === build.subclass)!.text));

  /** One drop-down with an explanation beside it. */
  const row = (label: string, control: HTMLElement, ...text: (string | false | undefined)[]) => h('div', { className: 'choice' }, h('span', {}, label), control, h('p', { className: 'feat-text' }, text.filter(Boolean).join(' ')));
  const swap = <T>(list: readonly T[], i: number, value: T): T[] => list.map((x, j) => (j === i ? value : x));

  // --- Attributes ---
  const attributes = () => {
    const subclass = build.subclass!, order = attributeOrder(current, subclass), [key] = order;
    const start = draft[current]?.start ?? attributesAt(order, 1), total = ATTRIBUTES.reduce((sum, a) => sum + start[a], 0), problem = startProblem(current, subclass, start);
    const set = (a: Attribute, by: number) => choose({ start: { ...start, [a]: start[a] + by } });
    const boosts = (at: 5 | 10, field: 'five' | 'ten') => {
      if (level < at) return h('p', { className: 'note' }, `Four more boosts come at level ${at}.`);
      const chosen = draft[current]?.[field] ?? order, left = 4 - chosen.length;
      return h('section', {}, h('h4', {}, `Boosts at level ${at}`), h('div', { className: 'segments boosts', role: 'group', ariaLabel: `Boosts at level ${at}` }, ATTRIBUTES.map(a => {
        const on = chosen.includes(a);
        return h('button', { className: on ? 'on' : '', ariaPressed: String(on), disabled: !on && left <= 0, onClick: () => choose({ [field]: on ? chosen.filter(x => x !== a) : [...chosen, a] }) }, ATTRIBUTE_TEXT[a][0]);
      })), left > 0 && h('p', { className: 'feat-why' }, `Choose ${left} more. Until then the suggested boosts apply.`));
    };
    const { modifiers, halves } = attributesOf(current, subclass, level, build);
    return [h('p', { className: 'note' }, 'Level 1 boosts come from ancestry, background, class and four free ones. From +4, two boosts are needed for the next step.'),
      h('div', { className: 'scores' }, h('span', {}), h('span', {}, 'Level 1'), h('span', {}, `Level ${level}`), h('span', {}), ATTRIBUTES.flatMap(a => [
        h('b', {}, ATTRIBUTE_TEXT[a][0]),
        h('span', { className: 'stepper' }, h('button', { ariaLabel: `Lower ${ATTRIBUTE_TEXT[a][0]}`, disabled: start[a] <= (a === key ? 1 : 0), onClick: () => set(a, -1) }, '−'), h('strong', {}, signed(start[a])),
          h('button', { ariaLabel: `Raise ${ATTRIBUTE_TEXT[a][0]}`, disabled: total >= 9 || start[a] >= (a === key ? 4 : 3), onClick: () => set(a, 1) }, '+')),
        h('strong', { title: halves.has(a) ? 'Halfway to the next step' : '' }, `${signed(modifiers[a])}${halves.has(a) ? '½' : ''}`),
        h('span', { className: 'feat-text' }, ATTRIBUTE_TEXT[a][1])])),
      problem ? h('p', { className: 'feat-why' }, `${problem} Until this adds up, the suggested attributes apply.`) : h('p', { className: 'note' }, 'All nine boosts are spent.'),
      boosts(5, 'five'), boosts(10, 'ten')];
  };

  // --- Gear ---
  const HANDS: Record<string, string> = {
    [FREE_HAND]: 'Lets you Trip, Shove, Grapple, Disarm and Reposition without a suitable weapon.', [BOTH_HANDS]: 'Both hands hold the weapon.',
    [STEEL_SHIELD]: 'Raise it for +2 AC, and use Shield Block if you have it.', [BOSS]: 'A steel shield you can also Strike with: 1d6 bludgeoning.',
  };
  const armorText = (a: Armor) => {
    const { str, dex } = now.sheet, suit = worn(a, str, dex);
    return `${a.type === 'unarmored' ? 'No armor' : `${a.type[0].toUpperCase()}${a.type.slice(1)} armor`}: +${a.ac} AC, and at most +${a.dexCap} from Dexterity.${suit.speed > 0 ? ` Slows you by ${suit.speed} feet.` : ''}${suit.check > 0 ? ` −${suit.check} to Strength and Dexterity skills without Strength +${a.strength}.` : ''}${a.bulwark ? ' At least +3 on Reflex saves against damage.' : ''}`;
  };
  const gear = () => {
    const subclass = build.subclass!, { loadout, armor } = now.sheet, general = build.general ?? [], trained = weaponChoices(current, level, subclass, general);
    const base = WEAPONS[loadout.weapon.name], hands = otherHandChoices(current, subclass, base.name, trained);
    const group = (title: string, test: (w: Weapon) => boolean): [string, [string, string][]] => [title, trained.filter(n => test(WEAPONS[n])).map(n => [n, n])];
    const suits = armorChoices(armorLimit(armorTraining(current, subclass), general), level), bonus = automaticBonuses(level);
    const runes = (field: 'weaponRunes' | 'armorRunes', legal: { name: string; level: number; text: string }[], from: number) => {
      const chosen = build[field] ?? [];
      if (chosen.length === 0) return h('p', { className: 'note' }, `The first property rune comes at level ${from}.`);
      return h('div', {}, chosen.map((name, i) => row(chosen.length > 1 ? `Rune ${i + 1}` : 'Rune', picker(`${field === 'weaponRunes' ? 'Weapon' : 'Armor'} rune ${i + 1}`, name, plain(legal.map(r => r.name).filter(n => n === name || !chosen.includes(n))), value => choose({ [field]: swap(chosen, i, value) })), legal.find(r => r.name === name)?.text)));
    };
    return [h('section', {}, h('h4', {}, 'Weapons'),
      row('Main weapon', picker('Main weapon', base.name, [
        group('Simple', w => w.simple), group('Martial, one hand', w => !w.simple && w.hands === 1), group('Martial, two hands', w => !w.simple && w.hands === 2 && w.rangeIncrement === 0), group('Bows', w => w.rangeIncrement > 0),
      ], weapon => choose({ weapon })), describeWeapon(base)),
      hands.length > 1 ? row('Other hand', picker('Other hand', loadout.other, [['', hands.filter(n => !WEAPONS[n]).map(n => [n, n])], ['Second weapon', hands.filter(n => WEAPONS[n]).map(n => [n, n])]], other => choose({ other })),
        HANDS[loadout.other] ?? describeWeapon(WEAPONS[loadout.other])) : h('p', { className: 'note' }, current === 'Kineticist' ? 'The other hand stays free, because impulses need it.' : HANDS[hands[0]] ?? hands[0]),
      runes('weaponRunes', weaponRunesFor(level, loadout), 2), loadout.offhand && (build.weaponRunes ?? []).length > 0 && h('p', { className: 'note' }, 'Both weapons share these runes.')),
    h('section', {}, h('h4', {}, 'Armor'), row('Armor', picker('Armor', armor.name, plain(suits.map(a => a.name)), name => choose({ armor: name })), armorText(armor)),
      runes('armorRunes', armorRunesFor(level, armor), 5)),
    h('section', {}, h('h4', {}, 'Automatic bonuses'), h('p', {}, `At level ${level}: ${[
      bonus.attack && `+${bonus.attack} to attack rolls`, bonus.dice > 1 && `${bonus.dice} weapon dice`, bonus.armor && `+${bonus.armor} AC`, bonus.saves && `+${bonus.saves} to saves`, bonus.perception && `+${bonus.perception} to Perception`,
      potencySlots(level).length > 0 && `${potencySlots(level).map(n => `+${n}`).join(' and ')} to chosen skills`].filter(Boolean).join(', ') || 'none yet. They start at level 2'}.`),
    h('p', { className: 'note' }, 'These replace magic weapons, armor and items with plain bonuses.'))];
  };

  // --- Skills ---
  const skills = () => {
    const { sheet } = now, fixed = fixedSkills(current, build.subclass!, build.feats), picks = skillPicks(current, build, sheet.int);
    const plan = now.skills, taught = plan.trained.length, levels = increaseLevels(current, level), steps = potencySlots(level);
    const before: Ranks = Object.fromEntries([...fixed, ...plan.trained].map(s => [s, TRAINED]));
    if (build.heritage === 'Skilled Human' && build.skilled && level >= 5) before[build.skilled] = 2;
    return [h('p', { className: 'note' }, `${taught} of ${picks} trained skills chosen${fixed.length > 0 ? `, on top of ${fixed.join(' and ')}` : ''}.`),
      h('div', { className: 'skill-grid' }, SKILLS.map(s => {
        const on = plan.trained.includes(s), known = fixed.includes(s), rank = sheet.ranks[s] ?? 0;
        return h('label', { className: `feat ${on || known ? 'picked' : taught >= picks ? 'locked' : ''}` },
          h('input', { type: 'checkbox', checked: on || known, disabled: known || (!on && taught >= picks), onChange: () => choose({ trained: on ? plan.trained.filter(x => x !== s) : [...plan.trained, s] }) }),
          h('span', { className: 'feat-name' }, s, h('strong', {}, signed(skillBonus(sheet, s)))), h('span', { className: 'feat-level' }, RANK_NAMES[rank]), h('span', { className: 'feat-text' }, SKILL_TEXT[s]));
      })),
      levels.length > 0 && h('section', {}, h('h4', {}, 'Skill increases'), levels.map((at, i) => {
        const chosen = plan.increases[i], options = SKILLS.filter(s => s === chosen || !increaseProblem(before[s] ?? 0, at));
        const text = chosen && `Becomes ${RANK_NAMES[(before[chosen] ?? 0) + 1].toLowerCase()}.`, control = picker(`Skill increase at level ${at}`, chosen ?? '', plain(options), value => choose({ increases: swap(plan.increases, i, value as Skill) }));
        if (chosen) before[chosen] = (before[chosen] ?? 0) + 1;
        return row(`Level ${at}`, control, text);
      })),
      steps.length > 0 && h('section', {}, h('h4', {}, 'Skill potency'), steps.map((bonus, i) => row(`+${bonus} bonus`, picker(`Skill with a +${bonus} bonus`, plan.potency[i], plain(SKILLS.filter(s => s === plan.potency[i] || !plan.potency.includes(s))),
        value => choose({ potency: swap(plan.potency, i, value as Skill) })), 'From Automatic Bonus Progression.')))];
  };

  // --- Ancestry and general feats ---
  const origins = () => {
    const heritage = HERITAGES.find(x => x.name === build.heritage)!, { ancestry = [], general = [] } = build;
    const slots = (title: string, field: 'ancestry' | 'general', pool: OriginFeat[], chosen: string[], levels: number[]) => {
      const ordered = [...levels].sort((a, b) => a - b), placed = placeOrigins(pool, chosen, ordered);
      return h('section', {}, h('h4', {}, title), ordered.map((at, i) => {
        const others = placed.filter((n, j) => n && j !== i);
        // Offer whatever would still leave every feat legal.
        const legal = pool.filter(f => f.name === placed[i] || (f.level <= at && (f.repeat || !others.includes(f.name)) && fits(field, f.name, others)));
        return row(`Level ${at}`, picker(`${title}, level ${at}`, placed[i], [['', [['', 'Choose a feat'], ...legal.map((f): [string, string] => [f.name, f.name])]]], value => choose({ [field]: swap(placed, i, value).filter(Boolean) })),
          pool.find(f => f.name === placed[i])?.text);
      }));
    };
    return [h('p', { className: 'note' }, 'Every hero is human.'),
      h('section', {}, h('h4', {}, 'Heritage'), row('Heritage', picker('Heritage', heritage.name, plain(HERITAGES.map(x => x.name)), value => choose({ heritage: value })), heritage.text),
        heritage.name === 'Skilled Human' && level >= 5 && row('Expert in', picker('Skill to become an expert in', build.skilled ?? '', [['', [...(build.skilled ? [] : [['', 'Choose a skill'] as [string, string]]), ...SKILLS.map((s): [string, string] => [s, s])]]], value => choose({ skilled: value as Skill })), 'The heritage’s extra skill.')),
      slots('Ancestry feats', 'ancestry', HUMAN_FEATS, ancestry, ancestrySlots(level, general)),
      slots('General feats', 'general', GENERAL_FEATS, general, generalSlots(level, heritage.name, ancestry)),
      h('section', {}, h('h4', {}, 'Skill feats'), h('p', { className: 'note' }, 'Every skill feat that matters in a battle comes for free once the hero qualifies.'),
        h('ul', { className: 'plain' }, SKILL_FEATS.filter(f => now.sheet.extras.includes(f.name)).map(f => h('li', {}, h('strong', {}, f.name), ` ${f.text}`))))];
  };
  /** Whether a feat is legal beside the others of its kind. */
  const fits = (field: 'ancestry' | 'general', name: string, others: string[]) => (resolve(current, level, { ...build, [field]: [...others, name] }).build[field] ?? []).includes(name);

  // --- Class feats ---
  const feats = () => {
    const subclass = build.subclass!, picks = build.feats, extra = build.ancestry?.includes('Natural Ambition') ? 1 : 0, total = featSlots(current, level, extra).length, { ranks } = now.sheet;
    const legal = (names: string[]) => validateSelection(current, level, names, subclass, ranks, extra);
    return [h('p', { className: 'note' }, total === 0 ? 'The first class feat comes at level 2.' : `${picks.length} of ${total} chosen for level ${level}.`),
      ...featsFor(current, MAX_FEAT_LEVEL).map(feat => {
        const chosen = picks.includes(feat.name), { valid, errors } = legal([...picks, feat.name]);
        const toggle = () => {
          const kept: string[] = [];
          for (const name of chosen ? picks.filter(p => p !== feat.name) : [...picks, feat.name]) if (legal([...kept, name]).valid) kept.push(name);
          picked.add(current);
          choose({ feats: kept });
        };
        return h('label', { className: `feat ${chosen ? 'picked' : valid ? '' : 'locked'}` },
          h('input', { type: 'checkbox', checked: chosen, disabled: !chosen && !valid, onChange: toggle }),
          h('span', { className: 'feat-name' }, feat.name, costMark(feat.actionCost)),
          h('span', { className: 'feat-level' }, `Level ${feat.level}`),
          h('span', { className: 'feat-text' }, feat.description),
          NO_EFFECT[feat.name] && h('span', { className: 'feat-why' }, NO_EFFECT[feat.name]),
          // The count above already says when the slots are full.
          !chosen && !valid && !errors[0].startsWith('No class feat slot') && h('span', { className: 'feat-why' }, errors[0].replace(`${feat.name}: `, '')));
      })];
  };

  // --- Spells ---
  /** A spell for each slot, then the cantrips. */
  const spells = () => {
    const known = cantripList(current, build.cantrips), limit = cantripChoices(current), fixed = builtInCantrips(current), spare = adaptedCantrips(now.sheet);
    const foreign = adaptable(current), borrowed = known.filter(n => foreign.some(s => s.name === n));
    const cantrip = (spec: SpellSpec, away = false) => {
      const on = known.includes(spec.name), kin = !away || borrowed.length === 0 || spec.traditions.some(t => spellNamed(borrowed[0])!.traditions.includes(t));
      const full = !on && (known.length >= limit || (away && (borrowed.length >= spare || !kin)));
      return h('label', { className: `feat ${on ? 'picked' : full ? 'locked' : ''}` },
        h('input', { type: 'checkbox', checked: on, disabled: full, onChange: () => choose({ cantrips: on ? known.filter(n => n !== spec.name) : [...known, spec.name] }) }),
        h('span', { className: 'feat-name' }, spec.name, pips(spec.actions)), h('span', {}), h('span', { className: 'feat-text' }, spellText(spec)));
    };
    return [h('p', { className: 'note' }, 'Pick a spell for every slot. The same spell can fill several.'),
      ...Object.entries(slotsFor(current, level, build.subclass!)).map(([rank, slots]) => {
        const chosen = slotList(current, Number(rank), slots, build.spells?.[rank]), pool = spellsFor(current, Number(rank));
        const group = (title: string, test: (s: SpellSpec) => boolean): [string, [string, string][]] => [title, pool.filter(test).map(s => [s.name, s.baseRank < Number(rank) ? `${s.name} (${s.baseRank})` : s.name])];
        const harms = (s: SpellSpec) => s.aim === 'foe' && s.defense !== 'None';
        return h('section', {}, h('h4', {}, `Rank ${rank}`), chosen.map((name, i) => h('div', { className: 'slot' },
          picker(`Rank ${rank}, slot ${i + 1}`, name, [group('Against foes', harms), group('Help and terrain', s => !harms(s))], value => choose({ spells: { ...build.spells, [rank]: swap(chosen, i, value) } })),
          h('span', { className: 'feat-text' }, spellText(spellNamed(name)!, Number(rank))))));
      }),
      h('section', {}, h('h4', {}, 'Cantrips'), h('p', { className: 'note' }, `${known.length} of ${limit} chosen.${fixed.length > 0 ? ` Always has ${fixed.join(' and ')}.` : ''}`), cantripsFor(current).map(s => cantrip(s))),
      spare > 0 && h('section', {}, h('h4', {}, 'Adapted cantrips'), h('p', { className: 'note' }, `${borrowed.length} of ${spare} chosen, from another tradition. They count towards your cantrips.`), foreign.map(s => cantrip(s, true)))];
  };

  const PAGES: Record<Tab, () => (Node | string | false | null)[]> = { attributes, gear, skills, origins, feats, spells, progress: () => [h('ul', { className: 'features' }, now.sheet.features.map(f => h('li', {}, f)))] };
  draw();
}
