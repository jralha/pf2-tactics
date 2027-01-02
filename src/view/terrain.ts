import * as THREE from 'three';
import { WALLS } from '../rules/bard';
import { type BattleMap, type MapCell, sq, type Square } from '../rules/grid';
import { loadGltf, pixelTexture, propSpec, soften, terrainVariants, toon } from './assets';

/** World units per step of map height. A tile is one unit wide. */
const STEP = 0.5;
const FLOOR = -1.1;
const FALLBACK: Record<string, string> = {
  grass: '#6f9a4a', moss: '#58784a', thorns: '#5b6b3c', dirt: '#8a6545', 'packed-dirt': '#a17e58', sand: '#d3b983',
  stone: '#8d8a86', flagstone: '#a39a88', marble: '#d6cfc2', basalt: '#4b4a55', ash: '#77706c',
  snow: '#e6ebef', 'frozen-stone': '#a5b4c2', 'shallow-water': '#5a9fb0',
  ceramic: '#c9b7a4', brass: '#b58b45',
};
/** What shows below the first step of a cliff. */
const UNDERLAY: Record<string, string> = {
  grass: 'dirt', moss: 'stone', thorns: 'dirt', 'packed-dirt': 'dirt', snow: 'frozen-stone',
  sand: 'packed-dirt', 'shallow-water': 'stone',
};
const WATER = 'shallow-water';
/** World height of a wall for each step of its height. Walls stay low, so they never hide a whole creature. */
const WALL = 0.37;
const wallHeight = (cell: MapCell): number => (cell.obstacle?.kind === 'wall' ? (cell.obstacle.height ?? 2) * WALL : 0);
/** How far a door swings open, in radians. */
const SWING = 1.75;

/** Heights at a tile's corners: north-west, north-east, south-east, south-west. */
type Corners = [number, number, number, number];

interface Batch { positions: number[]; uvs: number[]; normals: number[] }

/** Builds the diorama for one map and answers questions about its surface. */
export class Terrain {
  readonly group = new THREE.Group();
  readonly surface: THREE.Mesh[] = [];
  private readonly cells = new Map<Square, MapCell>();
  private readonly corners = new Map<Square, Corners>();
  private readonly batches = new Map<string, Batch>();
  private readonly liquids: THREE.Texture[] = [];
  /** Door leaves by square, with the angle each is turning to. */
  private readonly doors = new Map<Square, { leaf: THREE.Object3D; goal: number }>();
  private readonly wind = { value: 0 };
  /** Walls and trees that magic has put on the board, by square. */
  private readonly conjured = new Map<Square, { name: string; model: THREE.Object3D }>();

  constructor(readonly map: BattleMap, grass = '#7da24a') {
    for (const cell of map.cells) { this.cells.set(sq(cell.x, cell.y), cell); this.corners.set(sq(cell.x, cell.y), cornersOf(cell)); }
    for (const cell of map.cells) this.addCell(cell);
    for (const [key, batch] of this.batches) this.finish(key, batch);
    for (const cell of map.cells) {
      if (cell.obstacle && cell.obstacle.kind !== 'wall') void this.addObstacle(cell);
      if (cell.door) this.addDoor(cell);
    }
    this.addGrass(map.cells.filter(c => c.grass), grass);
  }

  /** World position of the middle of a tile, on its surface. */
  position(at: Square, target = new THREE.Vector3()): THREE.Vector3 {
    const c = this.corners.get(at);
    return target.set(at.x + 0.5, c ? (c[0] + c[1] + c[2] + c[3]) / 4 : 0, at.y + 0.5);
  }

  /** The four corners of a tile, raised slightly, for overlays. */
  outline(at: Square, lift = 0.025, inset = 0): THREE.Vector3[] {
    const [nw, ne, se, sw] = this.corners.get(at)!;
    const a = inset, b = 1 - inset;
    return [
      new THREE.Vector3(at.x + a, nw + lift, at.y + a), new THREE.Vector3(at.x + b, ne + lift, at.y + a),
      new THREE.Vector3(at.x + b, se + lift, at.y + b), new THREE.Vector3(at.x + a, sw + lift, at.y + b),
    ];
  }

