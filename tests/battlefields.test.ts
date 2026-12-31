import { describe, expect, test } from 'vitest';
import { BIOMES, createBattlefield, MAX_SIZE, MIN_SIZE, prefersRange, spacingFor, WATER } from '../src/rules/battlefields';
import { DIFFICULTIES, MAX_LEVEL, rosterFor, rostersFor } from '../src/rules/bestiary';
import { Encounter } from '../src/rules/encounter';
import { cloneBattle } from '../src/rules/forecast';
import { type BattleMap, Grid, type MapCell, sq, type Square } from '../src/rules/grid';
import { exportReplay, playReplay } from '../src/rules/replay';

const ALL = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1).flatMap(level => DIFFICULTIES.flatMap(d => rostersFor(level, d)));
const boardOf = (map: BattleMap) => { const grid = new Grid(map.width, map.depth); grid.loadTerrain(map); return grid; };
const share = (map: BattleMap, test: (c: MapCell) => unknown) => map.cells.filter(test).length / map.cells.length;

describe.each(BIOMES)('$title', biome => {
  const fields = ALL.map((roster, i) => ({ roster, field: createBattlefield(biome.name, BigInt(i * 31 + 5), roster.enemies) }));

  test('has room for every encounter, on 10 to 16 tiles a side', () => {
    for (const { roster, field: { map, zone, foes, spacing } } of fields) {
      for (const size of [map.width, map.depth]) { expect(size).toBeGreaterThanOrEqual(MIN_SIZE); expect(size).toBeLessThanOrEqual(MAX_SIZE); }
      expect(map.cells).toHaveLength(map.width * map.depth);
      const grid = boardOf(map), walk = grid.distances(zone[0]);
      expect(foes).toHaveLength(roster.enemies.length);
      expect(new Set([...zone, ...foes]).size).toBe(zone.length + foes.length);
      expect(zone.length).toBeGreaterThanOrEqual(12);
      for (const at of [...zone, ...foes]) { expect(grid.isOpen(at)).toBe(true); expect(walk.has(at)).toBe(true); }
      for (const foe of foes) for (const at of zone) expect(foe.feet(at)).toBeGreaterThanOrEqual(spacing === 'far' ? 30 : 15);
    }
  });

  test('is the same for the same seed, and different for another', () => {
    const { enemies } = ALL[0], make = (seed: bigint) => JSON.stringify(createBattlefield(biome.name, seed, enemies));
    expect(make(9n)).toBe(make(9n));
    expect(make(9n)).not.toBe(make(10n));
  });

  test('has the ground it promises', () => {
    const maps = fields.map(f => f.field.map), some = (test: (c: MapCell) => unknown) => maps.filter(m => m.cells.some(test)).length / maps.length;
    if (biome.grass) expect(some(c => c.grass)).toBeGreaterThan(0.9);
    if (biome.water > 0.3) expect(some(c => c.material === WATER)).toBeGreaterThan(biome.water / 2);
    if (biome.layout === 'dungeon') for (const map of maps) {
      expect(share(map, c => c.obstacle?.kind === 'wall')).toBeGreaterThan(0.12);
      expect(map.cells.filter(c => c.door).length).toBeGreaterThanOrEqual(2);
    }
    if (biome.layout === 'cave') for (const map of maps) expect(share(map, c => c.obstacle)).toBeLessThan(0.5);
  });
});

test('archers and fast creatures start far away, slow brawlers close', () => {
  const spacings = ALL.map(r => spacingFor(r.enemies));
  expect(new Set(spacings).size).toBe(2);
  for (const r of ALL) {
    if (r.enemies.every(prefersRange)) expect(spacingFor(r.enemies)).toBe('far');
    if (!r.enemies.some(prefersRange)) expect(spacingFor(r.enemies)).toBe('close');
  }
});

/** An open board with some special tiles. The heroes start on the left. */
function fieldWith(tiles: (Partial<MapCell> & { x: number; y: number })[], foes: Square[]) {
  const cells: MapCell[] = Array.from({ length: 144 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12), height: 1, material: 'grass', ...tiles.find(t => t.x === i % 12 && t.y === Math.floor(i / 12)) }));
  return { map: { name: 'test', title: '', region: '', width: 12, depth: 12, cells }, spacing: 'close' as const, zone: Array.from({ length: 12 }, (_, i) => sq(i % 2, i / 2 | 0)), foes };
}

