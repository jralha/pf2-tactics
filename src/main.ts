import { afflictionStatus } from './rules/afflictions';
import { rosterFor } from './rules/bestiary';
import { attackPenalty, Degree } from './rules/checks';
import type { Combatant } from './rules/combatant';
import { coverBonus } from './rules/combat';
import { type Builds, Encounter } from './rules/encounter';
import { type Forecast, forecast } from './rules/forecast';
import { type BattleMap, type Square } from './rules/grid';
import { exportReplay } from './rules/replay';
import { previewSpell, spellArea } from './rules/spells';
import { type ClassName, type Option } from './rules/types';
import { Audio } from './view/audio';
import { CATEGORIES, categoryOf, conditionsOf, describeAction } from './view/describe';
import { Director } from './view/director';
import { h, pips } from './view/dom';
import { Effects } from './view/effects';
import { closeDialog, dialogOpen, lineClass, lineText, openLog, openParty, openSettings, openSetup, openSlots, openUnit, partyBuilds, type Settings } from './view/sheets';
import { Stage } from './view/stage';
import { portrait, speciesOf, UnitView } from './view/units';

const MAPS = Object.values(import.meta.glob<BattleMap>('./data/maps/*.json', { eager: true, import: 'default' }));
const HOME_MAPS = ['overgrown-ruins', 'overgrown-ruins', 'wild-valley', 'crystal-cavern', 'tidal-shore', 'sunken-crypt', 'frozen-pass', 'ember-fields', 'brass-foundry', 'wild-valley'];
const SAVE_KEY = 'pf2-tactics';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Save { level: number; map: string; builds: Builds; /** Classes with hand-picked feats; the rest follow the suggestions. */ custom: string[]; settings: Settings }

function loadSave(): Save {
  const fresh: Save = { level: 1, map: HOME_MAPS[0], builds: {}, custom: [], settings: { effects: 0.7, music: 0.35, speed: 1, lines: 420, plates: true } };
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Partial<Save>;
    return { ...fresh, ...saved, settings: { ...fresh.settings, ...saved.settings } };
  } catch { return fresh; }
}

/** A map fits when no starting square is a wall. */
function mapsFor(level: number): string[] {
  const starts = new Set(new Encounter(level, 1).order.map(u => u.at));
  return MAPS.filter(map => !map.cells.some(c => c.obstacle && [...starts].some(s => s.x === c.x && s.y === c.y))).map(map => map.name);
}

class Game {
  private readonly save = loadSave();
  private readonly stage = new Stage($('board'));
  private readonly effects = new Effects(this.stage, $('overlay'));
  private readonly audio = new Audio();
  private readonly views = new Map<number, UnitView>();
  private readonly director = new Director(this.stage, this.effects, this.audio, this.views);
  private battle!: Encounter;
  private options: Option[] = [];
  private chosen: Option | null = null;
  private pending: Square[] = [];
  private hovered: Square | null = null;
  private busy = false;
  /** Bumped by each new battle, so playback of an abandoned one stops. */
  private run = 0;

