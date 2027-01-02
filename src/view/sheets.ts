import { CLASS_TEXT } from '../data/actions';
import { BUDGETS, DIFFICULTIES, type Difficulty, MAX_LEVEL, rostersFor } from '../rules/bestiary';
import { resolve, skillBonus } from '../rules/character';
import { signed } from '../rules/checks';
import type { Combatant } from '../rules/combatant';
import { DAMAGE_KINDS, resolveDefense } from '../rules/defenses';
import type { Encounter } from '../rules/encounter';
import { type Defense, describeRange } from '../rules/knowledge';
import { DEFAULT_MODE, MODE_TEXT, modeKey, REACTION_MODES, type ReactionMode, reactionsOf } from '../rules/reactions';
import { ARMOR_RUNES, describeWeapon, WEAPON_RUNES } from '../rules/gear';
import { automaticBonuses } from '../rules/chassis';
import { GENERAL_FEATS, HUMAN_FEATS, SKILL_FEATS } from '../rules/origins';
import { RANK_NAMES, SKILLS } from '../rules/skills';
import { describePreparation } from '../rules/spells';
import { insight } from '../rules/bard';
import { isSpontaneous } from '../rules/repertoire';
import { CLASS_NAMES, DEFAULT_PARTY, PARTY_SIZE } from '../rules/types';
import { afflictionStatus } from '../rules/afflictions';
import { conditionsOf } from './describe';
import { h } from './dom';
import { installButton } from './install';
import { link, openLegal, REPO } from './legal';
import { usingTouch } from './touch';

const dialog = () => document.querySelector<HTMLDialogElement>('#dialog')!;

const CONTROLS = 'button, select, input';
/** The control the player used last in the dialog. Safari doesn't focus buttons, so focus can't tell. */
let used: Element | null = null;
const noteUse = (event: Event) => { used = (event.target as Element).closest(CONTROLS) ?? used; };

/** Show content in the shared dialog. */
export function openDialog(className: string, ...content: (Node | string)[]): void {
  const box = dialog();
  box.className = className;
  // Browsers let a page refuse Esc only once, so the opening windows switch it off.
  box.setAttribute('closedby', className.split(' ').includes('first') ? 'none' : 'closerequest');
  // Adding the same listener again does nothing.
  for (const type of ['click', 'change']) box.addEventListener(type, noteUse, true);
  box.replaceChildren(...content);
  if (!box.open) box.showModal();
  // On a phone a row of tabs can be wider than the screen.
  for (const tab of box.querySelectorAll<HTMLElement>('.tabs .on')) { const row = tab.parentElement!; row.scrollLeft = tab.offsetLeft - row.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2; }
}
export const closeDialog = () => dialog().close();
export const dialogOpen = () => dialog().open;

/** What a control is called, to find it again after its dialog is redrawn. */
const nameOf = (control: Element): string => [control.tagName, control.closest('[role=group]')?.getAttribute('aria-label'),
  control.getAttribute('aria-label') ?? (control.closest('label')?.querySelector('.feat-name') ?? control).firstChild?.textContent].join('|');
const namesakes = (control: Element, name = nameOf(control)): Element[] => [...dialog().querySelectorAll(CONTROLS)].filter(c => nameOf(c) === name);

/**
 * Remember how far these parts of the dialog are scrolled, and where the control in use is. The result, called after a redraw,
 * scrolls them back and keeps that control under the pointer, even if something above it grew or shrank.
 */
export function keepPlace(...parts: string[]): () => void {
  const find = () => parts.flatMap(part => [...dialog().querySelectorAll(part)]);
  const places = find().map(part => [part.scrollLeft, part.scrollTop]);
  const control = used && dialog().contains(used) ? used : null, name = control ? nameOf(control) : '', nth = control ? namesakes(control, name).indexOf(control) : 0;
  const top = control?.getBoundingClientRect().top ?? 0, focused = control !== null && document.activeElement === control;
  return () => {
    const now = find();
    if (now.length === places.length) now.forEach((part, i) => { [part.scrollLeft, part.scrollTop] = places[i]; });
    const again = control && namesakes(control, name)[nth];
    if (!again) return;
    for (const part of now) {
      if (!part.contains(again)) continue;
      // The interface can be enlarged, but scrolling counts in its own pixels.
      const scale = part.getBoundingClientRect().height / (part as HTMLElement).offsetHeight || 1;
      part.scrollTop += (again.getBoundingClientRect().top - top) / scale;
    }
    // On a phone, focusing a list could open it again.
    if (focused && !usingTouch()) (again as HTMLElement).focus({ preventScroll: true });
  };
}

