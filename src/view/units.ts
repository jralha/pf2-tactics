import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { Combatant } from '../rules/combatant';
import type { Square } from '../rules/grid';
import { type ClipName, loadGltf, modelSpec, type ModelSpec, toon, strip } from './assets';
import type { Stage } from './stage';
import { placeProp, shade } from './terrain';
import { aim, dress, heroHeight, type HeroModel, isHero, type Outfit } from './heroes';

const WALK_SPEED = 4.2;
/** Colour and size of the first, second and later enemies of a kind. */
const KIN: [color: string, size: number][] = [['#ffffff', 1], ['#ffd9b0', 0.95], ['#c4d4f2', 1.05], ['#d6f0b8', 0.97], ['#f2c0cc', 1.03]];

/** Bestiary names such as "Wolf 2" share their species' model. */
export const speciesOf = (unit: Combatant) => unit.monster?.speciesName ?? unit.name;
/** What a unit looks like now: a Druid in battle form wears the shape's model. */
const looksLike = (unit: Combatant) => (unit.form && modelSpec(`${unit.form.name} form`) ? `${unit.form.name} form` : speciesOf(unit));

/** A creature or hero on the board: model, animation, team ring and nameplate. */
export class UnitView {
  readonly root = new THREE.Group();
  readonly plate = document.createElement('div');
  /** Where the unit is drawn, which lags behind the rules while a turn plays out. */
  shownAt: Square;
  shownHp: number;
  private readonly body = new THREE.Group();
  private readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly fill: HTMLElement;
  private look: string;
  private spec?: ModelSpec;
  private mixer?: THREE.AnimationMixer;
  private readonly actions = new Map<ClipName, THREE.AnimationAction>();
  private current?: THREE.AnimationAction;
  private facing = 0;
  private path: THREE.Vector3[] = [];
  private arrived?: () => void;
  private flash = 0;
  private bow?: THREE.Object3D;
  private lunge = 0;
  private lungeDirection = new THREE.Vector3();
  private down = false;
  private active = false;
  private tilt = 0;
  private stride = 0;
  private readonly materials: THREE.MeshToonMaterial[] = [];
  height = 1.4;

