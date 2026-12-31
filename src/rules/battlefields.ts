import { type BattleMap, Grid, type MapCell, sq, type Square } from './grid';
import { Rng } from './rng';
import type { Enemy } from './types';

/** How a battlefield is laid out. */
type Layout = 'wild' | 'ruins' | 'dungeon' | 'cave';

/** What a kind of battlefield is made of. */
export interface Biome {
  name: string; title: string; region: string; layout: Layout;
  /** Ground materials, the most common first. In a ruin the last one is the floor. */
  ground: [string, string, string];
  /** What walls and rock are made of. */
  wall: string;
  /** Chance of a stream, pond or flooded room, and whether the sea runs along one side. */
  water: number; shore?: boolean;
  /** Shares of the ground covered in tall grass and thorns. */
  grass: number; thorns: number;
  /** Steps of height in the land. */
  hills: number;
  /** Obstacles that fill a tile, by model, and how many tiles there are for each. */
  clutter: string[]; spread: number;
}

export const BIOMES: Biome[] = [
  { name: 'thassilonian-ruins', title: 'Thassilonian Ruins', region: 'Varisia', layout: 'ruins', ground: ['grass', 'moss', 'flagstone'], wall: 'stone', water: 0.5, grass: 0.13, thorns: 0.02, hills: 2, clutter: ['stone_column', 'standing_stone', 'boulder', 'tree_oak'], spread: 26 },
  { name: 'verduran-forest', title: 'Verduran Forest', region: 'Taldor', layout: 'wild', ground: ['grass', 'dirt', 'packed-dirt'], wall: 'stone', water: 0.8, grass: 0.2, thorns: 0.03, hills: 3, clutter: ['tree_oak', 'tree_birch', 'tree_round', 'tree_oak', 'boulder'], spread: 13 },
  { name: 'nar-voth', title: 'Nar-Voth', region: 'the Darklands', layout: 'cave', ground: ['basalt', 'moss', 'dirt'], wall: 'basalt', water: 0.9, grass: 0, thorns: 0, hills: 2, clutter: ['crystal_cluster', 'boulder'], spread: 40 },
  { name: 'gallowspire-crypt', title: 'Gallowspire Crypt', region: 'Ustalav', layout: 'dungeon', ground: ['flagstone', 'stone', 'marble'], wall: 'stone', water: 0.5, grass: 0, thorns: 0, hills: 1, clutter: ['stone_column', 'pillar'], spread: 24 },
  { name: 'smugglers-shiver', title: "Smuggler's Shiver", region: 'the Shackles', layout: 'wild', ground: ['sand', 'grass', 'dirt'], wall: 'stone', water: 0.1, shore: true, grass: 0.14, thorns: 0, hills: 2, clutter: ['boulder', 'tree_round', 'boulder'], spread: 20 },
  { name: 'cinderlands', title: 'Cinderlands', region: 'Varisia', layout: 'wild', ground: ['ash', 'basalt', 'dirt'], wall: 'basalt', water: 0, grass: 0.1, thorns: 0.04, hills: 3, clutter: ['boulder', 'tree_dead', 'standing_stone'], spread: 16 },
  { name: 'crown-of-the-world', title: 'Crown of the World', region: 'the High Ice', layout: 'wild', ground: ['snow', 'frozen-stone', 'packed-dirt'], wall: 'frozen-stone', water: 0.7, grass: 0.07, thorns: 0, hills: 3, clutter: ['tree_pine', 'boulder', 'tree_pine'], spread: 15 },
  { name: 'alkenstar-foundry', title: 'Alkenstar Foundry', region: 'the Mana Wastes', layout: 'dungeon', ground: ['ceramic', 'packed-dirt', 'brass'], wall: 'basalt', water: 0.3, grass: 0, thorns: 0, hills: 1, clutter: ['pillar', 'stone_column'], spread: 22 },
];

export const MIN_SIZE = 10, MAX_SIZE = 16;
export const WATER = 'shallow-water', THORNS = 'thorns';

