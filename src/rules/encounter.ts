import { AfflictionState, afflictionAct, afflictionOptions, afflictionTurnEnd, afflictionTurnStart, petrified, tryFocusGaze } from './afflictions';
import { rosterFor } from './bestiary';
import { chassisFor } from './chassis';
import { attackPenalty, basicSave, Degree, resolveCheck, signed } from './checks';
import { ClericState, clericAct, clericOnTurnEnd, clericOnTurnStart, clericOptions, clericSpeedPenalty } from './cleric';
import { adjust, attack, canStrike, damage, provoke, spellTargetsForArc, targetAt } from './combat';
import { Combatant } from './combatant';
import { spellKind } from './defenses';
import { evaluateFeats, validateSelection } from './feats';
import { Grid, sq, type Square, type Travel } from './grid';
import { GuardianState, guardianAct, guardianIsImmobilized, guardianMoves, guardianOnAfterMove, guardianOnTurnEnd, guardianOnTurnStart, guardianOptions } from './guardian';
import { InvestigatorState, investigatorAct, investigatorAllySkillMod, investigatorBlocksStrike, investigatorEndTurnTick, investigatorOptions, investigatorStartTurn } from './investigator';
import { MagusState, magusAct, magusBeforeEnemyMove, magusBeforeEnemyRanged, magusEnterCascade, magusOnTurnEnd, magusOnTurnStart, magusOptions, magusRoundStart, magusSpeedBonus } from './magus';
import { monsterSpecial } from './monsters';
import { Rng } from './rng';
import { castPrepared, findSpell, getPrepared, losePrepared, preparedOptions, type PreparedEntry, shards, tryMatchPrepared } from './spells';
import { ActionLost, CLASS_NAMES, type EnemyAttack, type Option } from './types';
import { defaultSubclass, HARMFUL, weaponFor } from './subclasses';
import { WizardState, wizardAct, wizardAfterAction, wizardHasActiveShape, wizardOnBaseSpellshape, wizardOnTurnEnd, wizardOnTurnStart, wizardOptions } from './wizard';

/** The subclass and feats chosen for a hero. */
export interface Build { subclass?: string; feats: string[] }

/** Choices for each class, by class name. */
export type Builds = Record<string, Build>;

/** One accepted command. The round and actor let a replay detect a mismatch. */
export interface Decision { round: number; actor: number; action: string; at: Square; targets: Square[] | null }

export const PASS_COMMAND = 'End turn';
export const AI_COMMAND = 'Enemy decision';

const HERO_STARTS = [sq(3, 5), sq(2, 6), sq(1, 5), sq(3, 3), sq(1, 3)];
const SPELLSHAPES = ['Reach Spell', 'Widen Spell', 'Heroic Recovery', 'Quickened Casting'];
const MANIPULATE_ACTIONS = new Set(['Ignition', 'Spellstrike', 'Electric Arc', 'Frostbite', 'Heal', 'Heal touch', 'Divine Lance']);

/** One deterministic tactical battle. The same seed, builds and commands always give the same result. */
export class Encounter {
  readonly board = new Grid(10, 10);
  readonly level: number;
  readonly seed: bigint;
  readonly rng: Rng;
  /** Initiative order, including downed combatants. */
  readonly order: Combatant[] = [];
  /** Index of the acting combatant in the initiative order. */
  index = 0;
  round = 1;
  actions = 3;
  /** Attacks attempted this turn. */
  attacks = 0;
  /** Player-facing battle log. */
  readonly history: string[] = [];
  readonly commands: Decision[] = [];

  /** Diagonal parity carried between Strides this turn. */
  odd = false;
  /** Target of the current stratagem, and its predicted d20. */
  devised: Combatant | null = null;
  forecast = 0;
  /** Spellshape waiting for the next spell. */
  shape = '';
  /** Extra weapon damage die for the rest of the turn. */
  imbueSides = 0;
  /** The last action allows Arcane Cascade. */
  canCascade = false;
  /** Explicit targets for the spell being cast. */
  aims: Square[] | null = null;
  resolvingEnemy = false;
  readonly prepared = new Map<number, PreparedEntry[]>();

  readonly guardian = new GuardianState();
  readonly investigator = new InvestigatorState();
  readonly cleric = new ClericState();
  readonly magus = new MagusState();
  readonly wizard = new WizardState();
  readonly afflictions = new AfflictionState();

