import { CLASS_TEXT } from '../data/actions';
import { BUDGETS, DIFFICULTIES, type Difficulty, MAX_LEVEL, rostersFor } from '../rules/bestiary';
import { chassisFor } from '../rules/chassis';
import { signed } from '../rules/checks';
import type { Combatant } from '../rules/combatant';
import { DAMAGE_KINDS, resolveDefense } from '../rules/defenses';
import type { Build, Builds, Encounter } from '../rules/encounter';
import { type Defense, describeRange } from '../rules/knowledge';
import { DEFAULT_MODE, MODE_TEXT, modeKey, REACTION_MODES, type ReactionMode, reactionsOf } from '../rules/reactions';
import { featsFor, featSlots, MAX_FEAT_LEVEL, suggestedFeats, validateSelection } from '../rules/feats';
import { builtInCantrips, cantripChoices, cantripList, cantripsFor, describePreparation, isCaster, slotList, slotsFor, spellNamed, spellsFor } from '../rules/spells';
import { defaultSubclass, SUBCLASSES } from '../rules/subclasses';
import { CLASS_NAMES, type ClassName, DEFAULT_PARTY, type FeatActionCost, PARTY_SIZE } from '../rules/types';
import { afflictionStatus } from '../rules/afflictions';
import { conditionsOf, spellText } from './describe';
import { h, pips } from './dom';
import { openLegal } from './legal';

const dialog = () => document.querySelector<HTMLDialogElement>('#dialog')!;

/** Show content in the shared dialog. */
export function openDialog(className: string, ...content: (Node | string)[]): void {
  const box = dialog();
  box.className = className;
  // Browsers let a page refuse Esc only once, so the opening windows switch it off.
  box.setAttribute('closedby', className.split(' ').includes('first') ? 'none' : 'closerequest');
  box.replaceChildren(...content);
  if (!box.open) box.showModal();
}
export const closeDialog = () => dialog().close();
export const dialogOpen = () => dialog().open;

/** A dialog's title row with its Close button. */
export const heading = (title: string, ...extra: Node[]) => h('header', { className: 'sheet-head' }, h('h2', {}, title), ...extra,
  h('button', { className: 'close', ariaLabel: 'Close', onClick: closeDialog }, 'Close'));
const stat = (label: string, value: string | number) => h('div', { className: 'stat' }, h('dt', {}, label), h('dd', {}, value));