  at(cell: Square): MapCell | undefined { return this.cells.get(cell); }

  /** Move water in slow steps, and grass in the wind. */
  update(time: number): void {
    this.wind.value = time;
    const step = Math.floor(time * 6) / 64;
    for (const texture of this.liquids) texture.offset.set(step * 0.5, step);
  }

  /** Show which doors are shut. They swing there, or start that way when `now` is set. */
  setDoors(shut: ReadonlySet<Square>, now = false): void {
    for (const [at, door] of this.doors) {
      door.goal = shut.has(at) ? 0 : SWING;
      if (now) door.leaf.rotation.y = door.goal;
    }
  }

  swing(delta: number): void { for (const { leaf, goal } of this.doors.values()) leaf.rotation.y += (goal - leaf.rotation.y) * (1 - Math.exp(-delta * 9)); }

  dispose(): void {
    this.group.traverse(node => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
  }

  private batch(key: string): Batch {
    let batch = this.batches.get(key);
    if (!batch) this.batches.set(key, (batch = { positions: [], uvs: [], normals: [] }));
    return batch;
  }

  private quad(key: string, points: number[][], uvs: number[][], normal: THREE.Vector3): void {
    const batch = this.batch(key);
    for (const i of [0, 1, 2, 0, 2, 3]) {
      batch.positions.push(...points[i]);
      batch.uvs.push(...uvs[i]);
      batch.normals.push(normal.x, normal.y, normal.z);
    }
  }

  private addCell(cell: MapCell): void {
    const { x, y, material } = cell;
    const [nw, ne, se, sw] = this.corners.get(sq(x, y))!;
    const hash = (x * 73856093) ^ (y * 19349663);
    const normal = new THREE.Vector3((nw + sw - ne - se) / 2, 1, (nw + ne - sw - se) / 2).normalize();
    this.quad(`${material}|${wallHeight(cell) > 0 ? 'cap' : 'top'}|${Math.abs(hash >> 3)}`, [[x, sw, y + 1], [x + 1, se, y + 1], [x + 1, ne, y], [x, nw, y]],
      [[0, 0], [1, 0], [1, 1], [0, 1]], normal);
    this.side(cell, [x, y + 1], [x + 1, y + 1], sw, se, sq(x, y + 1), [0, 1], new THREE.Vector3(0, 0, 1), hash);
    this.side(cell, [x + 1, y], [x, y], ne, nw, sq(x, y - 1), [3, 2], new THREE.Vector3(0, 0, -1), hash + 1);
    this.side(cell, [x + 1, y + 1], [x + 1, y], se, ne, sq(x + 1, y), [3, 0], new THREE.Vector3(1, 0, 0), hash + 2);
    this.side(cell, [x, y], [x, y + 1], nw, sw, sq(x - 1, y), [1, 2], new THREE.Vector3(-1, 0, 0), hash + 3);
  }

  /** One cliff face, down to the neighbouring tile. `shared` names the neighbour's corners at the left and right ends. */
  private side(cell: MapCell, left: number[], right: number[], topLeft: number, topRight: number, neighbour: Square, shared: number[], normal: THREE.Vector3, hash: number): void {
    const other = this.corners.get(neighbour);
    const lowLeft = Math.min(topLeft, other ? other[shared[0]] : FLOOR), lowRight = Math.min(topRight, other ? other[shared[1]] : FLOOR);
    if (topLeft - lowLeft < 0.01 && topRight - lowRight < 0.01) return;
    const lipLeft = Math.max(lowLeft, topLeft - 1), lipRight = Math.max(lowRight, topRight - 1);
    const face = (key: string, tl: number, tr: number, bl: number, br: number, vTop: number) => this.quad(key,
      [[left[0], bl, left[1]], [right[0], br, right[1]], [right[0], tr, right[1]], [left[0], tl, left[1]]],
      [[0, vTop - (tl - bl)], [1, vTop - (tr - br)], [1, vTop], [0, vTop]], normal);
    face(`${cell.material}|side|${Math.abs(hash)}`, topLeft, topRight, lipLeft, lipRight, 1);
    if (lipLeft > lowLeft || lipRight > lowRight)
      face(`${UNDERLAY[cell.material] ?? cell.material}|side-low|${Math.abs(hash)}`, lipLeft, lipRight, lowLeft, lowRight, 0);
  }

  /** Match the water to the look of the other tiles. */
  soften(): void { this.liquids.forEach(soften); }

  private finish(key: string, batch: Batch): void {
    const [material, part, hash] = key.split('|');
    const variants = part === 'top' || part === 'cap' ? terrainVariants(material, 'top') : [...terrainVariants(material, 'side'), ...terrainVariants(material, 'top')].slice(0, terrainVariants(material, 'side').length || undefined);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(batch.uvs, 2));
    const options: THREE.MeshToonMaterialParameters = {};
    if (variants.length > 0) {
      let map = pixelTexture(variants[Number(hash) % variants.length]);
      if (part === 'top' && material === WATER) { map = map.clone(); this.liquids.push(map); }
      options.map = map;
    } else options.color = FALLBACK[material] ?? '#888888';
    // The tops of walls are dark, so floors stand out between them.
    if (part === 'cap') options.color = material === 'basalt' ? '#c9bfd2' : '#7d7482';
    const mesh = new THREE.Mesh(geometry, toon(options));
    mesh.receiveShadow = true;
    mesh.castShadow = part === 'top' || part === 'cap';
    this.surface.push(mesh);
    this.group.add(mesh);
  }