  constructor() {
    this.applySettings();
    this.bind();
    let last = performance.now();
    const frame = (now: number) => {
      const delta = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const view of this.views.values()) view.update(delta, this.director.speed);
      this.effects.update(delta, this.director.speed);
      this.stage.update(delta, now / 1000);
      requestAnimationFrame(frame);
    };
    this.start(this.save.level, this.save.map);
    requestAnimationFrame(frame);
    if (!new URLSearchParams(location.search).has('skip')) this.showSetup(true);
  }

  private store(): void { try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch { /* Private windows may refuse storage. */ } }

  private applySettings(): void {
    const { settings } = this.save;
    this.audio.setVolumes(settings.effects, settings.music);
    this.director.speed = settings.speed;
    this.stage.setLines(settings.lines);
    $('overlay').classList.toggle('no-names', !settings.plates);
  }

  /** Begin a battle with the saved builds. */
  start(level: number, mapName: string): void {
    const query = new URLSearchParams(location.search).get('seed');
    const seed = query ? BigInt(query) : BigInt(Math.floor(Math.random() * Number.MAX_SAFE_INTEGER));
    Object.assign(this.save, { level, map: mapName });
    this.store();
    this.run++;
    const builds = partyBuilds(level, this.save.builds, this.save.custom), open = openSlots(level, builds);
    const button = $('tools').children[1] as HTMLElement;
    button.textContent = open > 0 ? `Party +${open}` : 'Party';
    button.title = open > 0 ? `${open} ${open === 1 ? 'feat' : 'feats'} left to choose` : '';
    this.battle = new Encounter(level, seed, builds);
    const map = MAPS.find(m => m.name === mapName)!;
    this.battle.board.loadTerrain(map);
    this.stage.load(map);
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    for (const unit of this.battle.order) {
      const view = new UnitView(unit, this.stage);
      this.views.set(unit.id, view);
      this.stage.units.add(view.root);
      $('overlay').append(view.plate);
      void view.load();
    }
    this.audio.playMusic(level);
    this.busy = false;
    $('feed').replaceChildren();
    this.addFeed(this.battle.history[0]);
    this.refresh();
    void this.enemyTurns();
  }

  // --- Turns -------------------------------------------------------------

  private async perform(change: () => boolean | void, aim: Square | null = null): Promise<void> {
    if (this.busy) return;
    const { run, battle } = this;
    const from = battle.history.length;
    if (change() === false) return;
    this.busy = true;
    this.clearTargets();
    $('command').classList.add('waiting');
    await this.director.play(battle, from, aim, line => { if (run === this.run) this.addFeed(line); });
    if (run !== this.run) return;
    this.busy = false;
    this.refresh();
    await this.enemyTurns();
  }

  private async enemyTurns(): Promise<void> {
    const { run, battle } = this;
    if (battle.result || !battle.active.hostile) return;
    await this.director.wait(0.4);
    while (dialogOpen()) await new Promise(resolve => setTimeout(resolve, 150));
    if (run === this.run && !this.busy && battle.active.hostile && !battle.result) await this.perform(() => battle.enemyStep());
  }

  private endTurn(): void {
    if (this.busy || this.battle.active.hostile || this.battle.result) return;
    void this.perform(() => this.battle.endTurn());
  }

  // --- Choosing and aiming ------------------------------------------------

  private choose(option: Option): void {
    if (this.busy) return;
    const { active } = this.battle;
    this.audio.play('ui-click', 0.6);
    if (option.targets.length === 1 && option.targets[0] === active.at) { void this.perform(() => this.battle.act(option.name, active.at)); return; }
    this.chosen = option;
    this.pending = [];
    this.showTargets();
    this.drawCommand();
  }

  private clearTargets(): void {
    this.pending = [];
    this.stage.clearHighlights();
    $('tip').hidden = true;
  }

  private showTargets(): void {
    const { battle, chosen } = this;
    this.stage.clearHighlights();
    if (!chosen || battle.active.hostile) return;
    const kind = categoryOf(chosen.name) === 'Move' ? 'move' : /Heal|Bless|Restor|Rebuke|Infusion|Sanctify/.test(chosen.name) ? 'help' : 'attack';
    this.stage.highlight(kind, chosen.targets);
    this.stage.highlight('pick', new Set(this.pending));
    this.setHint();
  }

  private setHint(text?: string): void {
    const { battle, chosen } = this;
    let hint = text ?? '';
    if (!text) {
      if (battle.result) hint = '';
      else if (battle.active.hostile) hint = `${battle.active.name} is acting`;
      else if (!chosen) hint = battle.actions === 0 ? 'No actions left. End the turn.' : 'Choose an action.';
      else if (chosen.targets.length === 0) hint = 'Nothing is in range.';
      else if (this.limit() > 1 && chosen.name.startsWith('Force Barrage')) hint = `${chosen.name.replace(/ \d R\d$/, '')}: click to fire all shards, or Shift + click to split them.`;
      else if (this.limit() > 1) hint = `${chosen.name}: choose two targets, or Shift + click for one.`;
      else hint = `${chosen.name}: choose a ${categoryOf(chosen.name) === 'Move' ? 'tile' : 'target'}.`;
    }
    $('hint').textContent = hint;
  }

  private limit(): number { return this.chosen ? this.battle.targetLimit(this.chosen.name) : 1; }

  /** The tile under the pointer. While aiming, a target tile can be picked through an ally standing in front of it. */
  private pick({ clientX, clientY }: PointerEvent): Square | null {
    const { battle, chosen } = this;
    if (chosen && !battle.active.hostile) {
      const behind = this.stage.pick(clientX, clientY, cell => !chosen.targets.includes(cell) && battle.order.some(u => !u.hostile && u.at === cell));
      if (behind && chosen.targets.includes(behind)) return behind;
    }
    return this.stage.pick(clientX, clientY);
  }

  private clickTile(cell: Square, shift: boolean): void {
    const { battle } = this;
    if (this.busy || battle.active.hostile || battle.result) return;
    let { chosen } = this;
    if (!chosen?.targets.includes(cell)) {
      // Clicking a foe in reach strikes it; clicking open ground in range walks there.
      const quick = this.options.find(o => (o.name === 'Strike' || o.name === 'Stride') && o.targets.includes(cell));
      if (!quick) { this.audio.play('ui-hover', 0.5); return; }
      chosen = this.chosen = quick;
      this.pending = [];
      if (quick.name === 'Strike') { this.showTargets(); this.drawCommand(); this.hover(cell); return; }
    }
    const limit = this.limit(), { name } = chosen;
    if (limit <= 1) { void this.perform(() => battle.act(name, cell), cell); return; }
    const barrage = name.startsWith('Force Barrage'), repeated = this.pending.includes(cell);
    if (barrage || !repeated) this.pending.push(cell);
    const more = barrage ? shift : !repeated && chosen.targets.length > 1 && !shift;
    if (this.pending.length < limit && more) {
      this.stage.highlight('pick', new Set(this.pending));
      this.setHint(barrage ? `${limit - this.pending.length} shards left. Click to send the rest.` : 'Choose a second target, or click the first again.');
      return;
    }
    if (barrage) while (this.pending.length < limit) this.pending.push(cell);
    const aims = [...this.pending];
    void this.perform(() => battle.castAt(name, ...aims), cell);
  }

  private hover(cell: Square | null): void {
    this.hovered = cell;
    const { battle, chosen } = this, tip = $('tip');
    this.stage.highlight('hover', cell ? [cell] : []);
    const unit = cell && battle.order.find(u => u.at === cell && (u.hp > 0 || !u.hostile));
    const aimed = !!cell && !this.busy && !battle.active.hostile && !!chosen?.targets.includes(cell);
    this.stage.highlight('area', aimed ? spellArea(battle, chosen!.name, cell) : []);
    if (!cell || (!unit && !aimed)) { tip.hidden = true; return; }
    const lines: (HTMLElement | null)[] = [];
    if (unit) {
      const feet = battle.active.at.feet(cell);
      const cover = unit.hostile !== battle.active.hostile ? coverBonus(battle, battle.active.at, unit, true) : 0;
      lines.push(h('div', { className: 'tip-head' }, h('strong', {}, unit.name), h('span', {}, `${unit.hp}/${unit.maxHp} HP`)),
        h('p', {}, [`AC ${unit.ac}`, unit === battle.active ? '' : `${feet} feet away`, cover ? `+${cover} cover` : ''].filter(Boolean).join(', ')));
      const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
      if (conditions.length > 0) lines.push(h('p', { className: 'conditions' }, conditions.join(', ')));
    }
    if (aimed) lines.push(...this.aimLines(chosen!, cell, unit || null));
    tip.replaceChildren(...lines.filter(l => l !== null));
    tip.hidden = false;
  }

  /** The likely outcome of the chosen action at a tile. */
  private aimLines(option: Option, cell: Square, unit: Combatant | null): HTMLElement[] {
    const { battle } = this, lines: HTMLElement[] = [];
    const caught = previewSpell(battle, option.name, cell);
    if (caught.length > 1 || (caught.length === 1 && caught[0] !== unit)) {
      const foes = caught.filter(u => u.hostile), friends = caught.filter(u => !u.hostile);
      lines.push(h('p', {}, `Hits ${foes.length} ${foes.length === 1 ? 'enemy' : 'enemies'}`));
      if (friends.length > 0) lines.push(h('p', { className: 'warning' }, `Also hits ${friends.map(u => u.name).join(' and ')}`));
    }
    const travel = option.name === 'Stride' ? battle.moves().get(cell) : undefined;
    if (travel) lines.push(h('p', {}, `${travel.feet} feet`));
    const odds = forecast(battle, option.name, cell);
    if (odds) lines.push(...oddsLines(odds));
    return lines;
  }

  // --- Interface ----------------------------------------------------------

  private refresh(): void {
    const { battle } = this;
    this.options = battle.active.hostile ? [] : battle.options();
    const keep = this.chosen && this.options.find(o => o.name === this.chosen!.name && o.targets.length > 0);
    this.chosen = keep ?? this.options.find(o => o.name === 'Strike' && o.targets.length > 0) ??
      this.options.find(o => o.name === 'Stride' && o.targets.length > 0) ?? null;
    this.pending = [];
    for (const [id, view] of this.views) view.setActive(battle.active.id === id && !battle.result);
    this.drawInitiative();
    this.drawBanner();
    this.drawCommand();
    this.showTargets();
    this.setHint();
    if (this.hovered) this.hover(this.hovered);
    if (battle.result && !dialogOpen()) this.showResult();
  }

  private picture(species: string): HTMLElement {
    const image = h('img', { className: 'portrait', alt: '', width: 56, height: 56 });
    void portrait(species, this.stage).then(source => { if (source) image.src = source; });
    return image;
  }

  private drawInitiative(): void {
    const { battle } = this;
    // Whoever is acting comes first, as in a turn list.
    const upcoming = [...battle.order.slice(battle.index), ...battle.order.slice(0, battle.index)].filter(u => !u.hostile || u.hp > 0);
    $('initiative').replaceChildren(h('h2', {}, `Round ${battle.round}`), h('ol', {}, upcoming.map(unit => {
      const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
      const share = Math.max(0, unit.hp / unit.maxHp);
      return h('li', { className: `${unit.hostile ? 'foe' : 'ally'}${unit === battle.active ? ' active' : ''}${unit.hp <= 0 ? ' down' : ''}` },
        h('button', { ariaLabel: `Inspect ${unit.name}`, onClick: () => openUnit(battle, unit, this.picture(speciesOf(unit))),
          onPointerEnter: () => this.stage.highlight('pick', [unit.at]), onPointerLeave: () => this.stage.highlight('pick', new Set(this.pending)) },
          this.picture(speciesOf(unit)),
          h('span', { className: 'who' }, h('span', { className: 'name' }, unit.name), h('span', { className: 'hp' }, h('i', { className: share <= 0.25 ? 'critical' : share <= 0.5 ? 'hurt' : '', style: `width:${share * 100}%` })),
            h('span', { className: 'detail' }, conditions.length > 0 ? conditions.slice(0, 2).join(', ') : `${unit.hp}/${unit.maxHp} HP`))));
    })));
  }

  private drawBanner(): void {
    const map = MAPS.find(m => m.name === this.save.map)!;
    $('banner').replaceChildren(h('strong', {}, rosterFor(this.battle.level).title), h('span', {}, `Level ${this.battle.level}, ${map.title}`));
  }

  private drawCommand(): void {
    const { battle, options, chosen } = this, panel = $('command'), a = battle.active;
    const scroll = panel.querySelector('.actions')?.scrollTop ?? 0;
    panel.classList.toggle('waiting', a.hostile || this.busy);
    const resources = [
      a.slots.some(n => n > 0) && `Slots ${a.slots.reduce((sum, n) => sum + n, 0)}`, a.font > 0 && `Font ${a.font}`,
      a.shieldMax > 0 && `Shield ${a.shieldHp}/${a.shieldMax}`, a.name === 'Magus' && (a.charged ? 'Spellstrike ready' : 'Spellstrike spent'),
      !a.hostile && (a.reaction ? 'Reaction ready' : 'Reaction spent'),
    ].filter((x): x is string => !!x);
    const penalty = attackPenalty(battle.attacks);
    const head = h('header', {}, this.picture(speciesOf(a)), h('div', {}, h('h2', {}, a.name),
      h('p', { className: 'vitals' }, `${a.hp}/${a.maxHp} HP, AC ${a.ac}`), h('div', { className: 'budget' }, pips(battle.actions, Math.max(0, 3 - battle.actions)), penalty < 0 && h('span', {}, `Next attack ${penalty === -5 ? '−5' : '−10'}`))));
    if (a.hostile || battle.result) { panel.replaceChildren(head); return; }
    let index = 0;
    const sections = CATEGORIES.map(category => ({ category, list: options.filter(o => categoryOf(o.name) === category && (o.targets.length > 0 || /^(Strike|Spellstrike)$/.test(o.name))) })).filter(s => s.list.length > 0);
    this.ordered = sections.flatMap(s => s.list);
    panel.replaceChildren(head, resources.length > 0 ? h('p', { className: 'resources' }, resources.join(', ')) : '',
      h('div', { className: 'actions' }, sections.map(({ category, list }) => h('section', {}, h('h3', {}, category), list.map(option => {
        const number = ++index;
        return h('button', {
          className: option === chosen ? 'on' : '', disabled: option.targets.length === 0, onClick: () => this.choose(option),
          onPointerEnter: (event: PointerEvent) => this.showTooltip(event.currentTarget as HTMLElement, a, option), onPointerLeave: () => { $('tooltip').hidden = true; },
        }, h('kbd', {}, number <= 9 ? number : ''), h('span', {}, prettyName(option.name)), pips(option.cost));
      })))),
      h('button', { className: `end ${battle.actions === 0 ? 'primary' : ''}`, onClick: () => this.endTurn() }, 'End turn', h('kbd', {}, 'Space')));
    panel.querySelector('.actions')!.scrollTop = scroll;
  }
  private ordered: Option[] = [];

  private showTooltip(anchor: HTMLElement, unit: Combatant, option: Option): void {
    const text = describeAction(unit, option.name), tip = $('tooltip');
    if (!text) { tip.hidden = true; return; }
    tip.replaceChildren(h('strong', {}, prettyName(option.name)), h('p', {}, text));
    tip.hidden = false;
    const box = anchor.getBoundingClientRect();
    tip.style.right = `${window.innerWidth - box.left + 14}px`;
    tip.style.top = `${Math.min(box.top, window.innerHeight - tip.offsetHeight - 12)}px`;
  }

  private addFeed(line: string): void {
    const feed = $('feed');
    feed.append(h('p', { className: lineClass(line) }, lineText(line)));
    while (feed.childElementCount > 7) feed.firstElementChild!.remove();
  }

  // --- Dialogs -------------------------------------------------------------

  private showSetup(first = false): void {
    openSetup({
      level: this.save.level, mapName: this.save.map, maps: MAPS, mapsFor, defaultMap: level => HOME_MAPS[level - 1], first,
      onStart: (level, map) => this.start(level, map), portrait: name => this.picture(name),
    });
  }

  private showParty(): void {
    const { active } = this.battle;
    openParty({
      level: this.battle.level, builds: this.save.builds, custom: this.save.custom, hero: active.hostile ? 'Guardian' : active.name as ClassName,
      onApply: (builds, custom) => { Object.assign(this.save, { builds, custom }); this.start(this.save.level, this.save.map); }, portrait: name => this.picture(name),
    });
  }

  private showResult(): void {
    const { battle } = this, won = battle.result === 'Victory';
    this.audio.play(won ? 'victory' : 'defeat');
    const standing = battle.order.filter(u => !u.hostile && u.hp > 0).length;
    const dialog = $<HTMLDialogElement>('dialog');
    dialog.className = 'sheet result';
    dialog.replaceChildren(h('h2', {}, won ? 'Victory' : 'Defeat'),
      h('p', {}, won ? `The battle took ${battle.round} ${battle.round === 1 ? 'round' : 'rounds'}, with ${standing} of 5 heroes standing.` : `The party fell in round ${battle.round}.`),
      h('div', { className: 'result-actions' },
        won && battle.level < 10 && h('button', { className: 'primary', onClick: () => { closeDialog(); this.start(battle.level + 1, HOME_MAPS[battle.level]); } }, `Go to level ${battle.level + 1}`),
        h('button', { className: won ? '' : 'primary', onClick: () => { closeDialog(); this.start(battle.level, this.save.map); } }, 'Fight again'),
        h('button', { onClick: () => { closeDialog(); this.showSetup(); } }, 'Choose a battle'),
        h('button', { onClick: () => this.showLog() }, 'Battle log')));
    if (!dialog.open) dialog.showModal();
  }

  private showLog(): void {
    openLog(this.battle, () => {
      const blob = new Blob([JSON.stringify({ battle: exportReplay(this.battle), events: this.battle.history }, null, 2)], { type: 'application/json' });
      const link = h('a', { href: URL.createObjectURL(blob), download: `pf2-battle-level-${this.battle.level}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  private showSettings(): void {
    openSettings(this.save.settings, () => { this.applySettings(); this.store(); });
  }

  // --- Input ---------------------------------------------------------------

  private bind(): void {
    const canvas = $('board');
    $('tools').append(
      h('button', { onClick: () => this.showSetup() }, 'Battles'), h('button', { onClick: () => this.showParty() }, 'Party'),
      h('button', { onClick: () => this.showLog() }, 'Log'), h('button', { onClick: () => this.showSettings() }, 'Settings'));
    let drag: { x: number; y: number; moved: boolean } | null = null;
    canvas.addEventListener('pointerdown', event => {
      if (event.button === 0) return;
      drag = { x: event.clientX, y: event.clientY, moved: false };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (drag) {
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (drag.moved || Math.abs(dx) + Math.abs(dy) > 4) { this.stage.pan(dx, dy); drag = { x: event.clientX, y: event.clientY, moved: true }; }
        return;
      }
      const cell = this.pick(event);
      if (cell !== this.hovered) this.hover(cell);
    });
    canvas.addEventListener('pointerup', event => {
      if (event.button === 0) {
        const cell = this.pick(event);
        if (cell) this.clickTile(cell, event.shiftKey);
      } else if (drag && !drag.moved) this.cancel();
      drag = null;
    });
    canvas.addEventListener('pointerleave', () => { if (!drag) this.hover(null); });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('wheel', event => { event.preventDefault(); this.stage.zoomBy(Math.exp(-event.deltaY * 0.0011)); }, { passive: false });
    window.addEventListener('keydown', event => this.key(event));
  }

  private cancel(): void { if (this.pending.length > 0) { this.pending = []; this.showTargets(); } else { this.chosen = null; this.stage.clearHighlights(); this.drawCommand(); this.setHint(); } }

  private key(event: KeyboardEvent): void {
    if (dialogOpen() || event.ctrlKey || event.metaKey || event.altKey) return;
    const digit = Number(event.key);
    if (digit >= 1 && digit <= 9) { const option = this.ordered[digit - 1]; if (option?.targets.length) this.choose(option); return; }
    switch (event.key.toLowerCase()) {
      case ' ': event.preventDefault(); if (!event.repeat) this.endTurn(); break;
      case 'escape': this.cancel(); break;
      case 'q': this.stage.rotate(-1); break;
      case 'e': this.stage.rotate(1); break;
      case 'r': this.stage.toggleHigh(); break;
      case 'g': this.stage.toggleGrid(); break;
      case 'home': this.stage.resetView(); break;
    }
  }
}

const prettyName = (name: string) => name.replace(/^Force Barrage (\d) R(\d)$/, 'Force Barrage, rank $2').replace(/ R(\d)$/, ', rank $1');

function oddsLines(f: Forecast): HTMLElement[] {
  const lines = f.provokes.map(name => h('p', { className: 'warning' }, `Provokes a Reactive Strike from ${name}`));
  if (f.dc === 0) return lines;
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const row = (label: string, value: number, kind: string) => h('div', { className: `odds ${kind}` }, h('span', {}, label), h('b', {}, percent(value)));
  if (f.kind === 'attack') {
    lines.push(h('div', { className: 'forecast' }, row('Hit', f.odds[Degree.Success] + f.odds[Degree.CriticalSuccess], 'good'), row('Critical', f.odds[Degree.CriticalSuccess], 'great')));
  } else {
    lines.push(h('div', { className: 'forecast' }, row('Fails save', f.odds[Degree.Failure] + f.odds[Degree.CriticalFailure], 'good'), row('Critical', f.odds[Degree.CriticalFailure], 'great')));
  }
  return lines;
}

const game = new Game();
if (import.meta.env.DEV) Object.assign(window, { game });
