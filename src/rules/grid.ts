const interned = new Map<number, Square>();

/**
 * A five-foot square. Every coordinate has exactly one instance, so squares can be
 * compared with === and used directly as Set members and Map keys. Create them with sq().
 */
export class Square {
  private constructor(readonly x: number, readonly y: number) {}

  /** The one instance for these coordinates. */
  static of(x: number, y: number): Square {
    const key = (x + 512) * 1024 + y + 512;
    let square = interned.get(key);
    if (!square) interned.set(key, (square = Object.freeze(new Square(x, y))));
    return square;
  }

  /** Distance in feet. Every second diagonal costs an extra square. */
  feet(other: Square): number {
    const dx = Math.abs(this.x - other.x), dy = Math.abs(this.y - other.y);
    return 5 * (Math.max(dx, dy) + Math.trunc(Math.min(dx, dy) / 2));
  }

  /** Check melee reach, including the diagonal exception for 10-foot reach. */
  inReach(other: Square, feet: number): boolean {
    return this.feet(other) <= feet ||
      (feet === 10 && Math.abs(this.x - other.x) === 2 && Math.abs(this.y - other.y) === 2);
  }

  toJSON() { return { x: this.x, y: this.y }; }
}

/** The square at these coordinates. */
export const sq = (x: number, y: number) => Square.of(x, y);

/** Cost of reaching a square, and the diagonal parity to carry into later Strides. */
export interface Travel { feet: number; odd: boolean }

/** One tile of a map file. */
export interface MapCell {
  x: number; y: number; height: number; material: string;
  /** Something that fills the tile, by model. A "wall" is solid from edge to edge. */
  obstacle?: { kind: string; height?: number };
  grass?: boolean;
  door?: 'shut' | 'open';
}

/** A battle map: painted terrain, heights and obstacles. */
export interface BattleMap { name: string; title: string; region: string; width: number; depth: number; cells: MapCell[] }

const ROUGH_MATERIALS = new Set(['shallow-water', 'thorns']);

/** Board collision, movement costs and line of effect. */
export class Grid {
  /** Squares impassable to everyone. */
  readonly walls = new Set<Square>();
  /** Difficult terrain: five extra feet to enter. */
  readonly rough = new Set<Square>();
  /** The difficult terrain that is shallow water. */
  readonly water = new Set<Square>();
  /** The difficult terrain that is tall grass, where creatures can Take Cover. GM Core pg. 91. */
  readonly grass = new Set<Square>();
  /** Every door, and the ones now shut, which block the way like a wall. */
  readonly doors = new Set<Square>();
  readonly shut = new Set<Square>();
  /** Difficult terrain made by spells during the battle, by extra feet to enter. */
  readonly mire = new Map<Square, number>();
  /** Squares blocked by walls raised during the battle. */
  readonly raised = new Set<Square>();
  /** Whether a step from one square to the next counts as difficult terrain for the creature now moving. */
  drag: ((from: Square, to: Square) => boolean) | null = null;

  /** The creature now moving ignores the first difficult square of its Stride. */
  glide = false;

  constructor(readonly width: number, readonly depth: number) {}

  /** Take obstacles and difficult terrain from the map the view draws. */
  loadTerrain(map: BattleMap): void {
    if (map.width !== this.width || map.depth !== this.depth)
      throw new Error('Map dimensions differ from the encounter grid.');
    for (const set of [this.walls, this.rough, this.water, this.grass, this.doors, this.shut]) set.clear();
    for (const cell of map.cells) {
      const at = sq(cell.x, cell.y);
      if (cell.obstacle) { this.walls.add(at); continue; }
      if (ROUGH_MATERIALS.has(cell.material) || cell.grass) this.rough.add(at);
      if (cell.material === 'shallow-water') this.water.add(at);
      if (cell.grass) this.grass.add(at);
      if (cell.door) this.doors.add(at);
      if (cell.door === 'shut') this.shut.add(at);
    }
  }

  private open(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.depth && !this.walls.has(sq(x, y)) && !this.raised.has(sq(x, y)) && !this.shut.has(sq(x, y));
  }

  /** Whether creatures and effects can enter a square. */
  isOpen({ x, y }: Square): boolean { return this.open(x, y); }

  /** Everything solid: walls, shut doors and walls raised by magic. */
  *barriers(): Generator<Square> {
    yield* this.walls;
    yield* this.raised;
    yield* this.shut;
  }

