import * as THREE from 'three';
import { pixelTexture } from './assets';
import type { Stage } from './stage';

export type Element = 'fire' | 'cold' | 'electricity' | 'arcane' | 'holy' | 'void' | 'force' | 'nature' | 'physical' | 'mind';

export const ELEMENT_COLORS: Record<Element, [string, string]> = {
  fire: ['#ffd36b', '#e2521f'], cold: ['#e9fbff', '#5fb2e6'], electricity: ['#fffbd0', '#f0c33c'], arcane: ['#e8c9ff', '#8a5be0'],
  holy: ['#fff6cf', '#f0c860'], void: ['#c59be0', '#46265e'], force: ['#dfeaff', '#7b8ff0'], nature: ['#d8f59a', '#5f9a3a'],
  physical: ['#fff4dc', '#b99a78'], mind: ['#ffd3ec', '#c0508e'],
};

/** Particle images, in order of preference for each use. */
const SPRITES: Record<Element, string> = {
  fire: 'flame', cold: 'snow', electricity: 'lightning', arcane: 'star', holy: 'ray', void: 'smoke', force: 'spark', nature: 'dirt', physical: 'spark', mind: 'ring',
};

interface Particle { sprite: THREE.Sprite; velocity: THREE.Vector3; gravity: number; life: number; age: number; size: number; grow: number; spin: number }

/** Short-lived particles, projectiles and floating words. */
export class Effects {
  private readonly particles: Particle[] = [];
  private readonly flights: { step: (delta: number) => boolean }[] = [];
  private readonly texts: { node: HTMLElement; at: THREE.Vector3; age: number; lane: number }[] = [];
  private readonly light = new THREE.PointLight('#ffffff', 0, 6, 1.4);

  /** Share of the usual number of particles. */
  amount = 1;
  /** Whether numbers and words float up from units. */
  words = true;

  constructor(private readonly stage: Stage, private readonly overlay: HTMLElement) { stage.scene.add(this.light); }

  private emit(image: string, at: THREE.Vector3, color: string, options: Partial<Omit<Particle, 'sprite' | 'age'>> & { additive?: boolean } = {}): void {
    const { velocity = new THREE.Vector3(), gravity = 0, life = 0.5, size = 0.3, grow = 0, spin = 0, additive = true } = options;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: pixelTexture(`vfx/${image}.png`), color, transparent: true, depthWrite: false, rotation: Math.random() * Math.PI * 2,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    sprite.position.copy(at);
    sprite.scale.setScalar(size);
    sprite.renderOrder = 10;
    this.stage.scene.add(sprite);
    this.particles.push({ sprite, velocity, gravity, life, age: 0, size, grow, spin });
  }

  private flare(at: THREE.Vector3, color: string, strength: number): void {
    this.light.position.copy(at).setY(at.y + 0.5);
    this.light.color.set(color);
    this.light.intensity = strength;
  }

  /** An explosion of sparks and element sprites around a point. */
  burst(at: THREE.Vector3, element: Element, strength = 1): void {
    const [bright, deep] = ELEMENT_COLORS[element];
    this.flare(at, bright, 14 * strength);
    this.emit('glow', at, bright, { size: 0.9 * strength, grow: 2.4, life: 0.24 });
    for (let i = 0; i < 9 * strength * this.amount; i++) {
      const velocity = new THREE.Vector3().randomDirection().multiplyScalar(1.1 + Math.random() * 1.5);
      velocity.y = Math.abs(velocity.y) + 0.5;
      this.emit(i % 3 === 0 ? 'spark' : SPRITES[element], at, i % 2 ? bright : deep, {
        velocity, gravity: element === 'fire' || element === 'holy' ? -0.8 : 3.5, life: 0.4 + Math.random() * 0.35,
        size: 0.2 + Math.random() * 0.22, spin: 3, additive: element !== 'void' && element !== 'nature',
      });
    }
  }

  /** A weapon arc across a target. */
  slash(at: THREE.Vector3, critical = false): void {
    this.emit('slash', at, critical ? '#ffe08a' : '#ffffff', { size: critical ? 1.5 : 1.05, grow: 1.2, life: 0.2 });
    this.burst(at, 'physical', critical ? 1 : 0.5);
  }

  /** Rising motes for healing and blessings. */
  rise(at: THREE.Vector3, element: Element): void {
    const [bright, deep] = ELEMENT_COLORS[element];
    this.flare(at, bright, 9);
    this.emit('ring', at, bright, { size: 0.4, grow: 1.8, life: 0.5 });
    for (let i = 0; i < 14 * this.amount; i++) {
      const angle = Math.random() * Math.PI * 2, radius = 0.15 + Math.random() * 0.3;
      this.emit(i % 2 ? 'star' : 'glow', at.clone().add(new THREE.Vector3(Math.cos(angle) * radius, -0.6 + Math.random() * 0.4, Math.sin(angle) * radius)),
        i % 3 ? bright : deep, { velocity: new THREE.Vector3(0, 0.8 + Math.random() * 0.9, 0), life: 0.6 + Math.random() * 0.5, size: 0.14 + Math.random() * 0.12 });
    }
  }

