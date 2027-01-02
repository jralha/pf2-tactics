import { type Outfit, outfitOf } from './heroes';
import { ACTION_TEXT, CLASS_TEXT } from '../data/actions';
import { attunedIn, QUIET_SPELLS } from '../rules/apparitions';
import { adaptedCantrips, armorTraining, attributeOrder, attributesOf, keyAttributes, openChoices, resolve, type Resolved, skillBonus, skillPicks, startProblem } from '../rules/character';
import { attributesAt, automaticBonuses, chassisFor } from '../rules/chassis';
import { blessedSpeed } from '../rules/champion';
import { signed } from '../rules/checks';
import type { Build, Builds } from '../rules/encounter';
import {
  type Armor, armorChoices, armorLimit, armorRunesFor, BANNER, BOSS, BOTH_HANDS, describeWeapon, FREE_HAND, otherHandChoices, STEEL_SHIELD, type Weapon, weaponChoices, weaponRunesFor, WEAPONS, worn,
} from '../rules/gear';
import { incredibleMovement } from '../rules/monk';
import { ancestrySlots, GENERAL_FEATS, generalSlots, HERITAGES, HUMAN_FEATS, type OriginFeat, placeOrigins, SKILL_FEATS } from '../rules/origins';
import { amend, buildAt, buildsAt, forget, type Plan, planAt, type Plans, PLAN_LEVELS, sourceLevel, spread } from '../rules/plans';
import { type Attribute, ATTRIBUTES, educations, fixedSkills, increaseLevels, increaseProblem, potencySlots, RANK_NAMES, type Ranks, type Skill, SKILL_TEXT, SKILLS, TRAINED } from '../rules/skills';
import { adaptable, builtInCantrips, cantripChoices, cantripList, cantripsFor, isCaster, slotList, slotsFor, spellNamed, type SpellSpec, spellsFor } from '../rules/spells';
import { readied, readyChoices } from '../rules/readied';
import { isSpontaneous, knownSpells, museSpell, POLYMATH, SIGNATURES_AT, signaturesOf, studies } from '../rules/repertoire';
import { curriculumFor, schoolRanks, schoolSpell } from '../rules/schools';
import { classSlots, type Learner, seat } from '../rules/slots';
import { choicesFor, SUBCLASSES } from '../rules/subclasses';
import { fitTactics, folioFor, folioSize, preparedCount, type TacticKind, tacticNamed, TACTICS } from '../rules/tactics';
import { ATTUNEMENT, BLENDING, blendsOf, NEXUS, openBlends, staffCharges, staffOf } from '../rules/theses';
import { CLASS_NAMES, type ClassName } from '../rules/types';
import { spellText } from './describe';
import { h, pips } from './dom';
import { featMenu, featSlotList } from './feats';
import { closeDialog, heading, keepPlace, openDialog, stat } from './sheets';

const FOREST = 'Darkened Forest Form';

const openIn = (name: string, level: number, build: Build): number => Object.values(openChoices(name, level, build)).reduce((sum, n) => sum + n, 0);
/** Feats and skills the party has not chosen yet. */
export const openSlots = (level: number, builds: Builds, party: readonly string[]): number => party.reduce((sum, name) => sum + openIn(name, level, builds[name]), 0);

const TABS = { attributes: 'Attributes', gear: 'Gear', skills: 'Skills', origins: 'Other feats', feats: 'Class feats', spells: 'Spells', tactics: 'Tactics', progress: 'Features' } as const;
type Tab = keyof typeof TABS;
/** The choices each tab's reset button clears. */
const RESETS: Partial<Record<Tab, (keyof Plan)[]>> = {
  attributes: ['start', 'five', 'ten'], gear: ['weapon', 'other', 'armor', 'weaponRunes', 'armorRunes', 'ready'], skills: ['trained', 'increases', 'potency'], origins: ['heritage', 'skilled', 'ancestry', 'general'], spells: ['spells', 'cantrips', 'school', 'blend', 'staff', 'signatures', 'studied'], feats: ['feats', 'seats'], tactics: ['tactics'],
};
const LABELS: Record<string, string> = { Magus: 'Hybrid study', Cleric: 'Doctrine and font', Fighter: 'Fighting style', Rogue: 'Racket', Druid: 'Order', Kineticist: 'Kinetic gate', Investigator: 'Methodology', Wizard: 'Arcane school', Champion: 'Cause', Monk: 'Fighting style', Ranger: 'Hunter’s edge', Animist: 'Animistic practice', Bard: 'Muse' };
const ATTRIBUTE_TEXT: Record<Attribute, [string, string]> = {
  str: ['Strength', 'Melee attacks and damage, Athletics, and wearing heavier armor without penalties.'], dex: ['Dexterity', 'AC, Reflex saves, ranged and finesse attacks, Acrobatics, Stealth and Thievery.'],
  con: ['Constitution', 'Hit Points and Fortitude saves.'], int: ['Intelligence', 'More trained skills, Arcana, Occultism and Society.'],
  wis: ['Wisdom', 'Will saves, Perception, Medicine, Nature and Religion.'], cha: ['Charisma', 'Deception, Diplomacy, Intimidation and Performance.'],
};

