import type { Combatant } from '../rules/combatant';
import type { Encounter } from '../rules/encounter';
import type { DamageKind } from '../rules/defenses';
import { sq, type Square } from '../rules/grid';
import type { Audio } from './audio';
import type { Effects, Element } from './effects';
import { categoryOf, spellName, spellOf } from './describe';
import type { Stage } from './stage';
import type { UnitView } from './units';

const ELEMENTS: [RegExp, Element][] = [
  [/\(cold\)/, 'cold'], [/\((acid|poison)\)/, 'nature'], [/^(Earth|Wood|Water|Bonfire)\b.* Blast/, 'nature'], [/^(Air|Metal)\b.* Blast( \((slashing|piercing|physical)\)|$)/, 'force'],
  [/fire|ignition|blazing|burn|immolation|bomb|flam|lava|pyre/i, 'fire'], [/cold|frost|ice|icicle|chill|winter/i, 'cold'], [/electric|lightning|thunder/i, 'electricity'],
  [/heal|lance|holy|divine|radiance|faith|sanctify|smite|font|blessing|martyr|restorative|rebuke|choir/i, 'holy'],
  [/harm|void|death|shadow|spirit|blight|despair|petrif|venom/i, 'void'], [/force|telekinetic|spike|storm|shield|array|ablation/i, 'force'],
  [/swarm|hydraulic|rock|boulder/i, 'nature'], [/daze|fear|demoralize|taunt|gaze|screech|vision|vibration|noise|cry/i, 'mind'],
  [/spell|arcane|cascade|chromatic|magic|tome|bond|recharge/i, 'arcane'],
];
const ELEMENT_SOUND: Record<Element, string> = {
  fire: 'fire', cold: 'ice', electricity: 'lightning', arcane: 'arcane', holy: 'holy', void: 'arcane', force: 'arcane', nature: 'arcane', physical: 'sword-hit', mind: 'growl',
};
/** The look of each kind of spell damage. */
const KINDS: Partial<Record<DamageKind, Element>> = {
  Fire: 'fire', Cold: 'cold', Electricity: 'electricity', Acid: 'nature', Poison: 'nature', Sonic: 'mind', Mental: 'mind', Void: 'void', Spirit: 'holy', Force: 'force', Physical: 'nature',
};
/** Actions that act on someone without a blow. */
const WORDS = /^(Taunt|Demoralize|Devise a Stratagem|Shielding Taunt|Recall Knowledge|Bon Mot|Evangelize|Disturbing Knowledge|Battle Cry|Battle Medicine|First Aid|Feint|Hunt Prey|Favored Prey|Warden's Boon|Additional Recollection)/;
/** Conditions worth floating above a unit. */
const STATUS = /^(Listless|Loses the action|Challenged to perform|Has no answer|Performs against|No longer |Weakest save|Responds to|Looks back at|Pinned between|Open to an ally|Unsteady|Screened by|Shakes off|Reaches for|Pulls out|Ill-fated|Engulfed|Carried|A mirror breaks|Every mirror breaks|Lost in the geometry|Comes out of|Cannot act against|Too powerful|Grows fangs|Restrained|Weak grip|Loses sight of|Spots |Distracted|Drops its|Stable|Breaks free|The bleeding stops|Prepares to Aid|Weakness|Frightened|Prone|Off-guard|Persistent|Pushed|Pulled|Knockdown|Stunned|Dying|Petrified|Clumsy|Enfeebled|Stupefied|Drained|Sickened|Slowed|Paralyzed|Fleeing|Immobilized|Grabbed|Blinded|Dazzled|Concealed|Invisible|Fatigued|Asleep|Calmed|Confused|Quickened|Flying|No reactions|Nimble Dodge|Spell disrupted|Action disrupted|Wipes its eyes|Swat Projectile|Boiling Blood$|Frozen in place|Wakes up|Hits itself|Flung|Falls|Skewered|Open to your impulses|Metal Carapace shatters|Doomed to|.+ stage \d$|.+ ends$)/;
const RANGED = /R\d$|Lance|Ignition|Arc$|Frostbite|Rock|Boulder|Icicle|^Flame$|Bow|Projectile|Daze|Bolt|Ray|Bomb|Spine|Gaze|Void Warp|Fang| Blast|Lightning Rod|Ballista/;
const OUTCOMES: Record<string, [string, string]> = {
  CriticalSuccess: ['Critical!', 'crit'], Failure: ['Miss', 'miss'], CriticalFailure: ['Miss', 'miss'],
};

export function elementOf(action: string): Element {
  const spec = spellOf(action);
  if (spec && spec.kind !== 'Other') return KINDS[spec.kind] ?? 'arcane';
  const named = ELEMENTS.find(([pattern]) => pattern.test(action))?.[1];
  if (/^(Untamed|Plant) (Form|Shift)|Fruit|Cornucopia|Floral/.test(action)) return 'nature';
  return named ?? (!spec ? 'physical' : spec.traditions.includes('arcane') ? 'arcane' : spec.traditions.includes('divine') ? 'holy' : 'nature');
}

/** Whether an action is resolved with a saving throw rather than an attack roll. */
const usesSave = (action: string): boolean => {
  const spec = spellOf(action);
  return spec ? spec.defense !== 'SpellAttack' : /R\d$|Arc|Frostbite|Breath$|Roaring wind|Screech|Gaze|Heal|Harm|Extract Element/.test(action);
};

/** Who is doing what as the log plays. */
interface Scene { actor: UnitView | undefined; action: string; target: UnitView | undefined; outcome: string; launched: boolean; saving: boolean }
const OPENING: Scene = { actor: undefined, action: '', target: undefined, outcome: '', launched: false, saving: false };

/** Turns the battle log into movement, animation, sound and floating numbers. */
export class Director {
  /** Playback speed. */
  speed = 1;
  private scene: Scene = OPENING;

  constructor(private readonly stage: Stage, private readonly effects: Effects, private readonly audio: Audio, private readonly views: Map<number, UnitView>) {}

  wait(seconds: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, (seconds * 1000) / this.speed));
  }

  private find(battle: Encounter, name: string): UnitView | undefined {
    const unit = battle.order.find(u => u.name === name);
    return unit && this.views.get(unit.id);
  }

  /**
   * Play the log lines added since `from`, then settle every unit into its real state. `resume` carries on with
   * the action that a question about a reaction interrupted.
   */
  async play(battle: Encounter, from: number, aim: Square | null, onLine: (line: string) => void, resume = false): Promise<void> {
    let { actor, action, target, outcome, launched, saving }: Scene = resume ? this.scene : { ...OPENING };
    for (const line of battle.history.slice(from)) {
      onLine(line);
      let match: RegExpMatchArray | null;
      if ((match = line.match(/^Round \d+ · (.+?)( acts first)?$/))) {
        await this.settle(battle);
        this.audio.play('turn-start', 0.5);
        await this.wait(0.18);
      } else if ((match = line.match(/^(.+) · (Stride|Sneak|Crawl|Step) \d+ ft$/))) {
        const view = this.find(battle, match[1]);
        if (view) await this.walk(battle, view, view.unit.at);
      } else if (/ save \(DC \d+\)$/.test(line)) {
        // The next roll is the target's own save, not another attack.
        saving = true;
      } else if (saving && line.startsWith('d20 ')) {
        saving = false;
      } else if ((match = line.match(/^d20 .* · (\w+)$/))) {
        outcome = match[1];
        if (actor && target && !launched) { await this.launch(actor, target, action); launched = true; }
        const word = OUTCOMES[outcome];
        if (word && target && !usesSave(action) && action !== 'Demoralize') {
          const missed = word[1] === 'miss' && categoryOf(action) === 'Skills';
          this.effects.text(target.chest, missed ? 'Fails' : word[0], word[1]);
          if (word[1] === 'miss') { this.audio.play('miss', 0.7); await this.wait(0.25); }
        }
      } else if ((match = line.match(/^(.+) −(\d+) HP(?: · (?:(\d+)\/\d+|\d+%|Defeated))?$/))) {
        const victim = this.find(battle, match[1]);
        if (!victim) continue;
        if (actor && !launched) { await this.launch(actor, victim, action); launched = true; }
        // The log keeps quiet about the Hit Points of creatures the party has not identified.
        const left = match[3] ? Number(match[3]) : line.endsWith('Defeated') ? 0 : Math.max(1, victim.shownHp - Number(match[2]));
        await this.wound(victim, Number(match[2]), left, action, outcome === 'CriticalSuccess');
      } else if ((match = line.match(/^(?:(.+) · )?Restored (\d+) HP$/))) {
        const healed = match[1] ? this.find(battle, match[1]) : target ?? actor;
        if (healed) this.mend(healed, Number(match[2]));
        await this.wait(0.35);
      } else if ((match = line.match(/^(.+) · Swaps with (.+)$/))) {
        const both = [match[1], match[2]].map(name => this.find(battle, name)).filter(v => v !== undefined);
        this.audio.play('footstep', 0.45);
        await Promise.all(both.map(v => v.walk([v.unit.at])));
      } else if ((match = line.match(/^(.+) · Aid → .+$/)) && this.find(battle, match[1])) {
        // An ally helps with a check that is under way. The next roll is the ally's.
        this.effects.text(this.find(battle, match[1])!.chest, 'Aid', 'label');
        saving = true;
        await this.wait(0.2);
      } else if ((match = line.match(/^(.+) · (Accompany|Counter Performance|Loremaster's Etude|Ode to Ouroboros|Emotional Push|Educate Allies|Double Take|Just A Flesh Wound)(?: → .+)?$/)) && this.find(battle, match[1])) {
        // The Bard chimes in while someone else is acting.
        const bard = this.find(battle, match[1])!;
        this.effects.text(bard.chest, match[2], 'label');
        this.effects.gather(bard.chest, 'holy');
        if (/^(Accompany|Counter|Just)/.test(match[2])) saving = true;
        await this.wait(0.3);
      } else if ((match = line.match(/^(.+) · (Practice Makes Perfect|Flame Barrier|Enduring Might|Delay Consequence)$/)) && this.find(battle, match[1])) {
        // A reaction spell in the middle of someone else's action.
        const caster = this.find(battle, match[1])!;
        caster.play('cast');
        this.effects.text(caster.chest, match[2], 'label');
        this.effects.gather(caster.chest, 'holy');
        this.audio.play(ELEMENT_SOUND.holy, 0.6);
        await this.wait(0.42);
      } else if ((match = line.match(/^(.+?) · (.+?) → (.+)$/)) && this.find(battle, match[1]) && this.find(battle, match[3])) {
        [actor, action, target] = [this.find(battle, match[1]), match[2], this.find(battle, match[3])];
        launched = false;
        outcome = '';
        if (!/Strike|Fang|Fist|Claw|Jaws|Heal/.test(action)) await this.wait(0.05);
        if (WORDS.test(action) || /^(Heal|Raise|Shield)/.test(action)) {
          await this.gesture(actor!, action, target);
          launched = true;
        }
      } else if ((match = line.match(/^(.+?) · (.+)$/)) && this.find(battle, match[1])) {
        const view = this.find(battle, match[1])!, words = match[2];
        if (/^(Opens|Closes) a door$/.test(words)) {
          this.audio.play('shield-block', 0.45);
          this.stage.terrain.setDoors(battle.board.shut);
          await this.wait(0.45);
          continue;
        }
        if (STATUS.test(words)) {
          this.effects.text(view.chest, words.replace(/ \(.+\)$/, ''), 'status');
          await this.wait(0.12);
          continue;
        }
        if (/^(Becomes an? |Returns to their)/.test(words)) {
          this.effects.burst(view.chest, 'nature', 1.6);
          this.audio.play('roar', 0.7);
          await view.reshape();
          await this.wait(0.35);
          continue;
        }
        if (view.unit === battle.active || view.unit.hostile || /Reactive|Spellstrike| R\d/.test(words)) {
          [actor, action, target, launched, outcome] = [view, words, undefined, false, ''];
          if (categoryOf(words) === 'Spells' && spellOf(words) && aim && aim !== view.unit.at) { await this.launchAt(view, aim, words); launched = true; }
          else if (/Breath$|Roaring wind|Stoke the Flames|Screech|Battle Cry|Gaze/.test(words)) { this.audio.play('roar'); this.stage.impact(0.5); await this.gesture(view, words); launched = true; }
          else if (spellOf(words) || !/\d/.test(words)) await this.gesture(view, words);
        }
      }
    }
    this.scene = { actor, action, target, outcome, launched, saving };
    await this.settle(battle);
  }

  private async gesture(view: UnitView, action: string, target?: UnitView): Promise<void> {
    if (target && target !== view) view.turnTo(target.root.position);
    const element = elementOf(action);
    view.play('cast');
    this.effects.text(view.chest.setY(view.chest.y + view.height * 0.5), spellOf(action) ? spellName(action) : action, 'label');
    if (element === 'physical') this.audio.play(/Shield|Cover/.test(action) ? 'shield-block' : 'ui-click', 0.6);
    else { this.audio.play(ELEMENT_SOUND[element], 0.6); this.effects.gather(view.chest, element); }
    await this.wait(0.42);
  }

  /** Swing at, or shoot at, a target. */
  private async launch(actor: UnitView, target: UnitView, action: string): Promise<void> {
    const far = actor.unit.at.feet(target.unit.at) > 10 || RANGED.test(action) || actor.unit.rangeIncrement > 0 || (spellOf(action)?.rangeFeet ?? 0) > 5;
    const element = elementOf(action), shoots = RANGED.test(action) || /^Throw /.test(action) || (actor.unit.rangeIncrement > 0 && far);
    actor.turnTo(target.root.position);
    if (!far || element === 'physical' && !shoots) {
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
    this.effects.text(actor.chest.setY(actor.chest.y + actor.height * 0.5), spellName(action), 'label');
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
      if (dx && dy && (!battle.board.isOpen(sq(next.x, cell.y)) || !battle.board.isOpen(sq(cell.x, next.y)))) continue;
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