/** Whether the sides start within a Stride or two, or across the whole field. */
export type Spacing = 'close' | 'far';

/** A battlefield with places for both sides. */
export interface Battlefield {
  map: BattleMap; spacing: Spacing;
  /** Where the player can put the heroes. The squares nearest the enemy come first. */
  zone: Square[];
  /** One square for each enemy, the nearest to the heroes first. */
  foes: Square[];
}

/** Squares between the middle of each side, and the least room between any two enemies, in feet. */
const GAPS: Record<Spacing, { apart: number; least: number }> = { close: { apart: 40, least: 15 }, far: { apart: 65, least: 30 } };
const ZONE = { most: 24, least: 12, feet: 25 };

/** Whether a creature is at its best from a distance, or covers a lot of ground. */
export function prefersRange({ attacks, speed, fly = 0 }: Pick<Enemy, 'attacks' | 'speed' | 'fly'>): boolean {
  const best = (ranged: boolean) => Math.max(0, ...attacks.filter(s => (s.rangeIncrement > 0) === ranged).map(s => s.dice * (s.sides + 1) / 2 + s.bonus));
  return Math.max(speed, fly) >= 40 || (best(true) > 0 && best(true) >= best(false) * 0.75);
}

/** Archers and fast creatures start far away. Slow brawlers start close. Stronger creatures count for more. */
export function spacingFor(enemies: readonly Enemy[]): Spacing {
  const weight = (list: readonly Enemy[]) => list.reduce((sum, m) => sum + Math.max(1, m.level + 2), 0);
  return weight(enemies.filter(prefersRange)) * 2 > weight(enemies) ? 'far' : 'close';
}

/** Lay out a battlefield. The same seed, biome and enemies always give the same one. */
export function createBattlefield(name: string, seed: bigint, enemies: readonly Enemy[]): Battlefield {
  const biome = BIOMES.find(b => b.name === name);
  if (!biome) throw new Error(`There is no battlefield called ${name}.`);
  const rng = Rng.forBattlefield(seed, BIOMES.indexOf(biome)), spacing = spacingFor(enemies);
  // A layout can leave too little room for one side. Another roll of the dice puts that right.
  for (let attempt = 0; attempt < 60; attempt++) {
    const field = new Sketch(biome, rng, spacing, enemies.length).finish(enemies.length);
    if (field) return Object.freeze(field);
  }
  throw new Error(`No room to fight in ${biome.title}.`);
}

const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

interface Region { x: number; y: number; w: number; d: number; hall: boolean }

/** A battlefield while it is being drawn. */
class Sketch {
  private readonly width: number;
  private readonly depth: number;
  private readonly cells: MapCell[] = [];

  constructor(private readonly biome: Biome, private readonly rng: Rng, private readonly spacing: Spacing, count: number) {
    const least = Math.min(MAX_SIZE - 2, MIN_SIZE + (spacing === 'far' ? 2 : 0) + (count > 4 ? 1 : 0) + (biome.layout === 'dungeon' || biome.layout === 'cave' ? 2 : 0));
    this.width = least + this.pick(MAX_SIZE - least + 1);
    this.depth = least + this.pick(MAX_SIZE - least + 1);
    for (let y = 0; y < this.depth; y++) for (let x = 0; x < this.width; x++) this.cells.push({ x, y, height: 1, material: biome.ground[0] });
    this[biome.layout]();
  }

  private pick(count: number): number { return this.rng.roll(count) - 1; }
  private chance(share: number): boolean { return this.pick(1000) < share * 1000; }
  private one<T>(list: readonly T[]): T { return list[this.pick(list.length)]; }
  private at(x: number, y: number): MapCell | undefined { return x < 0 || y < 0 || x >= this.width || y >= this.depth ? undefined : this.cells[y * this.width + x]; }
  private around(c: MapCell): MapCell[] { return DIRECTIONS.map(([dx, dy]) => this.at(c.x + dx, c.y + dy)).filter(n => n !== undefined); }

