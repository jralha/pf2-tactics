import { AfflictionState, afflictionAct, afflictionOptions, afflictionTurnEnd, afflictionTurnStart, petrified, tryFocusGaze } from './afflictions';
import { BardState, cueOptions, imagined, shapeComposition, shapedOptions, sinkTo } from './bard';
import { animistAfterAction, animistBeforeAction, AnimistState, formOptions, GRASPING, EXPANSION, QUICKENING, quicken, yields } from './animist';
import { type Difficulty, rosterFor } from './bestiary';
import { type Build, resolve } from './character';
import { rampage } from './confusion';
import { attackPenalty, basicSave, Degree, resolveCheck, signed } from './checks';
import { ClericState, clericAct, clericOnTurnEnd, clericOnTurnStart, clericOptions, clericSpeedPenalty } from './cleric';
import { adjust, attack, canStrike, damage, gripped, provoke, type Recent, spellTargetsForArc, targetAt } from './combat';
import { type Battlefield, prefersRange } from './battlefields';
import { Combatant } from './combatant';
import { CommanderState, orderOptions, pullBanner, redirect } from './commander';
import { cure, rouse, runHazards, tickEffects, type Zone } from './effects';
import { DomainState, shakeOff, stasisTurnEnd } from './domainSpells';
import { DruidState, druidAct, druidOptions, druidSetup, druidTurnStart, eatFruit, fruitOptions, ignoresRough } from './druid';
import { FighterState, fighterAct, fighterOptions, fighterTurnStart, settleNerves } from './fighter';
import { heldWeapon, otherWeapon, type Swing } from './arms';
import { advanceSquares, battleCries, demoralize, DIVERSION, dropHolds, maneuver, maneuverOptions, skillMod, longStep, stepSquares } from './maneuvers';
import { RogueState, rogueAct, rogueOptions, rogueTurnEnd, rogueTurnStart } from './rogue';
import { reveal, settleHiding, stealth } from './stealth';
import { type DamageKind, spellKind } from './defenses';
import { blessedRune, blessedShield, ChampionState } from './champion';
import { evaluateFeats, grantedFeats } from './feats';
import { BANNER, type Weapon, worn } from './gear';
import { Grid, sq, type Square, type Travel } from './grid';
import { GuardianState, guardianAct, guardianIsImmobilized, guardianMoves, guardianOnAfterMove, guardianOnTurnEnd, guardianOnTurnStart, guardianOptions } from './guardian';
import { beforeEnemy, classAct, classOptions, onMoved, onSetup, onTurnEnd, onTurnStart, quenchBonus, speedChange, surefooted } from './hooks';
import { InvestigatorState, investigatorAct, investigatorBlocksStrike, investigatorEndTurnTick, investigatorOptions, investigatorStartTurn } from './investigator';
import { conjuredAct, conjuredOptions, kineticistAct, kineticistAfterAction, kineticistBesiege, kineticistDrag, kineticistOnMove, kineticistOptions, kineticistSetup, kineticistSpeed, KineticistState, kineticistTurnEnd, kineticistTurnStart } from './kineticist';
import { deduce, type Defense, type Range, recall, recallTargets, warfareLore } from './knowledge';
import { MagusState, magusAct, magusEnterCascade, magusOnTurnEnd, magusOnTurnStart, magusOptions, magusRoundStart, magusSpeedBonus } from './magus';
import { MonkState, monkLimit } from './monk';
import { afterMonsterStrike, frozenTurnEnd, monsterSpecial, recoverGrip, strikeLabel } from './monsters';
import { RangerState } from './ranger';
import { Question, type ReactionMode } from './reactions';
import { Rng } from './rng';
import { settleSave } from './saves';
import { castSpell, detonate, findSpell, loseSpell, type PreparedEntry, shards, spendsFocus, spellOptions, SUSTAIN, type Sustained, sustainEnd } from './spells';
import { ActionLost, CLASS_NAMES, DEFAULT_PARTY, type EncounterRoster, type EnemyAttack, type Option, PARTY_SIZE } from './types';
import { HARMFUL } from './subclasses';
import { WizardState, wizardAct, wizardAfterAction, wizardHasActiveShape, wizardOnBaseSpellshape, wizardOnTurnEnd, wizardOnTurnStart, wizardOptions } from './wizard';

export type { Build } from './character';

/** Choices for each class, by class name. */
export type Builds = Record<string, Build>;

/** One accepted command. The round and actor let a replay detect a mismatch. */
export interface Decision {
  round: number; actor: number; action: string; at: Square; targets: Square[] | null;
  /** The player's answers about reactions, in the order they came up. */
  answers?: boolean[];
}

export const PASS_COMMAND = 'End turn';
export const AI_COMMAND = 'Enemy decision';
/** Starts the command that sets a reaction mode, as "Mode: Hero:Reaction = Mode". */
export const MODE_COMMAND = 'Mode: ';

const HERO_STARTS = [sq(3, 5), sq(2, 6), sq(1, 5), sq(3, 3), sq(1, 3)];
/** Classes that fight from behind the others. */
const BACK_ROW = new Set(['Wizard', 'Cleric', 'Druid', 'Kineticist', 'Investigator', 'Animist', 'Bard']);
const OPEN_DOOR = 'Open Door', CLOSE_DOOR = 'Close Door';
const SPELLSHAPES = ['Reach Spell', 'Widen Spell', 'Heroic Recovery', 'Quickened Casting', 'Snowdrift Spell', 'Current Spell', 'Thunderclap Spell', 'Healing Transformation',
  'Detonating Spell', 'Through Spell', 'Knockback Spell', 'Elemental Defense', GRASPING, EXPANSION, 'Conceal Spell'];
/** Joins an action to the weapon in the other hand, as in "Strike with Shield Bash". */
const WITH = ' with ';
/** Activities of a single melee Strike that either weapon can make. The long ones also move or stretch. */
const EITHER_WEAPON = new Set(['Combat Assessment', 'Set-up Strike', 'Unsteadying Strike', 'Exacting Strike', 'Vicious Swing', 'Intimidating Strike', 'Quick Reversal', 'Swipe', 'Advantageous Assault', 'Shatter Defenses', 'Certain Strike',
  'Taunting Strike', 'Proud Nail', 'Lock Down', 'Momentum Strike', 'Channel Smite (Harm)', 'Channel Smite (Heal)', 'Restorative Strike',
  'Spellstrike', 'Expansive Spellstrike', 'Devastating Spellstrike', 'Distracting Spellstrike', 'Standby Spellstrike']);