/** Feats that are legal choices but have nothing to act on in a single battle. */
const NO_EFFECT: Record<string, string> = {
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

/** The feats that still fit, in order, for a level and subclass. */
export function fitFeats(className: string, level: number, names: string[], subclass: string): string[] {
  const kept: string[] = [];
  for (const name of names) if (validateSelection(className, level, [...kept, name], subclass).valid) kept.push(name);
  return kept;
}

/** The chosen subclass, or the default when none or an unknown one is saved. */
export const subclassOf = (name: string, builds: Builds): string =>
  SUBCLASSES[name]?.some(s => s.name === builds[name]?.subclass) ? builds[name].subclass! : defaultSubclass(name);

/** The chosen spells that still fit a level and subclass. Empty slots are filled with suggestions. */
function fitSpells(name: string, level: number, subclass: string, { spells = {}, cantrips }: Partial<Build>): Pick<Build, 'spells' | 'cantrips'> {
  if (!isCaster(name)) return {};
  const kept = Object.entries(slotsFor(name, level, subclass)).map(([rank, slots]): [string, string[]] => {
    const legal = new Set(spellsFor(name, Number(rank)).map(s => s.name));
    return [rank, (spells[rank] ?? []).filter(s => legal.has(s)).slice(0, slots)];
  }).filter(([, list]) => list.length > 0);
  const legal = new Set(cantripsFor(name).map(s => s.name));
  return { ...(kept.length > 0 && { spells: Object.fromEntries(kept) }), ...(cantrips && { cantrips: [...new Set(cantrips)].filter(s => legal.has(s)).slice(0, cantripChoices(name)) }) };
}

/** The saved party, or the default when it is not five different classes. */
export const partyOf = (saved?: readonly string[]): string[] =>
  saved?.length === PARTY_SIZE && new Set(saved).size === PARTY_SIZE && saved.every(name => (CLASS_NAMES as readonly string[]).includes(name)) ? [...saved] : [...DEFAULT_PARTY];

/** Subclass, feats and spells for every class: hand-picked where the player chose them, suggested otherwise. */
export function partyBuilds(level: number, builds: Builds, custom: string[]): Builds {
  return Object.fromEntries(CLASS_NAMES.map(name => {
    const subclass = subclassOf(name, builds);
    return [name, { subclass, feats: custom.includes(name) ? fitFeats(name, level, builds[name]?.feats ?? [], subclass) : suggestedFeats(name, level, subclass), ...fitSpells(name, level, subclass, builds[name] ?? {}) }];
  }));
}

/** Class feat slots the party has not filled. */
export const openSlots = (level: number, builds: Builds, party: readonly string[]): number =>
  party.reduce((sum, name) => sum + featSlots(name, level).length - builds[name].feats.length, 0);

interface PartyOptions { level: number; builds: Builds; custom: string[]; party: string[]; hero: ClassName; onApply: (builds: Builds, custom: string[], party: string[]) => void; portrait: (name: string) => HTMLElement; /** Set while preparing a battle, to return there instead of restarting one. */ onBack?: () => void }

/** The party sheets: statistics to level 20 and feat choices to level 10. */
export function openParty({ level, builds, custom, party, hero, onApply, portrait, onBack }: PartyOptions): void {
  const draft = partyBuilds(level, builds, custom), picked = new Set(custom), members = [...party];
  let current = hero, preview = level, tab: 'feats' | 'spells' | 'progress' = 'feats';
  let changed = false;

  const draw = () => {
    const scroll = dialog().querySelector('.feat-list')?.scrollTop ?? 0;
    const c = chassisFor(current, preview, draft[current].subclass);
    const slots = Object.values(c.spellSlots);
    if (tab === 'spells' && !isCaster(current)) tab = 'feats';
    openDialog(`sheet party${onBack ? ' first' : ''}`,
      heading('Party', h('div', { className: 'tabs', role: 'tablist' }, CLASS_NAMES.map(name =>
        h('button', { className: `${name === current ? 'on' : ''}${members.includes(name) ? '' : ' away'}`, title: members.includes(name) ? '' : 'Not in the party', role: 'tab', ariaSelected: String(name === current), onClick: () => { current = name; draw(); } }, name)))),
      h('div', { className: 'sheet-body' },
        h('section', { className: 'summary' },
          h('div', { className: 'identity' }, portrait(current), h('div', {}, h('h3', {}, current), h('p', {}, CLASS_TEXT[current]))),
          membership(),
          SUBCLASSES[current] && subclassPicker(),
          h('div', { className: 'stepper' },
            h('button', { ariaLabel: 'Lower level', disabled: preview === 1, onClick: () => { preview--; draw(); } }, '−'),
            h('strong', {}, `Level ${preview}`),
            h('button', { ariaLabel: 'Higher level', disabled: preview === 20, onClick: () => { preview++; draw(); } }, '+')),
          h('dl', { className: 'stats' }, stat('HP', c.maxHp), stat('AC', c.ac), stat('Speed', c.speed), stat('Attack', signed(c.attack)),
            stat('Fortitude', signed(c.fort)), stat('Reflex', signed(c.reflex)), stat('Will', signed(c.will)), stat('Perception', signed(c.perception))),
          h('dl', { className: 'stats abilities' }, stat('Str', signed(c.str)), stat('Dex', signed(c.dex)), stat('Con', signed(c.con)),
            stat('Int', signed(c.int)), stat('Wis', signed(c.wis)), stat('Cha', signed(c.cha))),
          c.spellDc > 0 && slots.length > 0 && h('p', { className: 'slots' }, `Spell DC ${c.spellDc}, spell attack ${signed(c.spellAttack)}. Slots by rank: ${slots.join(', ')}.`)),
        h('section', { className: 'choices' },
          h('div', { className: 'tabs small' },
            h('button', { className: tab === 'feats' ? 'on' : '', onClick: () => { tab = 'feats'; draw(); } }, 'Class feats'),
            isCaster(current) && h('button', { className: tab === 'spells' ? 'on' : '', onClick: () => { tab = 'spells'; draw(); } }, 'Spells'),
            h('button', { className: tab === 'progress' ? 'on' : '', onClick: () => { tab = 'progress'; draw(); } }, 'Class features')),
          tab === 'feats' ? feats() : tab === 'spells' ? spells() : h('ul', { className: 'feat-list features' }, c.features.map(f => h('li', {}, f))))),
      h('footer', { className: 'sheet-foot' },
        onBack && h('button', { onClick: onBack }, 'Back'),
        h('button', { onClick: () => { picked.clear(); Object.assign(draft, partyBuilds(level, draft, [])); changed = true; draw(); } }, 'Use suggested feats for everyone'),
        h('span', { className: 'spacer' }),
        h('button', { className: 'primary', disabled: !changed, onClick: () => { if (!onBack) closeDialog(); onApply(draft, [...picked], members); } }, onBack ? 'Save' : 'Save and restart battle')));
    if (onBack) dialog().querySelector('.close')!.remove();
    const list = dialog().querySelector('.feat-list');
    if (list) list.scrollTop = scroll;
  };

  /** Whether this class is in the party, and who it would replace. */
  const membership = () => {
    if (members.includes(current)) return h('p', { className: 'member' }, 'In the party.');
    const out = h('select', { ariaLabel: 'Hero to replace' }, members.map(name => h('option', { value: name }, name)));
    return h('div', { className: 'member' }, h('span', {}, 'Replace'), out,
      h('button', { onClick: () => { members[members.indexOf(out.value)] = current; changed = true; draw(); } }, 'Join party'));
  };

  const LABELS: Record<string, string> = { Magus: 'Hybrid study', Cleric: 'Doctrine and font', Fighter: 'Weapons', Rogue: 'Racket', Druid: 'Order' };
  const subclassPicker = () => {
    const build = draft[current];
    return h('label', { className: 'subclass' },
      h('span', {}, LABELS[current]),
      h('select', { onChange: (event: Event) => {
        build.subclass = (event.target as HTMLSelectElement).value;
        Object.assign(draft, partyBuilds(level, draft, [...picked]));
        changed = true;
        draw();
      } }, SUBCLASSES[current].map(s => h('option', { value: s.name, selected: s.name === build.subclass }, s.name))),
      h('small', {}, SUBCLASSES[current].find(s => s.name === build.subclass)!.text));
  };

  const feats = () => {
    const subclass = draft[current].subclass!, picks = draft[current].feats, total = featSlots(current, level).length;
    return h('div', { className: 'feat-list' },
      h('p', { className: 'note' }, total === 0 ? 'The first class feat comes at level 2.' : `${picks.length} of ${total} chosen for level ${level}.`),
      featsFor(current, MAX_FEAT_LEVEL).map(feat => {
        const chosen = picks.includes(feat.name);
        const { valid, errors } = validateSelection(current, level, [...picks, feat.name], subclass);
        const toggle = () => {
          draft[current].feats = chosen ? fitFeats(current, level, picks.filter(p => p !== feat.name), subclass) : [...picks, feat.name];
          picked.add(current);
          changed = true;
          draw();
        };
        return h('label', { className: `feat ${chosen ? 'picked' : valid ? '' : 'locked'}` },
          h('input', { type: 'checkbox', checked: chosen, disabled: !chosen && !valid, onChange: toggle }),
          h('span', { className: 'feat-name' }, feat.name, costMark(feat.actionCost)),
          h('span', { className: 'feat-level' }, `Level ${feat.level}`),
          h('span', { className: 'feat-text' }, feat.description),
          NO_EFFECT[feat.name] && h('span', { className: 'feat-why' }, NO_EFFECT[feat.name]),
          // The count above already says when the slots are full.
          !chosen && !valid && !errors[0].startsWith('No class feat slot') && h('span', { className: 'feat-why' }, errors[0].replace(`${feat.name}: `, '')));
      }));
  };

  /** Cantrips to choose from, then a spell for each slot. */
  const spells = () => {
    const build = draft[current], known = cantripList(current, build.cantrips), limit = cantripChoices(current), fixed = builtInCantrips(current);
    const pick = (change: () => void) => { change(); changed = true; draw(); };
    return h('div', { className: 'feat-list spell-list' },
      ...Object.entries(slotsFor(current, level, build.subclass!)).map(([rank, slots]) => {
        const chosen = slotList(current, Number(rank), slots, build.spells?.[rank]), pool = spellsFor(current, Number(rank));
        return h('section', {}, h('h4', {}, `Rank ${rank}`), chosen.map((name, i) => h('label', { className: 'slot' },
          h('select', { ariaLabel: `Rank ${rank}, slot ${i + 1}`, onChange: (event: Event) => pick(() => {
            chosen[i] = (event.target as HTMLSelectElement).value;
            build.spells = { ...build.spells, [rank]: chosen };
          }) }, pool.map(s => h('option', { value: s.name, selected: s.name === name }, s.name))),
          h('span', { className: 'feat-text' }, spellText(spellNamed(name)!, Number(rank))))));
      }),
      h('section', {}, h('h4', {}, 'Cantrips'), h('p', { className: 'note' }, `${known.length} of ${limit} chosen.${fixed.length > 0 ? ` Always has ${fixed.join(' and ')}.` : ''}`),
        cantripsFor(current).map(spec => {
          const on = known.includes(spec.name), full = !on && known.length >= limit;
          return h('label', { className: `feat ${on ? 'picked' : full ? 'locked' : ''}` },
            h('input', { type: 'checkbox', checked: on, disabled: full, onChange: () => pick(() => { build.cantrips = on ? known.filter(n => n !== spec.name) : [...known, spec.name]; }) }),
            h('span', { className: 'feat-name' }, spec.name, pips(spec.actions)), h('span', {}), h('span', { className: 'feat-text' }, spellText(spec)));
        })),
      h('button', { className: 'reset', disabled: !build.spells && !build.cantrips, onClick: () => pick(() => { delete build.spells; delete build.cantrips; }) }, 'Use suggested spells'));
  };
  draw();
}

/** Everything about one combatant. */
export function openUnit(battle: Encounter, unit: Combatant, picture: HTMLElement): void {
  const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
  const monster = unit.monster;
  const defenses = monster ? DAMAGE_KINDS.map(kind => {
    const change = resolveDefense(monster.speciesName, kind, 100) - 100;
    return change === -100 ? `Immune to ${kind.toLowerCase()}` : change > 0 ? `Weak to ${kind.toLowerCase()} ${change}` : change < 0 ? `Resists ${kind.toLowerCase()} ${-change}` : '';
  }).filter(Boolean) : [];
  const spells = describePreparation(battle, unit), known = (stat: Defense) => describeRange(battle.estimate(unit, stat), stat === 'ac' ? String : signed);
  openDialog('sheet unit', heading(unit.name),
    h('div', { className: 'unit-body' },
      h('div', { className: 'identity' }, picture, h('div', {},
        h('p', {}, monster ? `Level ${monster.level} creature` : `Level ${battle.level}${unit.subclass ? `, ${unit.subclass}` : ''}`),
        h('p', { className: 'conditions' }, conditions.length > 0 ? conditions.join(', ') : 'No conditions'))),
      h('dl', { className: 'stats' }, stat('HP', `${unit.hp}/${unit.maxHp}`), stat('AC', known('ac')), stat('Attack', signed(unit.toHit)), stat('Speed', unit.speed),
        stat('Fortitude', known('fort')), stat('Reflex', known('reflex')), stat('Will', known('will')), stat('Initiative', unit.initiative)),
      !battle.knows(unit) && h('p', { className: 'note' }, 'Your rolls narrow down AC and saves. Recall Knowledge reveals them.'),
      defenses.length > 0 && h('p', { className: 'note' }, defenses.join(', ')),
      monster && h('section', {}, h('h3', {}, 'Strikes'), h('ul', { className: 'plain' }, monster.attacks.map(a =>
        h('li', {}, h('strong', {}, `${a.name} ${signed(a.attackBonus)}`), ` ${a.dice}d${a.sides}${a.bonus ? signed(a.bonus) : ''} ${a.damageType}, ${a.reach ? `reach ${a.reach} feet` : `range ${a.rangeIncrement} feet`}${a.effect ? `. ${a.effect}` : ''}`)))),
      monster && monster.abilities.length > 0 && h('section', {}, h('h3', {}, 'Abilities'), h('ul', { className: 'plain' }, monster.abilities.map(a =>
        h('li', {}, h('strong', {}, a.name), ` ${a.description}`)))),
      spells && h('section', {}, h('h3', {}, 'Prepared spells'), h('p', {}, spells)),
      unit.build && h('section', {}, h('h3', {}, 'Class feats'), unit.build.selectedFeats.length === 0 ? h('p', {}, 'None chosen. Open Party to pick some.')
        : h('ul', { className: 'plain' }, unit.build.selectedFeats.map(f => h('li', {}, h('strong', {}, f.name), ` ${f.description}`)))),
      monster && h('p', { className: 'note' }, h('a', { href: monster.sourceUrl, target: '_blank', rel: 'noreferrer' }, 'Stat block on Archives of Nethys'))));
}

/** The whole battle log, newest first. */
export function openLog(battle: Encounter, onExport: () => void): void {
  openDialog('sheet log', heading('Battle log', h('button', { onClick: onExport }, 'Export replay')),
    h('ol', { className: 'log-lines' }, [...battle.history].reverse().map(line => h('li', { className: lineClass(line) }, lineText(line)))));
}

/** Degrees of success as words. */
export const lineText = (line: string) => line.replace(/\bCritical(Success|Failure)\b/g, (_, degree: string) => `Critical ${degree.toLowerCase()}`);

export const lineClass = (line: string) => line.startsWith('Round ') ? 'turn' : line.startsWith('d20 ') ? 'roll' : line.includes(' −') ? 'harm' : line.startsWith('Restored') ? 'mend' : '';

interface PickOptions { party: string[]; first: boolean; portrait: (name: string) => HTMLElement; onFeats: (party: string[]) => void; onDone: (party: string[]) => void }

/** Who stands in front when the party lines up, first to last. */
const VANGUARD = ['Guardian', 'Fighter', 'Magus', 'Rogue', 'Investigator', 'Druid', 'Cleric', 'Wizard'];
/** The starting places, front to back. */
const SEATS = [0, 3, 1, 2, 4];

/** Put the sturdiest heroes in the front starting places. */
export function lineUp(party: readonly string[]): string[] {
  const placed: string[] = [];
  [...party].sort((a, b) => VANGUARD.indexOf(a) - VANGUARD.indexOf(b)).forEach((name, i) => { placed[SEATS[i]] = name; });
  return placed;
}

/** Choose the five heroes. */
export function openPick({ party, first, portrait, onFeats, onDone }: PickOptions): void {
  let chosen = [...party];
  const draw = () => {
    const full = chosen.length === PARTY_SIZE;
    openDialog(`sheet setup${first ? ' first' : ''}`,
      first ? h('header', { className: 'title' }, h('h1', {}, 'PF2 Tactics'), h('p', {}, 'Choose your five heroes.')) : heading('Choose your party'),
      h('div', { className: 'heroes' }, CLASS_NAMES.map(name => {
        const on = chosen.includes(name);
        return h('button', { className: `hero${on ? ' on' : ''}`, ariaPressed: String(on), disabled: full && !on, onClick: () => { chosen = on ? chosen.filter(n => n !== name) : [...chosen, name]; draw(); } },
          portrait(name), h('span', {}, h('b', {}, name), h('small', {}, CLASS_TEXT[name])));
      })),
      h('footer', { className: 'sheet-foot' },
        h('span', { className: 'spacer' }, full ? 'To swap someone, take a hero out first.' : `${chosen.length} of ${PARTY_SIZE} chosen.`),
        h('button', { disabled: !full, onClick: () => onFeats(lineUp(chosen)) }, 'Feats and spells'),
        h('button', { className: 'primary', disabled: !full, onClick: () => onDone(lineUp(chosen)) }, 'Choose a battle')), finePrint(draw));
  };
  draw();
}

const finePrint = (onBack: () => void) => h('footer', { className: 'fine-print' }, h('span', {}, 'A free, unofficial fan game using Paizo\'s Community Use Policy. Not published or endorsed by Paizo.'), h('button', { onClick: () => openLegal(onBack) }, 'Legal and credits'));

const THREATS: Record<Difficulty, string> = {
  Moderate: 'A real fight that the party should win.', Severe: 'The hardest fight most parties can expect to win.', Extreme: 'An even match. The party may well lose.',
};

interface SetupOptions {
  level: number; difficulty: Difficulty; mapName: string; maps: { name: string; title: string; region: string }[];
  mapsFor: (level: number, difficulty: Difficulty) => string[]; defaultMap: (level: number, difficulty: Difficulty) => string;
  first: boolean; party: string[]; onParty: () => void; onStart: (level: number, difficulty: Difficulty, map: string) => void; portrait: (name: string) => HTMLElement;
}

/** Choose a battle: a level, a difficulty and any battlefield that fits. */
export function openSetup({ level, difficulty, mapName, maps, mapsFor, defaultMap, first, party, onParty, onStart, portrait }: SetupOptions): void {
  let map = mapName;
  const draw = () => {
    const allowed = mapsFor(level, difficulty), rosters = rostersFor(level, difficulty);
    if (!allowed.includes(map)) map = defaultMap(level, difficulty);
    openDialog(`sheet setup${first ? ' first' : ''}`,
      first ? h('header', { className: 'title' }, h('h1', {}, 'PF2 Tactics'), h('p', {}, 'Choose a battle.')) : heading('Choose a battle'),
      h('div', { className: 'setup-body' },
        h('section', { className: 'terms' },
          h('h3', {}, 'Party level'),
          h('div', { className: 'segments levels', role: 'group', ariaLabel: 'Party level' }, Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map(n =>
            h('button', { className: n === level ? 'on' : '', ariaPressed: String(n === level), onClick: () => { level = n; map = defaultMap(n, difficulty); draw(); } }, n))),
          h('h3', {}, 'Difficulty'),
          h('div', { className: 'segments', role: 'group', ariaLabel: 'Difficulty' }, DIFFICULTIES.map(d =>
            h('button', { className: d === difficulty ? 'on' : '', ariaPressed: String(d === difficulty), onClick: () => { difficulty = d; draw(); } }, d))),
          h('p', { className: 'note' }, `${THREATS[difficulty]} About ${BUDGETS[difficulty]} XP.`),
          h('label', { className: 'field' }, 'Battlefield', h('select', { onChange: (event: Event) => { map = (event.target as HTMLSelectElement).value; } },
            maps.filter(m => allowed.includes(m.name)).map(m => h('option', { value: m.name, selected: m.name === map }, `${m.title}, ${m.region}`)))),
          h('div', { className: 'field' }, h('span', {}, 'Party'), h('div', { className: 'roster' }, h('span', {}, party.join(', ')), h('button', { onClick: onParty }, 'Change')))),
        h('section', { className: 'brief' }, h('h3', {}, 'One of these, at random'),
          h('ul', { className: 'foes' }, rosters.map(r => {
            const counts = new Map<string, number>();
            for (const { speciesName } of r.enemies) counts.set(speciesName, (counts.get(speciesName) ?? 0) + 1);
            return h('li', {}, h('span', { className: 'faces' }, [...counts.keys()].map(portrait)),
              h('span', {}, h('b', {}, r.title), h('small', {}, [...counts].map(([name, count]) => (count > 1 ? `${count} × ${name}` : name)).join(', '))));
          })),
          h('button', { className: 'primary', onClick: () => { closeDialog(); onStart(level, difficulty, map); } }, 'Start battle'))),
      finePrint(draw));
  };
  draw();
}

/** Choose how each hero uses each reaction. Changes apply at once. */
export function openReactions(battle: Encounter, modes: Record<string, ReactionMode>, portrait: (name: string) => HTMLElement, onChange: () => void): void {
  const heroes = battle.order.filter(u => !u.hostile).map(unit => ({ unit, reactions: reactionsOf(unit) })).filter(x => x.reactions.length > 0);
  const every = heroes.flatMap(({ unit, reactions }) => reactions.map(r => modeKey(unit.name, r.name)));
  const draw = () => {
    const scroll = dialog().querySelector('.reactions-body')?.scrollTop ?? 0;
    const row = (label: string, text: string, keys: string[]) => {
      const current = new Set(keys.map(key => modes[key] ?? DEFAULT_MODE));
      return h('div', { className: 'reaction' }, h('span', {}, h('b', {}, label), h('small', {}, text)),
        h('div', { className: 'segments', role: 'group', ariaLabel: label }, REACTION_MODES.map(mode => {
          const on = current.size === 1 && current.has(mode);
          return h('button', { className: on ? 'on' : '', ariaPressed: String(on), title: MODE_TEXT[mode], onClick: () => { for (const key of keys) modes[key] = mode; onChange(); draw(); } }, mode);
        })));
    };
    openDialog('sheet reactions', heading('Reactions'),
      h('div', { className: 'reactions-body' },
        h('dl', { className: 'keys' }, REACTION_MODES.map(mode => h('div', {}, h('dt', {}, mode), h('dd', {}, MODE_TEXT[mode])))),
        row('All reactions', 'Sets every one below.', every),
        heroes.map(({ unit, reactions }) => h('section', {}, h('h3', {}, portrait(unit.name), unit.name), reactions.map(r => row(r.name, r.text, [modeKey(unit.name, r.name)]))))));
    dialog().querySelector('.reactions-body')!.scrollTop = scroll;
  };
  draw();
}