  /** Build the five heroes and the enemies for their level (1 to 10). */
  constructor(level: number, seed: number | bigint, builds: Builds = {}) {
    const roster = rosterFor(level);
    this.level = level;
    this.seed = BigInt(seed);
    this.rng = Rng.forBattle(this.seed, level);
    for (const name of CLASS_NAMES) this.order.push(this.createHero(name, builds[name] ?? { feats: [] }));
    roster.enemies.forEach((monster, i) => {
      this.order.push(new Combatant({
        ...monster, id: this.order.length, hostile: true, monster, baseAc: monster.ac,
        at: sq(7 + Math.trunc(i / 8), ((4 + i * 3) % 8) + 1),
        initiative: this.roll(20) + monster.perception,
      }));
    });
    this.order.sort((a, b) => b.initiative - a.initiative || Number(b.hostile) - Number(a.hostile));
    this.history.push(`Round 1 · ${this.active.name} acts first`);
  }

  private createHero(name: string, { subclass = defaultSubclass(name), feats }: Build): Combatant {
    const { level } = this;
    const c = chassisFor(name, level, subclass);
    const { errors } = validateSelection(name, level, feats, subclass);
    if (errors.length > 0) throw new Error(errors.join(' '));
    const build = evaluateFeats(name, level, feats, subclass);
    const martial = name === 'Guardian' || name === 'Magus';
    const weapon = weaponFor(name, subclass);
    const harmful = subclass.endsWith(HARMFUL);
    const fontSlots = name === 'Cleric' ? Object.values(c.bonusSpellSlots).reduce((sum, n) => sum + n, 0) : 0;
    // Emblazon Armament tracks a Cleric's shield itself.
    const hardness = !weapon.shield || feats.includes('Emblazon Armament') ? 0 : level >= 10 ? 13 : level >= 7 ? 10 : level >= 4 ? 8 : 5;
    const hero = new Combatant({
      id: this.order.length, name, hostile: false, at: HERO_STARTS[this.order.length], maxHp: c.maxHp,
      initiative: this.roll(20) + c.perception, baseAc: c.ac, attack: c.attack, speed: c.speed,
      fort: c.fort, reflex: c.reflex, will: c.will, dc: c.spellDc, int: c.int, dex: c.dex, cha: c.cha,
      build, hardness: hardness + build.shieldHardnessBonus, shieldMax: hardness * (level >= 4 ? 8 : 4),
      dice: level >= 4 ? 2 : 1, sides: weapon.sides, reach: weapon.reach, rangeIncrement: weapon.rangeIncrement,
      bonus: (weapon.rangeIncrement > 0 ? 0 : c.str) + (level >= 7 && (martial || name === 'Investigator') ? 2 : 0),
      font: harmful ? 0 : fontSlots,
    });
    for (const [rank, count] of Object.entries(c.spellSlots)) hero.slots[Number(rank)] = count;
    if (harmful) hero.slots[this.rank] += fontSlots;
    return hero;
  }

  /** The combatant whose turn it is. */
  get active(): Combatant { return this.order[this.index]; }

  /** Highest spell rank at this level. */
  get rank(): number { return Math.trunc((this.level + 1) / 2); }

  /** "Victory", "Defeat", or empty while the battle continues. */
  get result(): '' | 'Victory' | 'Defeat' {
    if (!this.order.some(u => u.hostile && u.hp > 0)) return 'Victory';
    return this.order.some(u => !u.hostile && u.hp > 0 && !petrified(this, u)) ? '' : 'Defeat';
  }

  /** Extra spell range from Reach Spell. */
  get reachBonus(): number { return this.shape === 'Reach Spell' ? 30 : 0; }

  roll(sides: number, count = 1): number { return this.rng.roll(sides, count); }

  /** Resolve a d20 check and write it to the log. */
  check(die: number, mod: number, dc: number): Degree {
    const result = resolveCheck(die, mod, dc);
    this.history.push(`d20 ${die} ${signed(mod)} = ${die + mod} vs ${dc} · ${Degree[result]}`);
    return result;
  }

  /** Actions a spell costs with the current spellshape. */
  castCost(cost: number, rank: number): number {
    return this.shape === 'Quickened Casting' && rank <= this.rank - 2 ? Math.max(1, cost - 1) : cost;
  }

  private record(action: string, at: Square): void {
    if (this.resolvingEnemy) return;
    this.commands.push({ round: this.round, actor: this.active.id, action, at, targets: this.aims && [...this.aims] });
  }

