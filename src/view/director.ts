import type { Combatant } from '../rules/combatant';
import type { Encounter } from '../rules/encounter';
import { sq, type Square } from '../rules/grid';
import type { Audio } from './audio';
import type { Effects, Element } from './effects';
import type { Stage } from './stage';
import type { UnitView } from './units';

const ELEMENTS: [RegExp, Element][] = [
  [/fire|ignition|blazing|burn|immolation|bomb|flame|lava/i, 'fire'], [/cold|frost|ice/i, 'cold'], [/electric|lightning|thunder/i, 'electricity'],
  [/heal|lance|holy|divine|radiance|faith|sanctify|smite|font|blessing|martyr|restorative|rebuke|choir/i, 'holy'],
  [/harm|void|death|shadow|spirit|blight|despair|petrif|venom/i, 'void'], [/force|telekinetic|spike|storm|shield|array|ablation/i, 'force'],
  [/swarm|hydraulic|rock/i, 'nature'], [/daze|fear|demoralize|taunt|gaze|screech|vision|vibration|noise|cry/i, 'mind'],
  [/spell|arcane|cascade|chromatic|magic|tome|bond|recharge/i, 'arcane'],
];
const ELEMENT_SOUND: Record<Element, string> = {
  fire: 'fire', cold: 'ice', electricity: 'lightning', arcane: 'arcane', holy: 'holy', void: 'arcane', force: 'arcane', nature: 'arcane', physical: 'sword-hit', mind: 'growl',
};
const RANGED = /R\d$|Lance|Ignition|Arc$|Frostbite|Rock|Bow|Projectile|Daze|Bolt|Ray|Bomb|Spine|Gaze|Void Warp|Fang/;
const OUTCOMES: Record<string, [string, string]> = {
  CriticalSuccess: ['Critical!', 'crit'], Failure: ['Miss', 'miss'], CriticalFailure: ['Miss', 'miss'],
};

export const elementOf = (action: string): Element => ELEMENTS.find(([pattern]) => pattern.test(action))?.[1] ?? 'physical';

/** Turns the battle log into movement, animation, sound and floating numbers. */
export class Director {
  /** Playback speed. */
  speed = 1;

  constructor(private readonly stage: Stage, private readonly effects: Effects, private readonly audio: Audio, private readonly views: Map<number, UnitView>) {}

