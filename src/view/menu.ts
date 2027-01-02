import type { Combatant } from '../rules/combatant';
import type { Option } from '../rules/types';
import { attackPenalty } from '../rules/checks';
import type { Encounter } from '../rules/encounter';
import { classPenalty, focusPool } from '../rules/hooks';
import { ELEMENTS } from '../rules/gates';
import { describeRange } from '../rules/knowledge';
import { isComposition, playing } from '../rules/bard';
import { ORDER } from '../rules/tactics';
import { CATEGORIES, categoryOf, type Category, hpBar, prettyName, spellOf } from './describe';
import { h, pips } from './dom';
import { icon } from './icons';
import { isFinger, usingTouch } from './touch';

/** One line of a menu. Actions that differ only in how many actions they take share a line. */
interface Entry { label: string; variants: Option[] }
interface Group { title: string; note: string; entries: Entry[] }

interface Handlers {
  choose: (option: Option) => void;
  end: () => void;
  /** Show an option's targets on the board while the pointer rests on it. */
  preview: (option: Option | null) => void;
  describe: (unit: Combatant, option: Option) => string;
  picture: (unit: Combatant) => HTMLElement;
  inspect: (unit: Combatant) => void;
  click: () => void;
}

/** The name without its action count, for spells offered at one, two and three actions. */
const baseName = (name: string) => name.replace(/Force Barrage \d/, 'Force Barrage').replace(/^Heal( touch| \(3-Action\))$/, 'Heal').replace(/^((?:Apparition: |Reflection: )?(?:Heal|Howling Blizzard)) \d R/, '$1 R').replace(/ \([23] actions\)$/, '');
const SPECIAL: Record<string, string> = { Bonded: 'Bonded item', Split: 'Split slot', Scroll: 'Scrolls', Echo: 'Overheard', Staff: 'Staff', Reflection: 'Reflection', Sustain: 'Sustain', 'Darkened Forest Form': 'Shapes', 'Untamed Form': 'Shapes', 'Plant Form': 'Shapes', 'Untamed Shift': 'Order spells', Channel: 'Stances', 'Crawling Fire': 'Crawling fire' };
const FONT = /^(Heal|Heal touch|Heal \(3-Action\)|Directed Channel Heal)$/;

