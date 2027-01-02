import { afflictionStatus } from './rules/afflictions';
import { BIOMES, createBattlefield, THORNS } from './rules/battlefields';
import { DIFFICULTIES, type Difficulty, MAX_LEVEL, rosterFor, rostersFor } from './rules/bestiary';
import { championAura } from './rules/champion';
import { asOrdered, bannerAura } from './rules/commander';
import { resolve } from './rules/character';
import { mainProfile, offhandProfile } from './rules/arms';
import { Degree, signed } from './rules/checks';
import type { Combatant } from './rules/combatant';
import { coverBonus } from './rules/combat';
import { Encounter } from './rules/encounter';
import { cloneBattle, type Forecast, forecast } from './rules/forecast';
import type { Square } from './rules/grid';
import { animistAura } from './rules/animist';
import { auraSquares } from './rules/kineticist';
import { domainAuras } from './rules/domainSpells';
import { describeRange } from './rules/knowledge';
import { buildsAt, type Plans, plansFrom } from './rules/plans';
import { DEFAULT_MODE, Question, type ReactionMode } from './rules/reactions';
import { exportReplay } from './rules/replay';
import { previewSpell, spellArea } from './rules/spells';
import { ORDER_DONE } from './rules/tactics';
import { type ClassName, type Option } from './rules/types';
import { Audio } from './view/audio';
import { categoryOf, conditionsOf, deedOf, describeAction, hpBar, prettyName, spellOf } from './view/describe';
import { Director } from './view/director';
import { h } from './view/dom';
import { Effects } from './view/effects';
import { isUpdating, setUpInstall } from './view/install';
import { ActionMenu } from './view/menu';
import { openOptions, readSettings, type Settings, toggleFullScreen } from './view/options';
import { closeDialog, dialogOpen, lineClass, lineText, openLog, openPick, openReactions, openSetup, openUnit, partyOf } from './view/sheets';
import { openParty, openSlots } from './view/party';
import { Stage } from './view/stage';
import { Gestures, isFinger, usingTouch, watchTouch } from './view/touch';
import { type Outfit, outfitAt, outfitOf } from './view/heroes';
import { figure, portrait, speciesOf, UnitView } from './view/units';

/** The battlefield suggested for each level. */
const HOME_MAPS = ['thassilonian-ruins', 'thassilonian-ruins', 'verduran-forest', 'nar-voth', 'smugglers-shiver', 'gallowspire-crypt', 'crown-of-the-world', 'cinderlands', 'alkenstar-foundry', 'verduran-forest'];
const SAVE_KEY = 'pf2-tactics';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Save {
  level: number; difficulty: Difficulty; map: string; /** The player's choices for every hero, by level. */ plans: Plans; party: string[]; settings: Settings;
  /** How each hero uses each reaction, by modeKey. */
  reactions: Record<string, ReactionMode>;
}

function loadSave(): Save {
  const fresh: Save = { level: 1, difficulty: 'Moderate', map: HOME_MAPS[0], plans: {}, party: partyOf(), settings: readSettings(), reactions: {} };
  try {
    const { builds, custom, ...saved } = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Partial<Save> & { builds?: Plans[number]; custom?: string[] };
    const save = { ...fresh, ...saved, plans: plansFrom({ ...saved, builds, custom }), party: partyOf(saved.party), settings: readSettings(saved.settings as unknown as Record<string, unknown>) };
    if (!DIFFICULTIES.includes(save.difficulty)) save.difficulty = fresh.difficulty;
    if (!BIOMES.some(biome => biome.name === save.map)) save.map = HOME_MAPS[save.level - 1];
    return save;
  } catch { return fresh; }
}

class Game {
  private readonly save = loadSave();
  private readonly stage = new Stage($('board'));
  private readonly effects = new Effects(this.stage, $('overlay'));
  private readonly audio = new Audio();
  private readonly views = new Map<number, UnitView>();
  /** What each hero of this battle wears and holds. */
  private readonly outfits = new Map<string, Outfit>();
  private readonly director = new Director(this.stage, this.effects, this.audio, this.views);
  private battle!: Encounter;
  private readonly menu = new ActionMenu($('command'), $('flyout'), $('tooltip'), {
    choose: option => this.choose(option), end: () => this.endTurn(), click: () => this.audio.play('ui-click', 0.6),
    preview: option => this.showTargets(option ?? this.chosen), describe: (unit, option) => describeAction(this.battle, unit, option.name),
    picture: unit => this.picture(speciesOf(unit)), inspect: unit => openUnit(this.battle, unit, this.picture(speciesOf(unit))),
  });
  private options: Option[] = [];
  /** Every action the rules allow, with a separate one for each weapon in hand. */
  private offered: Option[] = [];
  /** Answers which weapon to use while the game asks, and the choices in order. */
  private pickWeapon: ((way: Option | null) => void) | null = null;
  private weapons: Option[] = [];
  private chosen: Option | null = null;
  private pending: Square[] = [];
  private hovered: Square | null = null;
  private busy = false;
  /** Whose turn it was when the page was last drawn. */
  private turn = -1;
  /** The hero being moved while the player places the party, and whether this press picked them up. */
  private held: Combatant | null = null;
  private grabbed = false;
  /** The battle as it was before the command that is waiting for an answer about a reaction. */
  private before: Encounter | null = null;
  private answer: ((react: boolean) => void) | null = null;
  /** Bumped by each new battle, so playback of an abandoned one stops. */
  private run = 0;

