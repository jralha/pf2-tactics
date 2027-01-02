import * as THREE from 'three';
import { BANNER, BOSS, STEEL_SHIELD } from '../rules/gear';
import { toon } from './assets';

// Weapons without a model are built from simple shapes. In the hand, +Y runs along the weapon, X across it and +Z faces away from the hero.

const STEEL = '#c3ccd6', EDGE = '#eef3f7', IRON = '#7f8792', WOOD = '#7a5233', DARK = '#4a3527', GOLD = '#d0a040', LEATHER = '#5b3524';

type Part = THREE.Mesh;
type Place = { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number };
export function part(geometry: THREE.BufferGeometry, color: string, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }: Place = {}): Part {
  const mesh = new THREE.Mesh(geometry, toon({ color }));
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  return mesh;
}
export const box = (w: number, h: number, d: number, color: string, at?: Place) => part(new THREE.BoxGeometry(w, h, d), color, at);
export const rod = (radius: number, from: number, to: number, color: string, top = radius) => part(new THREE.CylinderGeometry(top, radius, to - from, 6), color, { y: (from + to) / 2 });
export const cone = (radius: number, height: number, color: string, at?: Place) => part(new THREE.ConeGeometry(radius, height, 5), color, at);
export const ball = (radius: number, color: string, at?: Place) => part(new THREE.IcosahedronGeometry(radius, 0), color, at);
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
/** An axe blade on one side of a haft. */
const axeHead = (size: number, y: number, side = 1): Part[] => [
  box(size * 0.75, size * 0.6, 0.07, STEEL, { x: side * size * 0.4, y }), box(size * 0.22, size * 1.15, 0.05, EDGE, { x: side * size * 0.8, y }),
];
/** A Commander's colours, flying from a shaft. */
export const flag = (width: number, height: number, y: number): Part[] => [
  box(width, height, 0.03, '#2f8f83', { x: width / 2 + 0.03, y }), box(width, height * 0.2, 0.04, '#f0c564', { x: width / 2 + 0.03, y }),
];
const pole = (top: number): Part => rod(0.04, -0.95, top, WOOD);
const flail = (haft: number, size: number): Part[] => [rod(0.045, -0.3, haft, WOOD), ...[0, 1, 2].map(i => ball(0.045, IRON, { x: 0.07 + i * 0.08, y: haft + 0.02 - i * 0.07 })), ball(size, IRON, { x: 0.34, y: haft - 0.26 }), cone(size * 0.5, size * 1.4, STEEL, { x: 0.34 + size, y: haft - 0.26, rz: -Math.PI / 2 })];
export const BUILD: Record<string, () => Part[]> = {
  Club: () => [rod(0.06, -0.25, 0.85, WOOD, 0.13)],
  Katar: () => [cone(0.09, 0.5, EDGE, { y: 0.35 }), box(0.05, 0.3, 0.05, IRON, { x: 0.12 }), box(0.05, 0.3, 0.05, IRON, { x: -0.12 }), box(0.24, 0.05, 0.05, LEATHER)],
  'Bo Staff': () => [rod(0.045, -1.15, 1.35, WOOD), rod(0.055, -0.3, 0.3, LEATHER)],
  Khakkhara: () => [rod(0.045, -0.75, 1.15, WOOD), part(new THREE.TorusGeometry(0.17, 0.03, 4, 12), GOLD, { y: 1.32 })],
  Nunchaku: () => [rod(0.05, -0.2, 0.35, WOOD), rod(0.05, 0.45, 0.95, WOOD), ball(0.035, IRON, { y: 0.4 })],
  Sai: () => [...sword(0.5, 0.05, 0.2, 0.18, STEEL), cone(0.03, 0.25, STEEL, { x: 0.11, y: 0.2 }), cone(0.03, 0.25, STEEL, { x: -0.11, y: 0.2 })],
  'Temple Sword': () => [...sword(1.05, 0.14, 0.4), box(0.16, 0.06, 0.05, STEEL, { x: 0.12, y: 0.95 })],
  Shuriken: () => [box(0.26, 0.05, 0.03, STEEL), box(0.05, 0.26, 0.03, STEEL)],
  Flail: () => flail(0.7, 0.13),
  'Main-gauche': () => [...sword(0.55, 0.09, 0.42, 0.18, STEEL), box(0.06, 0.24, 0.16, STEEL, { x: 0.12, y: -0.02 })],
  Whip: () => [rod(0.045, -0.2, 0.1, LEATHER), ...[0.2, 0.15].map((r, i) => part(new THREE.TorusGeometry(r, 0.03, 4, 10), i ? LEATHER : DARK, { y: 0.28, x: 0.05 }))],
  Glaive: () => [pole(1.15), box(0.17, 0.62, 0.05, STEEL, { y: 1.45, x: 0.03 }), box(0.05, 0.62, 0.06, EDGE, { y: 1.45, x: 0.13 }), tip(0.17, 0.24, 1.76)],
  Greatclub: () => [rod(0.07, -0.55, 1.3, WOOD, 0.2), rod(0.21, 1.0, 1.1, IRON)],
  Guisarme: () => [pole(1.25), box(0.12, 0.6, 0.05, STEEL, { y: 1.5 }), box(0.34, 0.09, 0.05, STEEL, { x: 0.17, y: 1.74, rz: 0.35 }), cone(0.06, 0.34, EDGE, { x: 0.34, y: 1.64, rz: Math.PI }), cone(0.05, 0.3, EDGE, { y: 1.92 }), cone(0.045, 0.24, EDGE, { x: -0.16, y: 1.38, rz: Math.PI / 2 })],
  Halberd: () => [pole(1.4), ...axeHead(0.42, 1.25), cone(0.05, 0.26, STEEL, { x: -0.16, y: 1.25, rz: Math.PI / 2 }), cone(0.07, 0.45, EDGE, { y: 1.62 })],
  Ranseur: () => [pole(1.3), cone(0.07, 0.55, EDGE, { y: 1.6 }), cone(0.05, 0.32, STEEL, { x: 0.16, y: 1.42, rz: -0.9 }), cone(0.05, 0.32, STEEL, { x: -0.16, y: 1.42, rz: 0.9 })],
  'War Flail': () => [rod(0.05, -0.7, 1.1, WOOD), ...flail(1.1, 0.17).slice(1)],
};