const LONG_STRIKES = new Set(['Sudden Charge', 'Lunge', 'Juggernaut Charge', 'Skirmish Strike', 'Underhanded Assault', 'Lunging Spellstrike', 'Meteoric Spellstrike']);
/** The action behind a name, whichever weapon it uses. */
const plainName = (name: string): string => { const [base] = name.split(WITH); return base === 'Strike' || EITHER_WEAPON.has(base) || LONG_STRIKES.has(base) ? base : name; };
const MANIPULATE_ACTIONS = new Set(['Ignition', 'Spellstrike', 'Electric Arc', 'Frostbite', 'Heal', 'Heal touch', 'Divine Lance', OPEN_DOOR, CLOSE_DOOR]);

/** What belongs to the turn under way, which lending a turn sets aside. */
const TURN = ['actions', 'attacks', 'odd', 'devised', 'forecast', 'shape', 'imbueSides', 'canCascade', 'aims', 'freeStep', 'advance', 'recent', 'previous', 'swings', 'flourished', 'extraAction', 'grip'] as const;

/** One deterministic tactical battle. The same seed, builds and commands always give the same result. */
export class Encounter {
  readonly board: Grid;
  readonly level: number;
  readonly seed: bigint;
  readonly rng: Rng;
  readonly roster: EncounterRoster;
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
  /** Another hero is acting on a Commander's order. */
  lent = false;
  readonly prepared = new Map<number, PreparedEntry[]>();

  readonly guardian = new GuardianState();
  readonly investigator = new InvestigatorState();
  readonly cleric = new ClericState();
  readonly magus = new MagusState();
  readonly wizard = new WizardState();
  readonly fighter = new FighterState();
  readonly rogue = new RogueState();
  readonly druid = new DruidState();
  readonly kineticist = new KineticistState();
  readonly champion = new ChampionState();
  readonly monk = new MonkState();
  readonly ranger = new RangerState();
  readonly animist = new AnimistState();
  readonly commander = new CommanderState();
  readonly bard = new BardState();
  readonly domains = new DomainState();
  /** A flourish was used this turn. */
  flourished = false;
  /** Areas changed by spells. */
  zones: Zone[] = [];
  /** Spells kept up by Sustaining them. */
  sustained: Sustained[] = [];
  /** Which weapon the current action Strikes with. */
  grip: 'main' | 'off' = 'main';
  /** The hasted action, only for a Strike or Stride. */
  extraAction = false;
  /** A Step granted by another action, to take before anything else. */
  freeStep = false;
  /** The last hit this turn, and the one before the current action. */
  recent: Recent | null = null;
  previous: Recent | null = null;
  /** Heroes who have had a once-only spell, as "Spell id". */
  readonly immune = new Set<string>();
  readonly afflictions = new AfflictionState();
  /** How each hero decides on each reaction, by modeKey. */
  readonly modes = new Map<string, ReactionMode>();
  /** Whether a player is there to answer about reactions, and the answers for the current command. */
  asking = false;
  answers: boolean[] = [];
  /** Kinds of creature whose AC and saves the party has learned. */
  readonly known = new Set<string>();
  /** What rolls have given away about the others. */
  readonly clues = new Map<string, Partial<Record<Defense, Range>>>();
  /** Recall Knowledge successes, as "Hero:Species", and the kinds a hero can learn no more about. */
  readonly studies = new Map<string, number>();
  readonly puzzled = new Set<string>();
  /** The legal choices behind each hero, by class. */
  readonly builds: Builds = {};
  /** Weapon attacks made this turn. */
  swings: Swing[] = [];
  /** Heroes ready to Aid, and whom, by id. */
  readonly aiding = new Map<number, number>();
  /** Where heroes stood when they Grappled. Moving lets go. */
  readonly grips = new Map<number, Square>();
  /** Foes that a hero has tried to divert, as "hero:foe", and heroes who used Incredible Improvisation. */
  readonly wary = new Set<string>();
  readonly improvised = new Set<number>();
  /** Automatic Knowledge and the Mobile rune were used this turn. */
  recalled = false;
  glided = false;
  /** Uses of the Invisibility rune. */
  vanished = 0;
  /** The Advancing rune grants a free Stride. */
  advance = false;

  /** The player is still placing the heroes. Nobody acts until the battle begins. */
  deploying = false;
  /** Where everyone stood when the battle began, by id. */
  starts: Square[] = [];

  /** Build the heroes and the enemies for their level (1 to 10). On a battlefield, the heroes can be moved until `begin`. */
  constructor(level: number, seed: number | bigint, builds: Builds = {}, readonly party: readonly string[] = DEFAULT_PARTY,
    readonly difficulty: Difficulty = 'Moderate', readonly variant = 0, readonly field: Battlefield | null = null) {
    if (party.length !== PARTY_SIZE || new Set(party).size !== PARTY_SIZE || party.some(name => !(CLASS_NAMES as readonly string[]).includes(name)))
      throw new Error(`A party is ${PARTY_SIZE} different classes.`);
    const roster = this.roster = rosterFor(level, difficulty, variant);
    this.board = new Grid(field?.map.width ?? 10, field?.map.depth ?? 10);
    if (field) this.board.loadTerrain(field.map);
    this.level = level;
    this.seed = BigInt(seed);
    this.rng = Rng.forBattle(this.seed, level);
    for (const name of party) this.order.push(this.createHero(name, builds[name] ?? { feats: [] }));
    roster.enemies.forEach((monster, i) => {
      this.order.push(new Combatant({
        ...monster, id: this.order.length, hostile: true, monster, baseAc: monster.ac,
        at: sq(7 + Math.trunc(i / 8), ((4 + i * 3) % 8) + 1),
        initiative: this.roll(20) + monster.perception,
      }));
    });
    this.order.sort((a, b) => b.initiative - a.initiative || Number(b.hostile) - Number(a.hostile));
    if (field) {
      this.deploying = true;
      this.formUp(field);
    } else this.begin();
  }

  /** Put both sides in formation: fighters in front, archers and casters behind. */
  private formUp({ zone, foes }: Battlefield): void {
    const enemies = this.order.filter(u => u.hostile).sort((a, b) => Number(prefersRange(a.monster!)) - Number(prefersRange(b.monster!)) || a.id - b.id);
    enemies.forEach((u, i) => { u.at = foes[i]; });
    const threat = (at: Square) => Math.min(...foes.map(f => f.feet(at))), front = threat(zone[0]);
    const caution = (u: Combatant) => (u.rangeIncrement > 0 ? 2 : 0) + (BACK_ROW.has(u.name) ? 2 : 0) + (u.weapon?.shield ? 0 : 1), taken: Square[] = [];
    for (const hero of this.order.filter(u => !u.hostile).sort((a, b) => caution(a) - caution(b) || a.id - b.id)) {
      const depth = front + (caution(hero) >= 2 ? 10 : 0);
      const cost = (at: Square) => Math.abs(threat(at) - depth) + taken.filter(t => t.feet(at) <= 5).length * 4 + taken.reduce((sum, t) => sum + t.feet(at), 0) / 12 + (this.board.rough.has(at) ? 9 : 0);
      hero.at = zone.filter(at => !taken.includes(at)).sort((p, q) => cost(p) - cost(q))[0];
      taken.push(hero.at);
    }
  }