  constructor() {
    this.applySettings();
    this.bind();
    let last = performance.now(), due = last, counted = 0, since = last;
    const frame = (now: number) => {
      requestAnimationFrame(frame);
      if (isUpdating()) return;
      const { frames, counter } = this.save.settings;
      // Counting from the time a frame was due keeps the average right when screen refreshes don't line up.
      if (frames > 0 && now < due - 1) return;
      if (frames > 0) due = Math.max(due + 1000 / frames, now - 1000 / frames);
      counted++;
      if (now - since > 500) { if (counter) $('frames').textContent = `${Math.round((counted * 1000) / (now - since))} fps`; counted = 0; since = now; }
      const delta = Math.min(0.05, (now - last) / 1000);
      last = now;
      for (const view of this.views.values()) view.update(delta, this.director.speed);
      this.effects.update(delta, this.director.speed);
      this.stage.update(delta, now / 1000);
    };
    this.start(this.save.level, this.save.difficulty, this.save.map);
    requestAnimationFrame(frame);
    if (!new URLSearchParams(location.search).has('skip')) this.showPick(true);
  }

  private store(): void { try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch { /* Private windows may refuse storage. */ } }

  private applySettings(): void {
    const { settings } = this.save, overlay = $('overlay').classList;
    this.audio.setVolumes(settings.effects, settings.music);
    this.director.speed = settings.speed;
    this.effects.amount = settings.particles;
    this.effects.words = settings.words;
    const wasSmooth = this.stage.pixels.smooth;
    this.stage.apply(settings);
    document.documentElement.classList.toggle('smooth', this.stage.pixels.smooth);
    // Portraits are drawn in the same look as the board.
    if (this.battle && wasSmooth !== this.stage.pixels.smooth) { this.drawInitiative(); this.drawCommand(); }
    for (const view of this.views.values()) view.recolor();
    for (const kind of ['all', 'active', 'none']) overlay.toggle(`names-${kind}`, settings.names === kind);
    for (const kind of ['all', 'hurt', 'none']) overlay.toggle(`bars-${kind}`, settings.bars === kind);
    document.documentElement.style.setProperty('--ui', String(settings.scale));
    $('frames').hidden = !settings.counter;
    this.fit();
  }

  /** Keep the board clear of the action bar and the turn order. */
  private fit(): void {
    const turns = $('initiative').getBoundingClientRect(), below = window.innerHeight - $('command').getBoundingClientRect().top;
    // On an upright phone the turn order runs along the top.
    if (turns.width > window.innerWidth / 2) this.stage.setInset(turns.bottom, 0, below); else this.stage.setInset(0, turns.right, below);
  }

  /** Set up a battle with the saved builds, on a new battlefield. The player then places the heroes. Without a variant, one of the encounters is picked at random. */
  start(level: number, difficulty: Difficulty, mapName: string, variant = Math.floor(Math.random() * rostersFor(level, difficulty).length)): void {
    const query = new URLSearchParams(location.search).get('seed');
    const seed = query ? BigInt(query) : BigInt(Math.floor(Math.random() * Number.MAX_SAFE_INTEGER));
    Object.assign(this.save, { level, difficulty, map: mapName });
    this.store();
    this.run++;
    this.pickWeapon?.(null);
    this.before = this.answer = null;
    $('prompt').hidden = true;
    const builds = buildsAt(this.save.plans, level), open = openSlots(level, builds, this.save.party);
    const button = $('tools').children[1] as HTMLElement;
    button.textContent = open > 0 ? `Party +${open}` : 'Party';
    button.title = open > 0 ? `${open} ${open === 1 ? 'choice' : 'choices'} left to make` : '';
    const field = createBattlefield(mapName, seed, rosterFor(level, difficulty, variant).enemies);
    this.battle = new Encounter(level, seed, builds, this.save.party, difficulty, variant, field);
    this.battle.asking = true;
    this.chosen = this.held = this.hovered = null;
    $('tip').hidden = true;
    this.stage.load(field.map);
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    this.outfits.clear();
    for (const unit of this.battle.order) if (unit.build) { const { sheet, build } = resolve(unit.name, level, builds[unit.name]); this.outfits.set(unit.name, outfitOf(unit.name, build, sheet)); }
    for (const unit of this.battle.order) {
      const view = new UnitView(unit, this.stage, this.outfits.get(unit.name));
      this.views.set(unit.id, view);
      this.stage.units.add(view.root);
      $('overlay').append(view.plate);
      void view.load();
    }
    this.audio.playMusic(level);
    this.busy = false;
    $('feed').replaceChildren();
    this.refresh();
    this.resetView();
  }

  private resetView(): void {
    this.fit();
    this.stage.resetView();
    // A small screen starts with the heroes in view, and the rest of the board a swipe away.
    if (this.stage.close) this.stage.reveal(this.battle.deploying ? this.battle.order.find(u => !u.hostile)!.at : this.battle.active.at, true);
  }

  // --- Placing the heroes --------------------------------------------------

  private begin(): void {
    if (this.busy || !this.battle.deploying) return;
    this.held = null;
    void this.perform(b => b.begin());
  }

  /** Press on a hero to pick them up. The next tile gets them, whether by dragging or by a second click. */
  private grab(cell: Square | null): void {
    this.grabbed = !this.held;
    if (this.held) return;
    this.held = this.battle.order.find(u => !u.hostile && u.at === cell) ?? null;
    if (this.held) this.audio.play('ui-click', 0.6);
    this.showZone();
  }

  private drop(cell: Square | null): void {
    const { held, battle } = this;
    if (!held) { if (cell) this.audio.play('ui-hover', 0.5); return; }
    if (cell === held.at) { if (!this.grabbed) this.held = null; }
    else if (cell && battle.place(held.id, cell)) {
      this.held = null;
      this.audio.play('ui-click', 0.6);
      for (const unit of battle.order) this.views.get(unit.id)!.put(unit.at);
    } else if (this.grabbed) this.held = null;
    else this.audio.play('ui-hover', 0.5);
    this.showZone();
    this.hover(cell);
  }

  /** Mark where the heroes may start. */
  private showZone(): void {
    this.stage.highlight('move', this.battle.field!.zone);
    this.stage.highlight('pick', this.held ? [this.held.at] : []);
    this.setHint();
  }

