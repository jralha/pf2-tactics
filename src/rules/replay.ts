import { AI_COMMAND, type Build, type Builds, Encounter, PASS_COMMAND } from './encounter';
import { sq } from './grid';

interface Point { x: number; y: number }

/** Everything needed to reproduce a battle. */
export interface BattleReplay {
  level: number;
  /** A string, because seeds can exceed the integers JSON can hold exactly. */
  seed: string;
  builds: Builds;
  walls: Point[];
  difficultTerrain: Point[];
  /** The difficult terrain that is shallow water. */
  water?: Point[];
  /** The classes in the party. Older replays leave it out. */
  party?: string[];
  commands: { round: number; actor: number; action: string; at: Point; targets: Point[] | null }[];
}

const point = ({ x, y }: Point): Point => ({ x, y });

/** Copy a battle's starting conditions and decisions. */
export function exportReplay(e: Encounter): BattleReplay {
  const builds: Builds = {};
  for (const hero of e.order) if (hero.build) {
    const build: Build = { subclass: hero.subclass, feats: hero.build.selectedFeats.map(f => f.name) };
    if (Object.keys(hero.chosenSpells).length > 0) build.spells = Object.fromEntries(Object.entries(hero.chosenSpells).map(([rank, names]) => [rank, [...names]]));
    if (hero.chosenCantrips) build.cantrips = [...hero.chosenCantrips];
    builds[hero.name] = build;
  }
  return {
    level: e.level, seed: e.seed.toString(), party: [...e.party], builds,
    walls: [...e.board.walls].map(point), difficultTerrain: [...e.board.rough].map(point), water: [...e.board.water].map(point),
    commands: e.commands.map(c => ({ ...c, at: point(c.at), targets: c.targets && c.targets.map(point) })),
  };
}

/** Replay a battle through its first `count` commands. Throws if any command no longer fits. */
export function playReplay(replay: BattleReplay, count = replay.commands.length, onStep?: (e: Encounter, step: number) => void): Encounter {
  const battle = new Encounter(replay.level, BigInt(replay.seed), replay.builds, replay.party);
  for (const p of replay.walls) battle.board.walls.add(sq(p.x, p.y));
  for (const p of replay.difficultTerrain) battle.board.rough.add(sq(p.x, p.y));
  for (const p of replay.water ?? []) battle.board.water.add(sq(p.x, p.y));
  replay.commands.slice(0, count).forEach((step, i) => {
    if (battle.result || battle.active.id !== step.actor || battle.round !== step.round)
      throw new Error(`Unexpected initiative at decision ${i}.`);
    const at = sq(step.at.x, step.at.y);
    if (step.action === PASS_COMMAND) battle.endTurn();
    else if (step.action === AI_COMMAND) battle.enemyStep();
    else if (!(step.targets ? battle.castAt(step.action, ...step.targets.map(p => sq(p.x, p.y))) : battle.act(step.action, at)))
      throw new Error(`Invalid decision ${i} (${step.action}).`);
    onStep?.(battle, i);
  });
  return battle;
}