  /** A plank door between two posts, hung across the gap in the wall. */
  private addDoor(cell: MapCell): void {
    const at = this.position(sq(cell.x, cell.y)), solid = (dx: number, dy: number) => this.map.cells.some(c => c.x === cell.x + dx && c.y === cell.y + dy && c.obstacle);
    const frame = new THREE.Group(), high = 0.95, wood = toon({ color: '#5a3b24' }), across = solid(1, 0) || solid(-1, 0);
    const block = (material: THREE.Material, w: number, h: number, d: number, x: number, y: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      mesh.position.set(x, y, 0);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    const leaf = new THREE.Group();
    leaf.position.x = -0.4;
    leaf.add(block(toon({ map: plankTexture() }), 0.8, high - 0.12, 0.09, 0.4, (high - 0.12) / 2));
    leaf.rotation.y = cell.door === 'shut' ? 0 : SWING;
    frame.add(block(wood, 0.1, high, 0.2, -0.45, high / 2), block(wood, 0.1, high, 0.2, 0.45, high / 2), block(wood, 1, 0.1, 0.22, 0, high), leaf);
    frame.position.copy(at);
    if (!across) frame.rotation.y = Math.PI / 2;
    this.group.add(frame);
    this.doors.set(sq(cell.x, cell.y), { leaf, goal: leaf.rotation.y });
  }

  /** Show the walls and trees that spells and impulses have raised, and take away the ones that are gone. */
  setConjured(things: ReadonlyMap<Square, string>): void {
    for (const [at, { name, model }] of this.conjured) if (things.get(at) !== name) { model.removeFromParent(); model.traverse(node => { if (node instanceof THREE.Mesh) node.geometry.dispose(); }); this.conjured.delete(at); }
    for (const [at, name] of things) {
      if (this.conjured.has(at)) continue;
      const model = name === TREE ? sapling() : name.endsWith(' banner') ? standard(name.startsWith('Fallen')) : slab(name, at);
      model.position.copy(this.position(at));
      this.group.add(model);
      this.conjured.set(at, { name, model });
    }
  }

  /** Tall grass: blades that reach a hero's waist and sway in the wind. */
  private addGrass(cells: MapCell[], tint: string): void {
    if (cells.length === 0) return;
    const positions: number[] = [], colors: number[] = [], normals: number[] = [], bend: number[] = [], base = new THREE.Color(tint), color = new THREE.Color();
    let state = 7;
    const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
    for (const cell of cells) {
      const { x, y, z } = this.position(sq(cell.x, cell.y));
      for (let i = 0; i < 46; i++) {
        const px = x + random() * 0.96 - 0.48, pz = z + random() * 0.96 - 0.48, high = 0.36 + random() * 0.3, turn = random() * Math.PI, wide = 0.035 + random() * 0.02, lean = (random() - 0.5) * 0.22;
        const dx = Math.cos(turn) * wide, dz = Math.sin(turn) * wide, shade = 0.82 + random() * 0.36;
        positions.push(px - dx, y, pz - dz, px + dx, y, pz + dz, px + lean, y + high, pz + lean * 0.6);
        for (const light of [0.55, 0.55, 1.12]) { color.copy(base).multiplyScalar(light * shade); colors.push(color.r, color.g, color.b); normals.push(0, 1, 0); }
        bend.push(0, 0, 1);
      }
    }
    const geometry = new THREE.BufferGeometry(), material = toon({ vertexColors: true, side: THREE.DoubleSide });
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('bend', new THREE.Float32BufferAttribute(bend, 1));
    material.onBeforeCompile = shader => {
      shader.uniforms.wind = this.wind;
      shader.vertexShader = `attribute float bend; uniform float wind;\n${shader.vertexShader}`.replace('#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed.x += bend * sin(wind * 1.7 + position.x * 1.1 + position.z * 0.7) * 0.07;');
    };
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private async addObstacle(cell: MapCell): Promise<void> {
    const { kind, height = 2 } = cell.obstacle!;
    const at = this.position(sq(cell.x, cell.y));
    const spec = propSpec(kind) ?? propSpec('boulder');
    if (!spec) {
      const block = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, height * STEP * 1.4, 8), toon({ color: '#9b958a' }));
      block.position.copy(at).setY(at.y + height * STEP * 0.7);
      block.castShadow = block.receiveShadow = true;
      this.group.add(block);
      return;
    }
    const model = (await loadGltf(spec.file)).scene.clone();
    const tree = kind.startsWith('tree');
    placeProp(model, at, tree ? 1.75 + ((cell.x * 5 + cell.y) % 3) * 0.2 : kind === 'boulder' ? 0.95 : height * STEP * 1.35, tree ? 1.3 : kind === 'boulder' ? 0.86 : 0.8);
    model.rotation.y = ((cell.x * 7 + cell.y * 3) % 4) * (Math.PI / 2);
    this.group.add(model);
  }
}