  // --- Turns -------------------------------------------------------------

  /**
   * Run a command and play it out. When it stops to ask about a reaction, it starts over from a copy of the
   * battle with the answer. The dice repeat, so only what follows the answer is new.
   */
  private async perform(command: (battle: Encounter) => boolean | void, aim: Square | null = null): Promise<void> {
    if (this.busy) return;
    this.applyModes();
    const { run } = this, before = cloneBattle(this.battle), answers: boolean[] = [];
    let shown = this.battle.history.length;
    for (;;) {
      const resumed = answers.length > 0;
      let question: Question | null = null;
      this.battle.answers = [...answers];
      try {
        if (command(this.battle) === false) return;
      } catch (error) {
        if (!(error instanceof Question)) throw error;
        question = error;
      }
      this.busy = true;
      if (!resumed) this.clearTargets();
      this.drawCommand();
      await this.director.play(this.battle, shown, aim, line => { if (run === this.run) this.addFeed(line); }, resumed);
      if (run !== this.run) return;
      if (!question) break;
      shown = this.battle.history.length;
      this.before = before;
      answers.push(await this.ask(question));
      if (run !== this.run) return;
      this.before = null;
      this.battle = cloneBattle(before);
      for (const unit of this.battle.order) this.views.get(unit.id)!.unit = unit;
    }
    this.busy = false;
    this.refresh();
    await this.enemyTurns();
  }

  /** Bring the battle in line with the chosen reaction modes. */
  private applyModes(): void {
    for (const [key, mode] of Object.entries(this.save.reactions))
      if ((this.battle.modes.get(key) ?? DEFAULT_MODE) !== mode) this.battle.setMode(key, mode);
  }

  /** Ask whether a hero reacts. */
  private ask({ unit, reaction, text }: Question): Promise<boolean> {
    const prompt = $('prompt');
    prompt.ariaLabel = 'Reaction';
    this.audio.play('ui-click', 0.6);
    this.stage.highlight('pick', [unit.at]);
    this.setHint(' ');
    return new Promise(resolve => {
      this.answer = react => {
        this.answer = null;
        prompt.hidden = true;
        this.stage.highlight('pick', []);
        resolve(react);
      };
      const button = (label: string, key: string, react: boolean) => h('button', { className: react ? 'primary' : '', onClick: () => this.answer?.(react) }, label, h('kbd', {}, key));
      prompt.replaceChildren(this.picture(speciesOf(unit)),
        h('div', { className: 'prompt-text' }, h('strong', {}, `${unit.name}: ${reaction}?`), h('p', {}, text)),
        h('div', { className: 'prompt-actions' }, button('React', 'Enter', true), button('Skip', 'Esc', false)));
      prompt.hidden = false;
    });
  }

  private async enemyTurns(): Promise<void> {
    const { run, battle } = this;
    if (battle.result || battle.deploying || !battle.active.hostile) return;
    await this.director.wait(0.4);
    while (dialogOpen()) await new Promise(resolve => setTimeout(resolve, 150));
    if (run === this.run && !this.busy && battle.active.hostile && !battle.result) await this.perform(b => b.enemyStep());
  }

  private endTurn(): void {
    this.pickWeapon?.(null);
    if (this.busy || this.battle.deploying || this.battle.active.hostile || this.battle.result) return;
    // In the middle of a tactic or a composition's cue, this ends that instead.
    void this.perform(b => (b.commander.drill || b.bard.cue ? b.act(ORDER_DONE, b.active.at) : b.endTurn()));
  }

  // --- Choosing and aiming ------------------------------------------------

  private choose(option: Option): void {
    if (this.busy) return;
    const { active } = this.battle;
    this.audio.play('ui-click', 0.6);
    this.pickWeapon?.(null);
    // The next tap looks at a tile before it acts there.
    if (usingTouch()) this.hovered = null;
    if (option.targets.length === 1 && option.targets[0] === active.at) { void this.perform(b => b.act(option.name, active.at)); return; }
    this.chosen = option;
    this.pending = [];
    this.showTargets();
    this.drawCommand();
    if (usingTouch()) this.hover(null);
  }

  private clearTargets(): void {
    this.pending = [];
    this.stage.clearHighlights();
    $('tip').hidden = true;
  }

  private showTargets(shown = this.chosen): void {
    const { battle } = this;
    if (battle.deploying) return;
    this.stage.clearHighlights();
    if (!shown || battle.active.hostile || this.busy) return;
    const deed = deedOf(shown.name);
    const kind = categoryOf(deed) === 'Move' ? 'move' : /Heal|Bless|Restor|Rebuke|Infusion|Sanctify|Shared Focus|^Swap$|^Screen$/.test(shown.name) || (spellOf(shown.name) && spellOf(shown.name)!.aim !== 'foe') ? 'help' : 'attack';
    this.stage.highlight(kind, shown.targets);
    if (shown === this.chosen) this.stage.highlight('pick', new Set(this.pending));
    this.setHint();
  }

  private setHint(text?: string): void {
    const { battle, chosen } = this, touch = usingTouch();
    let hint = text ?? '';
    if (!text) {
      if (battle.result) hint = '';
      else if (battle.deploying) hint = this.held ? `Choose a tile for ${this.held.name}.` : `${touch ? 'Tap' : 'Click'} a hero, then a marked tile. You can also drag.`;
      else if (battle.active.hostile) hint = `${battle.active.name} is acting`;
      else if (!chosen && battle.commander.drill) hint = 'Give an order, or finish the tactic.';
      else if (!chosen) hint = battle.actions === 0 ? 'No actions left. End the turn.' : 'Choose an action.';
      else if (chosen.targets.length === 0) hint = 'Nothing is in range.';
      else if (touch) hint = `${prettyName(chosen.name)}: tap ${this.limit() > 1 ? `up to ${this.limit()} targets` : categoryOf(deedOf(chosen.name)) === 'Move' ? 'a tile' : 'a target'}.`;
      else if (this.limit() > 1 && chosen.name.startsWith('Force Barrage')) hint = `${chosen.name.replace(/ \d R\d$/, '')}: click to fire all shards, or Shift + click to split them.`;
      else if (this.limit() > 1) hint = `${prettyName(chosen.name)}: choose ${this.limit() > 2 ? `up to ${this.limit()}` : 'two'} targets, or Shift + click for ${this.limit() > 2 ? 'fewer' : 'one'}.`;
      else hint = `${prettyName(chosen.name)}: choose a ${categoryOf(deedOf(chosen.name)) === 'Move' ? 'tile' : 'target'}.`;
    }
    $('hint').textContent = hint;
    this.drawAim();
  }