  /** Advance to the next combatant able to act, handling recovery and durations. */
  endTurn(): void {
    if (this.result) return;
    this.record(PASS_COMMAND, this.active.at);
    this.canCascade = false;
    guardianOnTurnEnd(this, this.active);
    clericOnTurnEnd(this, this.active);
    wizardOnTurnEnd(this, this.active);
    investigatorEndTurnTick(this);
    afflictionTurnEnd(this, this.active);
    if (this.result) return;
    this.shape = '';
    this.imbueSides = 0;
    do {
      const ending = this.active;
      magusOnTurnEnd(this, ending);
      ending.heroic = false;
      if (ending.hp > 0 && ending.fireDice > 0) {
        this.history.push('Persistent fire');
        damage(this, ending, adjust(this, ending, 'Fire', this.roll(ending.fireSides, ending.fireDice)), false, false);
        if (this.roll(20) >= 15) this.active.fireDice = 0;
        if (this.result) return;
      }
      this.active.frightened = Math.max(0, this.active.frightened - 1);
      if (++this.index === this.order.length) { this.round++; this.index = 0; }
      this.beginRecovery(this.active);
    } while (this.active.hp <= 0 || petrified(this, this.active));
    this.actions = 3;
    this.attacks = 0;
    this.odd = false;
    this.devised = null;
    this.forecast = 0;
    magusOnTurnStart(this, this.active);
    guardianOnTurnStart(this, this.active);
    clericOnTurnStart(this, this.active);
    wizardOnTurnStart(this, this.active);
    investigatorStartTurn(this, this.active);
    afflictionTurnStart(this, this.active);
    if (this.active.dazed) { this.actions = Math.max(0, this.actions - 1); this.active.dazed = false; }
    this.history.push(`Round ${this.round} · ${this.active.name}`);
  }

  private beginRecovery(unit: Combatant): void {
    if (unit.ability('Battle Cry')) for (const ally of this.order) ally.battleCry = 0;
    unit.reaction = unit.hp > 0 && !petrified(this, unit);
    unit.shield = 0;
    unit.raisedSymbol = false;
    unit.exposed = false;
    if (unit.hp <= 0) {
      wizardOnTurnEnd(this, unit);
      guardianOnTurnStart(this, unit);
    }
    magusRoundStart(this, unit);
    if (unit.name === 'Guardian') for (const foe of this.order) foe.taunted = false;
    if (unit.dying <= 0 || unit.dying >= 4) return;
    const degree = resolveCheck(this.roll(20), 0, 10 + unit.dying);
    unit.dying = Math.min(4, Math.max(0, unit.dying + [2, 1, -1, -2][degree]));
    if (unit.dying === 0) unit.wounded++;
    this.history.push(`${unit.name} recovery · ${Degree[degree]} · dying ${unit.dying}`);
  }

  /** Legal destinations for one Stride, or one Crawl while prone. */
  moves(): Map<Square, Travel> {
    const a = this.active;
    const speed = a.prone ? 5 : Math.max(5, a.speed + (a.heroic ? 5 : 0) + magusSpeedBonus(a) - clericSpeedPenalty(this, a));
    const allies = new Set(this.order.filter(u => u.hostile === a.hostile && (!u.hostile || u.hp > 0)).map(u => u.at));
    const foes = new Set(this.order.filter(u => u.hostile !== a.hostile && u.hp > 0).map(u => u.at));
    return guardianMoves(this, a, speed, this.odd, allies, foes);
  }

  /** Every action available now. The interface and the enemies both choose from this list. */
  options(): Option[] {
    return [...this.listOptions()];
  }