function battleOn(tiles: Parameters<typeof fieldWith>[0], level = 1, variant = 0) {
  const { enemies } = rosterFor(level, 'Moderate', variant);
  return new Encounter(level, 3n, {}, undefined, 'Moderate', variant, fieldWith(tiles, enemies.map((_, i) => sq(11, i))));
}

describe('placing the heroes', () => {
  test('moves and swaps heroes inside the area only', () => {
    const e = battleOn([]), [a, b] = e.order.filter(u => !u.hostile), foe = e.order.find(u => u.hostile)!, before = a.at;
    expect(e.options()).toEqual([]);
    expect(e.place(a.id, b.at)).toBe(true);
    expect(b.at).toBe(before);
    const free = e.field!.zone.find(at => !e.order.some(u => u.at === at))!;
    expect(e.place(a.id, free)).toBe(true);
    expect(a.at).toBe(free);
    expect(e.place(a.id, sq(6, 6))).toBe(false);
    expect(e.place(foe.id, free)).toBe(false);
    e.begin();
    expect(e.place(a.id, before)).toBe(false);
    expect(playReplay(JSON.parse(JSON.stringify(exportReplay(e)))).order.map(u => u.at)).toEqual(e.order.map(u => u.at));
  });
});

describe('ground and doors', () => {
  /** A battle where a chosen unit acts at a chosen place. */
  function acting(tiles: Parameters<typeof fieldWith>[0], at: Square) {
    const e = battleOn(tiles);
    e.begin();
    const unit = e.order.find(u => !u.hostile)!;
    e.index = e.order.indexOf(unit);
    e.actions = 3;
    unit.at = at;
    return { e, unit };
  }

  test('tall grass and water slow walkers but not flyers', () => {
    for (const tile of [{ grass: true }, { material: WATER }]) {
      const { e, unit } = acting([4, 5, 6, 7].flatMap(x => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(y => ({ x, y, ...tile }))), sq(3, 9));
      expect(e.moves().get(sq(5, 9))!.feet).toBe(20);
      expect(e.options().find(o => o.name === 'Step')!.targets).not.toContain(sq(4, 9));
      Object.defineProperty(unit, 'flies', { value: true });
      expect(e.moves().get(sq(5, 9))!.feet).toBe(10);
    }
  });

  test('a creature can Take Cover in tall grass', () => {
    const { e, unit } = acting([{ x: 5, y: 9, grass: true }], sq(5, 9));
    const cover = () => e.options().find(o => o.name === 'Take Cover');
    expect(cover()?.targets).toContain(sq(5, 9));
    unit.at = sq(8, 9);
    expect(cover()?.targets ?? []).toEqual([]);
  });

  const wall = Array.from({ length: 12 }, (_, y) => (y === 6 ? { x: 6, y, door: 'shut' as const } : { x: 6, y, obstacle: { kind: 'wall', height: 2 } }));

  test('a door opens and closes for an action, and blocks the way while shut', () => {
    const { e } = acting(wall, sq(5, 6)), copy = cloneBattle(e);
    expect(e.moves().has(sq(7, 6))).toBe(false);
    expect(e.act('Open Door', sq(6, 6))).toBe(true);
    expect(e.actions).toBe(2);
    expect(e.moves().has(sq(7, 6))).toBe(true);
    expect(copy.board.shut.has(sq(6, 6))).toBe(true);
    expect(e.act('Close Door', sq(6, 6))).toBe(true);
    expect(e.moves().has(sq(7, 6))).toBe(false);
  });

  test('an enemy finds its way through a shut door', () => {
    // One without ranged attacks has to walk.
    const melee = (level: number, variant: number) => rosterFor(level, 'Moderate', variant).enemies.every(m => m.attacks.every(a => a.rangeIncrement === 0) && !m.fly);
    const [level, variant] = [1, 2, 3, 4, 5].flatMap(l => [0, 1, 2].map(v => [l, v])).find(([l, v]) => melee(l, v))!;
    const e = battleOn(wall, level, variant);
    e.begin();
    const unit = e.order.find(u => u.hostile)!;
    unit.at = sq(9, 6);
    for (let i = 0; i < 12 && !e.result && unit.at.x > 6; i++) { e.index = e.order.indexOf(unit); e.actions = 3; e.enemyStep(); }
    expect(e.board.shut.has(sq(6, 6))).toBe(false);
    expect(unit.at.x).toBeLessThanOrEqual(6);
  });
});
