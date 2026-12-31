import type { Difficulty } from './bestiary';
import type { Battlefield } from './battlefields';
import { AI_COMMAND, type Builds, Encounter, MODE_COMMAND, PASS_COMMAND } from './encounter';
import { sq } from './grid';
import type { ReactionMode } from './reactions';

interface Point { x: number; y: number }

/** Everything needed to reproduce a battle. */
export interface BattleReplay {
  level: number;
  /** Which of the level's encounters it is. Older replays leave both out. */
  difficulty?: Difficulty;
  variant?: number;
  /** A string, because seeds can exceed the integers JSON can hold exactly. */
  seed: string;
  builds: Builds;
  /** The battlefield, and where everyone started, by id. Battles without one use a bare board. */
  field?: Omit<Battlefield, 'zone' | 'foes'> & { zone: Point[]; foes: Point[] };
  starts?: Point[];
  walls: Point[];
  difficultTerrain: Point[];
  /** The difficult terrain that is shallow water. */
  water?: Point[];
  /** The classes in the party. Older replays leave it out. */
  party?: string[];
  /** Whether the player was asked about reactions. */
  asking?: boolean;
  commands: { round: number; actor: number; action: string; at: Point; targets: Point[] | null; answers?: boolean[] }[];
}

const point = ({ x, y }: Point): Point => ({ x, y });

/** Copy a battle's starting conditions and decisions. */
export function exportReplay(e: Encounter): BattleReplay {
  return {
    ...(e.field && { field: { ...e.field, zone: e.field.zone.map(point), foes: e.field.foes.map(point) }, starts: (e.deploying ? [...e.order].sort((a, b) => a.id - b.id).map(u => u.at) : e.starts).map(point) }),
    level: e.level, difficulty: e.difficulty, variant: e.variant, asking: e.asking, seed: e.seed.toString(), party: [...e.party], builds: structuredClone(e.builds),
    walls: [...e.board.walls].map(point), difficultTerrain: [...e.board.rough].map(point), water: [...e.board.water].map(point),
    commands: e.commands.map(c => ({ ...c, at: point(c.at), targets: c.targets && c.targets.map(point) })),
  };
}

const square = ({ x, y }: Point) => sq(x, y);

/** Replay a battle through its first `count` commands. Throws if any command no longer fits. */
export function playReplay(replay: BattleReplay, count = replay.commands.length, onStep?: (e: Encounter, step: number) => void): Encounter {
  const { field = null } = replay, battle = new Encounter(replay.level, BigInt(replay.seed), replay.builds, replay.party, replay.difficulty, replay.variant, field && { ...field, zone: field.zone.map(square), foes: field.foes.map(square) });
  if (field) {
    // The heroes go straight to their places, because trading them one by one could undo an earlier move.
    for (const u of battle.order) u.at = square(replay.starts![u.id]);
    battle.begin();
  }
  battle.asking = replay.asking ?? false;
  if (!field) for (const p of replay.walls) battle.board.walls.add(sq(p.x, p.y));
  for (const p of replay.difficultTerrain) battle.board.rough.add(sq(p.x, p.y));
  for (const p of replay.water ?? []) battle.board.water.add(sq(p.x, p.y));
  replay.commands.slice(0, count).forEach((step, i) => {
    if (battle.result || battle.active.id !== step.actor || battle.round !== step.round)
      throw new Error(`Unexpected initiative at decision ${i}.`);
    const at = sq(step.at.x, step.at.y);
    battle.answers = [...(step.answers ?? [])];
    if (step.action.startsWith(MODE_COMMAND)) {
      const [key, mode] = step.action.slice(MODE_COMMAND.length).split(' = ');
      battle.setMode(key, mode as ReactionMode);
    } else if (step.action === PASS_COMMAND) battle.endTurn();
    else if (step.action === AI_COMMAND) battle.enemyStep();
    else if (!(step.targets ? battle.castAt(step.action, ...step.targets.map(p => sq(p.x, p.y))) : battle.act(step.action, at)))
      throw new Error(`Invalid decision ${i} (${step.action}).`);
    onStep?.(battle, i);
  });
  return battle;
}