  private *listOptions(): Generator<Option> {
    const a = this.active;
    if (this.result || a.hp === 0) return;
    if (a.name === 'Investigator')
      for (const option of investigatorOptions(this)) if (option.cost <= this.actions) yield option;
    if (this.actions === 0) return;
    const foes = this.order.filter(u => u.hostile !== a.hostile && u.hp > 0);
    const inRange = (feet: number) =>
      foes.filter(u => u.at.feet(a.at) <= feet && this.board.lineOfEffect(a.at, u.at)).map(u => u.at);
    const nearWall = () => [...this.board.walls].some(w => w.feet(a.at) <= 5);
    const moves = this.moves();
    yield { name: a.prone ? 'Crawl' : 'Stride', cost: 1, targets: [...moves.keys()] };
    if (!a.prone && !a.hostile)
      yield { name: 'Step', cost: 1, targets: [...moves].filter(([cell, travel]) => travel.feet === 5 && !this.board.rough.has(cell)).map(([cell]) => cell) };
    if (a.prone && !guardianIsImmobilized(this, a)) yield { name: 'Stand', cost: 1, targets: [a.at] };
    yield { name: 'Strike', cost: 1, targets: foes.filter(u => canStrike(this, a, u, 6) && !investigatorBlocksStrike(this, a, u)).map(u => u.at) };
    if (a.hostile) return;

    yield* afflictionOptions(this);
    if (a.takingCover) yield { name: 'Leave Cover', cost: 0, targets: [a.at] };
    else if (a.prone || nearWall()) yield { name: 'Take Cover', cost: 1, targets: [a.at] };
    for (const shape of SPELLSHAPES) {
      if (!a.has(shape) || this.shape !== '' || (a.name === 'Wizard' && wizardHasActiveShape(this))) continue;
      if (shape === 'Quickened Casting' && a.quickenedUsed) continue;
      yield { name: shape, cost: shape === 'Quickened Casting' ? 0 : 1, targets: [a.at] };
    }
    if (a.has('Raise Symbol') && !a.raisedSymbol) yield { name: 'Raise Symbol', cost: 1, targets: [a.at] };
    if (a.shield < 2 && a.shieldHp > Math.trunc(a.shieldMax / 2)) yield { name: 'Raise Shield', cost: 1, targets: [a.at] };
    yield { name: 'Demoralize', cost: 1, targets: foes.filter(u => !u.demoralizedBy.has(a.id) && a.at.feet(u.at) <= 30).map(u => u.at) };
    switch (a.name) {
      case 'Guardian':
        for (const option of guardianOptions(this)) if (option.cost <= this.actions) yield option;
        yield { name: 'Taunt', cost: 1, targets: inRange(a.build!.tauntRangeFeet) };
        break;
      case 'Investigator':
        if (this.forecast === 0) yield { name: 'Devise a Stratagem', cost: 1, targets: inRange(100) };
        break;
      case 'Magus':
        for (const option of magusOptions(this)) if (option.cost <= this.actions) yield option;
        if (!a.charged) yield { name: 'Recharge', cost: 1, targets: [a.at] };
        if (a.charged && this.actions >= 2) yield { name: 'Spellstrike', cost: 2, targets: foes.filter(u => canStrike(this, a, u)).map(u => u.at) };
        if (!a.cascade && this.canCascade) yield { name: 'Arcane Cascade', cost: 1, targets: [a.at] };
        if (this.actions >= 2) yield { name: 'Ignition', cost: 2, targets: inRange(30) };
        break;
      case 'Cleric':
        for (const option of clericOptions(this)) if (option.cost <= this.actions) yield option;
        if (a.font > 0) {
          const injured = (feet: number) => this.order
            .filter(u => !u.hostile && u.hp < u.maxHp && u.dying < 4 && u.at.feet(a.at) <= feet && this.board.lineOfEffect(a.at, u.at)).map(u => u.at);
          yield { name: 'Heal touch', cost: 1, targets: injured(Math.max(5, this.reachBonus)) };
          if (this.actions >= 2) yield { name: 'Heal', cost: 2, targets: injured(30 + this.reachBonus) };
        }
        if (this.actions >= 2) yield { name: 'Divine Lance', cost: 2, targets: inRange(60 + this.reachBonus) };
        break;
      case 'Wizard': {
        for (const option of wizardOptions(this)) if (option.cost <= this.actions) yield option;
        const cost = this.castCost(2, 0);
        if (this.actions >= cost) {
          yield { name: 'Electric Arc', cost, targets: inRange(30 + this.reachBonus) };
          yield { name: 'Frostbite', cost, targets: inRange(60 + this.reachBonus) };
        }
        break;
      }
    }
    yield* preparedOptions(this);
  }

  /** Take an action. Returns false, changing nothing, when it is not currently legal. */
  act(name: string, at: Square): boolean {
    const option = this.options().find(o => o.name === name && o.targets.includes(at));
    if (!option) return false;
    this.record(name, at);
    const a = this.active;
    this.actions -= option.cost;
    this.canCascade = name === 'Spellstrike' || name === 'Ignition';
    if (SPELLSHAPES.includes(name)) {
      if (a.name === 'Wizard') wizardOnBaseSpellshape(this);
      this.shape = name;
      if (name === 'Quickened Casting') a.quickenedUsed = true;
      this.history.push(`${a.name} · ${name}`);
      return true;
    }
    const attacksBefore = this.attacks;
    try {
      return this.resolveAction(name, at);
    } catch (error) {
      if (!(error instanceof ActionLost)) throw error;
      this.history.push(`${a.name} · ${name} lost`);
      return true;
    } finally {
      if (this.attacks > attacksBefore || !a.takingCover) a.coverSquare = null;
      this.shape = '';
      wizardAfterAction(this);
    }
  }

