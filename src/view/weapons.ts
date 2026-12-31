import * as THREE from 'three';
import type { Combatant } from '../rules/combatant';
import { BOSS, STEEL_SHIELD } from '../rules/gear';
import { toon } from './assets';

// Weapons are built from simple shapes. In the hand, +Y runs along the weapon, X across it and +Z faces away from the hero.

const STEEL = '#c3ccd6', EDGE = '#eef3f7', IRON = '#7f8792', WOOD = '#7a5233', DARK = '#4a3527', GOLD = '#d0a040', LEATHER = '#5b3524', STRING = '#ece2c8';

type Part = THREE.Mesh;
type Place = { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number };
function part(geometry: THREE.BufferGeometry, color: string, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }: Place = {}): Part {
  const mesh = new THREE.Mesh(geometry, toon({ color }));
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  return mesh;
}
const box = (w: number, h: number, d: number, color: string, at?: Place) => part(new THREE.BoxGeometry(w, h, d), color, at);
const rod = (radius: number, from: number, to: number, color: string, top = radius) => part(new THREE.CylinderGeometry(top, radius, to - from, 6), color, { y: (from + to) / 2 });
const cone = (radius: number, height: number, color: string, at?: Place) => part(new THREE.ConeGeometry(radius, height, 5), color, at);
const ball = (radius: number, color: string, at?: Place) => part(new THREE.IcosahedronGeometry(radius, 0), color, at);
/** A flat point at the end of a blade. */
function tip(width: number, height: number, y: number): Part {
  const mesh = part(new THREE.ConeGeometry(width / Math.SQRT2, height, 4, 1, false, Math.PI / 4), EDGE, { y: y + height / 2 });
  mesh.scale.z = 0.3;
  return mesh;
}

/** Grip, guard, blade and point. */
const sword = (length: number, width: number, guard: number, grip = 0.26, hilt = GOLD): Part[] => [
  rod(0.045, -grip, 0.06, LEATHER), ball(0.075, hilt, { y: -grip - 0.03 }), box(guard, 0.08, 0.13, hilt, { y: 0.1 }),
  box(width, length, 0.05, STEEL, { y: 0.14 + length / 2 }), tip(width, width * 1.4, 0.14 + length),
];
const curved = (length: number, width: number): Part[] => [
  rod(0.045, -0.26, 0.06, LEATHER), box(0.3, 0.08, 0.13, GOLD, { y: 0.1 }), box(width, length * 0.55, 0.05, STEEL, { y: 0.14 + length * 0.27 }),
  box(width * 1.25, length * 0.5, 0.05, STEEL, { x: length * 0.09, y: 0.14 + length * 0.72, rz: -0.32 }), box(0.05, length * 0.5, 0.06, EDGE, { x: length * 0.09 - width * 0.55, y: 0.18 + length * 0.7, rz: -0.32 }),
];
/** An axe blade on one side of a haft. */
const axeHead = (size: number, y: number, side = 1): Part[] => [
  box(size * 0.75, size * 0.6, 0.07, STEEL, { x: side * size * 0.4, y }), box(size * 0.22, size * 1.15, 0.05, EDGE, { x: side * size * 0.8, y }),
];
const spearHead = (y: number, size = 1): Part[] => [cone(0.1 * size, 0.4 * size, EDGE, { y: y + 0.2 * size }), rod(0.06, y - 0.08, y + 0.02, GOLD)];
const pole = (top: number): Part => rod(0.04, -0.95, top, WOOD);
const hammer = (width: number, height: number, y: number): Part[] => [box(width, height, height, IRON, { y }), box(width * 0.16, height * 1.2, height * 1.2, STEEL, { x: width / 2, y }), box(width * 0.16, height * 1.2, height * 1.2, STEEL, { x: -width / 2, y })];
const pickHead = (length: number, y: number): Part[] => [cone(0.07, length, STEEL, { x: length / 2, y, rz: -Math.PI / 2 - 0.15 }), box(0.16, 0.14, 0.14, IRON, { y })];
const mace = (size: number, y: number): Part[] => [ball(size, IRON, { y }), ...[0, 1, 2].map(i => box(size * 2.4, size * 1.1, 0.05, STEEL, { y, ry: (i * Math.PI) / 3 }))];
const flail = (haft: number, size: number): Part[] => [rod(0.045, -0.3, haft, WOOD), ...[0, 1, 2].map(i => ball(0.045, IRON, { x: 0.07 + i * 0.08, y: haft + 0.02 - i * 0.07 })), ball(size, IRON, { x: 0.34, y: haft - 0.26 }), cone(size * 0.5, size * 1.4, STEEL, { x: 0.34 + size, y: haft - 0.26, rz: -Math.PI / 2 })];
/** Two limbs, a grip and a string, held with the string towards the hero. */
const bow = (size: number): Part[] => {
  const arc = (from: number, to: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([from, (from * 2 + to) / 3, (from + to * 2) / 3, to].map(t => new THREE.Vector3(0, Math.sin(t) * size, (Math.cos(t) - 1) * size * 0.9))), 5, 0.045, 5);
  return [part(arc(-1.15, 0), WOOD), part(arc(0, 1.15), WOOD), rod(0.065, -0.14, 0.14, LEATHER),
    part(new THREE.CylinderGeometry(0.012, 0.012, Math.sin(1.15) * size * 2, 3), STRING, { z: (Math.cos(1.15) - 1) * size * 0.9 })];
};