interface PartyOptions {
  level: number; plans: Plans; party: string[]; hero: ClassName; /** Draw a hero from head to toe. */ figure: (outfit: Outfit) => HTMLElement;
  /** `restart` says whether the heroes of the battle being fought have changed. */
  onApply: (plans: Plans, party: string[], restart: boolean) => void;
  /** Set while preparing a battle, to return there instead of restarting one. */
  onBack?: () => void;
}

/** A drop-down list. Groups become headings inside it. */
function picker(label: string, value: string, groups: [title: string, options: [value: string, text: string][]][], onPick: (value: string) => void): HTMLElement {
  const option = ([key, text]: [string, string]) => h('option', { value: key, selected: key === value }, text);
  return h('select', { ariaLabel: label, onChange: (event: Event) => onPick((event.target as HTMLSelectElement).value) },
    groups.filter(([, options]) => options.length > 0).flatMap(([title, options]) => (title ? [h('optgroup', { label: title }, options.map(option))] : options.map(option))));
}
const plain = (names: readonly string[]): [string, [string, string][]][] => [['', names.map(n => [n, n])]];

/** Everything a player can choose for each hero, at each level. */
export function openParty({ level: start, plans, party, hero, onApply, figure, onBack }: PartyOptions): void {
  // The player's own choices. Everything else is suggested, and follows from them.
  const draft: Plans = structuredClone(plans), members = [...party];
  // `shown` can go beyond the levels that can be planned. Its numbers follow the last of those.
  let current: string = hero, shown = start, level = start, tab: Tab = 'gear', changed = false;
  let build: Build, now: Resolved, plan: Plan, last: { hero?: string; page?: string; level?: number; slot?: string } = {};
  /** The class feat slot whose menu is open, and how far the slots were scrolled. */
  let slot: string | null = null, left: number[] = [];

  /** The heroes of the battle being fought, to tell whether it has to restart. */
  const fighters = () => { const builds = buildsAt(draft, start); return JSON.stringify(members.map(name => [name, builds[name]])); };
  const before = onBack ? '' : fighters();
  /** Record a change to the hero at this level and redraw. */
  const edit = (change: (plan: Plan) => void) => { amend(draft, current, level, change); changed = true; draw(); };
  const choose = (change: Plan) => edit(p => Object.assign(p, change));
  const drop = (keys: (keyof Plan)[]) => edit(p => { for (const key of keys) delete p[key]; });

  /** Whether the hero has anything to choose on a tab. */
  const has = (t: Tab) => (t === 'spells' ? isCaster(current) : t !== 'tactics' || current === 'Commander');
  const draw = () => {
    if (!has(tab)) tab = 'feats';
    const beyond = shown > PLAN_LEVELS, page: Tab = beyond ? 'progress' : tab;
    // A slot's menu closes when the player looks at something else.
    if (page !== 'feats' || last.hero !== current || last.level !== shown) slot = null;
    level = Math.min(shown, PLAN_LEVELS);
    plan = planAt(draft, current, level);
    build = buildAt(draft, current, level);
    now = resolve(current, level, build);
    if (slot && !classSlots(learner(), build.feats).some(s => s.key === slot)) slot = null;
    // Keep the player's place while they change a hero. Another tab starts at the top of its list, and another hero at the very top.
    const place = slot ? `${page}: ${slot}` : page, sameHero = last.hero === current, samePage = last.page === place;
    const restore = sameHero && keepPlace('.summary', '.sheet-body', ...(samePage ? ['.tabs', '.feat-list'] : []));
    last = { ...last, hero: current, page: place, level: shown };
    const c = beyond ? resolve(current, shown, buildAt(draft, current, shown)).sheet : now.sheet;
    const slots = Object.values(c.spellSlots), open = openChoices(current, level, build);
    const restart = !onBack && changed && fighters() !== before;
    const waiting: Partial<Record<Tab, number>> = { feats: open.feats, origins: open.ancestry + open.general, skills: open.trained };
    const { weapon, offhand } = c.loadout, dice = automaticBonuses(shown).dice;
    const strike = (w: Weapon, attack: number, flat: number) => h('p', {}, h('b', {}, w.name), ` ${signed(attack)}, ${dice}d${w.sides}${flat ? signed(flat) : ''}`);
    const reset = RESETS[page];
    openDialog(`sheet party${onBack ? ' first' : ''}`,
      heading('Party', h('div', { className: 'tabs', role: 'tablist' }, CLASS_NAMES.map(name =>
        h('button', { className: `${name === current ? 'on' : ''}${members.includes(name) ? '' : ' away'}`, title: members.includes(name) ? '' : 'Not in the party', role: 'tab', ariaSelected: String(name === current), onClick: () => { current = name; draw(); } }, name)))),
      h('div', { className: 'sheet-body' },
        h('section', { className: 'summary' },
          h('div', { className: 'identity' }, figure(outfitOf(current, now.build, c)), h('div', {}, h('h3', {}, current), h('p', {}, CLASS_TEXT[current as ClassName]))),
          membership(),
          levelPicker(),
          SUBCLASSES[current] && subclassPicker(),
          h('dl', { className: 'stats' }, stat('HP', c.maxHp), stat('AC', c.ac), stat('Speed', c.speed + (current === 'Monk' ? incredibleMovement(shown, c.armor.name) : current === 'Champion' ? blessedSpeed(build) : 0)), stat('Class DC', c.classDc),
            stat('Fortitude', signed(c.fort)), stat('Reflex', signed(c.reflex)), stat('Will', signed(c.will)), stat('Perception', signed(c.perception))),
          h('dl', { className: 'stats abilities' }, ATTRIBUTES.map(a => stat(a[0].toUpperCase() + a.slice(1), signed(c[a])))),
          h('div', { className: 'strikes' }, strike(weapon, c.attack, c.damage), offhand && strike(offhand, c.offhandAttack, c.offhandDamage), h('p', {}, `Wears ${c.armor.name.toLowerCase()}.`)),
          c.spellDc > 0 && slots.length > 0 && h('p', { className: 'slots' }, `Spell DC ${c.spellDc}, spell attack ${signed(c.spellAttack)}. Slots by rank: ${slots.join(', ')}.${current === 'Animist' ? ` Apparition slots: ${Object.values(c.bonusSpellSlots).join(', ')}.` : ''}`)),
        h('section', { className: 'choices' },
          h('div', { className: 'tabs small' }, (Object.keys(TABS) as Tab[]).filter(t => beyond ? t === 'progress' : has(t)).map(t =>
            h('button', { className: page === t ? 'on' : '', onClick: () => { tab = t; draw(); } }, TABS[t], (waiting[t] ?? 0) > 0 && h('small', { title: `${waiting[t]} left to choose` }, ` +${waiting[t]}`)))),
          h('div', { className: `feat-list ${page}` }, PAGES[page](),
            reset && !slot && h('button', { className: 'reset', disabled: !reset.some(key => plan[key]), onClick: () => drop(reset) }, 'Use the suggestions')))),
      h('footer', { className: 'sheet-foot' },
        onBack && h('button', { onClick: onBack }, 'Back'),
        h('button', { disabled: Object.keys(draft).length === 0, onClick: () => { for (const at of Object.keys(draft)) delete draft[Number(at)]; changed = true; draw(); } }, 'Use suggestions for every hero and level'),
        h('span', { className: 'spacer' }),
        h('button', { className: 'primary', disabled: !changed, onClick: () => { if (!onBack) closeDialog(); onApply(draft, members, restart); } }, restart ? 'Save and restart battle' : 'Save')));
    if (onBack) document.querySelector('#dialog .close')!.remove();
    // Esc, or going back on a phone, leaves a slot's menu before it leaves the window.
    document.querySelector<HTMLDialogElement>('#dialog')!.oncancel = event => { if (slot && document.querySelector('#dialog .feat-menu')) { event.preventDefault(); openSlot(null); } };
    if (!restore) return;
    restore();
    if (samePage) return;
    // On a phone the list scrolls together with everything above it.
    const body = document.querySelector<HTMLElement>('#dialog .sheet-body')!;
    body.scrollTop = Math.min(body.scrollTop, body.querySelector<HTMLElement>('.choices')!.offsetTop - body.offsetTop);
  };

  /** Whether this class is in the party, and who it would replace. */
  const membership = () => {
    if (members.includes(current)) return h('p', { className: 'member' }, 'In the party.');
    const out = h('select', { ariaLabel: 'Hero to replace' }, members.map(name => h('option', { value: name }, name)));
    return h('div', { className: 'member' }, h('span', {}, 'Replace'), out,
      h('button', { onClick: () => { members[members.indexOf(out.value)] = current; changed = true; draw(); } }, 'Join party'));
  };

  /** Which level is being planned, and where its choices come from. */
  const levelPicker = () => {
    const from = sourceLevel(draft, current, level), pick = (at: number) => h('button', {
      className: `${at === shown ? 'on' : ''}${draft[at]?.[current] ? ' own' : ''}`, ariaPressed: String(at === shown),
      title: at > PLAN_LEVELS ? 'Numbers only. Battles go up to level 10.' : draft[at]?.[current] ? 'Has its own build' : '', onClick: () => { shown = at; draw(); },
    }, at);
    const row = (first: number, label: string) => h('div', { className: `segments levels${first > 1 ? ' later' : ''}`, role: 'group', ariaLabel: label }, Array.from({ length: 10 }, (_, i) => pick(first + i)));
    return h('section', { className: 'plan' }, h('h4', {}, `Level ${shown}`), row(1, 'Level to edit'), row(11, 'Later levels, numbers only'),
      h('p', { className: 'note' }, shown > PLAN_LEVELS ? 'Battles go up to level 10. These are the numbers only.' : from === null ? 'The suggested build. Change anything to make your own.'
        : from === level ? `Level ${level} has its own build. Levels without one follow the nearest below.` : `Follows your level ${from} build. Changes here only count for level ${level}${level < PLAN_LEVELS ? ' and later levels without their own' : ''}.`),
      shown <= PLAN_LEVELS && from !== null && h('div', { className: 'plan-actions' },
        h('button', { onClick: () => { spread(draft, current, level); changed = true; draw(); } }, 'Use for every level'),
        h('button', { disabled: from !== level, onClick: () => { forget(draft, current, level); changed = true; draw(); } }, 'Clear this level')));
  };

  const choicePicker = (label: string, value: string, options: { name: string; text: string }[], onPick: (value: string) => void) => h('label', { className: 'subclass' }, h('span', {}, label),
    picker(label, value, plain(options.map(o => o.name)), onPick), h('small', {}, options.find(o => o.name === value)!.text));
  /** The subclass, and the class choices beside it. */
  const subclassPicker = () => h('div', { className: 'subclasses' }, choicePicker(LABELS[current], build.subclass!, SUBCLASSES[current], subclass => choose({ subclass })),
    choicesFor(current, build.subclass!, level).map(({ key, label, options }, _, all) => choicePicker(label, build.choices![key], options, value => {
      // Choices from the same list are all different, so taking one that another holds swaps the two.
      const other = all.find(c => c.key !== key && c.options === options && build.choices![c.key] === value);
      choose({ choices: { ...build.choices, ...(other && { [other.key]: build.choices![key] }), [key]: value } });
    })));

  /** One drop-down with an explanation beside it. */
  const row = (label: string, control: HTMLElement, ...text: (string | HTMLElement | false | undefined)[]) => h('div', { className: 'choice' }, h('span', {}, label), control, h('p', { className: 'feat-text' }, text.filter(Boolean).flatMap((t, i) => (i > 0 ? [' ', t] : [t]))));
  const swap = <T>(list: readonly T[], i: number, value: T): T[] => list.map((x, j) => (j === i ? value : x));

  // --- Attributes ---
  const attributes = () => {
    const subclass = build.subclass!, order = attributeOrder(current, subclass), keys = keyAttributes(current, subclass);
    const start = plan.start ?? attributesAt(order, 1), total = ATTRIBUTES.reduce((sum, a) => sum + start[a], 0), problem = startProblem(current, subclass, start);
    const set = (a: Attribute, by: number) => choose({ start: { ...start, [a]: start[a] + by } });
    const boosts = (at: 5 | 10, field: 'five' | 'ten') => {
      if (level < at) return h('p', { className: 'note' }, `Four more boosts come at level ${at}.`);
      const chosen = plan[field] ?? order, left = 4 - chosen.length;
      return h('section', {}, h('h4', {}, `Boosts at level ${at}`), h('div', { className: 'segments boosts', role: 'group', ariaLabel: `Boosts at level ${at}` }, ATTRIBUTES.map(a => {
        const on = chosen.includes(a);
        return h('button', { className: on ? 'on' : '', ariaPressed: String(on), disabled: !on && left <= 0, onClick: () => choose({ [field]: on ? chosen.filter(x => x !== a) : [...chosen, a] }) }, ATTRIBUTE_TEXT[a][0]);
      })), left > 0 && h('p', { className: 'feat-why' }, `Choose ${left} more. Until then the suggested boosts apply.`));
    };
    const { modifiers, halves } = attributesOf(current, subclass, level, build);
    return [h('p', { className: 'note' }, 'Level 1 boosts come from ancestry, background, class and four free ones. From +4, two boosts are needed for the next step.'),
      h('div', { className: 'scores' }, h('span', {}), h('span', {}, 'Level 1'), h('span', {}, `Level ${level}`), h('span', {}), ATTRIBUTES.flatMap(a => [
        h('b', {}, ATTRIBUTE_TEXT[a][0]),
        h('span', { className: 'stepper' }, h('button', { ariaLabel: `Lower ${ATTRIBUTE_TEXT[a][0]}`, disabled: start[a] <= (keys.length === 1 && a === keys[0] ? 1 : 0), onClick: () => set(a, -1) }, '−'), h('strong', {}, signed(start[a])),
          h('button', { ariaLabel: `Raise ${ATTRIBUTE_TEXT[a][0]}`, disabled: total >= 9 || start[a] >= (keys.includes(a) ? 4 : 3), onClick: () => set(a, 1) }, '+')),
        h('strong', { title: halves.has(a) ? 'Halfway to the next step' : '' }, `${signed(modifiers[a])}${halves.has(a) ? '½' : ''}`),
        h('span', { className: 'feat-text' }, ATTRIBUTE_TEXT[a][1])])),
      problem ? h('p', { className: 'feat-why' }, `${problem} Until this adds up, the suggested attributes apply.`) : h('p', { className: 'note' }, 'All nine boosts are spent.'),
      boosts(5, 'five'), boosts(10, 'ten')];
  };

  // --- Gear ---
  const HANDS: Record<string, string> = {
    [FREE_HAND]: 'Lets you Trip, Shove, Grapple, Disarm and Reposition without a suitable weapon.', [BOTH_HANDS]: 'Both hands hold the weapon.',
    [BANNER]: 'Your banner flies from a pole of its own, and the weapon stays free when you plant it. Otherwise it is tied to your weapon.',
    [STEEL_SHIELD]: 'Raise it for +2 AC, use Shield Block if you have it, or Strike with it for 1d4 bludgeoning.', [BOSS]: 'A steel shield that hits harder: 1d6 bludgeoning, and it holds your runes.',
  };
  const armorText = (a: Armor) => {
    const { str, dex } = now.sheet, suit = worn(a, str, dex);
    return `${a.type === 'unarmored' ? 'No armor' : `${a.type[0].toUpperCase()}${a.type.slice(1)} armor`}: +${a.ac} AC, and at most +${a.dexCap} from Dexterity.${suit.speed > 0 ? ` Slows you by ${suit.speed} feet.` : ''}${suit.check > 0 ? ` −${suit.check} to Strength and Dexterity skills without Strength +${a.strength}.` : ''}${a.bulwark ? ' At least +3 on Reflex saves against damage.' : ''}`;
  };
  const gear = () => {
    const subclass = build.subclass!, { loadout, armor } = now.sheet, general = build.general ?? [], trained = weaponChoices(current, level, subclass, [...general, ...build.feats]);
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
      runes('weaponRunes', weaponRunesFor(level, loadout), 2), loadout.offhand && (build.weaponRunes ?? []).length > 0 && h('p', { className: 'note' }, loadout.offhand.plain ? 'A plain shield cannot hold runes.' : 'Both weapons share these runes.')),
    h('section', {}, h('h4', {}, 'Armor'), row('Armor', picker('Armor', armor.name, plain(suits.map(a => a.name)), name => choose({ armor: name })), armorText(armor)),
      runes('armorRunes', armorRunesFor(level, armor), 5)),
    current === 'Kineticist' && readyImpulses(),
    h('section', {}, h('h4', {}, 'Automatic bonuses'), h('p', {}, `At level ${level}: ${[
      bonus.attack && `+${bonus.attack} to attack rolls`, bonus.dice > 1 && `${bonus.dice} weapon dice`, bonus.armor && `+${bonus.armor} AC`, bonus.saves && `+${bonus.saves} to saves`, bonus.perception && `+${bonus.perception} to Perception`,
      potencySlots(level).length > 0 && `${potencySlots(level).map(n => `+${n}`).join(' and ')} to chosen skills`].filter(Boolean).join(', ') || 'none yet. They start at level 2'}.`),
    h('p', { className: 'note' }, 'These replace magic weapons, armor and items with plain bonuses.'))];
  };

  /** What a Kineticist already has up when a battle starts. */
  const readyImpulses = () => {
    const { armors, buffs } = readyChoices(current, build.feats), up = readied(current, build.feats, build.ready), set = (change: Plan['ready']) => choose({ ready: { ...plan.ready, ...change } });
    const text = (name: string) => spellText(spellNamed(name)!), onOff: [string, [string, string][]][] = [['', [['on', 'On'], ['off', 'Off']]]];
    return h('section', {}, h('h4', {}, 'Up when a battle starts'),
      h('p', { className: 'note' }, 'Your gate is open from the first turn, and impulses on yourself that last ten minutes are already in place. They end as usual.'),
      row('Kinetic aura', picker('Kinetic aura at the start', up.aura ? 'on' : 'off', onOff, value => set({ aura: value === 'on' })), ACTION_TEXT['Channel Elements']),
      armors.length > 0 && row('Conjured armor', picker('Conjured armor at the start', up.armor, [['', [...armors.map((n): [string, string] => [n, n]), ['', 'None']]]], armor => set({ armor })), up.armor ? text(up.armor) : 'You start in the armor you wear.'),
      buffs.map(name => row(name, picker(`${name} at the start`, up.buffs.includes(name) ? 'on' : 'off', onOff, value => set({ down: [...(build.ready?.down ?? []).filter(n => n !== name), ...(value === 'off' ? [name] : [])] })), text(name))));
  };

  // --- Skills ---
  const skills = () => {
    const { sheet } = now, fixed = fixedSkills(current, build.subclass!, build.feats), picks = skillPicks(current, build, sheet.int);
    const plan = now.skills, taught = plan.trained.length, levels = increaseLevels(current, level, build.feats), steps = potencySlots(level);
    const plain20 = increaseLevels(current, level).length;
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
        const text = chosen && `Becomes ${RANK_NAMES[(before[chosen] ?? 0) + 1].toLowerCase()}.`, control = picker(i < plain20 ? `Skill increase at level ${at}` : `Skill increase ${i + 1}`, chosen ?? '', plain(options), value => choose({ increases: swap(plan.increases, i, value as Skill) }));
        if (chosen) before[chosen] = (before[chosen] ?? 0) + 1;
        return row(i < plain20 ? `Level ${at}` : 'Education', control, text);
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
      slots('General feats', 'general', GENERAL_FEATS, general, generalSlots(level, heritage.name, ancestry, educations(build.feats))),
      h('section', {}, h('h4', {}, 'Skill feats'), h('p', { className: 'note' }, 'Every skill feat that matters in a battle comes for free once the hero qualifies.'),
        h('ul', { className: 'plain' }, SKILL_FEATS.filter(f => now.sheet.extras.includes(f.name)).map(f => h('li', {}, h('strong', {}, f.name), ` ${f.text}`))))];
  };
  /** Whether a feat is legal beside the others of its kind. */
  const fits = (field: 'ancestry' | 'general', name: string, others: string[]) => (resolve(current, level, { ...build, [field]: [...others, name] }).build[field] ?? []).includes(name);

  // --- Class feats ---
  const learner = (): Learner => ({ className: current, level, subclass: build.subclass!, ranks: now.sheet.ranks, extra: build.ancestry?.includes('Natural Ambition') ? 1 : 0, choices: build.choices ?? {} });
  /** Open the menu of one slot, or go back to the slots where the player left them. */
  const openSlot = (key: string | null) => {
    const parts = () => ['.sheet-body', '.feat-list'].map(part => document.querySelector<HTMLElement>(`#dialog ${part}`)!);
    if (key) left = parts().map(part => part.scrollTop);
    slot = key;
    draw();
    if (!key) parts().forEach((part, i) => { part.scrollTop = left[i]; });
    document.querySelector<HTMLElement>(key ? '#dialog .feat-menu .back' : `#dialog [data-slot="${last.slot}"]`)?.focus({ preventScroll: true });
    if (key) last.slot = key;
  };
  const feats = () => {
    const hero = learner(), at = { feats: build.feats, seats: plan.seats ?? {} };
    if (slot) return featMenu(hero, at, slot, () => openSlot(null), name => { const next = seat(hero, at, slot!, name); if (next) { amend(draft, current, level, p => Object.assign(p, next)); changed = true; } openSlot(null); });
    return featSlotList(hero, at, openSlot);
  };

  // --- Spells ---
  /** A spell for each slot, then the cantrips. */
  const spells = () => {
    const limit = cantripChoices(current, build), known = cantripList(current, build.cantrips, limit), fixed = builtInCantrips(current), spare = adaptedCantrips(now.sheet);
    const foreign = adaptable(current), borrowed = known.filter(n => foreign.some(s => s.name === n));
    const cantrip = (spec: SpellSpec, away = false) => {
      const on = known.includes(spec.name), kin = !away || borrowed.length === 0 || spec.traditions.some(t => spellNamed(borrowed[0])!.traditions.includes(t));
      const full = !on && (known.length >= limit || (away && (borrowed.length >= spare || !kin)));
      return h('label', { className: `feat ${on ? 'picked' : full ? 'locked' : ''}` },
        h('input', { type: 'checkbox', checked: on, disabled: full, onChange: () => choose({ cantrips: on ? known.filter(n => n !== spec.name) : [...known, spec.name] }) }),
        h('span', { className: 'feat-name' }, spec.name, pips(spec.actions)), h('span', {}), h('span', { className: 'feat-text' }, spellText(spec)));
    };
    const taught = schoolRanks(current, build.subclass!, level), highest = top();
    /** The Wizard's extra slot for a rank, or cantrip, from the school's curriculum. */
    const lesson = (rank: number) => {
      const legal = curriculumFor(build.subclass!, rank), name = schoolSpell(build.subclass!, rank, build.school).name;
      return h('div', { className: 'slot' }, picker(rank === 0 ? 'Curriculum cantrip' : `Rank ${rank}, curriculum slot`, name, [['Curriculum', legal.map((s): [string, string] => [s.name, rank > s.baseRank && rank > 0 ? `${s.name} (${s.baseRank})` : s.name])]],
        value => choose({ school: { ...build.school, [rank]: value } })), h('span', { className: 'feat-text' }, h('b', {}, 'Curriculum. '), spellText(spellNamed(name)!, rank || highest)));
    };
    const free = isSpontaneous(current), own = museSpell(current, build.subclass!), signs = signaturesOf(current, level, build.subclass!, build);
    /** The spell a Bard can cast with slots of any rank it fits. */
    const signature = (rank: string) => {
      const choices = knownSpells(current, level, build.subclass!, build)[Number(rank)], name = signs[Number(rank)];
      return name && row('Signature spell', picker(`Signature spell of rank ${rank}`, name, plain(choices), value => choose({ signatures: { ...build.signatures, [rank]: value } })), 'Can also be cast with slots of other ranks.');
    };
    const study = () => { const { studied = '' } = build, spec = spellNamed(studied); return h('section', {}, h('h4', {}, POLYMATH), row('Studied today', picker('Spell studied for the day', studied, [['', [['', 'Nothing'], ...studies(current, level).map((n): [string, string] => [n, n])]]], value => choose({ studied: value || undefined })), spec ? spellText(spec) : 'One more spell for the battle. A spell you know already becomes another signature spell.')); };
    return [h('p', { className: 'note' }, free ? `Pick the spells you know. Any slot can cast any of them of its rank.${level >= SIGNATURES_AT ? ' The signature spell of each rank also works with slots of other ranks.' : ''}` : 'Pick a spell for every slot. The same spell can fill several.'), current === 'Wizard' && thesis(),
      ...Object.entries(slotsFor(current, level, build.subclass!, build)).map(([rank, slots]) => {
        const chosen = slotList(current, Number(rank), slots, build.spells?.[rank], build.subclass), pool = spellsFor(current, Number(rank));
        // A Bard learns each spell once.
        const group = (title: string, at: number, test: (s: SpellSpec) => boolean): [string, [string, string][]] => [title, pool.filter(s => test(s) && !(free && s.name !== chosen[at] && (chosen.includes(s.name) || (rank === '1' && s.name === own)))).map(s => [s.name, s.baseRank < Number(rank) ? `${s.name} (${s.baseRank})` : s.name])];
        const harms = (s: SpellSpec) => s.aim === 'foe' && s.defense !== 'None';
        const taughtHere = rank === '1' && free && spellNamed(own);
        return h('section', {}, h('h4', {}, `Rank ${rank}${free ? `, ${slots} slots` : ''}`), taughtHere && h('p', { className: 'feat-text' }, h('b', {}, `${own}, from your muse. `), spellText(taughtHere)), chosen.map((name, i) => h('div', { className: 'slot' },
          picker(`Rank ${rank}, ${free ? 'spell' : 'slot'} ${i + 1}`, name, [group('Against foes', i, harms), group('Help and terrain', i, s => !harms(s))], value => choose({ spells: { ...build.spells, [rank]: swap(chosen, i, value) } })),
          h('span', { className: 'feat-text' }, spellText(spellNamed(name)!, Number(rank))))), taught.includes(Number(rank)) && lesson(Number(rank)), free && signature(rank));
      }),
      build.feats.includes(POLYMATH) && study(),
      h('section', {}, h('h4', {}, 'Cantrips'), h('p', { className: 'note' }, `${known.length} of ${limit} chosen.${fixed.length > 0 ? ` Always has ${fixed.join(' and ')}.` : ''}`), taught.includes(0) && lesson(0), cantripsFor(current).map(s => cantrip(s))),
      spare > 0 && h('section', {}, h('h4', {}, 'Adapted cantrips'), h('p', { className: 'note' }, `${borrowed.length} of ${spare} chosen, from another tradition. They count towards your cantrips.`), foreign.map(s => cantrip(s, true))),
      current === 'Animist' && apparitions()];
  };

  /** What the apparitions teach. The Animist casts these from slots of their own, in any order. */
  const apparitions = () => h('section', {}, h('h4', {}, 'Apparition spells'), h('p', { className: 'note' }, 'You always know these. Cast any of them with an apparition slot of its rank or higher. A primary apparition also gives you its vessel spell.'),
    attunedIn(build.choices!, level).map((a, i) => { const primary = i < (build.subclass === 'Medium' && level >= 9 ? 2 : 1); return h('div', { className: 'taught' }, h('h5', {}, a.name), [...(primary ? [a.vessel] : []), ...a.spells.slice(0, top() + 1)].map((name, at) => {
      const spec = spellNamed(name) ?? spellNamed(`${name} (Bear)`), quiet = QUIET_SPELLS[name], vessel = primary && at === 0, rank = at - (primary ? 1 : 0);
      return h('p', { className: 'feat-text' }, h('b', {}, `${name}, ${vessel ? 'vessel spell' : rank === 0 ? 'cantrip' : `rank ${rank}`}. `), quiet ? `No use in a battle here: ${quiet}.` : name === FOREST ? 'Turn into a beast from level 3, or an elemental from level 9.' : name === 'Shield' ? ACTION_TEXT.Shield.replace('Cantrip. ', '') : spec ? spellText(spec) : '');
    })); }));

  /** What the Wizard's thesis does to the slots. */
  const thesis = () => {
    const name = build.choices!.thesis, subclass = build.subclass!, box = (...content: (Node | string | false)[]) => h('section', {}, h('h4', {}, name), content);
    if (name === ATTUNEMENT) return box(h('p', { className: 'note' }, `The familiar gives you one more cantrip${level >= 7 ? ' and one more slot, three ranks below your highest' : ', and one more slot from level 7'}.`));
    if (name === BLENDING) {
      const { kept } = blendsOf(current, level, subclass, build), more = openBlends(current, level, subclass, build), label = ([from, to]: [number, number]) => `Two rank ${from} slots for one of rank ${to}`;
      return box(h('p', { className: 'note' }, level < 3 ? 'There is nothing to trade before level 3.' : 'Trade two slots of one rank for one slot up to two ranks higher.'),
        h('div', { className: 'plan-actions' }, kept.map((trade, i) => h('button', { className: 'on', title: 'Undo this trade', onClick: () => choose({ blend: kept.filter((_, j) => j !== i) }) }, `${label(trade)} ×`)),
          more.map(trade => h('button', { onClick: () => choose({ blend: [...kept, trade] }) }, label(trade)))));
    }
    if (name !== NEXUS) return false;
    const { staff } = staffOf(current, level, build), ranks = Array.from({ length: top() }, (_, i) => String(i + 1)), held = now.sheet.loadout.weapon.name === 'Staff';
    const set = (change: Build['staff']) => choose({ staff: { ...build.staff, ...change } }), charges = staff!.charge.reduce((sum, rank) => sum + rank, 0);
    return box(!held && h('p', { className: 'feat-why' }, 'Choose a staff as your main weapon to use it.'),
      row('Spell', picker('Spell in the staff', staff!.spell, plain(spellsFor(current, 1).map(s => s.name)), spell => set({ spell })), spellText(spellNamed(staff!.spell)!, 1)),
      row('Cantrip', picker('Cantrip in the staff', staff!.cantrip, plain(cantripsFor(current).map(s => s.name)), cantrip => set({ cantrip })), spellText(spellNamed(staff!.cantrip)!)),
      ...Array.from({ length: staffCharges(level) }, (_, i) => row(`Slot ${i + 1} given up`, picker(`Slot ${i + 1} given up for charges`, String(staff!.charge[i] ?? ''), [['', [['', 'None'], ...ranks.map((r): [string, string] => [r, `Rank ${r}`])]]],
        value => set({ charge: [...staff!.charge.slice(0, i), ...(value ? [Number(value)] : []), ...staff!.charge.slice(i + 1)] })), i === 0 && `Gives charges equal to its rank. The staff has ${charges}, and each casts its spell once.`)));
  };
  const top = () => Math.trunc((level + 1) / 2);

  // --- Tactics ---
  /** A Commander's folio, a slot for each tactic. The first ones are prepared. */
  const tactics = () => {
    const folio = folioFor(level, build.feats, build.tactics), ready = preparedCount(level, build.feats), kinds: TacticKind[] = ['Offensive', 'Mobility', 'Expert'];
    /** The folio with another tactic in a slot. One that is in it already trades places. */
    const placed = (i: number, name: string) => folio.map((n, j) => (j === i ? name : n === name ? folio[i] : n));
    const slot = (name: string, i: number) => {
      const t = tacticNamed(name)!, legal = TACTICS.filter(x => fitTactics(level, build.feats, placed(i, x.name)).errors.length === 0);
      return row(i < ready ? `Prepared ${i + 1}` : `Known ${i - ready + 1}`, picker(i < ready ? `Prepared tactic ${i + 1}` : `Known tactic ${i - ready + 1}`, name,
        kinds.map((kind): [string, [string, string][]] => [kind, legal.filter(x => x.kind === kind).map(x => [x.name, x.name])]), value => choose({ tactics: placed(i, value) })), h('span', {}, pips(t.cost), ` ${t.text}`, t.idle && h('b', {}, ` ${t.idle}`)));
    };
    return [h('p', { className: 'note' }, `Tactics let the party act on your turn. You know ${folioSize(level, build.feats)} and bring ${ready} of them into a battle. ${level < 7 ? 'Expert tactics come at level 7. ' : ''}A tactic that says reaction uses up one from each who answers, but one of them gets theirs for free each round.`),
      h('section', {}, h('h4', {}, 'Prepared'), folio.slice(0, ready).map(slot)),
      h('section', {}, h('h4', {}, 'Known, but not prepared'), h('p', { className: 'note' }, build.feats.includes('Adaptive Stratagem') ? 'Adaptive Stratagem can swap one of these in when a battle starts.' : 'The feat Adaptive Stratagem can swap one of these in when a battle starts.'), folio.slice(ready).map((name, i) => slot(name, i + ready)))];
  };

  // --- Features ---
  /** What each level adds, up to 20. */
  const progress = () => Array.from({ length: 20 }, (_, i) => i + 1).map(at => {
    const before = at > 1 ? chassisFor(current, at - 1, build.subclass).features : [], gained = chassisFor(current, at, build.subclass).features.filter(f => !before.includes(f));
    return gained.length > 0 && h('section', { className: at > shown ? 'ahead' : '' }, h('h4', {}, `Level ${at}`), h('p', {}, gained.join(', ')));
  });

  const PAGES: Record<Tab, () => (Node | string | false | null)[]> = { attributes, gear, skills, origins, feats, spells, tactics, progress };
  draw();
}