  private resolveAction(name: string, at: Square): boolean {
    const a = this.active;
    if (afflictionAct(this, name, at)) return true;
    if (a.name === 'Magus' && magusAct(this, name, at)) return true;
    if (a.name === 'Guardian' && guardianAct(this, name, at)) return true;
    if (a.name === 'Investigator' && investigatorAct(this, name, at)) return true;
    if (a.name === 'Cleric' && clericAct(this, name, at)) return true;
    if (a.name === 'Wizard' && wizardAct(this, name, at)) return true;
    const move = name === 'Stride' || name === 'Crawl' || name === 'Stand';
    if (a.hostile && move && magusBeforeEnemyMove(this, a)) return true;
    const manipulate = MANIPULATE_ACTIONS.has(name) || (name.includes(' R') && /\d$/.test(name));
    const shot = a.rangeIncrement > 0 && name === 'Strike';
    if (!a.hostile && (move || manipulate || shot) && provoke(this, a, manipulate)) {
      if (name === 'Spellstrike') a.charged = false;
      if (name === 'Heal' || name === 'Heal touch') a.font--;
      losePrepared(this, name);
      return true;
    }
    if (name === 'Stride' || name === 'Crawl' || name === 'Step') {
      const travel = this.moves().get(at);
      if (!travel) throw new ActionLost();
      const from = a.at;
      a.at = at;
      this.odd = travel.odd;
      this.history.push(`${a.name} · ${name} ${travel.feet} ft`);
      if (name !== 'Step') guardianOnAfterMove(this, a, from);
      return true;
    }
    if (tryMatchPrepared(getPrepared(this, a), a, name)) {
      this.history.push(`${a.name} · ${name}`);
      if (!castPrepared(this, name, at)) { losePrepared(this, name); throw new ActionLost(); }
      if (a.has('Bespell Strikes')) this.imbueSides = 6;
      if (a.has('Divine Weapon')) this.imbueSides = 4;
      return true;
    }
    const target = targetAt(this, at, name.startsWith('Heal') ? u => !u.hostile && u.dying < 4 : undefined);
    this.history.push(`${a.name} · ${name} → ${target.name}`);
    return this.resolveBasic(a, target, name);
  }

  private resolveBasic(a: Combatant, t: Combatant, name: string): boolean {
    switch (name) {
      case 'Take Cover': a.coverSquare = a.at; return true;
      case 'Leave Cover': a.coverSquare = null; return true;
      case 'Stand': a.prone = false; guardianOnAfterMove(this, a, a.at); return true;
      case 'Raise Symbol': a.raisedSymbol = true; return true;
      case 'Raise Shield': a.shield = 2; return true;
      case 'Taunt': for (const unit of this.order) unit.taunted = unit === t; return true;
      case 'Demoralize': {
        t.demoralizedBy.add(a.id);
        const die = this.roll(20);
        const mod = a.cha + this.level + 2 - a.frightened + investigatorAllySkillMod(this, a, t);
        const degree = this.check(die, mod, 10 + t.will - t.frightened);
        t.frightened = Math.max(t.frightened, degree - 1);
        return true;
      }
      case 'Devise a Stratagem':
        this.devised = t;
        this.forecast = this.roll(20);
        this.history.push(`Predicted d20 · ${this.forecast}`);
        return true;
      case 'Recharge': a.charged = true; return true;
      case 'Arcane Cascade': magusEnterCascade(this, a); return true;
      case 'Heal': case 'Heal touch': this.resolveHeal(a, t, name === 'Heal'); return true;
      case 'Electric Arc': case 'Frostbite': this.resolveCantrip(a, t, name); return true;
      case 'Strike': case 'Divine Lance': case 'Ignition': case 'Spellstrike': attack(this, t, name); return true;
      default: return false;
    }
  }

  private resolveHeal(a: Combatant, t: Combatant, twoActions: boolean): void {
    const { rank } = this, build = a.build!;
    a.font--;
    const amount = this.roll(build.healDieSides, rank) + (twoActions ? rank * 8 : 0);
    if (t.dying > 0) { t.dying = 0; t.wounded++; }
    this.history.push(`Restored ${Math.min(amount, t.maxHp - t.hp)} HP`);
    t.hp = Math.min(t.maxHp, t.hp + amount);
    if (this.shape === 'Heroic Recovery' && t !== a) { t.heroic = true; t.prone = false; }
    if (a.has('Divine Weapon')) this.imbueSides = 4;
    if (t !== a && build.communalHealPerRank > 0) a.hp = Math.min(a.maxHp, a.hp + rank * build.communalHealPerRank);
  }