  /** Smooth random values from 0 to 1, for patches and hills. `grain` is the size of a patch in tiles. */
  private noise(grain: number): (c: MapCell) => number {
    const across = Math.ceil(this.width / grain) + 2, points = Array.from({ length: across * (Math.ceil(this.depth / grain) + 2) }, () => this.pick(1001) / 1000);
    const ease = (t: number) => t * t * (3 - 2 * t);
    return ({ x, y }) => {
      const gx = Math.floor(x / grain), gy = Math.floor(y / grain), tx = ease(x / grain - gx), ty = ease(y / grain - gy), p = (i: number, j: number) => points[(gy + j) * across + gx + i];
      return (p(0, 0) * (1 - tx) + p(1, 0) * tx) * (1 - ty) + (p(0, 1) * (1 - tx) + p(1, 1) * tx) * ty;
    };
  }

  // --- Layouts --------------------------------------------------------------

  private wild(): void {
    this.land();
    this.scatter();
  }

  /** Open country with the broken walls of a few old buildings. */
  private ruins(): void {
    this.land();
    const rooms = 2 + this.pick(this.width * this.depth > 180 ? 3 : 2), built: Region[] = [];
    for (let i = 0; i < rooms * 6 && built.length < rooms; i++) {
      const w = 5 + this.pick(3), d = 5 + this.pick(3), x = this.pick(this.width - w + 1), y = this.pick(this.depth - d + 1);
      if (built.some(b => x < b.x + b.w + 1 && b.x < x + w + 1 && y < b.y + b.d + 1 && b.y < y + d + 1)) continue;
      built.push({ x, y, w, d, hall: false });
      const height = this.at(x + 1, y + 1)!.height, rim: MapCell[] = [];
      for (let j = y; j < y + d; j++) for (let k = x; k < x + w; k++) {
        const c = this.at(k, j)!;
        Object.assign(c, { height, material: this.chance(0.75) ? this.biome.ground[2] : this.biome.ground[1] });
        delete c.grass;
        if (k === x || k === x + w - 1 || j === y || j === y + d - 1) rim.push(c);
      }
      // Time has opened a quarter of the wall, and there is always a doorway on two sides.
      const doorways = [this.at(x + 1 + this.pick(w - 2), this.chance(0.5) ? y : y + d - 1), this.at(this.chance(0.5) ? x : x + w - 1, y + 1 + this.pick(d - 2))];
      for (const c of rim) if (!doorways.includes(c) && this.chance(0.74)) this.build(c, this.chance(0.3) ? 1 : 2);
    }
    this.settle();
    this.scatter();
  }

  /** Rooms and corridors behind walls, joined by doors, doorways and broken gaps. */
  private dungeon(): void {
    const regions: Region[] = [];
    this.divide({ x: 0, y: 0, w: this.width, d: this.depth, hall: false }, regions, true);
    const owner = new Map<MapCell, number>(), patches = this.noise(3);
    for (const c of this.cells) this.build(c, 2);
    regions.forEach((r, i) => {
      const height = !r.hall && this.chance(0.35) ? 1.5 : 1, floor = r.hall ? this.biome.ground[0] : this.one(this.biome.ground);
      for (let y = r.y; y < r.y + r.d; y++) for (let x = r.x; x < r.x + r.w; x++) {
        const c = this.at(x, y)!;
        delete c.obstacle;
        Object.assign(c, { height, material: patches(c) > 0.72 ? this.biome.ground[1] : floor });
        owner.set(c, i);
      }
    });
    this.join(regions, owner);
    for (const r of regions) this.furnish(r);
  }