  wait(seconds: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, (seconds * 1000) / this.speed));
  }

  private find(battle: Encounter, name: string): UnitView | undefined {
    const unit = battle.order.find(u => u.name === name);
    return unit && this.views.get(unit.id);
  }

  /** Play the log lines added since `from`, then settle every unit into its real state. */
  async play(battle: Encounter, from: number, aim: Square | null, onLine: (line: string) => void): Promise<void> {
    let actor: UnitView | undefined, action = '', target: UnitView | undefined, outcome = '', launched = false;
    for (const line of battle.history.slice(from)) {
      onLine(line);
      let match: RegExpMatchArray | null;
      if ((match = line.match(/^Round \d+ · (.+?)( acts first)?$/))) {
        await this.settle(battle);
        this.audio.play('turn-start', 0.5);
        await this.wait(0.18);
      } else if ((match = line.match(/^(.+) · (Stride|Crawl|Step) \d+ ft$/))) {
        const view = this.find(battle, match[1]);
        if (view) await this.walk(battle, view, view.unit.at);
      } else if ((match = line.match(/^d20 .* · (\w+)$/))) {
        outcome = match[1];
        if (actor && target && !launched) { await this.launch(actor, target, action); launched = true; }
        const isSave = /R\d$|Arc|Frostbite|breath|Screech|Gaze|Heal|Harm/.test(action);
        const word = OUTCOMES[outcome];
        if (word && target && !isSave && action !== 'Demoralize') {
          this.effects.text(target.chest, word[0], word[1]);
          if (word[1] === 'miss') { this.audio.play('miss', 0.7); await this.wait(0.25); }
        }
      } else if ((match = line.match(/^(.+) −(\d+) HP · (\d+)\/\d+$/))) {
        const victim = this.find(battle, match[1]);
        if (!victim) continue;
        if (actor && !launched) { await this.launch(actor, victim, action); launched = true; }
        await this.wound(victim, Number(match[2]), Number(match[3]), action, outcome === 'CriticalSuccess');
      } else if ((match = line.match(/^Restored (\d+) HP$/))) {
        const healed = target ?? actor;
        if (healed) this.mend(healed, Number(match[1]));
        await this.wait(0.35);
      } else if ((match = line.match(/^(.+?) · (.+?) → (.+)$/)) && this.find(battle, match[1]) && this.find(battle, match[3])) {
        [actor, action, target] = [this.find(battle, match[1]), match[2], this.find(battle, match[3])];
        launched = false;
        outcome = '';
        if (!/Strike|Fang|Fist|Claw|Jaws|Heal/.test(action)) await this.wait(0.05);
        if (/^(Taunt|Demoralize|Devise a Stratagem|Shielding Taunt|Recall Knowledge)/.test(action) || /^(Heal|Raise|Shield)/.test(action)) {
          await this.gesture(actor!, action, target);
          launched = true;
        }
      } else if ((match = line.match(/^(.+?) · (.+)$/)) && this.find(battle, match[1])) {
        const view = this.find(battle, match[1])!, words = match[2];
        if (view.unit === battle.active || view.unit.hostile || /Reactive|Spellstrike| R\d/.test(words)) {
          [actor, action, target, launched, outcome] = [view, words, undefined, false, ''];
          if (/ R\d$/.test(words) && aim) { await this.launchAt(view, aim, words); launched = true; }
          else if (/breath|Screech|Battle Cry|Gaze/.test(words)) { this.audio.play('roar'); this.stage.impact(0.5); await this.gesture(view, words); launched = true; }
          else if (!/\d/.test(words)) await this.gesture(view, words);
        }
        if (/^(Frightened|Prone|Off-guard|Persistent|Pushed|Knockdown|Stunned|Dying|Petrified|Clumsy|Enfeebled)/.test(words)) {
          this.effects.text(view.chest, words, 'status');
          await this.wait(0.12);
        }
      }
    }
    await this.settle(battle);
  }

  private async gesture(view: UnitView, action: string, target?: UnitView): Promise<void> {
    if (target && target !== view) view.turnTo(target.root.position);
    const element = elementOf(action);
    view.play('cast');
    this.effects.text(view.chest.setY(view.chest.y + view.height * 0.5), action, 'label');
    if (element === 'physical') this.audio.play(/Shield|Cover/.test(action) ? 'shield-block' : 'ui-click', 0.6);
    else { this.audio.play(ELEMENT_SOUND[element], 0.6); this.effects.gather(view.chest, element); }
    await this.wait(0.42);
  }

  /** Swing at, or shoot at, a target. */
  private async launch(actor: UnitView, target: UnitView, action: string): Promise<void> {
    const far = actor.unit.at.feet(target.unit.at) > 10 || RANGED.test(action);
    const element = elementOf(action);
    actor.turnTo(target.root.position);
    if (!far || element === 'physical' && !RANGED.test(action)) {
      actor.strike(target.root.position);
      actor.play('attack');
      await this.wait(0.36);
      return;
    }
    const spell = element !== 'physical';
    actor.play(spell ? 'cast' : 'attack');
    if (spell) this.effects.gather(actor.chest, element);
    await this.wait(0.32);
    this.audio.play(spell ? ELEMENT_SOUND[element] : 'throw', 0.8);
    if (element === 'electricity') { this.effects.bolt(actor.chest, target.chest); await this.wait(0.1); }
    else await this.effects.fly(actor.chest, target.chest, element);
  }

  /** Cast at a tile rather than a creature. */
  private async launchAt(actor: UnitView, aim: Square, action: string): Promise<void> {
    const element = elementOf(action), at = this.stage.terrain.position(aim).setY(this.stage.terrain.position(aim).y + 0.4);
    actor.turnTo(at);
    actor.play('cast');
    this.effects.text(actor.chest.setY(actor.chest.y + actor.height * 0.5), action.replace(/ R\d$/, ''), 'label');
    this.effects.gather(actor.chest, element);
    await this.wait(0.38);
    this.audio.play(ELEMENT_SOUND[element]);
    if (element === 'electricity') this.effects.bolt(actor.chest, at);
    else await this.effects.fly(actor.chest, at, element);
    this.effects.burst(at, element, 1.7);
  }

  private async wound(victim: UnitView, amount: number, hp: number, action: string, critical: boolean): Promise<void> {
    const element = elementOf(action);
    if (element === 'physical') { this.effects.slash(victim.chest, critical); this.audio.play(victim.unit.name === 'Guardian' ? 'armor-hit' : 'sword-hit'); }
    else { this.effects.burst(victim.chest, element, critical ? 1.4 : 0.9); this.audio.play(ELEMENT_SOUND[element], 0.6); }
    if (critical || amount >= victim.unit.maxHp / 4) this.stage.impact(critical ? 0.7 : 0.4);
    this.effects.text(victim.chest, String(amount), critical ? 'damage big' : 'damage');
    victim.hurt();
    victim.setHp(hp);
    await this.wait(0.3);
    if (hp > 0) return;
    this.audio.play('death');
    victim.setDown(true);
    await this.wait(0.35);
  }

  private mend(view: UnitView, amount: number): void {
    this.effects.rise(view.chest, 'holy');
    this.audio.play('heal');
    this.effects.text(view.chest, `+${amount}`, 'heal');
    view.setHp(Math.min(view.unit.maxHp, view.shownHp + amount));
  }

  private async walk(battle: Encounter, view: UnitView, to: Square): Promise<void> {
    const path = findPath(battle, view, to);
    const steps = setInterval(() => { this.audio.play('footstep', 0.45); this.effects.dust(view.root.position.clone()); }, 270 / this.speed);
    this.audio.play('footstep', 0.45);
    await view.walk(path);
    clearInterval(steps);
  }

  /** Slide displaced units into place and correct anything the log did not mention. */
  private async settle(battle: Encounter): Promise<void> {
    const moves: Promise<void>[] = [];
    for (const unit of battle.order) {
      const view = this.views.get(unit.id);
      if (!view) continue;
      if (view.shownAt !== unit.at) moves.push(view.walk(view.unit.hp > 0 && view.shownAt.feet(unit.at) > 5 ? findPath(battle, view, unit.at) : [unit.at], unit.hp <= 0));
      if (view.shownHp < unit.hp) this.mend(view, unit.hp - view.shownHp);
      view.sync();
    }
    await Promise.all(moves);
  }
}