  /** On a touch screen, a tapped target waits for a second tap or for one of these buttons. */
  private drawAim(): void {
    const { battle, chosen, hovered, pending } = this, bar = $('aim');
    const aimed = !!hovered && !!chosen?.targets.includes(hovered);
    bar.hidden = !usingTouch() || this.busy || !!this.answer || !!this.pickWeapon || battle.deploying || battle.active.hostile || !!battle.result || !chosen || (!aimed && pending.length === 0);
    if (bar.hidden) return;
    const limit = this.limit(), left = limit - pending.length, name = prettyName(chosen!.name);
    const go = (label: string, run: () => void, primary = false) => h('button', { className: primary ? 'primary' : '', onClick: run }, label);
    const at = (label: string, shift: boolean, primary = false) => go(label, () => this.clickTile(hovered!, shift), primary);
    const buttons: HTMLElement[] = [];
    if (aimed && limit <= 1) buttons.push(at(name, false, true));
    else if (aimed && chosen!.name.startsWith('Force Barrage')) {
      buttons.push(at(left > 1 ? `Send ${pending.length > 0 ? 'the other' : 'all'} ${left}` : 'Send the last', false, true));
      if (left > 1) buttons.push(at('Send 1', true));
    } else if (aimed && !pending.includes(hovered!)) {
      const last = left <= 1 || chosen!.targets.length < 2;
      buttons.push(at(last ? name : 'Add target', false, true));
      if (!last) buttons.push(at(pending.length > 0 ? `Go with ${pending.length + 1}` : 'Only this one', true));
    } else if (!chosen!.name.startsWith('Force Barrage')) buttons.push(go(`Go with ${pending.length}`, () => void this.commit(chosen!.name, [...pending]), true));
    buttons.push(go('Cancel', () => { this.pending = []; this.showTargets(); this.hover(null); }));
    bar.replaceChildren(...buttons);
  }

  private limit(): number { return this.chosen ? this.battle.targetLimit(this.chosen.name) : 1; }

  /** The tile under the pointer. While aiming, a target tile can be picked through a unit standing in front of it. */
  private pick({ clientX, clientY }: { clientX: number; clientY: number }): Square | null {
    const { battle, chosen } = this;
    if (battle.deploying && this.held) {
      // Likewise a free starting tile behind another hero.
      const ground = this.stage.pick(clientX, clientY, () => true);
      if (ground && battle.field!.zone.includes(ground) && !battle.order.some(u => u.at === ground)) return ground;
    } else if (chosen && !battle.active.hostile) {
      // A walking hero still strikes a foe in reach when its body is clicked.
      const strikes = chosen.name === 'Stride' ? this.options.find(o => o.name === 'Strike')?.targets ?? [] : [];
      const behind = this.stage.pick(clientX, clientY, cell => !chosen.targets.includes(cell) && !strikes.includes(cell));
      if (behind && chosen.targets.includes(behind)) return behind;
    }
    return this.stage.pick(clientX, clientY);
  }

  private clickTile(cell: Square, shift: boolean): void {
    const { battle } = this;
    this.menu.close();
    this.pickWeapon?.(null);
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
    const limit = this.limit(), { name } = chosen, verb = usingTouch() ? 'tap' : 'click';
    if (limit <= 1) { void this.commit(name, [cell]); return; }
    const barrage = name.startsWith('Force Barrage'), repeated = this.pending.includes(cell);
    if (barrage || !repeated) this.pending.push(cell);
    const more = barrage ? shift : !repeated && chosen.targets.length > 1 && !shift;
    if (this.pending.length < limit && more) {
      this.stage.highlight('pick', new Set(this.pending));
      this.setHint(barrage ? `${limit - this.pending.length} shards left.${usingTouch() ? '' : ' Click to send the rest.'}` : limit > 2 ? `Choose another target, or ${verb} one again to go ahead.` : `Choose a second target, or ${verb} the first again.`);
      return;
    }
    if (barrage) while (this.pending.length < limit) this.pending.push(cell);
    const aims = [...this.pending];
    void this.commit(name, aims);
  }

  /** The ways to take an action at these squares: with the main weapon, the other one, or both. */
  private ways(name: string, aims: Square[]): Option[] {
    return this.offered.filter(o => (o.base ?? o.name) === name && aims.every(at => o.targets.includes(at)));
  }

  /** Take the chosen action, after asking which weapon to use when the hero holds two. */
  private async commit(name: string, aims: Square[]): Promise<void> {
    const ways = this.ways(name, aims), at = aims.at(-1)!;
    const way = ways.length > 1 ? await this.askWeapon(ways, at) : ways[0];
    if (!way) { this.pending = []; this.showTargets(); return; }
    await this.perform(b => (aims.length > 1 || b.targetLimit(way.name) > 1 ? b.castAt(way.name, ...aims) : b.act(way.name, at)), at);
  }