  /** Put a hero on another square of the starting area, trading places with whoever is there. */
  place(id: number, at: Square): boolean {
    const hero = this.order.find(u => u.id === id && !u.hostile);
    if (!this.deploying || !hero || !this.field!.zone.includes(at)) return false;
    const other = this.order.find(u => u !== hero && u.at === at);
    if (other) other.at = hero.at;
    hero.at = at;
    return true;
  }

  /** Start the first round. */
  begin(): void {
    this.deploying = false;
    for (const u of this.order) this.starts[u.id] = u.at;
    druidSetup(this);
    kineticistSetup(this);
    onSetup(this);
    this.history.push(`Round 1 · ${this.active.name} acts first`);
    fighterTurnStart(this, this.active);
    battleCries(this);
    onTurnStart(this, this.active);
  }

  private createHero(name: string, choices: Build): Combatant {
    const { level } = this;
    const { sheet: c, build: chosen, errors } = resolve(name, level, choices);
    if (errors.length > 0) throw new Error(errors.join(' '));
    const subclass = chosen.subclass!, { weapon, offhand } = c.loadout, extras = new Set(c.extras);
    const build = evaluateFeats(name, level, [...grantedFeats(name, chosen.choices, subclass, level, chosen.feats), ...chosen.feats], subclass);
    const harmful = subclass.endsWith(HARMFUL);
    const fontSlots = name === 'Cleric' ? Object.values(c.bonusSpellSlots).reduce((sum, n) => sum + n, 0) : 0;
    // Emblazon Armament tracks a Cleric's shield itself.
    const hardness = !weapon.shield || chosen.feats.includes('Emblazon Armament') ? 0 : level >= 10 ? 13 : level >= 7 ? 10 : level >= 4 ? 8 : 5;
    const holy = blessedShield(chosen, level, hardness);
    const hero = new Combatant({
      id: this.order.length, name, hostile: false, at: HERO_STARTS[this.order.length], maxHp: c.maxHp, baseAc: c.ac, attack: c.attack, speed: c.speed, initiative: 0,
      fort: c.fort, reflex: c.reflex, will: c.will, perception: c.perception, dc: name === 'Kineticist' ? c.classDc : c.spellDc, classDc: c.classDc, str: c.str, con: c.con, int: c.int, wis: c.wis, dex: c.dex, cha: c.cha,
      weapon, offhand, swing: c.swing, offhandAttack: c.offhandAttack, offhandBonus: c.offhandDamage, weaponRunes: [...chosen.weaponRunes ?? [], ...blessedRune(chosen, weapon)], armorRunes: chosen.armorRunes, suit: { name: c.armor.name, ...worn(c.armor, c.str, c.dex) },
      choices: chosen.choices, ranks: c.ranks, skillItem: c.skillItem, checkPenalty: c.checkPenalty, extras: c.extras, bulwark: c.armor.bulwark,
      blocks: c.features.includes('Shield Block') || extras.has('Shield Block') || subclass === 'Sparkling Targe',
      build, hardness: hardness > 0 ? (holy?.hardness ?? hardness) + build.shieldHardnessBonus : 0, shieldMax: holy?.hp ?? hardness * (level >= 4 ? 8 : 4),
      dice: level >= 4 ? 2 : 1, sides: weapon.sides, reach: weapon.reach, rangeIncrement: weapon.rangeIncrement, bonus: c.damage,
      font: harmful ? 0 : fontSlots, carries: c.loadout.other === BANNER,
    });
    // A Rogue starts from hiding or with a trick, which sets up Surprise Attack.
    const ready = name === 'Rogue' ? Math.max(skillMod(this, hero, 'Stealth'), skillMod(this, hero, 'Deception')) : name === 'Commander' && level >= 3 ? Math.max(c.perception, warfareLore(this, hero).mod) : c.perception + (name === 'Fighter' && level >= 7 ? 2 : 0);
    hero.initiative = this.roll(20) + ready + (extras.has('Incredible Initiative') ? 2 : 0) + (hero.has("Medium's Awareness") ? 2 : 0);
    for (const [rank, count] of Object.entries(c.spellSlots)) hero.slots[Number(rank)] = count;
    if (harmful) hero.slots[this.rank] += fontSlots;
    hero.chosenSpells = chosen.spells ?? {};
    hero.chosenCantrips = chosen.cantrips ?? null;
    hero.chosenSchool = chosen.school ?? {};
    this.builds[name] = chosen;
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

  /**
   * Resolve a d20 check and write it to the log. `unit` and `stat` say whose AC or save the check uses,
   * and `rolls` that the creature makes the check itself. While that creature is unknown, the log leaves
   * the number out and the party learns what the result gives away.
   */
  check(die: number, mod: number, dc: number, unit?: Combatant, stat: Defense = 'ac', rolls = false): Degree {
    const result = resolveCheck(die, mod, dc), secret = unit !== undefined && !this.knows(unit);
    const roll = secret && rolls ? `d20 ${die}` : `d20 ${die} ${mod === 0 ? '+0' : signed(mod)} = ${die + mod}`;
    this.history.push(`${roll}${secret && !rolls ? '' : ` vs ${dc}`} · ${Degree[result]}`);
    const seen = secret && deduce(die, mod, dc, unit.monster![stat], rolls);
    if (seen) this.learn(unit, stat, seen);
    return result;
  }

  /** Narrow down a creature's AC or save. */
  learn(unit: Combatant, stat: Defense, [low, high]: Range): void {
    const { speciesName } = unit.monster!, known = this.clues.get(speciesName) ?? {}, [least, most] = known[stat] ?? [-Infinity, Infinity];
    this.clues.set(speciesName, { ...known, [stat]: [Math.max(least, low), Math.min(most, high)] });
  }

  /** What the party knows of a creature's AC or save, as a range. */
  estimate(unit: Combatant, stat: Defense): Range {
    if (this.knows(unit)) return stat === 'ac' ? [unit.ac, unit.ac] : [unit[stat], unit[stat]];
    return this.clues.get(unit.monster!.speciesName)?.[stat] ?? [-Infinity, Infinity];
  }

  /** What the log says of a creature's Hit Points after it loses some. */
  hpLeft(unit: Combatant): string { return !this.knows(unit) && unit.hp <= 0 ? ' · Defeated' : ` · ${this.hpText(unit)}`; }

  /** A creature's Hit Points, or only a percentage while nobody has identified it. Just a whole one has 100%, and just a fallen one 0%. */
  hpText(unit: Combatant): string {
    if (this.knows(unit)) return `${unit.hp}/${unit.maxHp}`;
    return `${unit.hp <= 0 ? 0 : Math.max(1, Math.floor((unit.hp / unit.maxHp) * 100))}%`;
  }

  /** Whether the party knows a creature's Hit Points, AC and saves. Knowledge covers every creature of its kind. */
  knows(unit: Combatant): boolean { return !unit.monster || this.known.has(unit.monster.speciesName); }

  /** Learn a creature's Hit Points, AC and saves. */
  identify(unit: Combatant): void {
    if (!unit.monster) return;
    this.known.add(unit.monster.speciesName);
    this.history.push(`Recall Knowledge · ${unit.monster.speciesName} AC ${unit.monster.ac}, Fortitude ${signed(unit.fort)}, Reflex ${signed(unit.reflex)}, Will ${signed(unit.will)}, ${unit.maxHp} HP`);
  }

  /** Actions a spell costs with the current spellshape. */
  castCost(cost: number, rank: number): number {
    return (this.shape === 'Quickened Casting' || this.shape === QUICKENING) && rank <= this.rank - 2 ? Math.max(1, cost - 1) : cost;
  }

  private record(action: string, at: Square): void {
    if (this.resolvingEnemy) return;
    this.commands.push({ round: this.round, actor: this.active.id, action, at, targets: this.aims && [...this.aims] });
  }

  /** Choose how a hero decides on a reaction from now on. */
  setMode(key: string, mode: ReactionMode): void {
    this.modes.set(key, mode);
    this.record(`${MODE_COMMAND}${key} = ${mode}`, this.active.at);
  }

  /** Advance to the next combatant able to act, handling recovery and durations. */
  endTurn(): void {
    if (this.result || this.deploying) return;
    this.record(PASS_COMMAND, this.active.at);
    this.canCascade = false;
    guardianOnTurnEnd(this, this.active);
    clericOnTurnEnd(this, this.active);
    wizardOnTurnEnd(this, this.active);
    investigatorEndTurnTick(this);
    afflictionTurnEnd(this, this.active);
    if (this.result) return;
    frozenTurnEnd(this, this.active);
    if (this.result) return;
    runHazards(this, this.active, 'end');
    if (this.result) return;
    rogueTurnEnd(this, this.active);
    kineticistTurnEnd(this, this.active);
    onTurnEnd(this, this.active);
    if (this.result) return;
    sustainEnd(this, this.active);
    this.freeStep = this.advance = this.recalled = this.glided = false;
    this.swings = [];
    this.recent = null;
    this.flourished = false;
    this.extraAction = false;
    this.shape = '';
    this.imbueSides = 0;
    do {
      const ending = this.active;
      magusOnTurnEnd(this, ending);
      ending.heroic = false;
      const still = ending.level('stasis') > 0;
      if (still) stasisTurnEnd(this, ending);
      if (!still && ending.hp > 0 && ending.fireDice > 0) {
        this.history.push('Persistent fire');
        damage(this, ending, adjust(this, ending, 'Fire', this.roll(ending.fireSides, ending.fireDice)), false, false);
        if (this.roll(20) >= Math.min(ending.has('Fire Lung') ? 10 : 15, this.quenchDc(ending, 'Fire'))) ending.fireDice = 0;
        if (this.result) return;
      }
      if (!still) this.sufferPersistent(ending);
      if (this.result) return;
      const calmed = still ? ending.frightened : Math.max(0, ending.frightened - 1);
      ending.frightened = Math.max(calmed, Math.min(ending.frightened, ending.level('dread')));
      settleNerves(ending);
      tickEffects(this, ending, 'end');
      if (++this.index === this.order.length) { this.round++; this.index = 0; }
      this.beginRecovery(this.active);
      tickEffects(this, this.active, 'start');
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
    fighterTurnStart(this, this.active);
    rogueTurnStart(this, this.active);
    druidTurnStart(this, this.active);
    this.loseActions(this.active);
    this.history.push(`Round ${this.round} · ${this.active.name}`);
    if (this.active.level('regeneration') > 0) this.active.hp = Math.min(this.active.maxHp, this.active.hp + this.active.level('regeneration'));
    runHazards(this, this.active, 'start');
    kineticistTurnStart(this, this.active);
    onTurnStart(this, this.active);
  }

  /** The flat check that ends persistent damage. A Quenching rune helps against fire and acid. */
  private quenchDc(unit: Combatant, kind: DamageKind): number {
    return ((kind === 'Fire' || kind === 'Acid') && unit.armorRunes.includes('Quenching') ? (this.level >= 10 ? 10 : 12) : 15) - quenchBonus(this, unit, kind);
  }

  /** Persistent damage other than fire, and the flat check that ends each kind. */
  private sufferPersistent(unit: Combatant): void {
    for (const p of [...unit.persistent]) {
      if (unit.hp <= 0) break;
      this.history.push(`${unit.name} · Persistent ${p.kind.toLowerCase()}`);
      damage(this, unit, adjust(this, unit, p.kind, (p.dice > 0 ? this.roll(p.sides, p.dice) : 0) + p.flat), false, false);
      if (this.roll(20) >= this.quenchDc(unit, p.kind)) unit.persistent = unit.persistent.filter(q => q !== p);
      if (this.result) return;
    }
    if (unit.hp <= 0) unit.persistent = [];
  }

  /** Take away actions lost to being stunned, slowed or paralyzed, and add the hasted one. */
  private loseActions(unit: Combatant): void {
    const stunned = unit.level('stunned');
    let slowed = unit.level('slowed');
    if (unit.level('sobbing') > 0) {
      this.history.push(`${unit.name} · Wave of Despair`);
      if (settleSave(this, unit, 'will', this.check(this.roll(20), unit.save('will'), unit.level('sobbing'), unit, 'will', true)) < Degree.Success) slowed = Math.max(slowed, 1);
    }
    if (unit.level('quickened') > 0) this.extraAction = true;
    const lost = unit.level('paralyzed') > 0 ? 3 : Math.min(3, Math.max(stunned, slowed));
    if (stunned > 0) unit.effects = unit.effects.filter(x => x.kind !== 'stunned');
    if (lost === 0) return;
    this.actions = Math.max(0, this.actions - lost);
    this.history.push(`${unit.name} · ${unit.level('paralyzed') > 0 ? 'Paralyzed' : stunned >= slowed ? `Stunned ${stunned}` : `Slowed ${slowed}`} (−${lost} actions)`);
  }

  private beginRecovery(unit: Combatant): void {
    if (unit.ability('Battle Cry')) for (const ally of this.order) ally.battleCry = 0;
    unit.reaction = unit.hp > 0 && !petrified(this, unit) && unit.level('noReactions') === 0 && unit.level('paralyzed') === 0;
    unit.shield = 0;
    unit.raisedSymbol = false;
    unit.exposed = false;
    if (unit.hp <= 0) {
      wizardOnTurnEnd(this, unit);
      guardianOnTurnStart(this, unit);
    }
    magusRoundStart(this, unit);
    if (unit.name === 'Guardian') for (const foe of this.order) foe.taunted = false;
    this.aiding.delete(unit.id);
    if (unit.dying <= 0 || unit.dead) return;
    const degree = resolveCheck(this.roll(20), 0, (unit.has('Toughness') ? 9 : 10) + unit.dying);
    unit.dying = sinkTo(this, unit, Math.max(0, unit.dying + [2, 1, -1, -2][degree]));
    if (unit.dying === 0) unit.wounded++;
    this.history.push(`${unit.name} recovery · ${Degree[degree]} · dying ${unit.dying}`);
  }

  /** Legal destinations for one Stride, or one Crawl while prone. */
  moves(): Map<Square, Travel> {
    const a = this.active;
    if (a.held) return new Map();
    const speed = a.prone ? this.crawlOf(a) : this.speedOf(a);
    // Anyone can pass a downed hero, but nobody stops on one, who may get back up.
    const allies = new Set(this.order.filter(u => (u.hostile === a.hostile && u.hp > 0) || (!u.hostile && u.hp <= 0)).map(u => u.at));
    const foes = new Set(this.order.filter(u => u.hostile !== a.hostile && u.hp > 0).map(u => u.at));
    if (a.hostile) for (const at of imagined(this)) foes.add(at);
    this.board.drag = kineticistDrag(this, a);
    this.board.glide = a.stance?.name === 'Dragon Stance' && !a.prone;
    try { return guardianMoves(this, a, speed, this.odd, allies, foes, surefooted(this, a, ignoresRough(a, this))); } finally { this.board.drag = null; this.board.glide = false; }
  }

  /** How far a prone creature crawls. Nimble Crawl allows half its Speed, or all of it for a master. */
  private crawlOf(a: Combatant): number {
    if (!a.has('Nimble Crawl')) return 5;
    return (a.ranks.Acrobatics ?? 0) >= 3 ? this.speedOf(a) : Math.max(5, Math.trunc(this.speedOf(a) / 10) * 5);
  }

  /** Speed with every bonus and penalty, never below 5 feet. */
  speedOf(a: Combatant): number {
    const bonus = Math.max(a.heroic ? 5 : 0, magusSpeedBonus(a), a.level('speedBonus'));
    return Math.max(5, kineticistSpeed(this, a, Math.max(a.speed, a.monster?.fly ?? 0) + bonus + speedChange(this, a) - Math.max(clericSpeedPenalty(this, a), a.level('speedPenalty'))));
  }

  /** Whether an action can be paid for, counting a hasted action for a Strike or Stride. */
  private affords(name: string, cost: number): boolean {
    return cost <= this.actions + (this.extraAction && (name === 'Strike' || name === 'Stride' || (this.active.form !== null && name.endsWith(' Strike'))) ? 1 : 0);
  }

  /** Every action available now. The interface and the enemies both choose from this list. */
  options(): Option[] {
    const list = [...this.listOptions()];
    const held = this.order.filter(u => u.level('stasis') > 0).map(u => u.at), allowed = this.animist.yielded ? list.filter(o => yields(this, o.base ?? o.name)) : list;
    // Nothing can target a creature that is out of time.
    return held.length > 0 ? allowed.map(o => ({ ...o, targets: o.targets.filter(at => !held.includes(at)) })) : allowed;
  }

  private *listOptions(): Generator<Option> {
    const a = this.active;
    if (this.result || this.deploying || a.hp === 0) return;
    if (this.commander.drill) { yield* orderOptions(this); return; }
    if (this.bard.cue) { yield* cueOptions(this); return; }
    if (a.name === 'Investigator')
      for (const option of investigatorOptions(this)) if (option.cost <= this.actions) yield option;
    if (this.freeStep) yield { name: 'Free Step', cost: 0, targets: stepSquares(this, a) };
    if (this.advance) yield { name: 'Advance', cost: 0, targets: advanceSquares(this, a) };
    if (this.actions === 0 && !this.extraAction) {
      // Shove Down follows a Shove without costing an action.
      if (a.name === 'Rogue') for (const option of rogueOptions(this)) if (option.cost === 0) yield option;
      if (a.name === 'Kineticist') for (const option of kineticistOptions(this)) if (option.cost === 0) yield option;
      if (!a.hostile && !a.form) for (const option of classOptions(this, a)) if (option.cost === 0) yield option;
      if (a.name === 'Animist' && this.animist.dance) yield* this.danceOptions(a);
      return;
    }
    const other = otherWeapon(a);
    for (const option of this.listActions()) {
      if (!this.affords(option.name, option.cost)) continue;
      yield option;
      const swapped = other && this.otherHand(option, other);
      if (swapped) yield swapped;
    }
  }

  /** Spells that a Step Sustains for free, and new shapes for a Sustained form. */
  private *danceOptions(a: Combatant): Generator<Option> {
    for (const option of [...(a.form ? formOptions(this) : []), ...spellOptions(this)]) if (option.cost === 0 && (option.name.startsWith(SUSTAIN) || a.form)) yield option;
  }

  /** The same Strike with the weapon in the other hand, or null for an action that needs the main one. */
  private otherHand({ name, cost, targets }: Option, weapon: Weapon): Option | null {
    const a = this.active, reach = weapon.reach + a.level('longReach');
    const swapped = { name: `${name}${WITH}${weapon.name}`, cost, base: name };
    if (name === 'Strike') return { ...swapped, targets: this.order.filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, reach) && !investigatorBlocksStrike(this, a, u)).map(u => u.at) };
    if (a.meleeReach === 0 || !(EITHER_WEAPON.has(name) || (LONG_STRIKES.has(name) && reach === a.meleeReach))) return null;
    return { ...swapped, targets: reach >= a.meleeReach ? targets : targets.filter(at => a.at.inReach(at, reach)) };
  }