const BUILD: Record<string, () => Part[]> = {
  Club: () => [rod(0.06, -0.25, 0.85, WOOD, 0.13)],
  Dagger: () => sword(0.42, 0.11, 0.26, 0.16, IRON),
  'Light Mace': () => [rod(0.04, -0.25, 0.6, WOOD), ...mace(0.12, 0.65)],
  Longspear: () => [pole(1.55), ...spearHead(1.6, 1.2)],
  Mace: () => [rod(0.045, -0.28, 0.75, WOOD), ...mace(0.16, 0.84)],
  Morningstar: () => [rod(0.045, -0.28, 0.75, WOOD), ball(0.17, IRON, { y: 0.86 }), ...[0, 1, 2, 3].map(i => cone(0.05, 0.16, STEEL, { x: Math.cos(i * Math.PI / 2) * 0.2, z: Math.sin(i * Math.PI / 2) * 0.2, y: 0.86, rz: -Math.PI / 2 * Math.cos(i * Math.PI / 2), rx: Math.PI / 2 * Math.sin(i * Math.PI / 2) })), cone(0.05, 0.16, STEEL, { y: 1.08 })],
  Spear: () => [rod(0.04, -0.75, 1.15, WOOD), ...spearHead(1.2)],
  Staff: () => [rod(0.05, -0.9, 1.2, WOOD), ball(0.1, GOLD, { y: 1.25 }), rod(0.06, -0.12, 0.12, LEATHER)],
  'Bastard Sword': () => sword(1.42, 0.17, 0.5, 0.38, IRON),
  'Battle Axe': () => [rod(0.045, -0.3, 0.95, WOOD), ...axeHead(0.4, 0.78)],
  Flail: () => flail(0.7, 0.13),
  Hatchet: () => [rod(0.04, -0.22, 0.62, WOOD), ...axeHead(0.27, 0.52)],
  'Light Hammer': () => [rod(0.04, -0.22, 0.6, WOOD), ...hammer(0.3, 0.14, 0.6)],
  'Light Pick': () => [rod(0.04, -0.22, 0.62, WOOD), ...pickHead(0.32, 0.6)],
  Longsword: () => sword(1.2, 0.16, 0.44),
  'Main-gauche': () => [...sword(0.55, 0.09, 0.42, 0.18, STEEL), box(0.06, 0.24, 0.16, STEEL, { x: 0.12, y: -0.02 })],
  Pick: () => [rod(0.045, -0.3, 0.85, WOOD), ...pickHead(0.46, 0.8)],
  Rapier: () => [...sword(1.35, 0.06, 0.36, 0.2), ball(0.13, GOLD, { y: 0.06 })],
  Scimitar: () => curved(1.1, 0.13),
  Shortsword: () => sword(0.72, 0.15, 0.32, 0.18, IRON),
  Trident: () => [rod(0.04, -0.75, 1.1, WOOD), box(0.4, 0.06, 0.06, IRON, { y: 1.1 }), ...[-0.18, 0, 0.18].map(x => cone(0.05, 0.42, EDGE, { x, y: 1.32 }))],
  Warhammer: () => [rod(0.045, -0.3, 0.9, WOOD), ...hammer(0.42, 0.2, 0.88)],
  Whip: () => [rod(0.045, -0.2, 0.1, LEATHER), ...[0.2, 0.15].map((r, i) => part(new THREE.TorusGeometry(r, 0.03, 4, 10), i ? LEATHER : DARK, { y: 0.28, x: 0.05 }))],
  Falchion: () => curved(1.5, 0.19),
  Glaive: () => [pole(1.15), box(0.17, 0.62, 0.05, STEEL, { y: 1.45, x: 0.03 }), box(0.05, 0.62, 0.06, EDGE, { y: 1.45, x: 0.13 }), tip(0.17, 0.24, 1.76)],
  Greataxe: () => [rod(0.05, -0.6, 1.35, WOOD), ...axeHead(0.5, 1.1), ...axeHead(0.5, 1.1, -1), cone(0.06, 0.2, STEEL, { y: 1.45 })],
  Greatclub: () => [rod(0.07, -0.55, 1.3, WOOD, 0.2), rod(0.21, 1.0, 1.1, IRON)],
  Greatpick: () => [rod(0.05, -0.6, 1.3, WOOD), ...pickHead(0.62, 1.2)],
  Greatsword: () => sword(1.75, 0.24, 0.66, 0.5),
  Guisarme: () => [pole(1.25), box(0.12, 0.6, 0.05, STEEL, { y: 1.5 }), box(0.34, 0.09, 0.05, STEEL, { x: 0.17, y: 1.74, rz: 0.35 }), cone(0.06, 0.34, EDGE, { x: 0.34, y: 1.64, rz: Math.PI }), cone(0.05, 0.3, EDGE, { y: 1.92 }), cone(0.045, 0.24, EDGE, { x: -0.16, y: 1.38, rz: Math.PI / 2 })],
  Halberd: () => [pole(1.4), ...axeHead(0.42, 1.25), cone(0.05, 0.26, STEEL, { x: -0.16, y: 1.25, rz: Math.PI / 2 }), cone(0.07, 0.45, EDGE, { y: 1.62 })],
  Maul: () => [rod(0.055, -0.6, 1.25, WOOD), ...hammer(0.62, 0.34, 1.25)],
  Ranseur: () => [pole(1.3), cone(0.07, 0.55, EDGE, { y: 1.6 }), cone(0.05, 0.32, STEEL, { x: 0.16, y: 1.42, rz: -0.9 }), cone(0.05, 0.32, STEEL, { x: -0.16, y: 1.42, rz: 0.9 })],
  Scythe: () => [pole(1.45), box(0.5, 0.11, 0.04, STEEL, { x: 0.25, y: 1.42, rz: -0.18 }), box(0.4, 0.08, 0.04, EDGE, { x: 0.6, y: 1.27, rz: -0.6 })],
  'War Flail': () => [rod(0.05, -0.7, 1.1, WOOD), ...flail(1.1, 0.17).slice(1)],
  Shortbow: () => bow(0.75), Longbow: () => bow(1.05), 'Composite Shortbow': () => [...bow(0.75), ball(0.07, GOLD, { y: 0.68, z: -0.38 }), ball(0.07, GOLD, { y: -0.68, z: -0.38 })],
  'Composite Longbow': () => [...bow(1.05), ball(0.08, GOLD, { y: 0.96, z: -0.55 }), ball(0.08, GOLD, { y: -0.96, z: -0.55 })],
};