  /** Ask which weapon to use against a target. Answers null when the player thinks better of it. */
  private askWeapon(ways: Option[], at: Square): Promise<Option | null> {
    const { battle } = this, prompt = $('prompt'), { active } = battle, target = battle.order.find(u => u.at === at && u.hostile);
    prompt.ariaLabel = 'Weapon';
    this.audio.play('ui-click', 0.6);
    this.stage.highlight('pick', [at]);
    this.setHint(' ');
    $('tip').hidden = true;
    return new Promise(resolve => {
      this.weapons = ways;
      this.pickWeapon = way => {
        this.pickWeapon = null;
        prompt.hidden = true;
        this.stage.highlight('pick', []);
        resolve(way);
      };
      const button = (way: Option, i: number) => {
        const { name, attackBonus, dice, sides, bonus } = way.base ? offhandProfile(active) : mainProfile(active), odds = forecast(battle, way.name, at);
        const known = odds && target && battle.knows(target) ? `, ${Math.round((odds.odds[Degree.Success] + odds.odds[Degree.CriticalSuccess]) * 100)}% to hit` : '';
        return h('button', { className: i === 0 ? 'primary' : '', onClick: () => this.pickWeapon?.(way) }, h('span', {}, name, h('small', {}, `${signed(odds?.modifier ?? attackBonus)}, ${dice}d${sides}${bonus ? signed(bonus) : ''}${known}`)), h('kbd', {}, i + 1));
      };
      prompt.replaceChildren(this.picture(speciesOf(active)),
        h('div', { className: 'prompt-text' }, h('strong', {}, 'Which weapon?'), h('p', {}, `${prettyName(ways[0].name)}${target ? ` against ${target.name}` : ''}.${usingTouch() ? '' : ' Esc goes back.'}`)),
        h('div', { className: 'prompt-actions weapons' }, ways.map(button), h('button', { className: 'back', onClick: () => this.pickWeapon?.(null) }, 'Back')));
      prompt.hidden = false;
    });
  }

  private hover(cell: Square | null): void {
    this.hovered = cell;
    const { battle, chosen } = this, tip = $('tip');
    this.stage.highlight('hover', cell ? [cell] : []);
    this.drawAim();
    const unit = cell && battle.order.find(u => u.at === cell && (u.hp > 0 || !u.hostile));
    const ground = cell && this.groundText(cell);
    const aimed = !!cell && !this.busy && !battle.deploying && !battle.active.hostile && !!chosen?.targets.includes(cell);
    this.stage.highlight('area', aimed ? asOrdered(battle, chosen!.name, name => spellArea(battle, name, cell)) : []);
    if (!cell || (!unit && !aimed && !ground)) { tip.hidden = true; return; }
    const lines: (HTMLElement | null)[] = [];
    if (unit) {
      const feet = battle.active.at.feet(cell);
      const cover = !battle.deploying && unit.hostile !== battle.active.hostile ? coverBonus(battle, battle.active.at, unit, true) : 0;
      lines.push(h('div', { className: 'tip-head' }, h('strong', {}, unit.name), h('span', {}, `${this.battle.hpText(unit)} HP`)),
        h('p', {}, [`AC ${describeRange(battle.estimate(unit, 'ac'))}`, unit === battle.active || battle.deploying ? '' : `${feet} feet away`, cover ? `+${cover} cover` : ''].filter(Boolean).join(', ')));
      const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
      if (conditions.length > 0) lines.push(h('p', { className: 'conditions' }, conditions.join(', ')));
    }
    const ways = aimed ? this.ways(chosen!.name, [...this.pending, cell]) : [];
    if (ground) lines.push(h('p', { className: unit ? '' : 'ground' }, ground));
    if (ways.length > 1) {
      const nameOf = (way: Option) => (way.base ? battle.active.offhand : battle.active.weapon)!.name;
      const each = ways.map(way => this.aimLines(way, cell, unit || null)), same = each.every(list => list.map(l => l.textContent).join() === each[0].map(l => l.textContent).join());
      // What is true of both weapons is said once.
      if (same) lines.push(h('p', { className: 'weapon' }, ways.map(nameOf).join(' or ')), ...each[0]);
      else ways.forEach((way, i) => lines.push(h('p', { className: 'weapon' }, nameOf(way)), ...each[i]));
    } else if (aimed) lines.push(...this.aimLines(ways[0] ?? chosen!, cell, unit || null));
    tip.replaceChildren(...lines.filter(l => l !== null));
    tip.hidden = false;
  }

  /** What the ground of a tile does, if anything. */
  private groundText(cell: Square): string {
    const { board } = this.battle;
    if (board.doors.has(cell)) return board.shut.has(cell) ? 'Shut door. Opening it takes an action from beside it.' : 'Open door';
    if (board.grass.has(cell)) return 'Tall grass: difficult terrain. You can Take Cover here.';
    if (board.water.has(cell)) return 'Shallow water: difficult terrain';
    if (this.stage.terrain.at(cell)?.material === THORNS && board.rough.has(cell)) return 'Thorns: difficult terrain';
    return '';
  }

  /** The likely outcome of the chosen action at a tile. */
  private aimLines(option: Option, cell: Square, unit: Combatant | null): HTMLElement[] {
    const { battle } = this, lines: HTMLElement[] = [];
    const caught = asOrdered(battle, option.name, name => previewSpell(battle, name, cell));
    if (caught.length > 1 || (caught.length === 1 && caught[0] !== unit)) {
      const foes = caught.filter(u => u.hostile), friends = caught.filter(u => !u.hostile);
      lines.push(h('p', {}, `Hits ${foes.length} ${foes.length === 1 ? 'enemy' : 'enemies'}`));
      if (friends.length > 0) lines.push(h('p', { className: 'warning' }, `Also hits ${friends.map(u => u.name).join(' and ')}`));
    }
    const travel = option.name === 'Stride' ? battle.moves().get(cell) : undefined;
    if (travel) lines.push(h('p', {}, `${travel.feet} feet`));
    const odds = forecast(battle, option.name, cell);
    const recalling = option.name === 'Recall Knowledge' || option.name === "Magus's Analysis";
    if (odds) lines.push(...oddsLines(odds, recalling, !recalling && odds.dc > 0 && !!unit?.hostile && !battle.knows(unit)));
    return lines;
  }