/** The shortest walk between two tiles, for drawing. The rules have already approved the move. */
function findPath(battle: Encounter, view: UnitView, to: Square): Square[] {
  const from = view.shownAt, { unit } = view;
  const foes = new Set(battle.order.filter((u: Combatant) => u.hostile !== unit.hostile && u.hp > 0).map(u => u.at));
  const cost = new Map<Square, number>([[from, 0]]), previous = new Map<Square, Square>(), open = [from];
  while (open.length > 0) {
    open.sort((a, b) => cost.get(a)! - cost.get(b)!);
    const cell = open.shift()!;
    if (cell === to) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const next = sq(cell.x + dx, cell.y + dy);
      if (!battle.board.lineOfEffect(cell, next) || (foes.has(next) && next !== to)) continue;
      if (dx && dy && (battle.board.walls.has(sq(next.x, cell.y)) || battle.board.walls.has(sq(cell.x, next.y)))) continue;
      const total = cost.get(cell)! + (dx && dy ? 1.45 : 1) + (battle.board.rough.has(next) ? 1 : 0);
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      previous.set(next, cell);
      if (!open.includes(next)) open.push(next);
    }
  }
  const path: Square[] = [];
  for (let cell: Square | undefined = to; cell && cell !== from; cell = previous.get(cell)) path.unshift(cell);
  return path.length > 0 ? path : [to];
}
