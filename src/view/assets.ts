import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import models from '../data/models.json';
import terrain from '../data/terrain.json';

export interface ModelSpec {
  file: string;
  /** Height in board tiles. */
  height: number;
  /** Degrees that turn the model to face +Z. */
  yaw: number;
  tint: string | null;
  /** Materials of parts to leave off, such as a weapon. */
  without?: string[];
  /** Other models fixed to its bones. `at` is measured in board tiles from between its feet. */
  wearing?: { file: string; bone: string; height: number; at: number[] }[];
  clips: Partial<Record<ClipName, string>>;
}
export type ClipName = 'idle' | 'walk' | 'attack' | 'cast' | 'hit' | 'death';
interface PropSpec { file: string; height: number }

const CHARACTERS = models.characters as Record<string, ModelSpec>;
const PROPS = models.props as Record<string, PropSpec>;
const TERRAIN = new Set<string>(terrain);

const url = (path: string) => `${import.meta.env.BASE_URL}assets/${path}`;
const gltfLoader = new GLTFLoader();
const textureLoader = new THREE.TextureLoader();
const gltfs = new Map<string, Promise<GLTF>>();
const textures = new Map<string, THREE.Texture>();

export const assetUrl = url;
export const modelSpec = (species: string): ModelSpec | undefined => CHARACTERS[species];
export const propSpec = (id: string): PropSpec | undefined => PROPS[id];
export const propIds = () => Object.keys(PROPS);

export function loadGltf(file: string): Promise<GLTF> {
  let gltf = gltfs.get(file);
  if (!gltf) gltfs.set(file, (gltf = gltfLoader.loadAsync(url(file))));
  return gltf;
}

/** Take the unwanted parts off a copy of a model. */
export function strip(model: THREE.Object3D, without: string[] = []): void {
  const parts: THREE.Object3D[] = [];
  model.traverse(node => { if (node instanceof THREE.Mesh && without.includes((node.material as THREE.Material).name)) parts.push(node); });
  for (const part of parts) part.removeFromParent();
}

let smooth = false;
/** Give a texture hard pixels, or blend them in the smooth look. */
export function soften(texture: THREE.Texture): void {
  texture.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
  texture.minFilter = smooth ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
  texture.generateMipmaps = smooth;
  texture.anisotropy = smooth ? 4 : 1;
  if (texture.image) texture.needsUpdate = true;
}

/** Switch every ground and effect texture between hard and blended pixels. Returns whether that changed anything. */
export function setSmooth(on: boolean): boolean {
  if (smooth === on) return false;
  smooth = on;
  textures.forEach(soften);
  return true;
}

/** A tiling texture, with hard pixels unless the look is smooth. */
export function pixelTexture(path: string): THREE.Texture {
  let texture = textures.get(path);
  if (!texture) {
    texture = textureLoader.load(url(path));
    soften(texture);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    textures.set(path, texture);
  }
  return texture;
}

/** The terrain images for a material's top or side, or an empty list. */
export function terrainVariants(material: string, part: 'top' | 'side'): string[] {
  return [0, 1, 2, 3].map(i => `${material}_${part}_${i}.png`).filter(name => TERRAIN.has(name)).map(name => `terrain/${name}`);
}

const RAMP_WIDTH = 24, SHADE = 96;
const ramp = new THREE.DataTexture(new Uint8Array(RAMP_WIDTH), RAMP_WIDTH, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;

/** How many bands of light and shade surfaces have. */
export function setShading(steps: number): void {
  const data = ramp.image.data as Uint8Array;
  for (let i = 0; i < RAMP_WIDTH; i++) data[i] = Math.round(SHADE + (255 - SHADE) * (Math.floor((i * steps) / RAMP_WIDTH) / (steps - 1)));
  ramp.needsUpdate = true;
}
setShading(4);

/** The stepped shading shared by terrain, scenery and creatures. */
export const toon = (options: THREE.MeshToonMaterialParameters) => new THREE.MeshToonMaterial({ gradientMap: ramp, ...options });