  // --- Interface ----------------------------------------------------------

  private refresh(): void {
    const { battle } = this;
    this.stage.terrain.setDoors(battle.board.shut);
    this.offered = battle.active.hostile || battle.deploying ? [] : battle.options();
    // Both weapons share one action here. The game asks which to use once a target is chosen.
    this.options = this.offered.filter(o => !o.base).map(o => ({ ...o, targets: [...new Set(this.offered.filter(x => x === o || x.base === o.name).flatMap(x => x.targets))] }));
    const keep = this.chosen && this.options.find(o => o.name === this.chosen!.name && o.targets.length > 0);
    this.chosen = keep ?? this.options.find(o => o.name === 'Strike' && o.targets.length > 0) ??
      this.options.find(o => o.name === 'Stride' && o.targets.length > 0) ?? null;
    this.pending = [];
    if (usingTouch() && !battle.deploying && !battle.result) {
      // A tile looked at on an earlier turn is not a target yet.
      if (this.turn !== battle.active.id) this.hovered = null;
      this.stage.reveal(battle.active.at);
    }
    this.turn = battle.active.id;
    for (const [id, view] of this.views) view.setActive(battle.active.id === id && !battle.result && !battle.deploying);
    // A planted banner has left the Commander's hands.
    for (const view of this.views.values()) { const flag = view.unit.name === 'Commander' && view.root.getObjectByName('banner'); if (flag) flag.visible = !battle.commander.planted; }
    // Spells that linger on the ground stay marked, and so do auras.
    this.stage.highlight('zone', new Set([...battle.zones.flatMap(z => z.squares), ...auraSquares(battle), ...championAura(battle), ...bannerAura(battle), ...animistAura(battle), ...domainAuras(battle)]));
    this.stage.terrain.setConjured(new Map([...battle.kineticist.walls.flatMap(w => w.squares.map((at): [Square, string] => [at, w.name])), ...battle.zones.filter(z => z.name === 'Protector Tree').map((z): [Square, string] => [z.squares[0], z.name]), ...(battle.commander.planted ? [[battle.commander.planted, battle.commander.fallen ? 'Fallen banner' : 'Planted banner'] as [Square, string]] : [])]));
    this.drawInitiative();
    this.drawBanner();
    this.drawCommand();
    if (battle.deploying) this.showZone(); else this.showTargets();
    this.setHint();
    if (this.hovered || usingTouch()) this.hover(this.hovered);
    if (battle.result && !dialogOpen()) this.showResult();
  }

  private picture(species: string, outfit = this.outfits.get(species)): HTMLElement {
    return this.image('portrait', 56, portrait(species, this.stage, outfit));
  }

  /** A creature, or a hero as built for the chosen level, for the windows outside a battle. */
  private face(name: string): HTMLElement { return this.picture(name, outfitAt(name, this.save.level, this.save.plans)); }

  private image(className: string, size: number, drawing: Promise<string>): HTMLElement {
    const image = h('img', { className, alt: '', width: size, height: size });
    void drawing.then(source => { if (source) image.src = source; });
    return image;
  }

  private drawInitiative(): void {
    const { battle } = this;
    // Whoever is acting comes first, as in a turn list.
    const upcoming = [...battle.order.slice(battle.index), ...battle.order.slice(0, battle.index)].filter(u => !u.hostile || u.hp > 0);
    $('initiative').replaceChildren(h('h2', {}, battle.deploying ? 'Turn order' : `Round ${battle.round}`), h('ol', {}, upcoming.map(unit => {
      const conditions = conditionsOf(unit, afflictionStatus(battle, unit));
      return h('li', { className: `${unit.hostile ? 'foe' : 'ally'}${unit === battle.active && !battle.deploying ? ' active' : ''}${unit.hp <= 0 ? ' down' : ''}` },
        h('button', { ariaLabel: `Inspect ${unit.name}`, onClick: () => openUnit(battle, unit, this.picture(speciesOf(unit))),
          onPointerEnter: () => this.stage.highlight('pick', [unit.at]), onPointerLeave: () => this.stage.highlight('pick', this.held ? [this.held.at] : new Set(this.pending)) },
          this.picture(speciesOf(unit)),
          h('span', { className: 'who' }, h('span', { className: 'name' }, unit.name), hpBar(unit),
            h('span', { className: 'detail' }, conditions.length > 0 ? conditions.slice(0, 2).join(', ') : `${this.battle.hpText(unit)} HP`))));
    })));
  }

  private drawBanner(): void {
    const { map } = this.battle.field!;
    $('banner').replaceChildren(h('strong', {}, this.battle.roster.title), h('span', {}, `Level ${this.battle.level}, ${this.battle.difficulty}, ${map.title}`), h('span', { className: 'region' }, map.region[0].toUpperCase() + map.region.slice(1)));
  }

  private drawCommand(): void {
    const { battle } = this;
    this.menu.draw(battle, this.options, this.chosen, this.busy || battle.deploying);
    if (!battle.deploying) return;
    const far = battle.field!.spacing === 'far';
    $('command').replaceChildren(h('div', { className: 'placing' },
      h('div', {}, h('strong', {}, 'Place your heroes'), h('p', {}, `The enemies start ${far ? 'far away' : 'close by'}. Move your heroes anywhere on the marked tiles.`)),
      h('button', { className: 'menu-button primary', disabled: this.busy, onClick: () => this.begin() }, h('span', {}, 'Begin battle'), h('kbd', {}, 'Enter'))));
  }

  private addFeed(line: string): void {
    const feed = $('feed');
    feed.append(h('p', { className: lineClass(line) }, lineText(line)));
    while (feed.childElementCount > 7) feed.firstElementChild!.remove();
  }

  // --- Dialogs -------------------------------------------------------------