/** Weapons with a model in the kit, how big to draw them, and whether the edge has to be turned to face the foe. */
export const MODELS: Record<string, [item: string, size?: number, turned?: boolean]> = {
  Dagger: ['dagger', 1, true], Longsword: ['longsword'], Shortsword: ['shortsword'], 'Bastard Sword': ['sword_2handed', 0.92], Greatsword: ['sword_2handed_color', 1.2], Rapier: ['rapier'], Scimitar: ['scimitar'], Falchion: ['scimitar', 1.4],
  'Battle Axe': ['axe_1handed', 1.1, true], Greataxe: ['axe_2handed', 1.15, true], Hatchet: ['hatchet'], Warhammer: ['warhammer'], 'Light Hammer': ['warhammer', 0.68], Maul: ['maul'], Mace: ['mace'], 'Light Mace': ['mace', 0.75], Morningstar: ['morningstar'],
  Pick: ['pick'], 'Light Pick': ['pick', 0.78], Greatpick: ['pick', 1.6], Spear: ['spear'], Longspear: ['pike'], Trident: ['trident'], Scythe: ['scythe'], Kama: ['sickle'], Staff: ['staff'],
  Shortbow: ['bow_withString'], 'Composite Shortbow': ['bow_withString', 1.12], Longbow: ['longbow'], 'Composite Longbow': ['longbow', 1.1],
};

/** What to put in a hand, or nothing. `items` are the models of the kit. */
export function held(name: string, side: 'r' | 'l', items: Map<string, THREE.Mesh>, shield = 'shield_round_color'): THREE.Object3D | undefined {
  const [item, size = 1, turned = false] = name === STEEL_SHIELD ? [shield] : name === BOSS ? ['shield_spikes_color'] : MODELS[name] ?? [''], group = new THREE.Group(), model = items.get(item);
  if (model) {
    const copy = model.clone();
    copy.scale.multiplyScalar(size);
    if (item.startsWith('shield')) copy.position.z += 0.16;
    // Bows stand upright in a hand that points forwards. The short one lies along Z in its file, facing the other way.
    if (item === 'longbow') copy.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
    if (item === 'bow_withString') { copy.rotation.set(-Math.PI / 2, 0, Math.PI / 2); copy.rotateY(Math.PI); copy.rotateX(-Math.PI / 2); }
    if (turned && side === 'r') copy.rotateY(Math.PI);
    if (/bow/.test(item)) copy.name = 'bow';
    group.add(copy);
  } else if (name === BANNER) {
    const standard = new THREE.Group().add(rod(0.035, -0.9, 2.3, WOOD), ball(0.07, GOLD, { y: 2.33 }), ...flag(0.7, 0.55, 1.98));
    standard.rotation.y = -Math.PI / 2;
    standard.name = 'banner';
    group.add(standard);
  } else if (BUILD[name]) group.add(...BUILD[name]());
  else return undefined;
  return group;
}