/** A dialog's title row with its Close button. */
export const heading = (title: string, ...extra: Node[]) => h('header', { className: 'sheet-head' }, h('h2', {}, title), ...extra,
  h('button', { className: 'close', ariaLabel: 'Close', onClick: closeDialog }, 'Close'));
export const stat = (label: string, value: string | number) => h('div', { className: 'stat' }, h('dt', {}, label), h('dd', {}, value));

/** The saved party, or the default when it is not five different classes. */
export const partyOf = (saved?: readonly string[]): string[] =>
  saved?.length === PARTY_SIZE && new Set(saved).size === PARTY_SIZE && saved.every(name => (CLASS_NAMES as readonly string[]).includes(name)) ? [...saved] : [...DEFAULT_PARTY];

/** Everything about one combatant. */
export function openUnit(battle: Encounter, unit: Combatant, picture: HTMLElement): void {
  const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
  const monster = unit.monster;
  const defenses = monster ? DAMAGE_KINDS.map(kind => {
    const change = resolveDefense(monster.speciesName, kind, 100) - 100;
    return change === -100 ? `Immune to ${kind.toLowerCase()}` : change > 0 ? `Weak to ${kind.toLowerCase()} ${change}` : change < 0 ? `Resists ${kind.toLowerCase()} ${-change}` : '';
  }).filter(Boolean) : [];
  const sheet = unit.build && resolve(unit.name, battle.level, battle.builds[unit.name]).sheet;
  const list = (title: string, items: { name: string; text: string }[]) => items.length > 0 && h('section', {}, h('h3', {}, title), h('ul', { className: 'plain' }, items.map(x => h('li', {}, h('strong', {}, x.name), ` ${x.text}`))));
  const runes = [...WEAPON_RUNES.filter(r => unit.weaponRunes.includes(r.name)), ...ARMOR_RUNES.filter(r => unit.armorRunes.includes(r.name))];
  const spells = describePreparation(battle, unit), known = (stat: Defense) => describeRange(battle.estimate(unit, stat), stat === 'ac' ? String : signed);
  openDialog('sheet unit', heading(unit.name),
    h('div', { className: 'unit-body' },
      h('div', { className: 'identity' }, picture, h('div', {},
        h('p', {}, monster ? `Level ${monster.level} creature` : `Level ${battle.level}${unit.subclass ? `, ${unit.subclass}` : ''}`),
        h('p', { className: 'conditions' }, conditions.length > 0 ? conditions.join(', ') : 'No conditions'))),
      h('dl', { className: 'stats' }, stat('HP', battle.hpText(unit)), stat('AC', known('ac')), stat('Attack', signed(unit.toHit)), stat('Speed', battle.speedOf(unit)),
        stat('Fortitude', known('fort')), stat('Reflex', known('reflex')), stat('Will', known('will')), stat('Initiative', unit.initiative)),
      !battle.knows(unit) && h('p', { className: 'note' }, 'Your rolls narrow down AC and saves. Recall Knowledge reveals them, and its exact HP.'),
      monster && !battle.knows(unit) && insight(battle, unit) && h('p', { className: 'note' }, `${insight(battle, unit)}.`),
      defenses.length > 0 && h('p', { className: 'note' }, defenses.join(', ')),
      monster && h('section', {}, h('h3', {}, 'Strikes'), h('ul', { className: 'plain' }, monster.attacks.map(a =>
        h('li', {}, h('strong', {}, `${a.name} ${signed(a.attackBonus)}`), ` ${a.dice}d${a.sides}${a.bonus ? signed(a.bonus) : ''} ${a.damageType}, ${a.reach ? `reach ${a.reach} feet` : `range ${a.rangeIncrement} feet`}${a.effect ? `. ${a.effect}` : ''}`)))),
      monster && monster.abilities.length > 0 && h('section', {}, h('h3', {}, 'Abilities'), h('ul', { className: 'plain' }, monster.abilities.map(a =>
        h('li', {}, h('strong', {}, a.name), ` ${a.description}`)))),
      sheet && list('Gear', [sheet.loadout.weapon, ...(sheet.loadout.offhand ? [sheet.loadout.offhand] : [])].map(w => ({ name: w.name, text: describeWeapon(w, automaticBonuses(battle.level).dice) }))
        .concat(unit.shieldMax > 0 ? [{ name: 'Steel shield', text: `Hardness ${unit.hardness}, ${unit.shieldHp} of ${unit.shieldMax} Hit Points.` }] : [], [{ name: sheet.armor.name, text: `Worn, for AC ${sheet.ac}.` }], runes)),
      sheet && h('section', {}, h('h3', {}, 'Skills'), h('p', {}, SKILLS.filter(s => sheet.ranks[s]).map(s => `${s} ${signed(skillBonus(sheet, s))} (${RANK_NAMES[sheet.ranks[s]!].toLowerCase()})`).join(', '))),
      spells && h('section', {}, h('h3', {}, isSpontaneous(unit.name) ? 'Repertoire' : 'Prepared spells'), h('p', {}, spells)),
      unit.build && h('section', {}, h('h3', {}, 'Class feats'), unit.build.selectedFeats.length === 0 ? h('p', {}, 'None chosen. Open Party to pick some.')
        : h('ul', { className: 'plain' }, unit.build.selectedFeats.map(f => h('li', {}, h('strong', {}, f.name), ` ${f.description}`)))),
      sheet && list('Ancestry and general feats', [...HUMAN_FEATS, ...GENERAL_FEATS].filter(f => sheet.extras.includes(f.name))), sheet && list('Skill feats', SKILL_FEATS.filter(f => sheet.extras.includes(f.name))),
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
const VANGUARD = ['Guardian', 'Champion', 'Fighter', 'Commander', 'Magus', 'Monk', 'Rogue', 'Investigator', 'Ranger', 'Druid', 'Kineticist', 'Animist', 'Bard', 'Cleric', 'Wizard'];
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
        h('button', { disabled: !full, onClick: () => onFeats(lineUp(chosen)) }, 'Customize heroes'),
        h('button', { className: 'primary', disabled: !full, onClick: () => onDone(lineUp(chosen)) }, 'Choose a battle')), finePrint(draw));
  };
  draw();
}