const shield = (boss: boolean): Part[] => [
  part(new THREE.CylinderGeometry(0.44, 0.44, 0.07, 10), IRON, { z: 0.16, rx: Math.PI / 2 }), part(new THREE.CylinderGeometry(0.37, 0.37, 0.08, 10), '#8a4238', { z: 0.17, rx: Math.PI / 2 }),
  ball(boss ? 0.17 : 0.1, boss ? GOLD : STEEL, { z: 0.22 }), ...(boss ? [cone(0.08, 0.24, STEEL, { z: 0.42, rx: Math.PI / 2 })] : []),
];

/** What each model already holds, by hand. Those are left alone. */
const HELD: Record<string, { r?: string; l?: string }> = {
  Guardian: { r: 'Longsword', l: STEEL_SHIELD }, Fighter: { r: 'Longsword', l: STEEL_SHIELD }, Cleric: { r: 'Mace', l: STEEL_SHIELD }, Investigator: { r: 'Rapier', l: 'Dagger' }, Magus: { r: 'Longsword', l: 'Free hand' },
  Wizard: { r: 'Staff' }, Druid: { r: 'Staff' }, Rogue: { r: 'Dagger', l: 'Dagger' }, Kineticist: { l: 'Free hand' },
};

/** Remove whatever a model holds in some of its hands. */
function empty(model: THREE.Object3D, bones: ReadonlySet<string>): void {
  model.traverse(node => {
    if (!(node instanceof THREE.SkinnedMesh)) return;
    const { geometry, skeleton } = node, joints = geometry.getAttribute('skinIndex'), weights = geometry.getAttribute('skinWeight'), index = geometry.index;
    if (!index) return;
    const gone = new Set(skeleton.bones.flatMap((b, i) => (bones.has(b.name) ? [i] : [])));
    const held = (v: number) => {
      let best = 0;
      for (let i = 1; i < 4; i++) if (weights.getComponent(v, i) > weights.getComponent(v, best)) best = i;
      return gone.has(joints.getComponent(v, best));
    };
    const kept: number[] = [];
    for (let i = 0; i < index.count; i += 3) if (!held(index.getX(i))) kept.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    if (kept.length === index.count) return;
    // The file's geometry is shared, so swap in one with fewer triangles.
    const slim = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) slim.setAttribute(name, attribute as THREE.BufferAttribute);
    slim.setIndex(kept);
    node.geometry = slim;
  });
}