  private resolveCantrip(a: Combatant, t: Combatant, name: string): void {
    const arc = name === 'Electric Arc';
    const targets = spellTargetsForArc(this, t, arc);
    const amount = this.roll(4, this.rank + 1);
    for (const victim of targets) {
      const save = this.check(this.roll(20), (arc ? victim.reflex : victim.fort) - victim.frightened, a.dc - a.frightened);
      damage(this, victim, adjust(this, victim, spellKind(name), basicSave(amount, save)), false, save === Degree.CriticalFailure);
    }
  }

  /** How many targets, or individual shards, a spell can be aimed at. */
  targetLimit(name: string): number {
    if (name === 'Electric Arc') return 2;
    const match = findSpell(this, name);
    if (!match) return 1;
    if (match.spell.area === 'TwoTargets') return 2;
    return match.spell.variableActions ? shards(match.rank, match.cost) : 1;
  }

  /** Cast with a chosen target for each ray or shard. Only Force Barrage may repeat a target. */
  castAt(name: string, ...targets: Square[]): boolean {
    const limit = this.targetLimit(name);
    if (targets.length === 0 || targets.length > limit) return false;
    if (name.includes('Force Barrage ') ? targets.length !== limit : new Set(targets).size !== targets.length) return false;
    const option = this.options().find(o => o.name === name);
    if (!option || targets.some(t => !option.targets.includes(t))) return false;
    this.aims = targets;
    try { return this.act(name, targets[0]); } finally { this.aims = null; }
  }

  /** Resolve one enemy decision. Call repeatedly while the active combatant is hostile. */
  enemyStep(): void {
    if (!this.active.hostile || this.result) return;
    this.record(AI_COMMAND, this.active.at);
    this.resolvingEnemy = true;
    try { this.chooseEnemyAction(); } finally { this.resolvingEnemy = false; }
  }

  private chooseEnemyAction(): void {
    if (this.actions === 0) { this.endTurn(); return; }
    const a = this.active;
    const tauntOrder = (u: Combatant) => (a.taunted && u.name === 'Guardian' ? 0 : 1);
    const heroes = this.order.filter(u => !u.hostile && u.hp > 0 && !petrified(this, u))
      .sort((x, y) => tauntOrder(x) - tauntOrder(y) || a.at.feet(x.at) - a.at.feet(y.at) || x.hp - y.hp);
    if (a.prone && !guardianIsImmobilized(this, a)) { this.act('Stand', a.at); return; }
    if (!a.taunted && tryFocusGaze(this, heroes)) return;
    if (monsterSpecial(this, heroes)) return;
    for (const hero of heroes) {
      const strike = this.bestStrike(a, hero);
      if (!strike) continue;
      this.actions -= strike.actionCost;
      if (strike.rangeIncrement > 0 && magusBeforeEnemyRanged(this, a)) return;
      this.history.push(`${a.name} · ${strike.name} → ${hero.name}`);
      attack(this, hero, 'Strike', strike);
      return;
    }
    const goal = heroes[0];
    const move = [...this.moves()].sort(([p, m], [q, n]) => p.feet(goal.at) - q.feet(goal.at) || m.feet - n.feet)[0];
    if (!move || move[0].feet(goal.at) >= a.at.feet(goal.at)) this.endTurn();
    else this.act('Stride', move[0]);
  }

  private bestStrike(a: Combatant, hero: Combatant): EnemyAttack | undefined {
    const accuracy = (s: EnemyAttack) => s.attackBonus + attackPenalty(this.attacks, s.isAgile);
    const power = (s: EnemyAttack) => s.dice * (s.sides + 1) + 2 * s.bonus;
    return a.monster!.attacks
      .filter(s => s.actionCost <= this.actions && this.board.lineOfEffect(a.at, hero.at) &&
        (s.rangeIncrement > 0 ? a.at.feet(hero.at) <= s.rangeIncrement * 6 : a.at.inReach(hero.at, s.reach)))
      .sort((s, t) => Number(t.rangeIncrement === 0) - Number(s.rangeIncrement === 0) || accuracy(t) - accuracy(s) || power(t) - power(s))[0];
  }
}