/** The heading a spell is listed under. */
function headingOf(name: string): string {
  const special = name.match(/^([^:]+): /)?.[1];
  if (special && SPECIAL[special]) return SPECIAL[special];
  const rank = name.match(/ R(\d)$/)?.[1];
  if (rank) return `${special === 'Apparition' ? 'Apparition rank' : 'Rank'} ${rank}`;
  if (FONT.test(name)) return 'Divine font';
  const impulse = spellOf(name);
  if (impulse?.traits.includes('impulse')) return impulse.traits.includes('stance') ? 'Stances' : impulse.traits.includes('composite') ? 'Composite' : ELEMENTS.find(x => impulse.traits.includes(x.toLowerCase())) ?? 'Composite';
  if (/^(Pop Blister|Release Luminance|Still the Dust|Stir the Dust)$/.test(name)) return 'Sustain';
  if (name === 'Dismiss Form' || /^Darkened Forest Form \(/.test(name)) return 'Shapes';
  return name === 'Force Bolt' || spellOf(name)?.focus || isComposition(name) ? 'Order spells' : 'Cantrips';
}
/** The headings of the Skills menu, in order. */
const SKILL_GROUPS: [string, RegExp][] = [
  ['Maneuvers', /^(Trip|Shove|Grapple|Disarm|Reposition|Escape|Strategic (Shove|Trip))/], ['Tricks', /^(Feint|Create a Diversion|Hide$|Distracting Performance|Dirty Trick|Misdirecting Composition)/],
  ['Words', /^(Demoralize|Bon Mot|Evangelize|Disturbing Knowledge|Pointed Question|Dazzling Display|Deimatic Display|Bestial Snarling)/], ['Knowledge', /Knowledge|Analy|Inspection|Combat Reading/], ['Medicine', /^(Battle Medicine|First Aid|Quick Tincture|Eat Fruit)/], ['Defense and aid', /./],
];
const usable = (option: Option) => option.targets.length > 0;

function entriesOf(options: Option[]): Entry[] {
  const entries = new Map<string, Entry>();
  for (const option of options) {
    // Orders stay apart, because each is for someone else's actions.
    const base = option.name.startsWith(ORDER) ? option.name : baseName(option.name), entry = entries.get(base);
    if (entry) entry.variants.push(option); else entries.set(base, { label: base.startsWith(ORDER) ? prettyName(base) : prettyName(base).replace(/, rank \d$/, ''), variants: [option] });
  }
  for (const entry of entries.values()) entry.variants.sort((a, b) => a.cost - b.cost);
  return [...entries.values()];
}

/** Spells are grouped by rank and skills by use. Other menus have a single unnamed group. */
function groupsOf(category: Category, options: Option[], unit: Combatant, focus: number, spirits: readonly number[]): Group[] {
  if (category === 'Skills') return SKILL_GROUPS.map(([title, pattern], i) => ({
    title, note: '', entries: entriesOf(options.filter(o => pattern.test(o.name) && !SKILL_GROUPS.slice(0, i).some(([, earlier]) => earlier.test(o.name)))),
  })).filter(g => g.entries.length > 0);
  if (category !== 'Spells') return [{ title: '', note: '', entries: entriesOf(options) }];
  const groups = new Map<string, Option[]>();
  for (const option of options) {
    const title = headingOf(option.name);
    groups.set(title, [...(groups.get(title) ?? []), option]);
  }
  const rankOf = (title: string) => Number(title.match(/^Rank (\d)$/)?.[1] ?? 0), spirit = (title: string) => Number(title.match(/^Apparition rank (\d)$/)?.[1] ?? 0);
  const order = (title: string) => title === 'Cantrips' ? 0 : title === 'Divine font' ? 1 : title === 'Order spells' ? 2 : title === 'Shapes' ? 3 : rankOf(title) ? 3 + rankOf(title) : spirit(title) ? 13 + spirit(title) : 20;
  return [...groups].sort(([a], [b]) => order(a) - order(b)).map(([title, list]) => {
    const left = title === 'Divine font' ? unit.font : title === 'Order spells' || title === 'Shapes' ? focus : spirit(title) ? spirits[spirit(title)] : unit.slots[rankOf(title)] ?? 0;
    return { title: title !== 'Order spells' || unit.name === 'Druid' ? title : unit.name === 'Bard' ? 'Compositions' : 'Focus spells', note: left > 0 ? `${left} ${title === 'Order spells' || title === 'Shapes' ? 'focus' : 'left'}` : '', entries: entriesOf(list) };
  });
}

/** The action bar along the bottom: who is acting, a button per kind of action, and the menus they open. */
export class ActionMenu {
  private open: Category | null = null;
  private group = '';
  private battle!: Encounter;
  private options: Option[] = [];
  private chosen: Option | null = null;
  private busy = false;
  /** On a touch screen, the option being read about. Tapping it again picks it. */
  private read: Option | null = null;

  constructor(private readonly bar: HTMLElement, private readonly flyout: HTMLElement, private readonly tooltip: HTMLElement, private readonly on: Handlers) {}

  get isOpen(): boolean { return this.open !== null; }

  /** Redraw for the current state of the battle. */
  draw(battle: Encounter, options: Option[], chosen: Option | null, busy: boolean): void {
    Object.assign(this, { battle, options, chosen, busy });
    // While a tactic is under way, the squad's orders come up by themselves.
    if (this.drilling && !chosen?.name.startsWith(ORDER)) { this.open = 'Class'; this.group = ''; }
    if (busy || battle.active.hostile || battle.result || !this.inCategory(this.open).length) this.open = null;
    this.drawBar();
    this.drawFlyout();
  }

  /** Whether the squad is waiting for orders. */
  private get drilling(): boolean { return this.options.some(o => o.name.startsWith(ORDER)); }

  close(): boolean {
    if (!this.open) return false;
    this.open = null;
    this.on.preview(null);
    this.drawBar();
    this.drawFlyout();
    return true;
  }

  /** Focus Points left for the spells in this menu. */
  private get focus(): number { return focusPool(this.battle, this.battle.active)?.focus ?? 0; }

  /** Number keys open a menu when none is open and choose from it otherwise. */
  digit(number: number): void {
    if (!this.open) {
      const category = CATEGORIES[number - 1];
      if (category && this.inCategory(category).length > 0) this.toggle(category);
      return;
    }
    this.flyout.querySelectorAll<HTMLButtonElement>('.menu-list [data-key]')[number - 1]?.click();
  }

  private inCategory(category: Category | null): Option[] { return category ? this.options.filter(o => categoryOf(o.name) === category) : []; }

  private toggle(category: Category): void {
    this.on.click();
    if (this.open === category) { this.close(); return; }
    this.open = category;
    const groups = groupsOf(category, this.inCategory(category), this.battle.active, this.focus, this.battle.animist.slots);
    // Start on the group holding the chosen action, or else the first with something to do.
    const has = (test: (o: Option) => boolean) => groups.find(g => g.entries.some(e => e.variants.some(test)))?.title;
    this.group = has(o => o === this.chosen) ?? has(usable) ?? groups[0].title;
    this.drawBar();
    this.drawFlyout();
  }

  private drawBar(): void {
    const { battle, bar } = this, a = battle.active, idle = this.busy || a.hostile || !!battle.result;
    const penalty = attackPenalty(battle.attacks), hunted = Math.max(penalty, ...battle.order.filter(u => u.hostile && u.hp > 0).map(u => classPenalty(battle, a, u, false, penalty)));
    const facts = [
      battle.shape !== '' && `${battle.shape} ready`,
      a.shieldMax > 0 && `Shield ${a.shieldHp}/${a.shieldMax}`, a.name === 'Magus' && (a.charged ? 'Spellstrike ready' : 'Spellstrike spent'),
      a.name === 'Kineticist' && !a.form && (battle.kineticist.aura ? `Aura ${battle.kineticist.radius} feet${battle.kineticist.stance ? `, ${battle.kineticist.stance}` : ''}` : 'Aura closed'),
      a.name === 'Kineticist' && battle.kineticist.overflowed && 'Overflow spent',
      a.name === 'Animist' && battle.animist.primary.join(' and '), a.name === 'Animist' && battle.animist.mirrors > 0 && `Mirrors ${battle.animist.mirrors}`,
      a.name === 'Bard' && playing(a).join(' and '),
      a.name === 'Commander' && battle.commander.planted && (battle.commander.fallen ? 'Banner pulled out' : 'Banner planted'),
      !a.hostile && (a.reaction ? 'Reaction ready' : 'Reaction spent'), penalty < 0 && `Next attack −${-penalty}${hunted > penalty ? ` (−${-hunted} against your prey)` : ''}`,
    ].filter((x): x is string => !!x);
    bar.classList.toggle('waiting', idle);
    bar.replaceChildren(
      h('button', { className: 'actor', ariaLabel: `Inspect ${a.name}`, onClick: () => this.on.inspect(a) }, this.on.picture(a), h('span', { className: 'actor-text' },
        h('span', { className: 'actor-name' }, h('span', {}, a.name), pips(battle.actions, Math.max(0, 3 - battle.actions))),
        hpBar(a),
        h('span', { className: 'vitals' }, `${battle.hpText(a)} HP, AC ${describeRange(battle.estimate(a, 'ac'))}`), h('span', { className: 'facts' }, facts.join(', ')))),
      h('div', { className: 'menus' }, CATEGORIES.map((category, i) => {
        const list = a.hostile ? [] : this.inCategory(category), ready = entriesOf(list).filter(e => e.variants.some(usable)).length;
        return h('button', {
          className: `menu-button${this.open === category ? ' on' : ''}${this.chosen && !this.open && categoryOf(this.chosen.name) === category ? ' current' : ''}`,
          disabled: idle || list.length === 0, ariaExpanded: String(this.open === category), ariaHasPopup: 'menu', onClick: () => this.toggle(category),
        }, h('kbd', {}, i + 1), icon(category), h('span', {}, category === 'Spells' && a.name === 'Kineticist' ? 'Impulses' : category), h('small', {}, ready > 0 ? `${ready} ready` : ' '));
      })),
      h('button', { className: `menu-button end${(battle.actions === 0 || this.drilling) && !idle ? ' primary' : ''}`, disabled: idle, onClick: () => this.on.end() },
        icon('End'), h('span', {}, this.drilling ? 'Carry on' : 'End turn'), h('small', {}, 'Space')));
  }

  private drawFlyout(): void {
    const { flyout, open } = this, a = this.battle.active;
    this.tooltip.hidden = true;
    this.read = null;
    flyout.hidden = !open;
    if (!open) return;
    const groups = groupsOf(open, this.inCategory(open), a, this.focus, this.battle.animist.slots), group = groups.find(g => g.title === this.group) ?? groups[0];
    // The panel is as tall as its longest list, so headings stay put under the pointer.
    flyout.style.setProperty('--rows', String(Math.max(...groups.map(g => g.entries.length))));
    let key = 0;
    const row = ({ label, variants }: Entry) => {
      const first = variants.find(usable) ?? variants[0], on = variants.includes(this.chosen!), able = variants.some(usable);
      const number = ++key;
      const watch = (option: Option) => ({
        onPointerEnter: (event: PointerEvent) => { if (!isFinger(event)) this.point(event.currentTarget as HTMLElement, option); }, onFocus: (event: FocusEvent) => { if (!usingTouch()) this.point(event.currentTarget as HTMLElement, option); },
        onPointerLeave: (event: PointerEvent) => { if (!isFinger(event)) this.leave(); }, onBlur: () => { if (!usingTouch()) this.leave(); },
      });
      // A finger can't rest on an option to read about it, so the first tap does that.
      const click = (option: Option) => (event: Event) => {
        if (usingTouch() && this.read !== option) { this.look(event.currentTarget as HTMLElement, option); return; }
        if (usable(option)) this.pick(option);
      };
      const pick = (option: Option) => ({ disabled: !usable(option), onClick: click(option) });
      if (variants.length === 1) {
        const button = h('button', { className: `menu-row${on ? ' on' : ''}${able ? '' : ' off'}`, role: 'menuitem', ariaDisabled: String(!able), onClick: click(first), ...watch(first) },
          h('kbd', {}, number <= 9 ? number : ''), h('span', {}, label), pips(first.cost));
        button.dataset.key = String(number);
        return button;
      }
      const buttons = variants.map(option => h('button', { className: option === this.chosen ? 'on' : '', role: 'menuitem', ariaLabel: `${label}, ${option.cost} actions`, ...pick(option), ...watch(option) }, pips(option.cost)));
      buttons[variants.indexOf(first)].dataset.key = String(number);
      return h('div', { className: `menu-row split${able ? '' : ' off'}` }, h('kbd', {}, number <= 9 ? number : ''), h('span', {}, label), h('span', { className: 'variants' }, buttons));
    };
    flyout.replaceChildren(
      groups.length > 1 ? h('div', { className: 'menu-groups', role: 'menu' }, groups.map(g => h('button', {
        className: g === group ? 'on' : '', role: 'menuitem', onClick: () => { this.group = g.title; this.on.click(); this.drawFlyout(); },
        onPointerEnter: (event: PointerEvent) => { if (!isFinger(event) && this.group !== g.title) { this.group = g.title; this.drawFlyout(); } },
      }, h('span', {}, g.title), h('small', {}, g.note)))) : '',
      h('div', { className: 'menu-list', role: 'menu', ariaLabel: open }, group.entries.map(row)));
    const button = this.bar.querySelectorAll('.menus .menu-button')[CATEGORIES.indexOf(open)].getBoundingClientRect(), zoom = this.zoom;
    flyout.style.left = `${Math.max(12, Math.min(button.left, window.innerWidth - flyout.offsetWidth * zoom - 12)) / zoom}px`;
  }

  private get zoom(): number { return Number(getComputedStyle(document.documentElement).getPropertyValue('--ui')) || 1; }

  private pick(option: Option): void {
    this.open = null;
    this.on.preview(null);
    this.on.choose(option);
  }

  /** Show what an option does and where, before a second tap picks it. */
  private look(row: HTMLElement, option: Option): void {
    for (const other of this.flyout.querySelectorAll('.read')) other.classList.remove('read');
    row.classList.add('read');
    this.read = option;
    this.on.click();
    this.point(row, option);
    if (usable(option)) this.tooltip.append(h('p', { className: 'note' }, 'Tap it again to choose it.'));
    this.place(row);
  }

  private point(anchor: HTMLElement, option: Option): void {
    const text = this.on.describe(this.battle.active, option), { tooltip } = this;
    this.on.preview(option);
    tooltip.hidden = !text && usable(option) && !usingTouch();
    tooltip.replaceChildren(h('strong', {}, prettyName(option.name).replace(/^Heal .*/, 'Heal')), h('p', {}, text), usable(option) ? '' : h('p', { className: 'warning' }, 'Nothing is in range.'));
    if (!tooltip.hidden) this.place(anchor);
  }

  /** Put the explanation beside the menu, or above it when the screen is narrow. */
  private place(anchor: HTMLElement): void {
    const { tooltip, zoom } = this, box = this.flyout.getBoundingClientRect(), width = tooltip.offsetWidth * zoom;
    const right = box.right + 8 + width <= window.innerWidth;
    if (!right && box.left - width - 8 < 0) {
      tooltip.style.left = `${box.left / zoom}px`;
      tooltip.style.top = `${Math.max(8, box.top - tooltip.offsetHeight * zoom - 8) / zoom}px`;
      return;
    }
    tooltip.style.left = `${(right ? box.right + 8 : Math.max(8, box.left - width - 8)) / zoom}px`;
    tooltip.style.top = `${Math.max(8, Math.min(anchor.getBoundingClientRect().top, box.bottom - tooltip.offsetHeight * zoom)) / zoom}px`;
  }

  private leave(): void { this.tooltip.hidden = true; this.on.preview(null); }
}