const UPRIGHT = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));

/** Put a hero's chosen weapons in the hands of the model. */
export function equip(model: THREE.Object3D, unit: Combatant, other: string): void {
  const weapon = unit.weapon, bones: Record<'r' | 'l', THREE.Object3D | undefined> = { r: undefined, l: undefined };
  // The loader leaves dots out of names.
  model.traverse(node => { const side = node.name.match(/^handslot\.?([rl])$/)?.[1]; if (side) bones[side as 'r' | 'l'] = node; });
  if (!weapon || !bones.r || !bones.l) return;
  const shoots = weapon.rangeIncrement > 0, own = HELD[unit.name] ?? {};
  const wanted: Record<'r' | 'l', string> = shoots ? { r: '', l: weapon.name } : { r: weapon.name, l: other };
  for (const side of ['r', 'l'] as const) {
    const item = wanted[side];
    if (own[side] === item) continue;
    empty(model, new Set([bones[side]!.name]));
    const parts = item === STEEL_SHIELD || item === BOSS ? shield(item === BOSS) : BUILD[item]?.();
    if (!parts) continue;
    const held = new THREE.Group().add(...parts);
    // A hand at rest points forwards, so a bow is turned upright.
    if (shoots) held.quaternion.setFromRotationMatrix(UPRIGHT);
    bones[side]!.add(held);
  }
}