  private showSetup(first = false): void {
    openSetup({
      level: this.save.level, difficulty: this.save.difficulty, mapName: this.save.map, maps: BIOMES, defaultMap: level => HOME_MAPS[level - 1], first,
      party: () => this.save.party, onParty: () => this.showPick(first), onBuilds: (level, back) => this.showPlans(level, back),
      onStart: (level, difficulty, map) => this.start(level, difficulty, map), portrait: name => this.face(name),
    });
  }

  /** Choose the heroes, then the battle. */
  private showPick(first = false): void {
    const keep = (party: string[]) => { this.save.party = party; this.store(); };
    openPick({
      party: this.save.party, first, portrait: name => this.face(name),
      onFeats: party => {
        keep(party);
        this.showPlans(this.save.level, () => this.showPick(first));
      },
      onDone: party => { keep(party); this.showSetup(first); },
    });
  }

  /** Plan the heroes before a battle, at any level. */
  private showPlans(level: number, onBack: () => void): void {
    const { plans, party } = this.save;
    openParty({ level, plans, party, hero: party[0] as ClassName, figure: outfit => this.image('figure', 96, figure(outfit, this.stage)), onBack, onApply: (plans, party) => { Object.assign(this.save, { plans, party }); this.store(); onBack(); } });
  }

  private showReactions(): void {
    openReactions(this.battle, this.save.reactions, name => this.picture(name), () => this.store());
  }

  private showParty(): void {
    const { active } = this.battle;
    openParty({
      level: this.battle.level, plans: this.save.plans, party: this.save.party, hero: (active.hostile ? this.save.party[0] : active.name) as ClassName,
      onApply: (plans, party, restart) => { Object.assign(this.save, { plans, party }); this.store(); if (restart) this.start(this.save.level, this.save.difficulty, this.save.map, this.battle.variant); }, figure: outfit => this.image('figure', 96, figure(outfit, this.stage)),
    });
  }

  private showResult(): void {
    const { battle } = this, won = battle.result === 'Victory';
    this.audio.play(won ? 'victory' : 'defeat');
    const standing = battle.order.filter(u => !u.hostile && u.hp > 0).length;
    const dialog = $<HTMLDialogElement>('dialog');
    dialog.className = 'sheet result';
    dialog.replaceChildren(h('h2', {}, won ? 'Victory' : 'Defeat'),
      h('p', {}, won ? `The battle took ${battle.round} ${battle.round === 1 ? 'round' : 'rounds'}, with ${standing} of ${this.save.party.length} heroes standing.` : `The party fell in round ${battle.round}.`),
      h('div', { className: 'result-actions' },
        won && battle.level < MAX_LEVEL && h('button', { className: 'primary', onClick: () => { closeDialog(); this.start(battle.level + 1, battle.difficulty, HOME_MAPS[battle.level]); } }, `Go to level ${battle.level + 1}`),
        h('button', { className: won ? '' : 'primary', onClick: () => { closeDialog(); this.start(battle.level, battle.difficulty, this.save.map, battle.variant); } }, 'Fight again'),
        h('button', { onClick: () => { closeDialog(); this.showSetup(); } }, 'Choose a battle'),
        h('button', { onClick: () => this.showLog() }, 'Battle log')));
    if (!dialog.open) dialog.showModal();
  }