  /** `outfit` is what a hero wears and holds. */
  constructor(public unit: Combatant, private readonly stage: Stage, private readonly outfit?: Outfit) {
    this.shownAt = unit.at;
    this.shownHp = unit.hp;
    this.look = looksLike(unit);
    this.spec = modelSpec(this.look);
    this.height = this.tall();
    const radius = this.height > 1.9 ? 0.47 : 0.4;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.09, radius, 20), new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3,
    }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.045;
    this.recolor();
    this.ring.renderOrder = 4;
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, this.height, 6), new THREE.MeshBasicMaterial());
    pick.position.y = this.height / 2;
    pick.visible = false;
    pick.userData.pick = () => this.shownAt;
    this.root.add(this.body, this.ring, pick);
    stage.terrain.position(unit.at, this.root.position);
    this.turnTo(new THREE.Vector3(stage.terrain.map.width / 2, 0, stage.terrain.map.depth / 2), true);

    this.plate.className = `plate ${unit.hostile ? 'foe' : 'ally'}`;
    this.plate.innerHTML = '<span class="plate-name"></span><span class="plate-bar"><i></i></span>';
    this.plate.querySelector('.plate-name')!.textContent = unit.name;
    this.fill = this.plate.querySelector('i')!;
    this.setHp(unit.hp);
  }

  /** Load the model. Until then, or if there is none, a plain figure stands in. */
  async load(): Promise<void> {
    const { look } = this, loaded = await assemble(this.outfit && !this.unit.form ? this.outfit : look);
    // The unit may have changed shape while this was loading.
    if (look !== this.look) return;
    if (!loaded) { this.addStandIn(); return; }
    this.bow = loaded.bow;
    this.animate(loaded.model, loaded.animations, loaded.clips);
    this.body.add(loaded.model);
    this.collectMaterials();
    if (this.unit.hostile) this.vary();
  }

  /** Tell enemies of a kind apart by a slightly different colour and size. */
  private vary(): void {
    const number = Number(this.unit.name.match(/ (\d+)$/)?.[1] ?? 1) - 1, [color, size] = KIN[number % KIN.length];
    for (const material of this.materials) material.color?.multiply(new THREE.Color(color));
    this.body.children[0].scale.multiplyScalar(size);
  }

  private tall(): number { return this.spec?.height ?? (isHero(this.look) ? heroHeight(this.look) : 1.4); }

  private animate(model: THREE.Object3D, animations: THREE.AnimationClip[], clips: ModelSpec['clips']): void {
    this.mixer = new THREE.AnimationMixer(model);
    for (const [name, clipName] of Object.entries(clips) as [ClipName, string][]) {
      const clip = THREE.AnimationClip.findByName(animations, clipName);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (name !== 'idle' && name !== 'walk') { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = name === 'death'; }
      this.actions.set(name, action);
    }
    this.play('idle', 0);
    this.mixer.update(Math.random() * 1.5);
  }

  /** Swap models when a Druid changes shape. */
  async reshape(): Promise<void> {
    const look = looksLike(this.unit);
    if (look === this.look) return;
    this.look = look;
    this.spec = modelSpec(look);
    this.height = this.tall();
    this.mixer?.stopAllAction();
    this.mixer = this.current = this.bow = undefined;
    this.actions.clear();
    this.materials.length = 0;
    this.body.clear();
    await this.load();
    if (this.down) this.play('death', 0);
  }

  private addStandIn(): void {
    const color = this.unit.hostile ? '#a8574a' : '#5d83a8';
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, this.height - 0.75, 3, 8), toon({ color }));
    torso.position.y = this.height / 2 - 0.1;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 5), toon({ color: '#e8d8b8' }));
    nose.position.set(0, this.height * 0.7, 0.26);
    nose.rotation.x = Math.PI / 2;
    torso.castShadow = nose.castShadow = true;
    this.body.add(torso, nose);
    this.collectMaterials();
  }

  private collectMaterials(): void {
    this.body.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      node.frustumCulled = false;
// Only shaded materials can flash. The glow of a rune cannot.
      for (const material of [node.material].flat()) if (material instanceof THREE.MeshToonMaterial) this.materials.push(material);
    });
  }

  play(name: ClipName, fade = 0.12): number {
    const action = this.actions.get(name) ?? (name === 'cast' ? this.actions.get('attack') : undefined);
    if (!action) return 0.45;
    if (this.current === action && (name === 'idle' || name === 'walk')) return 0;
    action.reset().fadeIn(fade).play();
    if (this.bow) aim(this.bow, name === 'attack');
    action.timeScale = name === 'attack' || name === 'cast' ? Math.max(1, action.getClip().duration / 1.1) : 1;
    if (this.current && this.current !== action) this.current.fadeOut(fade);
    this.current = action;
    return action.getClip().duration / action.timeScale;
  }

  /** Whether the party can see how hurt this creature is. */
  setKnown(known: boolean): void { this.plate.classList.toggle('secret', !known); }

  setHp(hp: number): void {
    this.shownHp = hp;
    this.fill.style.width = `${Math.max(0, (hp / this.unit.maxHp) * 100)}%`;
    this.plate.classList.toggle('whole', hp >= this.unit.maxHp);
    this.plate.classList.toggle('hurt', hp <= this.unit.maxHp / 2 && hp > this.unit.maxHp / 4);
    this.plate.classList.toggle('critical', hp <= this.unit.maxHp / 4);
  }

  /** Match the drawn state to the rules, without animation. */
  sync(): void {
    this.setHp(this.unit.hp);
    void this.reshape();
    if (this.unit.hp <= 0 !== this.down) this.setDown(this.unit.hp <= 0);
  }

  setDown(down: boolean): void {
    if (this.down === down) return;
    this.down = down;
    if (down) this.play('death', 0.08); else this.play('idle', 0.3);
    this.plate.hidden = down && this.unit.hostile;
  }

  setActive(active: boolean): void {
    this.active = active;
    this.recolor();
    this.ring.scale.setScalar(active ? 1.14 : 1);
    this.plate.classList.toggle('active', active);
  }

  /** Take the ring colour from the current palette. */
  recolor(): void {
    const { colors } = this.stage;
    this.ring.material.color.set(this.active ? colors.active : this.unit.hostile ? colors.foe : colors.ally);
  }

  /** Face a point on the board. */
  turnTo(point: THREE.Vector3, instant = false): void {
    const dx = point.x - this.root.position.x, dz = point.z - this.root.position.z;
    if (Math.abs(dx) + Math.abs(dz) < 0.01) return;
    this.facing = Math.atan2(dx, dz);
    if (instant) this.body.rotation.y = this.facing;
  }

  /** Walk through a list of tiles. Resolves on arrival. */
  walk(cells: Square[], run = false): Promise<void> {
    if (cells.length === 0) return Promise.resolve();
    this.path = cells.map(cell => this.stage.terrain.position(cell));
    this.shownAt = cells[cells.length - 1];
    if (!run) this.play('walk', 0.1);
    return new Promise(resolve => { this.arrived = resolve; });
  }

  /** Stand on a tile at once. */
  put(cell: Square): void {
    this.shownAt = cell;
    this.stage.terrain.position(cell, this.root.position);
  }

  /** Lean towards a target during an attack, for models whose clips stay in place. */
  strike(target: THREE.Vector3): void {
    this.turnTo(target);
    this.lungeDirection.copy(target).sub(this.root.position).setY(0).normalize();
    this.lunge = 1;
  }

  hurt(): void {
    this.flash = 1;
    if (!this.down) this.play('hit', 0.05);
  }

  get chest(): THREE.Vector3 { return this.root.position.clone().setY(this.root.position.y + this.height * 0.55); }

  update(delta: number, speed: number): void {
    this.mixer?.update(delta * speed);
    const turn = Math.atan2(Math.sin(this.facing - this.body.rotation.y), Math.cos(this.facing - this.body.rotation.y));
    this.body.rotation.y += turn * Math.min(1, delta * 14);
    if (this.path.length > 0) this.advance(delta * speed);
    else if (this.current && !this.current.isRunning() && !this.down) this.play('idle', 0.2);
    this.flash = Math.max(0, this.flash - delta * 4);
    this.lunge = Math.max(0, this.lunge - delta * 2.6 * speed);
    const reach = Math.sin(Math.min(1, this.lunge * 1.6) * Math.PI) * 0.22;
    // Models without animations hop along, and breathe while they stand.
    const still = !this.down && !this.actions.has('idle');
    this.stride += delta * speed * (this.path.length > 0 ? 13 : 2.2);
    const hop = still && this.path.length > 0 ? Math.abs(Math.sin(this.stride)) * 0.13 : 0;
    this.body.scale.y = still ? 1 + Math.sin(this.stride) * 0.02 : 1;
    this.body.position.set(this.lungeDirection.x * reach, hop, this.lungeDirection.z * reach);
    // Models without a death clip topple over instead.
    const topple = this.down && !this.actions.has('death') ? Math.PI / 2 : 0;
    this.tilt += (topple - this.tilt) * Math.min(1, delta * 7);
    this.body.rotation.x = -this.tilt;
    for (const material of this.materials) {
      material.emissive.setRGB(this.flash, this.flash * 0.8, this.flash * 0.65);
      if (this.flash > 0) material.emissiveIntensity = 1;
    }
    this.place();
  }

  private advance(distance: number): void {
    let left = distance * WALK_SPEED;
    while (left > 0 && this.path.length > 0) {
      const to = this.path[0], gap = to.clone().sub(this.root.position), length = gap.length();
      this.turnTo(to);
      if (length <= left) { this.root.position.copy(to); this.path.shift(); left -= length; }
      else { this.root.position.addScaledVector(gap, left / length); left = 0; }
    }
    if (this.path.length > 0) return;
    if (!this.down) this.play('idle', 0.15);
    const done = this.arrived;
    this.arrived = undefined;
    done?.();
  }

  private place(): void {
    const { x, y } = this.stage.project(this.root.position.clone().setY(this.root.position.y + (this.down ? 0.5 : this.height + 0.2)));
    this.plate.style.transform = `translate(-50%, -100%) translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  dispose(): void { this.plate.remove(); this.root.removeFromParent(); }
}

/** The whole model of a creature or a hero, standing on its origin, facing +Z and sized for the board. */
export async function assemble(who: string | Outfit): Promise<HeroModel | undefined> {
  if (typeof who !== 'string') return dress(who);
  const spec = modelSpec(who);
  if (!spec) return undefined;
  const gltf = await loadGltf(spec.file), model = SkeletonUtils.clone(gltf.scene) as THREE.Group, whole = new THREE.Group();
  strip(model, spec.without);
  shade(model, spec.tint);
  // Models are measured as they stand, not in the pose of their file.
  const idle = spec.clips.idle && THREE.AnimationClip.findByName(gltf.animations, spec.clips.idle);
  if (idle) { const mixer = new THREE.AnimationMixer(model); mixer.clipAction(idle).play(); mixer.update(0); }
  model.updateMatrixWorld(true);
  const box = measure(model), scale = spec.height / (box.max.y - box.min.y);
  model.position.add(new THREE.Vector3(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2));
  const turned = new THREE.Group().add(model);
  turned.scale.setScalar(scale);
  turned.rotation.y = THREE.MathUtils.degToRad(spec.yaw);
  whole.add(turned);
  for (const { file, bone, height, at } of spec.wearing ?? []) {
    const extra = (await loadGltf(file)).scene.clone();
    placeProp(extra, new THREE.Vector3(...at), height, height);
    whole.updateMatrixWorld(true);
    model.getObjectByName(bone)?.attach(extra);
  }
  return { model: whole, animations: gltf.animations, clips: spec.clips };
}

/** The bounds of a posed, skinned model. */
function measure(model: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3(), point = new THREE.Vector3();
  model.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const count = node.geometry.getAttribute('position').count;
    const stride = Math.max(1, Math.floor(count / 1500));
    for (let i = 0; i < count; i += stride) box.expandByPoint(node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld));
  });
  return box;
}

const portraits = new Map<string, Promise<string>>();
const remember = (stage: Stage, who: string, draw: () => Promise<string>): Promise<string> => {
  const key = `${stage.pixels.smooth} ${who}`;
  let image = portraits.get(key);
  if (!image) portraits.set(key, (image = draw()));
  return image;
};

/** A small portrait of a species or a hero, drawn from its model. It has large pixels unless the look is smooth. */
export const portrait = (species: string, stage: Stage, outfit?: Outfit): Promise<string> =>
  remember(stage, outfit ? `face ${JSON.stringify(outfit)}` : species, () => draw(stage, stage.pixels.smooth ? 160 : 56, outfit ?? species));

/** A hero from head to toe, with everything they wear and hold. */
export const figure = (outfit: Outfit, stage: Stage): Promise<string> => remember(stage, `figure ${JSON.stringify(outfit)}`, () => draw(stage, stage.pixels.smooth ? 384 : 96, outfit, true));

async function draw(stage: Stage, pixels: number, who: string | Outfit, whole = false): Promise<string> {
  const loaded = await assemble(who);
  if (!loaded) return '';
  const { model, animations, clips } = loaded;
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  pivot.rotation.y = THREE.MathUtils.degToRad(28);
  pivot.add(model);
  const key = new THREE.DirectionalLight('#ffe9c4', 3);
  key.position.set(2, 3, 4);
  scene.add(pivot, key, new THREE.HemisphereLight('#c6d4ea', '#7a6048', 1.7));
  const idle = clips.idle && THREE.AnimationClip.findByName(animations, clips.idle);
  if (idle) { const mixer = new THREE.AnimationMixer(model); mixer.clipAction(idle).play(); mixer.update(0.2); }
  scene.updateMatrixWorld(true);
  const box = measure(model), size = box.getSize(new THREE.Vector3()), middle = box.getCenter(new THREE.Vector3());
  const head = model.getObjectByName('head')?.getWorldPosition(new THREE.Vector3());
  let half: number, x = middle.x, y = middle.y;
  if (whole) half = Math.max(size.x, size.y) * 0.53;
  // Humanoids are framed on the head, wherever their weapon points. Other upright figures get a bust; long beasts are shown whole.
  else if (head) { half = (typeof who === 'string' ? head.y - box.min.y : head.y) * 0.52; x = head.x; y = head.y + half * 0.62; }
  else if (size.y > Math.max(size.x, size.z) * 0.95) { half = size.y * 0.24; y = box.max.y - half * 0.95; }
  else half = Math.max(size.x, size.y, size.z) * 0.5;
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.01, 200);
  camera.position.set(x, y + half * 0.5, middle.z + 60);
  camera.lookAt(x, y, middle.z);
  return stage.pixels.snapshot(scene, camera, pixels);
}