  /** Motes gathering around a caster. */
  gather(at: THREE.Vector3, element: Element): void {
    const [bright, deep] = ELEMENT_COLORS[element];
    this.flare(at, bright, 6);
    for (let i = 0; i < 12 * this.amount; i++) {
      const offset = new THREE.Vector3().randomDirection().multiplyScalar(0.75);
      this.emit('glow', at.clone().add(offset), i % 2 ? bright : deep, { velocity: offset.multiplyScalar(-2.2), life: 0.34, size: 0.16 });
    }
  }

  /** Send a projectile between two points. Resolves when it lands. */
  fly(from: THREE.Vector3, to: THREE.Vector3, element: Element, speed = 11): Promise<void> {
    const [bright, deep] = ELEMENT_COLORS[element];
    const length = from.distanceTo(to), arc = element === 'physical' ? length * 0.12 : 0;
    let travelled = 0;
    return new Promise(resolve => this.flights.push({
      step: delta => {
        travelled = Math.min(length, travelled + delta * speed);
        const t = length === 0 ? 1 : travelled / length;
        const at = from.clone().lerp(to, t);
        at.y += Math.sin(t * Math.PI) * arc;
        this.emit('glow', at, bright, { size: 0.34, life: 0.12 });
        this.emit(SPRITES[element], at, deep, { size: 0.24, life: 0.28, spin: 4, additive: element !== 'void' });
        this.flare(at, bright, 5);
        if (t < 1) return false;
        resolve();
        return true;
      },
    }));
  }

  /** Jagged lightning between two points. */
  bolt(from: THREE.Vector3, to: THREE.Vector3): void {
    const count = Math.max(4, Math.round(from.distanceTo(to) * 4));
    for (let i = 0; i <= count; i++) {
      const at = from.clone().lerp(to, i / count).add(new THREE.Vector3((Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.25));
      this.emit(i % 2 ? 'lightning' : 'glow', at, i % 2 ? '#fffbd0' : '#f0c33c', { size: 0.42, life: 0.16 + Math.random() * 0.14 });
    }
  }

  /** Dust at a unit's feet. */
  dust(at: THREE.Vector3): void {
    for (let i = 0; i < 3 * this.amount; i++)
      this.emit('smoke', at, '#c9b594', { velocity: new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.3, (Math.random() - 0.5) * 0.6), life: 0.35, size: 0.16, grow: 0.5, additive: false });
  }

  /** A word or number that floats up from a unit. */
  text(at: THREE.Vector3, value: string, kind: string): void {
    if (!this.words) return;
    const node = document.createElement('div');
    node.className = `floating ${kind}`;
    node.textContent = value;
    this.overlay.append(node);
    const lane = this.texts.filter(t => t.at.distanceTo(at) < 0.3 && t.age < 0.5).length;
    this.texts.push({ node, at: at.clone(), age: 0, lane });
  }

  update(delta: number, speed: number): void {
    const step = delta * speed;
    this.light.intensity = Math.max(0, this.light.intensity - this.light.intensity * step * 7);
    for (let i = this.flights.length - 1; i >= 0; i--) if (this.flights[i].step(step)) this.flights.splice(i, 1);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += step;
      if (p.age >= p.life) { p.sprite.material.dispose(); p.sprite.removeFromParent(); this.particles.splice(i, 1); continue; }
      p.velocity.y -= p.gravity * step;
      p.sprite.position.addScaledVector(p.velocity, step);
      p.sprite.scale.setScalar(p.size + p.grow * p.age);
      p.sprite.material.rotation += p.spin * step;
      // Fade in steps, to stay in keeping with the pixel art.
      p.sprite.material.opacity = Math.ceil((1 - p.age / p.life) * 4) / 4;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.age += delta * Math.min(speed, 1.6);
      if (t.age > 1.15) { t.node.remove(); this.texts.splice(i, 1); continue; }
      const { x, y } = this.stage.project(t.at);
      const pop = Math.min(1, t.age * 9);
      t.node.style.transform = `translate(-50%, -50%) translate(${Math.round(x)}px, ${Math.round(y - 14 - t.lane * 24 - 34 * (1 - (1 - Math.min(1, t.age)) ** 3))}px) scale(${0.6 + pop * 0.4})`;
      t.node.style.opacity = t.age > 0.85 ? String(1 - (t.age - 0.85) / 0.3) : '1';
    }
  }
}