  /**
   * How far a creature has to walk to a square from everywhere else, in feet, to find a way around walls.
   * Shut doors count as passable with some delay, and creatures in the way are left out.
   */
  distances(to: Square, light: boolean | ((at: Square) => boolean) = false): Map<Square, number> {
    const ignores = typeof light === 'function' ? light : () => light, result = new Map<Square, number>();
    const passable = (x: number, y: number) => this.open(x, y) || this.shut.has(sq(x, y));
    // Costs are multiples of 2.5 feet, because a diagonal averages 7.5.
    const buckets: Square[][] = [[to]];
    for (let step = 0; step < buckets.length; step++) for (const cell of buckets[step] ?? []) {
      if (result.has(cell)) continue;
      result.set(cell, step * 2.5);
      const slow = (this.shut.has(cell) ? 15 : 0) + (ignores(cell) ? 0 : Math.max(this.rough.has(cell) ? 5 : 0, this.mire.get(cell) ?? 0));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const x = cell.x + dx, y = cell.y + dy;
        if ((!dx && !dy) || !passable(x, y) || result.has(sq(x, y)) || (dx && dy && (!this.open(x, cell.y) || !this.open(cell.x, y)))) continue;
        (buckets[step + (slow + (dx && dy ? 7.5 : 5)) / 2.5] ??= []).push(sq(x, y));
      }
    }
    return result;
  }

  /** Every open square, for choosing spell origins. */
  cells(): Square[] {
    const result: Square[] = [];
    for (let y = 0; y < this.depth; y++)
      for (let x = 0; x < this.width; x++)
        if (this.open(x, y)) result.push(sq(x, y));
    return result;
  }

  /** Trace the centre ray across square boundaries, allowing a single grazed corner. */
  lineOfEffect(from: Square, to: Square): boolean {
    return this.trace(from, to);
  }

  /** Whether the centre ray crosses an occupied square in between. */
  crossesCreature(from: Square, to: Square, occupied: ReadonlySet<Square>): boolean {
    return this.trace(from, to) && !this.trace(from, to, occupied);
  }

  private trace(from: Square, to: Square, occupied?: ReadonlySet<Square>): boolean {
    const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y);
    const sx = Math.sign(to.x - from.x), sy = Math.sign(to.y - from.y);
    let { x, y } = from;
    while (x !== to.x || y !== to.y) {
      const nextX = (2 * Math.abs(x - from.x) + 1) * dy;
      const nextY = (2 * Math.abs(y - from.y) + 1) * dx;
      if (nextX === nextY && !this.open(x + sx, y) && !this.open(x, y + sy)) return false;
      if (nextX <= nextY) x += sx;
      if (nextY <= nextX) y += sy;
      if (!this.open(x, y)) return false;
      if ((x !== to.x || y !== to.y) && occupied?.has(sq(x, y))) return false;
    }
    return true;
  }

  /** Every square reachable within `speed` feet. Allies can be crossed but not shared. A `light` mover ignores difficult terrain, everywhere or in some squares. */
  moves(origin: Square, speed: number, odd: boolean, allies: ReadonlySet<Square>, foes: ReadonlySet<Square>, light: boolean | ((at: Square) => boolean) = false): Map<Square, Travel> {
    const ignores = typeof light === 'function' ? light : () => light;
    const result = new Map<Square, Travel>();
    const seen = new Set<string>();
    // Costs are multiples of five feet, so one first-in first-out bucket per cost is a stable priority queue.
    const buckets: { cell: Square; odd: boolean; spare: boolean }[][] = [[{ cell: origin, odd, spare: this.glide }]];
    for (let step = 0; step < buckets.length; step++) {
      const bucket = buckets[step];
      if (!bucket) continue;
      const cost = step * 5;
      for (const { cell, odd: parity, spare } of bucket) {
        const key = `${cell.x},${cell.y},${parity},${spare}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (cell !== origin && !allies.has(cell) && !result.has(cell)) result.set(cell, { feet: cost, odd: parity });
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            if (dx === 0 && dy === 0) continue;
            const x = cell.x + dx, y = cell.y + dy;
            if (!this.open(x, y) || foes.has(sq(x, y))) continue;
            const diagonal = dx !== 0 && dy !== 0;
            if (diagonal && (!this.open(x, cell.y) || !this.open(cell.x, y))) continue;
            const slow = ignores(sq(x, y)) ? 0 : Math.max(this.rough.has(sq(x, y)) ? 5 : 0, this.mire.get(sq(x, y)) ?? 0, this.drag?.(cell, sq(x, y)) ? 5 : 0);
            const next = cost + (diagonal && parity ? 10 : 5) + (spare ? 0 : slow);
            if (next <= speed) (buckets[next / 5] ??= []).push({ cell: sq(x, y), odd: parity !== diagonal, spare: spare && slow === 0 });
          }
      }
    }
    return result;
  }
}
