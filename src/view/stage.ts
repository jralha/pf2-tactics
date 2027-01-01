import * as THREE from 'three';
import { type BattleMap, sq, type Square } from '../rules/grid';
import { AIR, Air } from './air';
import { loadGltf, propIds, propSpec, setShading, setSmooth } from './assets';
import { type PictureOptions, PixelRenderer } from './pixels';
import { placeProp, Terrain } from './terrain';

/** Backdrop gradient, light and scenery for each battlefield. */
interface Mood { top: string; bottom: string; sun: string; ambient: string; ground: string; scenery: string[]; air: string; /** Colour of tall grass. */ grass?: string }
const MOODS: Record<string, Mood> = {
  'thassilonian-ruins': { top: '#33485f', bottom: '#b9b08a', sun: '#ffe6b8', ambient: '#a9bdd0', ground: '#5f6a4a', scenery: ['tree', 'bush', 'ruin'], air: 'leaves', grass: '#8aa34c' },
  'verduran-forest': { top: '#4a6f8c', bottom: '#d8cf9c', sun: '#fff0c8', ambient: '#b7cbdc', ground: '#6e7a48', scenery: ['tree', 'bush', 'grass'], air: 'pollen', grass: '#7fae45' },
  'nar-voth': { top: '#14142a', bottom: '#4b3f6d', sun: '#d8ccff', ambient: '#7f7fb8', ground: '#393150', scenery: ['crystal', 'boulder'], air: 'motes' },
  'gallowspire-crypt': { top: '#12181f', bottom: '#43504f', sun: '#ffdca8', ambient: '#7c919c', ground: '#2f3a38', scenery: ['ruin', 'pillar'], air: 'dust' },
  'smugglers-shiver': { top: '#4b84a0', bottom: '#e9d9ac', sun: '#fff2d0', ambient: '#bcd6de', ground: '#8f8560', scenery: ['boulder', 'bush'], air: 'spray', grass: '#c0b45e' },
  'cinderlands': { top: '#2a1721', bottom: '#a4532f', sun: '#ffc58c', ambient: '#a07c84', ground: '#4d2a26', scenery: ['boulder'], air: 'embers', grass: '#b5783a' },
  'crown-of-the-world': { top: '#4d6684', bottom: '#d5dee2', sun: '#fff4e2', ambient: '#b9cbe0', ground: '#8293a4', scenery: ['tree', 'boulder'], air: 'snow', grass: '#b9ab7c' },
  'alkenstar-foundry': { top: '#231c25', bottom: '#8f6a45', sun: '#ffdca0', ambient: '#a3988f', ground: '#54412f', scenery: ['pillar'], air: 'sparks' },
};

export type HighlightKind = 'move' | 'attack' | 'help' | 'area' | 'hover' | 'pick' | 'zone';
type Palette = Record<HighlightKind | 'ally' | 'foe' | 'active', string>;
/** Tile and team colours. The second set stays distinct with any common colour blindness. */
const PALETTES: Record<'standard' | 'safe', Palette> = {
  standard: { move: '#5aa0e6', attack: '#e2604c', help: '#67c587', area: '#f0a63c', zone: '#a884e6', hover: '#fff6dc', pick: '#f6dc6e', ally: '#63b7e8', foe: '#e0594a', active: '#ffd968' },
  safe: { move: '#56b4e9', attack: '#d55e00', help: '#f0e442', area: '#cc79a7', zone: '#0072b2', hover: '#ffffff', pick: '#f0e442', ally: '#56b4e9', foe: '#e69f00', active: '#ffffff' },
};

export interface SceneOptions extends PictureOptions {
  shading: number;
  shadows: 'off' | 'hard' | 'soft';
  shadowSize: number;
  /** Strength of the coloured tiles. */
  tiles: number;
  palette: keyof typeof PALETTES;
  scenery: boolean;
  air: boolean;
  /** Moving sky and water. */
  motion: boolean;
  shake: number;
  /** Camera pitch in degrees. */
  pitch: number;
}

const HIGH_PITCH = THREE.MathUtils.degToRad(68);
const DISTANCE = 40;
/** The narrowest tile that is easy to tap, in page pixels. */
const FINGER = 42;
/** Width of a tile line on each side of an edge, in tiles. */
const LINE = 0.04;