  private *listActions(): Generator<Option> {
    const a = this.active;
    const foes = this.order.filter(u => u.hostile !== a.hostile && u.hp > 0);
    const inRange = (feet: number) =>
      foes.filter(u => u.at.feet(a.at) <= feet && this.board.lineOfEffect(a.at, u.at)).map(u => u.at);
    const sheltered = () => this.board.grass.has(a.at) || [...this.board.barriers()].some(w => w.feet(a.at) <= 5);
    const moves = this.moves();
    yield { name: a.prone ? 'Crawl' : 'Stride', cost: 1, targets: [...moves.keys()] };
    if (!a.prone && !a.hostile)
      yield { name: 'Step', cost: 1, targets: a.has('Feather Step') || longStep(this, a) ? stepSquares(this, a) : [...moves].filter(([cell, travel]) => travel.feet === 5 && !this.board.rough.has(cell)).map(([cell]) => cell) };
    if (a.holds.length > 0) yield { name: 'Escape', cost: 1, targets: [a.at] };
    if (a.prone && !guardianIsImmobilized(this, a) && !a.held) yield a.has('Kip Up') ? { name: 'Kip Up', cost: 0, targets: [a.at] } : { name: 'Stand', cost: 1, targets: [a.at] };
    if (a.form) {
      for (const s of a.form.strikes) yield { name: `${s.name} Strike`, cost: 1, targets: foes.filter(u => a.at.inReach(u.at, s.reach)).map(u => u.at) };
      yield* druidOptions(this);
      if (a.name === 'Kineticist') yield* kineticistOptions(this);
      if (a.name === 'Animist') yield* formOptions(this);
      if (a.name === 'Bard') yield* shapedOptions(a);
      if (a.name === 'Animist' || a.name === 'Bard') for (const option of spellOptions(this)) if (option.name.startsWith(SUSTAIN)) yield option;
      return;
    }
    yield { name: 'Strike', cost: 1, targets: foes.filter(u => canStrike(this, a, u, 6) && !investigatorBlocksStrike(this, a, u)).map(u => u.at) };
    if (this.board.doors.size > 0) yield* this.doorOptions(a);
    if (a.hostile) return;

    yield* afflictionOptions(this);
    if (a.takingCover) yield { name: 'Leave Cover', cost: 0, targets: [a.at] };
    else if (a.prone || sheltered()) yield { name: 'Take Cover', cost: 1, targets: [a.at] };
    for (const shape of SPELLSHAPES) {
      if (!a.has(shape) || this.shape !== '' || (a.name === 'Wizard' && wizardHasActiveShape(this))) continue;
      if ((shape === 'Quickened Casting' && a.quickenedUsed) || (shape === GRASPING && this.animist.used.has(shape))) continue;
      // A Wizard has Conceal Spell among their own actions.
      if (shape === 'Conceal Spell' && a.name !== 'Animist') continue;
      yield { name: shape, cost: shape === 'Quickened Casting' ? 0 : 1, targets: [a.at] };
    }
    if (a.has('Raise Symbol') && !a.raisedSymbol) yield { name: 'Raise Symbol', cost: 1, targets: [a.at] };
    if (a.shield < 2 && a.shieldHp > Math.trunc(a.shieldMax / 2)) yield { name: 'Raise Shield', cost: 1, targets: [a.at] };
    yield { name: 'Demoralize', cost: 1, targets: foes.filter(u => !u.demoralizedBy.has(a.id) && a.at.feet(u.at) <= 30).map(u => u.at) };
    yield* maneuverOptions(this);
    const strangers = recallTargets(this, a);
    if (strangers.length > 0) yield { name: 'Recall Knowledge', cost: 1, targets: strangers };
    yield* fruitOptions(this);
    yield* conjuredOptions(this);
    switch (a.name) {
      case 'Fighter': yield* fighterOptions(this); break;
      case 'Rogue': yield* rogueOptions(this); break;
      case 'Druid': yield* druidOptions(this); break;
      case 'Kineticist': yield* kineticistOptions(this); break;
      case 'Guardian':
        for (const option of guardianOptions(this)) if (option.cost <= this.actions) yield option;
        yield { name: 'Taunt', cost: 1, targets: inRange(a.build!.tauntRangeFeet) };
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
            .filter(u => !u.hostile && u.hp < u.maxHp && !u.dead && u.at.feet(a.at) <= feet && this.board.lineOfEffect(a.at, u.at)).map(u => u.at);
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
    yield* classOptions(this, a);
    yield* spellOptions(this);
  }

  /** An unlocked door takes an Interact action to open. GM Core pg. 92. */
  private *doorOptions(a: Combatant): Generator<Option> {
    const near = [...this.board.doors].filter(d => d !== a.at && d.feet(a.at) <= 5), shut = near.filter(d => this.board.shut.has(d));
    const clear = near.filter(d => !shut.includes(d) && !this.board.raised.has(d) && !this.order.some(u => u.at === d && (u.hp > 0 || !u.hostile)));
    if (shut.length > 0) yield { name: OPEN_DOOR, cost: 1, targets: shut };
    if (clear.length > 0) yield { name: CLOSE_DOOR, cost: 1, targets: clear };
  }

  /** Take an action. Returns false, changing nothing, when it is not currently legal. */
  act(name: string, at: Square): boolean {
    const option = this.options().find(o => o.name === name && o.targets.includes(at));
    if (!option) return false;
    this.record(name, at);
    this.grip = option.base ? 'off' : 'main';
    try { return this.perform(option.base ?? name, at, option); } finally { this.grip = 'main'; }
  }

  /** Let another hero act as if it were their turn, with some actions of their own, and then give the turn back. */
  lend<T>(unit: Combatant, actions: number, run: () => T): T {
    const owner = this.active, { drill } = this.commander, { cue } = this.bard, kept = Object.fromEntries(TURN.map(key => [key, this[key]])), { resolvingEnemy, lent } = this;
    Object.assign(this, { actions, attacks: 0, odd: false, shape: '', devised: null, forecast: 0, imbueSides: 0, canCascade: false, aims: null, freeStep: false, advance: false, recent: null, previous: null, swings: [], flourished: false, extraAction: false, grip: 'main' });
    this.index = this.order.indexOf(unit);
    this.commander.drill = this.bard.cue = null;
    // Nothing done on borrowed time is a command of its own.
    this.resolvingEnemy = this.lent = true;
    try { return run(); } finally {
      Object.assign(this, kept, { resolvingEnemy, lent });
      this.index = this.order.indexOf(owner);
      this.commander.drill = drill;
      this.bard.cue = cue;
    }
  }

  private perform(name: string, at: Square, option: Option): boolean {
    const a = this.active;
    this.pay(name, option.cost);
    animistBeforeAction(this);
    this.canCascade = name === 'Spellstrike' || name === 'Ignition';
    if (SPELLSHAPES.includes(name)) {
      if (a.name === 'Wizard') wizardOnBaseSpellshape(this);
      this.shape = name;
      if (name === 'Quickened Casting') a.quickenedUsed = true;
      if (name === GRASPING) this.animist.used.add(name);
      this.history.push(`${a.name} · ${name}`);
      return true;
    }
    if (quicken(this, a, name)) { this.shape = QUICKENING; return true; }
    if (shapeComposition(this, a, name)) return true;
    // Strikes gain nothing from a spellshape.
    if (this.shape === 'Through Spell' && name !== 'Divine Lance' && !findSpell(this, name)) this.shape = '';
    const attacksBefore = this.attacks;
    this.previous = this.recent;
    this.recent = null;
    this.freeStep = false;
    let asked = false;
    try {
      return this.shape === 'Detonating Spell' ? detonate(this, name, at, () => this.resolveAction(name, at)) : this.resolveAction(name, at);
    } catch (error) {
      asked = error instanceof Question;
      if (!(error instanceof ActionLost)) throw error;
      this.history.push(`${a.name} · ${name} lost`);
      return true;
    } finally {
      if (this.attacks > attacksBefore || !a.takingCover) a.coverSquare = null;
      this.shape = '';
      // Doing anything but a Step gives a hidden hero away.
      if (!asked && !a.hostile && !/Step$|^(Hide|Sneak)$/.test(name) && !(name === 'Demoralize' && a.has('Eerie Environs'))) reveal(this, a);
      if (!a.hostile && !/Step$|^(Create a Diversion|Hide|Sneak)$/.test(name) && option.cost > 0)
        for (const foe of this.order) foe.effects = foe.effects.filter(x => x.name !== DIVERSION || x.source !== a.id);
      wizardAfterAction(this);
      dropHolds(this);
      kineticistAfterAction(this, name);
      animistAfterAction(this, name);
      if (!asked) settleHiding(this);
    }
  }

  /** Spend actions, using a hasted one first where it fits. */
  private pay(name: string, cost: number): void {
    if (cost > 0 && this.extraAction && (name === 'Strike' || name === 'Stride' || (this.active.form !== null && name.endsWith(' Strike')))) {
      this.extraAction = false;
      cost--;
    }
    this.actions -= cost;
  }

  private resolveAction(name: string, at: Square): boolean {
    const a = this.active;
    if (afflictionAct(this, name, at)) return true;
    if (a.name === 'Magus' && magusAct(this, name, at)) return true;
    if (a.name === 'Guardian' && guardianAct(this, name, at)) return true;
    if (a.name === 'Investigator' && investigatorAct(this, name, at)) return true;
    if (a.name === 'Cleric' && clericAct(this, name, at)) return true;
    if (a.name === 'Wizard' && wizardAct(this, name, at)) return true;
    if (a.name === 'Fighter' && fighterAct(this, name, at)) return true;
    if (a.name === 'Rogue' && rogueAct(this, name, at)) return true;
    if (a.name === 'Druid' && druidAct(this, name, at)) return true;
    if (a.name === 'Kineticist' && kineticistAct(this, name, at)) return true;
    if (!a.hostile && classAct(this, name, at)) return true;
    if (conjuredAct(this, name)) return true;
    if (name === 'Eat Fruit') { eatFruit(this); return true; }
    if (maneuver(this, name, at)) return true;
    const profile = a.form?.strikes.find(s => name === `${s.name} Strike`) ?? (name === 'Strike' ? gripped(this, a) : null);
    if (profile && !a.hostile) {
      const foe = targetAt(this, at);
      this.history.push(`${a.name} · ${name === 'Strike' ? `${profile.name} Strike` : name} → ${foe.name}`);
      attack(this, foe, 'Strike', profile);
      return true;
    }
    const sneaking = name === 'Sneak', move = sneaking || name === 'Stride' || name === 'Crawl' || name === 'Stand';
    if (a.hostile && move && beforeEnemy(this, a, 'move')) return true;
    const casting = a.hostile ? null : findSpell(this, name);
    const manipulate = MANIPULATE_ACTIONS.has(name) || (casting !== null && !name.startsWith('Sustain') && !casting.spell.traits.includes('verbal'));
    const shot = a.rangeIncrement > 0 && this.grip === 'main' && name === 'Strike' && this.fighter.stance !== 'Mobile Shot Stance';
    const travelled = name === 'Stride' ? this.moves().get(at)?.feet ?? 0 : Infinity;
    // Mobility and Shielded Stride let a hero slip away at half Speed.
    const careful = travelled * 2 <= this.speedOf(a) && (a.has('Mobility') || (a.has('Shielded Stride') && a.shield > 0));
    // The Focus Point of a spell being cast is not there for a reaction to what the casting provokes.
    this.domains.paying = casting !== null && spendsFocus(this, name) ? a.id : null;
    const disrupted = !a.hostile && ((move && !careful) || manipulate || shot) && provoke(this, a, manipulate, sneaking, move);
    this.domains.paying = null;
    if (disrupted) {
      if (name === 'Spellstrike') a.charged = false;
      if (name === 'Heal' || name === 'Heal touch') a.font--;
      loseSpell(this, name);
      return true;
    }
    if (name === OPEN_DOOR || name === CLOSE_DOOR) {
      if (a.hostile && beforeEnemy(this, a, 'handle')) return true;
      if (name === OPEN_DOOR) this.board.shut.delete(at); else this.board.shut.add(at);
      this.history.push(`${a.name} · ${name === OPEN_DOOR ? 'Opens' : 'Closes'} a door`);
      return true;
    }
    if (sneaking || name === 'Stride' || name === 'Crawl' || name === 'Step') {
      const travel = this.moves().get(at);
      if (!travel) throw new ActionLost();
      const from = a.at;
      a.at = at;
      this.odd = travel.odd;
      this.history.push(`${a.name} · ${name} ${travel.feet} ft`);
      if (name !== 'Step') { guardianOnAfterMove(this, a, from); runHazards(this, a, 'enter', from); }
      kineticistOnMove(this, a, from, name !== 'Stride' && !sneaking);
      onMoved(this, a, from, name === 'Step');
      if (sneaking && a.hp > 0) stealth(this, a, true);
      return true;
    }
    if (casting) {
      this.history.push(`${a.name} · ${name}`);
      reveal(this, a);
      if (!castSpell(this, name, at)) { loseSpell(this, name); throw new ActionLost(); }
      if (casting.spell.cantrip || name.startsWith('Sustain')) return true;
      if (a.has('Bespell Strikes')) this.imbueSides = 6;
      if (a.has('Divine Weapon')) this.imbueSides = 4;
      return true;
    }
    const target = targetAt(this, at, name.startsWith('Heal') ? u => !u.hostile && !u.dead : undefined);
    this.history.push(`${a.name} · ${name} → ${target.name}`);
    return this.resolveBasic(a, target, name);
  }

  private resolveBasic(a: Combatant, t: Combatant, name: string): boolean {
    switch (name) {
      case 'Recall Knowledge': recall(this, a, t); return true;
      case 'Take Cover': a.coverSquare = a.at; return true;
      case 'Leave Cover': a.coverSquare = null; return true;
      case 'Kip Up': a.prone = false; return true;
      case 'Stand': a.prone = false; guardianOnAfterMove(this, a, a.at); return true;
      case 'Raise Symbol': a.raisedSymbol = true; return true;
      case 'Raise Shield': a.shield = 2; return true;
      case 'Taunt': for (const unit of this.order) unit.taunted = unit === t; return true;
      case 'Demoralize': {
        demoralize(this, a, t);
        return true;
      }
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
    const amount = this.roll(build.healDieSides, rank) + (twoActions ? rank * 8 : 0) + rouse(this, t);
    this.history.push(`Restored ${Math.min(amount, t.maxHp - t.hp)} HP`);
    t.hp = Math.min(t.maxHp, t.hp + amount);
    if (this.shape === 'Heroic Recovery' && t !== a) { t.heroic = true; t.prone = false; }
    if (a.has('Divine Weapon')) this.imbueSides = 4;
    if (t !== a && build.communalHealPerRank > 0) a.hp = Math.min(a.maxHp, a.hp + rank * build.communalHealPerRank);
  }

  private resolveCantrip(a: Combatant, t: Combatant, name: string): void {
    const arc = name === 'Electric Arc';
    const targets = spellTargetsForArc(this, t, arc);
    const amount = this.roll(4, this.rank + 1) + a.level('inspired');
    for (const victim of targets) {
      const save = this.check(this.roll(20), victim.save(arc ? 'reflex' : 'fort'), a.spellDc, victim, arc ? 'reflex' : 'fort', true);
      damage(this, victim, adjust(this, victim, spellKind(name), basicSave(amount, save)), false, save === Degree.CriticalFailure);
    }
  }

  /** How many targets, or individual shards, a spell can be aimed at. */
  targetLimit(name: string): number {
    name = plainName(name);
    if (name === 'Electric Arc' || name === 'Swipe') return 2;
    if (name === 'Double Shot') return 2;
    const strikes = monkLimit(this, name);
    if (strikes > 0) return strikes;
    const match = findSpell(this, name);
    if (!match) return 1;
    if (match.spell.area === 'TwoTargets') return 2;
    if (match.spell.name === 'Magnetic Pinions') return 3;
    return match.spell.defense === 'AutoHit' ? shards(match.rank, match.cost) : 1;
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
    if (!this.active.hostile || this.result || this.deploying) return;
    this.record(AI_COMMAND, this.active.at);
    this.resolvingEnemy = true;
    try { this.chooseEnemyAction(); kineticistAfterAction(this, ''); settleHiding(this); } finally { this.resolvingEnemy = false; }
  }

  private chooseEnemyAction(): void {
    const a = this.active;
    if ((this.actions === 0 && !this.extraAction) || a.hp <= 0) { this.endTurn(); return; }
    if (this.obeyFear(a)) return;
    const tauntOrder = (u: Combatant) => (a.taunted && u.name === 'Guardian' ? 0 : 1);
    const heroes = this.order.filter(u => !u.hostile && u.hp > 0 && !petrified(this, u) && !a.from('charmed', u))
      .sort((x, y) => tauntOrder(x) - tauntOrder(y) || a.at.feet(x.at) - a.at.feet(y.at) || x.hp - y.hp);
    const { held } = a;
    if (heroes.length === 0) { this.endTurn(); return; }
    if (a.level('restrained') > 0) { if (a.holds.length > 0) this.act('Escape', a.at); else this.endTurn(); return; }
    if (rampage(this, a)) return;
    if ((a.gripLost || a.level('disarmed') > 0) && recoverGrip(this)) { beforeEnemy(this, a, 'handle'); return; }
    if (shakeOff(this)) return;
    if (a.prone && !held && !guardianIsImmobilized(this, a)) { this.act('Stand', a.at); return; }
    if (!a.taunted && tryFocusGaze(this, heroes)) return;
    if (monsterSpecial(this, heroes)) return;
    for (const hero of heroes) {
      const strike = this.bestStrike(a, hero);
      if (!strike) continue;
      this.actions -= strike.actionCost;
      if (strike.rangeIncrement > 0 && beforeEnemy(this, a, 'ranged')) return;
      this.history.push(`${a.name} · ${strikeLabel(a, strike.name)} → ${hero.name}`);
      const victim = redirect(this, a, hero, strike);
      afterMonsterStrike(this, a, victim, strike, attack(this, victim, 'Strike', strike));
      return;
    }
    if (held) {
      if (a.holds.length > 0) this.act('Escape', a.at);
      else this.endTurn();
      return;
    }
    this.closeIn(a, heroes);
  }

  /** Walk towards a hero, around walls and through doors. The Guardian who taunted the creature comes first, then the nearest. */
  private closeIn(a: Combatant, heroes: Combatant[]): void {
    if (pullBanner(this, a)) return;
    const light = surefooted(this, a, ignoresRough(a, this)), ways = heroes.map(hero => ({ hero, way: this.board.distances(hero.at, light) }));
    const { way } = ways.find(w => a.taunted && w.hero.name === 'Guardian' && w.way.has(a.at)) ?? ways.sort((p, q) => (p.way.get(a.at) ?? Infinity) - (q.way.get(a.at) ?? Infinity))[0];
    const left = (at: Square) => way.get(at) ?? Infinity, here = left(a.at);
    const move = [...this.moves()].sort(([p, m], [q, n]) => left(p) - left(q) || m.feet - n.feet)[0];
    const door = [...this.board.shut].filter(d => d.feet(a.at) <= 5 && left(d) < here).sort((p, q) => left(p) - left(q))[0];
    // A door in reach on the way is worth more than shuffling closer to it.
    if (door && (!move || left(move[0]) >= left(door))) this.act(OPEN_DOOR, door);
    else if (move && left(move[0]) < here) this.act('Stride', move[0]);
    else if (!kineticistBesiege(this, a)) this.endTurn();
  }

  /** A fleeing creature runs, and a commanded one wastes its actions. Returns true if it did either. */
  private obeyFear(a: Combatant): boolean {
    if (a.level('commanded') > 0) {
      cure(a, 'commanded');
      this.actions--;
      a.prone = true;
      this.history.push(`${a.name} · Obeys and drops prone`);
      return true;
    }
    if (a.level('fleeing') === 0) return false;
    const threats = this.order.filter(u => u.hostile !== a.hostile && u.hp > 0);
    const safety = (at: Square) => Math.min(...threats.map(u => u.at.feet(at)));
    if (a.prone && !guardianIsImmobilized(this, a) && !a.held) { this.act('Stand', a.at); return true; }
    const move = [...this.moves()].sort(([p, m], [q, n]) => safety(q) - safety(p) || m.feet - n.feet)[0];
    if (!move || safety(move[0]) <= safety(a.at)) this.endTurn();
    else this.act('Stride', move[0]);
    return true;
  }

  private bestStrike(a: Combatant, hero: Combatant): EnemyAttack | undefined {
    const accuracy = (s: EnemyAttack) => s.attackBonus + attackPenalty(this.attacks, s.isAgile);
    const power = (s: EnemyAttack) => s.dice * (s.sides + 1) + 2 * s.bonus;
    return a.monster!.attacks
      .filter(s => s.actionCost <= this.actions && !(a.gripLost && s.name === heldWeapon(a)?.name) && this.board.lineOfEffect(a.at, hero.at) &&
        (s.rangeIncrement > 0 ? a.at.feet(hero.at) <= s.rangeIncrement * 6 : a.at.inReach(hero.at, s.reach)))
      .sort((s, t) => Number(t.rangeIncrement === 0) - Number(s.rangeIncrement === 0) || accuracy(t) - accuracy(s) || power(t) - power(s))[0];
  }
}