  private showLog(): void {
    openLog(this.battle, () => {
      const blob = new Blob([JSON.stringify({ battle: exportReplay(this.before ?? this.battle), events: this.battle.history }, null, 2)], { type: 'application/json' });
      const link = h('a', { href: URL.createObjectURL(blob), download: `pf2-battle-level-${this.battle.level}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  private showOptions(): void { openOptions(this.save.settings, () => { this.applySettings(); this.store(); }); }

  // --- Input ---------------------------------------------------------------

  private bind(): void {
    const canvas = $('board');
    $('tools').append(
      h('button', { onClick: () => this.showSetup() }, 'Battles'), h('button', { onClick: () => this.showParty() }, 'Party'),
      h('button', { onClick: () => this.showReactions() }, 'Reactions'), h('button', { onClick: () => this.showLog() }, 'Log'), h('button', { onClick: () => this.showOptions() }, 'Options'));
    // The opening screens are not skipped by accident.
    $('dialog').addEventListener('cancel', event => { if ($('dialog').classList.contains('first')) event.preventDefault(); });
    const turn = (label: string, path: string, run: () => void) => {
      const button = h('button', { ariaLabel: label, title: label, onClick: run });
      button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
      return button;
    };
    $('camera').append(
      turn('Turn the view left', 'M8 4 4 8l4 4M4 8h9a6 6 0 0 1 0 12H9', () => this.stage.rotate(-1)), turn('Turn the view right', 'm16 4 4 4-4 4M20 8h-9a6 6 0 0 0 0 12h4', () => this.stage.rotate(1)),
      turn('Overhead view', 'M4 4h16v16H4zM4 12h16M12 4v16', () => this.stage.toggleHigh()), turn('Reset the view', 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', () => this.resetView()));
    const gestures = this.gestures();
    watchTouch(() => { this.hovered = null; this.refresh(); this.fit(); });
    let drag: { x: number; y: number; moved: boolean } | null = null;
    canvas.addEventListener('pointerdown', event => {
      if (isFinger(event)) { gestures.down(event.pointerId, event.clientX, event.clientY); return; }
      if (event.button === 0) { if (this.battle.deploying && !this.busy) this.grab(this.pick(event)); return; }
      drag = { x: event.clientX, y: event.clientY, moved: false };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (isFinger(event)) { gestures.move(event.pointerId, event.clientX, event.clientY); return; }
      if (drag) {
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (drag.moved || Math.abs(dx) + Math.abs(dy) > 4) { this.stage.pan(dx, dy); drag = { x: event.clientX, y: event.clientY, moved: true }; }
        return;
      }
      const cell = this.pick(event);
      if (cell !== this.hovered) this.hover(cell);
    });
    canvas.addEventListener('pointercancel', event => { gestures.cancel(event.pointerId); drag = null; });
    canvas.addEventListener('pointerup', event => {
      if (isFinger(event)) { gestures.up(event.pointerId, event.clientX, event.clientY); return; }
      if (event.button === 0) {
        const cell = this.pick(event);
        if (this.battle.deploying) { if (!this.busy) this.drop(cell); } else if (cell) this.clickTile(cell, event.shiftKey);
      } else if (drag && !drag.moved) this.cancel();
      drag = null;
    });
    canvas.addEventListener('pointerleave', event => { if (!drag && !isFinger(event)) this.hover(null); });
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('wheel', event => { event.preventDefault(); this.stage.zoomBy(Math.exp(-event.deltaY * 0.0011)); }, { passive: false });
    window.addEventListener('keydown', event => this.key(event));
    window.addEventListener('resize', () => this.fit());
  }

  /** What fingers on the board do. */
  private gestures(): Gestures {
    const at = (x: number, y: number) => this.pick({ clientX: x, clientY: y });
    const placing = () => this.battle.deploying && !this.busy;
    return new Gestures({
      press: (x, y) => {
        const cell = at(x, y);
        if (!placing() || !this.battle.order.some(u => !u.hostile && u.at === cell)) return false;
        this.grab(cell);
        return true;
      },
      carry: (x, y) => this.hover(at(x, y)),
      release: (x, y) => this.drop(at(x, y)),
      abandon: () => { this.held = null; if (this.battle.deploying) this.showZone(); },
      tap: (x, y) => { if (placing()) { this.grabbed = false; this.drop(at(x, y)); if (!this.held) this.hover(at(x, y)); } else this.tap(at(x, y)); },
      hold: (x, y) => {
        const cell = this.stage.pick(x, y), unit = this.battle.order.find(u => u.at === cell && (u.hp > 0 || !u.hostile));
        if (unit) openUnit(this.battle, unit, this.picture(speciesOf(unit)));
      },
      pan: (dx, dy) => this.stage.pan(dx, dy),
      pinch: (factor, x, y) => this.stage.zoomAt(factor, x, y),
      twist: quarters => this.stage.rotate(quarters),
    });
  }

  /** The first tap looks at a tile and the second one acts there, because a finger hides what it touches. */
  private tap(cell: Square | null): void {
    const { battle } = this;
    if (this.menu.close()) return;
    if (this.pickWeapon) { this.pickWeapon(null); return; }
    const free = !!cell && !this.busy && !battle.active.hostile && !battle.result;
    if (free && !this.chosen?.targets.includes(cell)) {
      const quick = this.pending.length === 0 && this.options.find(o => (o.name === 'Strike' || o.name === 'Stride') && o.targets.includes(cell));
      if (quick) { this.chosen = quick; this.showTargets(); this.drawCommand(); }
    } else if (free && cell === this.hovered) { this.clickTile(cell, false); return; }
    if (cell) this.audio.play('ui-hover', 0.5);
    this.hover(cell);
  }

  private cancel(): void { if (this.battle.deploying) { this.held = null; this.showZone(); } else if (this.pending.length > 0) { this.pending = []; this.showTargets(); } else { this.chosen = null; this.stage.clearHighlights(); this.drawCommand(); this.setHint(); } }

  private key(event: KeyboardEvent): void {
    if (dialogOpen() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.answer && (event.key === 'Enter' || event.key === 'Escape')) { event.preventDefault(); if (!event.repeat) this.answer(event.key === 'Enter'); return; }
    const digit = Number(event.key);
    if (this.pickWeapon) {
      const way = event.key === 'Enter' ? this.weapons[0] : this.weapons[digit - 1];
      if (way || event.key === 'Escape') { event.preventDefault(); if (!event.repeat) this.pickWeapon(way ?? null); return; }
    }
    if (this.battle.deploying && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if (!event.repeat) this.begin(); return; }
    if (digit >= 1 && digit <= 9) { this.menu.digit(digit); return; }
    switch (event.key.toLowerCase()) {
      case ' ': event.preventDefault(); if (!event.repeat) this.endTurn(); break;
      case 'escape': if (!this.menu.close()) this.cancel(); break;
      case 'q': this.stage.rotate(-1); break;
      case 'e': this.stage.rotate(1); break;
      case 'r': this.stage.toggleHigh(); break;
      case 'f': toggleFullScreen(); break;
      case 'o': this.showOptions(); break;
      case 'home': this.resetView(); break;
    }
  }
}

/** The chances of success. They stay hidden while they would give away an unknown creature's AC or saves. */
function oddsLines(f: Forecast, recalling: boolean, unknown: boolean): HTMLElement[] {
  const lines = f.provokes.map(name => h('p', { className: 'warning' }, `Provokes a Reactive Strike from ${name}`));
  if (f.dc === 0) return lines;
  if (unknown) return [...lines, h('p', { className: 'note' }, 'Recall Knowledge reveals the odds.')];
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const row = (label: string, value: number, kind: string) => h('div', { className: `odds ${kind}` }, h('span', {}, label), h('b', {}, percent(value)));
  if (f.kind === 'attack') {
    lines.push(h('div', { className: 'forecast' }, row(recalling ? 'Success' : 'Hit', f.odds[Degree.Success] + f.odds[Degree.CriticalSuccess], 'good'), row('Critical', f.odds[Degree.CriticalSuccess], 'great')));
  } else {
    lines.push(h('div', { className: 'forecast' }, row('Fails save', f.odds[Degree.Failure] + f.odds[Degree.CriticalFailure], 'good'), row('Critical', f.odds[Degree.CriticalFailure], 'great')));
  }
  return lines;
}

const game = new Game();
void setUpInstall();
if (import.meta.env.DEV) Object.assign(window, { game });