function cornersOf(cell: MapCell): Corners {
  const top = (cell.height - 1) * STEP + wallHeight(cell) - (cell.material === WATER ? 0.09 : 0);
  return [top, top, top, top];
}

const TREE = 'Protector Tree';
const solid = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
/** One square of a conjured wall: rough blocks of ice, wood, metal or stone. */
function slab(name: string, { x, y }: Square): THREE.Group {
  // A mimed wall is a shimmer in the air, with a brighter edge.
  if (name === WALLS) {
    const pane = (w: number, h: number, high: number, opacity: number) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), new THREE.MeshBasicMaterial({ color: '#ffc8f0', transparent: true, opacity, depthWrite: false })); mesh.position.y = high; return mesh; };
    return new THREE.Group().add(pane(0.94, 1.1, 0.55, 0.22), pane(0.97, 0.05, 1.1, 0.65), pane(0.97, 0.05, 0.03, 0.65));
  }
  const ice = /ice/i.test(name), material = toon({ color: ice ? '#a9dcf2' : /wood|tree|thorn/i.test(name) ? '#7d6a3c' : /scrap/i.test(name) ? '#8f9aa6' : '#8f8578', ...(ice && { transparent: true, opacity: 0.8 }) });
  const wall = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const high = 0.62 + ((x * 7 + y * 5 + i * 3) % 4) * 0.09, block = solid(ice ? new THREE.ConeGeometry(0.36, high * 1.5, 5) : new THREE.BoxGeometry(0.49, high, 0.49), material, i % 2 ? 0.25 : -0.25, ice ? high * 0.75 : high / 2, i < 2 ? 0.25 : -0.25);
    if (ice) block.rotation.y = i + x;
    wall.add(block);
  }
  return wall;
}
/** Protector Tree: a young tree, low enough to see who stands behind it. */
function sapling(): THREE.Group {
  const bark = toon({ color: '#6b4a2e' }), leaves = toon({ color: '#6fae4a' });
  return new THREE.Group().add(solid(new THREE.CylinderGeometry(0.07, 0.11, 0.7, 6), bark, 0, 0.35, 0), solid(new THREE.IcosahedronGeometry(0.34, 0), leaves, 0, 0.92, 0), solid(new THREE.IcosahedronGeometry(0.22, 0), leaves, 0.2, 0.7, 0.12));
}

