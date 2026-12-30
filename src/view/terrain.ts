import * as THREE from 'three';
import { type BattleMap, type MapCell, sq, type Square } from '../rules/grid';
import { loadGltf, pixelTexture, propSpec, terrainVariants, toon } from './assets';

/** World units per step of map height. A tile is one unit wide. */
const STEP = 0.5;
const FLOOR = -1.1;
const FALLBACK: Record<string, string> = {
  grass: '#6f9a4a', moss: '#58784a', 'tall-grass': '#89a552', thorns: '#5b6b3c', dirt: '#8a6545', 'packed-dirt': '#a17e58', sand: '#d3b983',
  stone: '#8d8a86', flagstone: '#a39a88', marble: '#d6cfc2', shrine: '#b7a676', basalt: '#4b4a55', ash: '#77706c', lava: '#e0672b',
  crystal: '#8c7fc4', snow: '#e6ebef', 'frozen-stone': '#a5b4c2', ice: '#a9d3e2', 'shallow-water': '#5a9fb0', miasma: '#7c5c86',
  'updraft-vent': '#9fc0bb', ceramic: '#c9b7a4', brass: '#b58b45', 'charged-plating': '#6aa0a8',
};
/** What shows below the first step of a cliff. */
const UNDERLAY: Record<string, string> = {
  grass: 'dirt', moss: 'stone', 'tall-grass': 'dirt', thorns: 'dirt', 'packed-dirt': 'dirt', snow: 'frozen-stone',
  sand: 'packed-dirt', 'shallow-water': 'stone', lava: 'basalt', shrine: 'stone', miasma: 'stone', 'updraft-vent': 'stone', ice: 'frozen-stone',
};
const LIQUIDS = new Set(['shallow-water', 'lava', 'miasma']);
const GLOW: Record<string, number> = { lava: 0.75, crystal: 0.18, miasma: 0.2, 'charged-plating': 0.2 };

/** Heights at a tile's corners: north-west, north-east, south-east, south-west. */
type Corners = [number, number, number, number];

interface Batch { positions: number[]; uvs: number[]; normals: number[] }

/** Builds the diorama for one map and answers questions about its surface. */
export class Terrain {
  readonly group = new THREE.Group();
  readonly surface: THREE.Mesh[] = [];
  private readonly corners = new Map<Square, Corners>();
  private readonly batches = new Map<string, Batch>();
  private readonly liquids: THREE.Texture[] = [];

  constructor(readonly map: BattleMap) {
    for (const cell of map.cells) this.corners.set(sq(cell.x, cell.y), cornersOf(cell));
    for (const cell of map.cells) this.addCell(cell);
    for (const [key, batch] of this.batches) this.finish(key, batch);
    for (const cell of map.cells) if (cell.obstacle) void this.addObstacle(cell);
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

  /** Move water, lava and mist in slow steps. */
  update(time: number): void {
    const step = Math.floor(time * 6) / 64;
    for (const texture of this.liquids) texture.offset.set(step * 0.5, step);
  }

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
    this.quad(`${material}|top|${Math.abs(hash >> 3)}`, [[x, sw, y + 1], [x + 1, se, y + 1], [x + 1, ne, y], [x, nw, y]],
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

  private finish(key: string, batch: Batch): void {
    const [material, part, hash] = key.split('|');
    const variants = part === 'top' ? terrainVariants(material, 'top') : [...terrainVariants(material, 'side'), ...terrainVariants(material, 'top')].slice(0, terrainVariants(material, 'side').length || undefined);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(batch.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(batch.uvs, 2));
    const options: THREE.MeshToonMaterialParameters = {};
    if (variants.length > 0) {
      let map = pixelTexture(variants[Number(hash) % variants.length]);
      if (part === 'top' && LIQUIDS.has(material)) { map = map.clone(); this.liquids.push(map); }
      options.map = map;
      if (GLOW[material] && part === 'top') Object.assign(options, { emissive: '#ffffff', emissiveMap: map, emissiveIntensity: GLOW[material] });
    } else options.color = FALLBACK[material] ?? '#888888';
    const mesh = new THREE.Mesh(geometry, toon(options));
    mesh.receiveShadow = true;
    mesh.castShadow = part === 'top';
    this.surface.push(mesh);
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
    placeProp(model, at, kind === 'boulder' ? 0.95 : height * STEP * 1.35, kind === 'boulder' ? 0.86 : 0.8);
    model.rotation.y = ((cell.x * 7 + cell.y * 3) % 4) * (Math.PI / 2);
    this.group.add(model);
  }
}

function cornersOf(cell: MapCell): Corners {
  const high = (cell.height - 1) * STEP;
  if (!cell.slope) {
    const top = cell.material === 'shallow-water' || cell.material === 'lava' ? high - 0.09 : high;
    return [top, top, top, top];
  }
  const low = high - cell.slope.rise * STEP;
  switch (cell.slope.direction) {
    case 'North': return [high, high, low, low];
    case 'South': return [low, low, high, high];
    case 'East': return [low, high, high, low];
    default: return [high, low, low, high];
  }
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