/** The 3D scene: battlefield, camera, picking and tile highlights. */
export class Stage {
  readonly pixels: PixelRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 90);
  readonly units = new THREE.Group();
  terrain!: Terrain;
  colors = PALETTES.standard;

  private readonly sun = new THREE.DirectionalLight('#ffffff', 2.5);
  private readonly sky = new THREE.HemisphereLight('#ffffff', '#666666', 1.5);
  private readonly highlights = new Map<HighlightKind, THREE.Mesh>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly backdrop: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private scenery = new THREE.Group();
  private grid?: THREE.Mesh;
  /** The middle of the board, and its size next to a board of ten by ten tiles. */
  private readonly middle = new THREE.Vector3(5, 0.2, 5);
  private span = 1;
  private quarter = 0;
  private yaw = Math.PI / 4;
  private lowPitch = THREE.MathUtils.degToRad(33);
  private pitch = this.lowPitch;
  private high = false;
  private zoom = 1;
  private shownZoom = 1;
  private aspect = 1;
  private readonly focus = new THREE.Vector3(5, 0.2, 5);
  private readonly shownFocus = new THREE.Vector3(5, 0.2, 5);
  private shake = 0;
  private air?: Air;
  private options?: SceneOptions;
  /** The edges of the page that menus cover, in page pixels. */
  private inset = { top: 0, left: 0, bottom: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.pixels = new PixelRenderer(canvas);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.002;
    this.sun.shadow.normalBias = 0.03;
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() }, time: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }',
      // Broad overlapping washes instead of a smooth gradient.
      fragmentShader: `varying vec2 vUv; uniform vec3 top; uniform vec3 bottom; uniform float time;
        float wave(vec2 p) { return sin(p.x * 3.1 + sin(p.y * 4.7 + time * 0.03)) * 0.5 + sin(p.x * 7.3 - p.y * 3.9 + 1.7) * 0.3 + sin(p.x * 13.1 + p.y * 9.0) * 0.12; }
        void main() {
          float t = vUv.y + wave(vUv * vec2(1.6, 1.0) + time * 0.004) * 0.07;
          gl_FragColor = vec4(mix(bottom, top, floor(clamp(t, 0.0, 1.0) * 11.0) / 10.0), 1.0);
        }`,
    }));
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -10;
    this.scene.add(this.backdrop, this.sun, this.sun.target, this.sky, this.units, this.scenery);
    for (const kind of ['zone', 'move', 'attack', 'help', 'area', 'hover', 'pick'] as HighlightKind[]) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
        color: this.colors[kind], map: highlightTexture(kind === 'hover' || kind === 'pick'), transparent: true,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide,
      }));
      mesh.renderOrder = kind === 'hover' || kind === 'pick' ? 3 : 2;
      mesh.frustumCulled = false;
      this.highlights.set(kind, mesh);
      this.scene.add(mesh);
    }
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  /** Swap to another battlefield. */
  load(map: BattleMap): void {
    if (this.terrain) { this.scene.remove(this.terrain.group); this.terrain.dispose(); }
    const mood = MOODS[map.name] ?? MOODS['thassilonian-ruins'];
    this.terrain = new Terrain(map, mood.grass);
    this.scene.add(this.terrain.group);
    this.middle.set(map.width / 2, 0.2, map.depth / 2);
    this.span = (map.width + map.depth) / 20;
    this.sun.target.position.copy(this.middle).setY(0);
    const reach = 11 * this.span;
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 50 * this.span });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.resetView();
    this.shownFocus.copy(this.focus);
    this.backdrop.material.uniforms.top.value.set(mood.top);
    this.backdrop.material.uniforms.bottom.value.set(mood.bottom);
    this.sun.color.set(mood.sun);
    this.sky.color.set(mood.ambient);
    this.sky.groundColor.set(mood.ground);
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); }
    // Every tile has a dark frame, drawn as thin strips because browsers cannot draw thick lines.
    // A thin pale line inside it keeps the tiles apart on black rock too.
    const points: THREE.Vector3[] = [], colors: number[] = [];
    const frame = (at: Square, from: number, to: number, color: number[]) => {
      const outer = this.terrain.outline(at, 0.014, from), inner = this.terrain.outline(at, 0.014, to);
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; points.push(outer[i], inner[j], outer[j], outer[i], inner[i], inner[j]); for (let n = 0; n < 6; n++) colors.push(...color); }
    };
    for (const cell of map.cells) {
      const at = sq(cell.x, cell.y);
      frame(at, 0, LINE, [0.004, 0.003, 0.005, 0.92]);
      if (!cell.obstacle) frame(at, LINE, LINE + 0.018, [1, 0.93, 0.8, 0.26]);
    }
    const lines = new THREE.BufferGeometry().setFromPoints(points);
    lines.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    this.grid = new THREE.Mesh(lines,
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 }));
    this.grid.renderOrder = 1;
    this.scene.add(this.grid);
    this.air?.dispose();
    this.air = new Air(AIR[mood.air], map.width, map.depth);
    this.scene.add(this.air.points);
    if (this.options) this.apply(this.options);
    this.clearHighlights();
    this.highlight('zone', []);
    void this.dress(mood, map);
  }

  /** Scatter scenery just outside the board, away from the near edges so it never hides a unit. */
  private async dress(mood: Mood, { width: w, depth: d }: BattleMap): Promise<void> {
    const group = new THREE.Group();
    this.scene.remove(this.scenery);
    this.scenery = group;
    this.scene.add(group);
    group.visible = this.options?.scenery ?? true;
    const pool = propIds().filter(id => mood.scenery.some(kind => id.startsWith(kind)));
    if (pool.length === 0) return;
    const islands = [[-1.35, d * 0.15], [-1.5, d * 0.64], [w * 0.23, -1.4], [w * 0.76, -1.5], [w + 1.4, d * 0.26], [w + 1.3, d * 0.8], [w * 0.31, d + 1.4], [w * 0.82, d + 1.3]];
    await Promise.all(islands.map(async ([x, z], i) => {
      const id = pool[(i * 5 + 1) % pool.length];
      const model = (await loadGltf(propSpec(id)!.file)).scene.clone();
      if (this.scenery !== group) return;
      const y = -0.75 - (i % 3) * 0.22;
      const rock = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.35, 0.7, 7), new THREE.MeshToonMaterial({ color: mood.ground }));
      rock.position.set(x, y - 0.35, z);
      rock.rotation.y = i;
      rock.receiveShadow = true;
      placeProp(model, new THREE.Vector3(x, y, z), propSpec(id)!.height, 1.5);
      group.add(rock, model);
    }));
  }

  rotate(quarters: number): void { this.quarter += quarters; }
  toggleHigh(): void { this.high = !this.high; }
  zoomBy(factor: number): void { this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 0.55, Math.max(2.4, 110 / this.tileWidth)); }

  /** Zoom around a place on the page, which stays where it is. */
  zoomAt(factor: number, x: number, y: number): void {
    const before = this.zoom, middle = this.center;
    this.zoomBy(factor);
    const growth = this.zoom / before - 1;
    this.pan((middle.x - x) * growth, (middle.y - y) * growth);
  }

  resetView(): void {
    this.quarter = 0;
    this.high = false;
    this.focus.copy(this.middle);
    // On a small screen the whole board would have tiles too small for a finger.
    this.zoom = Math.max(1, FINGER / this.tileWidth);
  }

  /** Whether the view starts too close to show the whole board. */
  get close(): boolean { return FINGER > this.tileWidth; }

  /** Move the camera to a tile, unless it is already well in view. */
  reveal(at: Square, always = false): void {
    const point = this.terrain.position(at), { clientWidth, clientHeight } = this.pixels.canvas, { top, left, bottom } = this.inset, { x, y } = this.center;
    const away = point.clone().sub(this.focus), { right, forward } = this.axes, pitch = this.high ? HIGH_PITCH : this.lowPitch;
    const across = x + away.dot(right) / this.unit, down = y - (away.dot(forward) * Math.sin(pitch)) / this.unit, edge = 48;
    if (!always && across > left + edge && across < clientWidth - edge && down > top + edge * 1.5 && down < clientHeight - bottom - edge) return;
    this.focus.set(point.x, this.middle.y, point.z);
  }

  /** Half the height of the picture in board tiles, at a zoom of 1. The board fits between the menus. */
  private get half(): number {
    const { clientWidth, clientHeight } = this.pixels.canvas, { top, left, bottom } = this.inset;
    const high = 1 - (top + bottom) / Math.max(1, clientHeight), wide = 1 - left / Math.max(1, clientWidth);
    // Ten tiles are about 14.6 units across the diagonal.
    return Math.max(5.3, 4.6 / Math.max(0.2, high), (left > 0 ? 8.1 : 7.6) / (this.aspect * Math.max(0.2, wide))) * this.span;
  }
  /** Board tiles per page pixel. */
  private get unit(): number { return (2 * this.half) / this.zoom / Math.max(1, this.pixels.canvas.clientHeight); }
  /** How wide a tile looks at a zoom of 1, in page pixels. */
  private get tileWidth(): number { return (Math.SQRT2 * this.pixels.canvas.clientHeight) / (2 * this.half); }
  /** Where the camera's focus appears on the page. */
  private get center(): { x: number; y: number } { return { x: ((1 + this.aside) / 2) * this.pixels.canvas.clientWidth, y: ((1 - this.covered) / 2) * this.pixels.canvas.clientHeight }; }
  /** How far the board moves up to clear the menus, as a share of half the height, and to the right. */
  private get covered(): number { return (this.inset.bottom - this.inset.top) / Math.max(1, this.pixels.canvas.clientHeight); }
  private get aside(): number { return (this.inset.left / Math.max(1, this.pixels.canvas.clientWidth)) * 0.8; }
  /** The directions on the board that go right and up on the page. */
  private get axes(): { right: THREE.Vector3; forward: THREE.Vector3 } {
    const yaw = Math.PI / 4 + this.quarter * (Math.PI / 2);
    return { right: new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), forward: new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)) };
  }
  impact(strength: number): void { this.shake = Math.max(this.shake, strength * (this.options?.shake ?? 1)); }

  /** Slide the camera by a drag in screen pixels. */
  pan(dx: number, dy: number): void {
    const { unit, axes: { right, forward } } = this;
    this.focus.addScaledVector(right, -dx * unit).addScaledVector(forward, (dy * unit) / Math.sin(this.pitch));
    this.focus.x = THREE.MathUtils.clamp(this.focus.x, 0, this.middle.x * 2);
    this.focus.z = THREE.MathUtils.clamp(this.focus.z, 0, this.middle.z * 2);
  }

  private resize(): void { this.aspect = this.pixels.resize(); }

  /** Leave room for the menus along the edges, in page pixels. */
  setInset(top: number, left: number, bottom: number): void { this.inset = { top, left, bottom }; }

  /** Put the player's graphics options into effect. */
  apply(options: SceneOptions): void {
    const { shadowMap } = this.pixels.renderer, type = options.shadows === 'soft' ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    this.options = { ...options };
    this.pixels.setPicture(options);
    this.resize();
    if (setSmooth(this.pixels.smooth)) this.terrain?.soften();
    setShading(options.shading);
    this.sun.castShadow = options.shadows !== 'off';
    this.sun.shadow.radius = 2.5;
    if (shadowMap.type !== type || this.sun.shadow.mapSize.x !== options.shadowSize) {
      shadowMap.type = type;
      this.sun.shadow.mapSize.set(options.shadowSize, options.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.scene.traverse(node => { if (node instanceof THREE.Mesh) for (const material of [node.material].flat()) material.needsUpdate = true; });
    }
    this.colors = PALETTES[options.palette];
    for (const [kind, mesh] of this.highlights) (mesh.material as THREE.MeshBasicMaterial).color.set(this.colors[kind]);
    this.scenery.visible = options.scenery;
    if (this.air) this.air.points.visible = options.air;
    this.lowPitch = THREE.MathUtils.degToRad(options.pitch);
  }

  update(delta: number, time: number): void {
    const ease = 1 - Math.exp(-delta * 9);
    this.yaw += (Math.PI / 4 + this.quarter * (Math.PI / 2) - this.yaw) * ease;
    this.pitch += ((this.high ? HIGH_PITCH : this.lowPitch) - this.pitch) * ease;
    this.shownZoom += (this.zoom - this.shownZoom) * ease;
    this.shownFocus.lerp(this.focus, ease);
    this.shake = Math.max(0, this.shake - delta * 1.4);
    const half = this.half / this.shownZoom;
    Object.assign(this.camera, { left: -half * this.aspect * (1 + this.aside), right: half * this.aspect * (1 - this.aside), top: half * (1 - this.covered), bottom: -half * (1 + this.covered) });
    const flat = Math.cos(this.pitch) * DISTANCE;
    this.camera.position.set(Math.sin(this.yaw) * flat, Math.sin(this.pitch) * DISTANCE, Math.cos(this.yaw) * flat).add(this.shownFocus);
    this.camera.lookAt(this.shownFocus);
    if (this.shake > 0) this.camera.position.y += Math.sin(time * 70) * this.shake * 0.16;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    // The light follows the camera, so faces keep the same shading from every side.
    this.sun.position.set(this.middle.x + Math.sin(this.yaw - 1.15) * 14 * this.span, 17 * this.span, this.middle.z + Math.cos(this.yaw - 1.15) * 14 * this.span);
    this.terrain?.swing(delta);
    if (this.options?.motion !== false) { this.backdrop.material.uniforms.time.value = time; this.terrain?.update(time); }
    if (this.air?.points.visible) this.air.update(time, Math.max(1, 3 / this.pixels.scale), this.pixels.smooth);
    const pulse = 0.72 + Math.sin(time * 4) * 0.13;
    for (const [kind, mesh] of this.highlights) (mesh.material as THREE.MeshBasicMaterial).opacity = kind === 'hover' || kind === 'pick' ? 1 : Math.min(1, pulse * (this.options?.tiles ?? 1));
    this.pixels.render(this.scene, this.camera);
  }

  /** Mark tiles. Each kind of highlight is replaced as a whole. */
  highlight(kind: HighlightKind, cells: Iterable<Square>): void {
    const positions: number[] = [], uvs: number[] = [];
    for (const cell of cells) {
      if (cell.x < 0 || cell.y < 0 || cell.x >= this.terrain.map.width || cell.y >= this.terrain.map.depth) continue;
      const c = this.terrain.outline(cell, kind === 'hover' || kind === 'pick' ? 0.04 : 0.025, 0.03);
      const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
      for (const i of [0, 3, 2, 0, 2, 1]) { positions.push(c[i].x, c[i].y, c[i].z); uvs.push(...uv[i]); }
    }
    const mesh = this.highlights.get(kind)!;
    mesh.geometry.dispose();
    mesh.geometry = new THREE.BufferGeometry();
    mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mesh.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    mesh.visible = positions.length > 0;
  }

  /** Clear the aiming marks. Lasting spells keep theirs. */
  clearHighlights(): void { for (const kind of this.highlights.keys()) if (kind !== 'zone') this.highlight(kind, []); }

  /** The tile under the pointer. Pointing at a unit's body counts as its tile, unless `through` lets the pointer pass. */
  pick(clientX: number, clientY: number, through: (cell: Square) => boolean = () => false): Square | null {
    const box = this.pixels.canvas.getBoundingClientRect();
    const point = new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2);
    this.raycaster.setFromCamera(point, this.camera);
    const bodies: THREE.Object3D[] = [];
    this.units.traverse(node => { if (node.userData.pick && !through(node.userData.pick() as Square)) bodies.push(node); });
    const hit = this.raycaster.intersectObjects([...this.terrain.surface, ...bodies], false)[0];
    if (!hit) return null;
    if (hit.object.userData.pick) return hit.object.userData.pick() as Square;
    const p = hit.point.addScaledVector(hit.face!.normal, -0.01);
    const x = Math.floor(p.x), y = Math.floor(p.z);
    return x >= 0 && y >= 0 && x < this.terrain.map.width && y < this.terrain.map.depth ? sq(x, y) : null;
  }

  /** Where a world point appears on the page. */
  project(point: THREE.Vector3): { x: number; y: number } {
    const p = point.clone().project(this.camera);
    const { clientWidth: w, clientHeight: h } = this.pixels.canvas;
    return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h };
  }
}

/** A tile marker drawn in pixels: a filled square with corner ticks, or a bright frame. */
function highlightTexture(frame: boolean): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const c = canvas.getContext('2d')!;
  if (!frame) {
    c.fillStyle = 'rgba(255,255,255,0.42)';
    c.fillRect(0, 0, 32, 32);
    c.fillStyle = 'rgba(255,255,255,0.75)';
    for (const [x, y, w, h] of [[0, 0, 32, 2], [0, 30, 32, 2], [0, 0, 2, 32], [30, 0, 2, 32]]) c.fillRect(x, y, w, h);
  } else {
    c.fillStyle = '#ffffff';
    for (const [x, y] of [[0, 0], [20, 0], [0, 28], [20, 28]]) c.fillRect(x, y, 12, 4);
    for (const [x, y] of [[0, 0], [28, 0], [0, 20], [28, 20]]) c.fillRect(x, y, 4, 12);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