/** A Commander's banner, standing in a corner of its tile or lying where a foe threw it. */
function standard(fallen: boolean): THREE.Group {
  const pole = solid(new THREE.CylinderGeometry(0.025, 0.035, 2.1, 6), toon({ color: '#6b4a2e' }), 0, 1.05, 0), knob = solid(new THREE.IcosahedronGeometry(0.06, 0), toon({ color: '#d0a040' }), 0, 2.13, 0);
  const cloth = solid(new THREE.BoxGeometry(0.62, 0.5, 0.025), toon({ color: '#2f8f83' }), 0.33, 1.8, 0), stripe = solid(new THREE.BoxGeometry(0.62, 0.1, 0.03), toon({ color: '#f0c564' }), 0.33, 1.8, 0);
  const flag = new THREE.Group().add(pole, knob, cloth, stripe);
  if (fallen) { flag.rotation.z = -Math.PI / 2 + 0.06; flag.position.set(-0.9, 0.06, 0.25); } else flag.position.set(-0.36, 0, -0.36);
  return new THREE.Group().add(flag);
}

/** The look of a plank door, drawn once. */
let planks: THREE.Texture | undefined;
function plankTexture(): THREE.Texture {
  if (planks) return planks;
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d')!;
  canvas.width = canvas.height = 32;
  ['#7a4f2c', '#8a5b34', '#734a2a', '#85572f'].forEach((color, i) => {
    c.fillStyle = color; c.fillRect(i * 8, 0, 8, 32);
    c.fillStyle = '#4a2e1b'; c.fillRect(i * 8 + 7, 0, 1, 32);
  });
  for (const y of [5, 23]) { c.fillStyle = '#3b3a44'; c.fillRect(0, y, 32, 4); c.fillStyle = '#8d8a98'; for (const x of [3, 12, 20, 28]) c.fillRect(x, y + 1, 2, 2); }
  c.fillStyle = '#d9b45a'; c.fillRect(26, 14, 3, 4);
  planks = new THREE.CanvasTexture(canvas);
  planks.magFilter = THREE.NearestFilter;
  planks.colorSpace = THREE.SRGBColorSpace;
  return planks;
}

/** Scale a prop to a height, keep it within a tile, stand it on a point and give it the shared shading. */
export function placeProp(model: THREE.Object3D, at: THREE.Vector3, height: number, width: number): void {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const scale = Math.min(height / size.y, width / Math.max(size.x, size.z));
  model.scale.multiplyScalar(scale);
  const middle = box.getCenter(new THREE.Vector3()).multiplyScalar(scale);
  const pivot = model.children.length > 0 ? model : model;
  pivot.position.set(at.x - middle.x, at.y - box.min.y * scale, at.z - middle.z);
  shade(model);
}

/** Replace a model's materials with the shared four-step shading. */
export function shade(model: THREE.Object3D, tint: string | null = null): void {
  model.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = node.receiveShadow = true;
    const convert = (source: THREE.Material) => {
      const { map = null, color, vertexColors, emissive, emissiveIntensity } = source as THREE.MeshStandardMaterial;
      if (map) { map.magFilter = THREE.NearestFilter; map.minFilter = THREE.NearestFilter; map.generateMipmaps = false; map.needsUpdate = true; }
      const result = toon({ map, vertexColors, side: source.side, transparent: false, alphaTest: source.transparent || source.alphaTest ? 0.5 : 0 });
      if (color) result.color.copy(color);
      if (tint) result.color.lerp(result.color.clone().multiply(new THREE.Color(tint)), 0.85);
      if (emissive) { result.emissive.copy(emissive); result.emissiveIntensity = Math.min(1, emissiveIntensity ?? 0); }
      return result;
    };
    node.material = Array.isArray(node.material) ? node.material.map(convert) : convert(node.material);
  });
}