  /** Split a space in two, or into two rooms along a corridor, until the rooms are small. */
  private divide(r: Region, out: Region[], first = false): void {
    const wide = r.w === r.d ? this.chance(0.5) : r.w > r.d, long = wide ? r.w : r.d;
    if (long < 7 || (long < 9 && Math.min(r.w, r.d) < 7 && this.chance(0.35))) { out.push(r); return; }
    const part = (from: number, size: number, hall = false): Region => (wide ? { x: r.x + from, y: r.y, w: size, d: r.d, hall } : { x: r.x, y: r.y + from, w: r.w, d: size, hall });
    if (long >= 10 && (first || this.chance(0.4))) {
      const cut = 3 + this.pick(long - 9);
      this.divide(part(0, cut), out);
      out.push(part(cut + 1, 2, true));
      this.divide(part(cut + 4, long - cut - 4), out);
    } else {
      const cut = 3 + this.pick(long - 6);
      this.divide(part(0, cut), out);
      this.divide(part(cut + 1, long - cut - 1), out);
    }
  }

  /** Open ways through the walls until every room can be reached, and a few more for good measure. */
  private join(regions: Region[], owner: Map<MapCell, number>): void {
    const walls = new Map<string, MapCell[]>();
    for (const c of this.cells) if (c.obstacle) for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const a = owner.get(this.at(c.x - dx, c.y - dy)!), b = owner.get(this.at(c.x + dx, c.y + dy)!);
      if (a !== undefined && b !== undefined && a !== b) { const key = `${Math.min(a, b)} ${Math.max(a, b)}`; walls.set(key, [...(walls.get(key) ?? []), c]); }
    }
    const group = regions.map((_, i) => i), find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
    const links = [...walls].map(link => ({ link, order: this.pick(1000) })).sort((p, q) => p.order - q.order).map(x => x.link);
    for (const [key, wall] of links) {
      const [a, b] = key.split(' ').map(Number), needed = find(a) !== find(b);
      if (!needed && !this.chance(0.4)) continue;
      group[find(a)] = find(b);
      const c = this.one(wall), kind = this.pick(20), height = Math.max(regions[a].hall ? 1 : 0, ...this.around(c).filter(n => !n.obstacle).map(n => n.height));
      const open = (cell: MapCell) => { delete cell.obstacle; Object.assign(cell, { height, material: this.biome.ground[0] }); };
      open(c);
      if (kind < 11) c.door = 'shut';
      else if (kind < 15) c.door = 'open';
      else { const beside = wall.find(o => Math.abs(o.x - c.x) + Math.abs(o.y - c.y) === 1); if (beside) open(beside); }
    }
  }

  /** Pillars, pools and rubble in a room. The ways in stay clear. */
  private furnish({ x, y, w, d, hall }: Region): void {
    if (hall) return;
    if (w >= 5 && d >= 5 && this.chance(0.65)) {
      const kind = this.one(this.biome.clutter);
      for (const [px, py] of [[x + 1, y + 1], [x + w - 2, y + 1], [x + 1, y + d - 2], [x + w - 2, y + d - 2]]) this.at(px, py)!.obstacle = { kind, height: 3 };
    } else if (w * d >= 12 && this.chance(0.6)) {
      const c = this.at(x + 1 + this.pick(w - 2), y + 1 + this.pick(d - 2))!;
      c.obstacle = { kind: this.one(['rubble', ...this.biome.clutter]), height: 2 };
    }
    if (w * d < 12 || !this.chance(this.biome.water)) return;
    const pool = { x: x + this.pick(w - 1), y: y + this.pick(d - 1) }, reach = 1.2 + this.pick(2);
    for (let j = y; j < y + d; j++) for (let k = x; k < x + w; k++) {
      const c = this.at(k, j)!;
      if (!c.obstacle && Math.hypot(k - pool.x, j - pool.y) <= reach) c.material = WATER;
    }
  }

  /** Winding tunnels and caverns in solid rock. */
  private cave(): void {
    let rock: boolean[] = [];
    const solid = (x: number, y: number) => (x < 0 || y < 0 || x >= this.width || y >= this.depth ? this.pick(3) > 0 : rock[y * this.width + x]);
    // A good cave is about a third rock, with open ground in every quarter.
    for (let tries = 0, good = false; tries < 150 && !good; tries++) {
      rock = this.cells.map(() => this.chance(0.45));
      for (let pass = 0; pass < 3; pass++) rock = this.cells.map(({ x, y }) => {
        let near = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && solid(x + dx, y + dy)) near++;
        return near >= 5 || (pass < 2 && near === 0);
      });
      this.fill(rock);
      const quarters = [0, 0, 0, 0];
      this.cells.forEach(({ x, y }, i) => { if (!rock[i]) quarters[(x * 2 < this.width ? 0 : 1) + (y * 2 < this.depth ? 0 : 2)]++; });
      const open = quarters.reduce((sum, n) => sum + n, 0) / rock.length;
      good = open >= 0.58 && open <= 0.72 && Math.min(...quarters) >= rock.length * 0.11;
    }
    this.land();
    this.cells.forEach((c, i) => { if (rock[i]) { delete c.grass; this.build(c, 2 + this.pick(3) * 0.4); } });
    this.scatter();
  }

  /** Only the largest cavern counts. Smaller hollows in the rock are filled in. */
  private fill(rock: boolean[]): void {
    const seen = [...rock];
    let best: number[] = [];
    for (let start = 0; start < rock.length; start++) if (!seen[start]) {
      const group = [start];
      seen[start] = true;
      for (const i of group) {
        const x = i % this.width, y = Math.floor(i / this.width);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const next = (y + dy) * this.width + x + dx;
          if (this.at(x + dx, y + dy) && !seen[next]) { seen[next] = true; group.push(next); }
        }
      }
      if (group.length > best.length) best = group;
    }
    const kept = new Set(best);
    rock.forEach((_, i) => { rock[i] = !kept.has(i); });
  }

  // --- Ground ---------------------------------------------------------------

  /** Hills, patches of ground, water and plants. */
  private land(): void {
    const { biome } = this, hill = this.noise(5), first = this.noise(3), second = this.noise(2.5);
    for (const c of this.cells) {
      c.height = 1 + 0.5 * Math.min(biome.hills, Math.floor(hill(c) * (biome.hills + 1)));
      c.material = first(c) > 0.62 ? biome.ground[1] : second(c) > 0.74 ? biome.ground[2] : biome.ground[0];
    }
    if (biome.layout === 'ruins') for (const c of this.cells) if (c.material === biome.ground[2]) c.material = biome.ground[1];
    if (biome.shore) this.sea();
    if (this.chance(biome.water)) { if (this.chance(0.6) && biome.layout !== 'cave') this.stream(); else this.pond(); }
    this.settle();
    this.plant(biome.grass, 3, c => { c.grass = true; });
    this.plant(biome.thorns, 2, c => { c.material = THORNS; delete c.grass; });
  }

  private flood(c: MapCell | undefined): void { if (c) Object.assign(c, { material: WATER, height: 1 }); }

  /** Shallow water that winds from one side to the other. */
  private stream(): void {
    const down = this.chance(0.5), long = down ? this.depth : this.width, wide = down ? this.width : this.depth, bend = this.pick(628) / 100, swing = 1 + this.pick(20) / 10;
    const middle = wide * (0.35 + this.pick(31) / 100), breadth = 1 + this.pick(2);
    for (let i = 0; i < long; i++) {
      const start = Math.round(middle + Math.sin(bend + i * 0.55) * swing);
      for (let j = 0; j <= breadth; j++) this.flood(down ? this.at(start + j, i) : this.at(i, start + j));
    }
  }

  private pond(): void {
    const x = 2 + this.pick(this.width - 4), y = 2 + this.pick(this.depth - 4), reach = 1.5 + this.pick(12) / 10, edge = this.noise(1.5);
    for (const c of this.cells) if (Math.hypot(c.x - x, (c.y - y) * 1.2) < reach + edge(c)) this.flood(c);
  }

  /** The sea along one side, two to four tiles deep. */
  private sea(): void {
    const side = this.pick(4), edge = this.noise(3), deep = 1.6 + this.pick(12) / 10;
    for (const c of this.cells) if ([c.x, c.y, this.width - 1 - c.x, this.depth - 1 - c.y][side] < deep + edge(c) * 1.6) this.flood(c);
  }

  /** Keep every step between tiles low enough to walk. */
  private settle(): void {
    for (let pass = 0; pass < 8; pass++) for (const c of this.cells) if (!c.obstacle) c.height = Math.min(c.height, ...this.around(c).filter(n => !n.obstacle).map(n => n.height + 0.5));
  }

  /** Grow something in patches over a share of the dry ground. */
  private plant(share: number, grain: number, grow: (c: MapCell) => void): void {
    if (share <= 0) return;
    const thick = this.noise(grain), dry = this.cells.filter(c => c.material !== WATER).map(c => ({ c, value: thick(c) })).sort((p, q) => q.value - p.value);
    for (const { c } of dry.slice(0, Math.round(this.cells.length * share))) grow(c);
  }

  private build(c: MapCell, height: number): void {
    c.obstacle = { kind: 'wall', height };
    c.material = this.biome.wall;
  }

  /** Trees, rocks and columns, never two side by side. */
  private scatter(): void {
    const open = this.cells.filter(c => !c.obstacle && c.material !== WATER);
    for (let left = Math.round(this.cells.length / this.biome.spread); left > 0 && open.length > 0; left--) {
      const c = open.splice(this.pick(open.length), 1)[0];
      if (this.cells.some(o => o.obstacle && Math.abs(o.x - c.x) <= 1 && Math.abs(o.y - c.y) <= 1)) continue;
      delete c.grass;
      if (c.material === THORNS) c.material = this.biome.ground[0];
      c.obstacle = { kind: this.one(this.biome.clutter), height: 2 + this.pick(2) };
    }
  }

  // --- Sides ----------------------------------------------------------------

  private get map(): BattleMap {
    const { name, title, region } = this.biome;
    return { name, title, region, width: this.width, depth: this.depth, cells: this.cells };
  }

  private grid(): Grid {
    const grid = new Grid(this.width, this.depth);
    grid.loadTerrain(this.map);
    return grid;
  }

  /** Find room for both sides, or null when this layout has none. */
  finish(count: number): Battlefield | null {
    const grid = this.grid(), { apart, least } = GAPS[this.spacing], side = this.pick(4);
    const stand = this.cells.filter(c => !c.obstacle && !c.door).map(c => sq(c.x, c.y));
    const edge = ({ x, y }: Square) => [x, y, this.width - 1 - x, this.depth - 1 - y];
    for (let attempt = 0; attempt < 12; attempt++) {
      const homes = stand.filter(at => edge(at)[(side + attempt) % 4] <= 3);
      if (homes.length === 0) continue;
      const home = this.one(homes), walk = grid.distances(home);
      const rival = stand.filter(at => walk.has(at) && at.feet(home) >= least + 15).sort((p, q) => Math.abs(walk.get(p)! - apart) - Math.abs(walk.get(q)! - apart)).slice(0, 6);
      if (rival.length === 0) continue;
      const den = this.one(rival), near = grid.distances(den), foes: Square[] = [];
      const lairs = stand.filter(at => near.has(at) && !grid.rough.has(at) && at.feet(home) >= least + 10).sort((p, q) => near.get(p)! - near.get(q)!);
      // Enemies keep a square between them where they can.
      for (const roomy of [true, false]) for (const at of lairs) if (foes.length < count && !foes.includes(at) && near.get(at)! <= 40 && (!roomy || foes.every(f => f.feet(at) > 5))) foes.push(at);
      if (foes.length < count) continue;
      const zone = stand.filter(at => walk.has(at) && walk.get(at)! <= ZONE.feet && foes.every(f => f.feet(at) >= least)).sort((p, q) => walk.get(p)! - walk.get(q)!).slice(0, ZONE.most);
      if (zone.filter(at => !grid.rough.has(at)).length < ZONE.least) continue;
      const threat = (at: Square) => Math.min(...foes.map(f => f.feet(at)));
      return {
        map: this.map, spacing: this.spacing, zone: zone.sort((p, q) => threat(p) - threat(q)), foes: foes.sort((p, q) => p.feet(home) - q.feet(home)),
      };
    }
    return null;
  }
}