const finePrint = (onBack: () => void) => h('footer', { className: 'fine-print' }, h('span', {}, 'A free, unofficial fan game using Paizo\'s Community Use Policy. Not published or endorsed by Paizo.', h('br'), 'The game is open source: ', link('see the code on GitHub', REPO), '.'), installButton(), h('button', { onClick: () => openLegal(onBack) }, 'Legal and credits'));

const THREATS: Record<Difficulty, string> = {
  Moderate: 'A real fight that the party should win.', Severe: 'The hardest fight most parties can expect to win.', Extreme: 'An even match. The party may well lose.',
};

interface SetupOptions {
  level: number; difficulty: Difficulty; mapName: string; maps: { name: string; title: string; region: string }[];
  defaultMap: (level: number) => string;
  first: boolean; party: () => string[]; onParty: () => void; /** Edit the heroes at a level, then come back. */ onBuilds: (level: number, back: () => void) => void; onStart: (level: number, difficulty: Difficulty, map: string) => void; portrait: (name: string) => HTMLElement;
}

/** Choose a battle: a level, a difficulty and a kind of battlefield. */
export function openSetup({ level, difficulty, mapName, maps, defaultMap, first, party, onParty, onBuilds, onStart, portrait }: SetupOptions): void {
  let map = mapName;
  const draw = () => {
    const rosters = rostersFor(level, difficulty);
    openDialog(`sheet setup${first ? ' first' : ''}`,
      first ? h('header', { className: 'title' }, h('h1', {}, 'PF2 Tactics'), h('p', {}, 'Choose a battle.')) : heading('Choose a battle'),
      h('div', { className: 'setup-body' },
        h('section', { className: 'terms' },
          h('h3', {}, 'Party level'),
          h('div', { className: 'segments levels', role: 'group', ariaLabel: 'Party level' }, Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).map(n =>
            h('button', { className: n === level ? 'on' : '', ariaPressed: String(n === level), onClick: () => { level = n; map = defaultMap(n); draw(); } }, n))),
          h('h3', {}, 'Difficulty'),
          h('div', { className: 'segments', role: 'group', ariaLabel: 'Difficulty' }, DIFFICULTIES.map(d =>
            h('button', { className: d === difficulty ? 'on' : '', ariaPressed: String(d === difficulty), onClick: () => { difficulty = d; draw(); } }, d))),
          h('p', { className: 'note' }, `${THREATS[difficulty]} About ${BUDGETS[difficulty]} XP.`),
          h('label', { className: 'field' }, 'Battlefield', h('select', { onChange: (event: Event) => { map = (event.target as HTMLSelectElement).value; } },
            maps.map(m => h('option', { value: m.name, selected: m.name === map }, `${m.title}, ${m.region}`)))),
          h('p', { className: 'note' }, 'Its size and layout are new for every battle.'),
          h('div', { className: 'field' }, h('span', {}, 'Party'), h('div', { className: 'roster' }, h('span', {}, party().join(', ')), h('button', { onClick: onParty }, 'Change'), h('button', { onClick: () => onBuilds(level, draw) }, `Edit level ${level} builds`)))),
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
  const heroes = battle.order.filter(u => !u.hostile).map(unit => ({ unit, reactions: reactionsOf(unit, battle.order) })).filter(x => x.reactions.length > 0);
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
