import * as THREE from 'three';

/** What drifts through the air: how fast it falls, how far it sways, how many bits and their colours. */
export interface AirKind { fall: number; sway: number; count: number; size: number; colors: string[] }
export const AIR: Record<string, AirKind> = {
  leaves: { fall: 0.5, sway: 0.9, count: 34, size: 2, colors: ['#c9a24a', '#8fae4e', '#d47a3c'] },
  pollen: { fall: -0.06, sway: 0.35, count: 60, size: 1, colors: ['#fff3b8', '#ffe28a'] },
  motes: { fall: -0.1, sway: 0.25, count: 54, size: 1, colors: ['#c8b0ff', '#8fe0ff', '#f2dcff'] },
  dust: { fall: 0.08, sway: 0.2, count: 60, size: 1, colors: ['#d8cdb4', '#a9b7a8'] },
  spray: { fall: 0.25, sway: 0.7, count: 50, size: 1, colors: ['#ffffff', '#cdeef5'] },
  embers: { fall: -0.7, sway: 0.5, count: 70, size: 2, colors: ['#ff9a3c', '#ffd06a', '#e2521f'] },
  snow: { fall: 0.75, sway: 0.5, count: 150, size: 2, colors: ['#ffffff', '#e3eef8'] },
  sparks: { fall: 0.9, sway: 0.25, count: 36, size: 1, colors: ['#ffd98a', '#ffae45'] },
};

/** A soft round dot, for the smooth look. */
let dot: THREE.Texture | undefined;
function softDot(): THREE.Texture {
  if (dot) return dot;
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d')!;
  canvas.width = canvas.height = 32;
  const fade = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  fade.addColorStop(0, '#ffffff');
  fade.addColorStop(0.45, 'rgba(255,255,255,0.85)');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = fade;
  c.fillRect(0, 0, 32, 32);
  return (dot = new THREE.CanvasTexture(canvas));
}

const LOW = -1, HIGH = 6, EDGE = -2;

/** Leaves, snow, embers and dust over the battlefield. */
export class Air {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private seeds: number[][] = [];

  constructor(private readonly kind: AirKind, private readonly width: number, private readonly depth: number) {
    const colors: number[] = [], color = new THREE.Color(), count = Math.round(kind.count * (width * depth) / 100);
    for (let i = 0; i < count; i++) {
      this.seeds.push([Math.random(), Math.random(), Math.random(), 0.6 + Math.random() * 0.8]);
      color.set(kind.colors[i % kind.colors.length]);
      colors.push(color.r, color.g, color.b);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.points = new THREE.Points(geometry, new THREE.PointsMaterial({ size: kind.size, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
    this.points.frustumCulled = false;
  }

  /** `scale` keeps the bits visible when the picture is drawn at a high resolution. */
  update(time: number, scale: number, smooth: boolean): void {
    const { fall, sway } = this.kind, height = HIGH - LOW, positions = this.points.geometry.getAttribute('position');
    const { material } = this.points, map = smooth ? softDot() : null;
    if (material.map !== map) { material.map = map; material.needsUpdate = true; }
    material.size = this.kind.size * scale * (smooth ? 1.5 : 1);
    this.seeds.forEach(([x, y, z, pace], i) => {
      const drop = (((y * height - time * fall * pace) % height) + height) % height;
      const phase = time * pace + x * 40;
      positions.setXYZ(i, EDGE + x * (this.width + 4) + Math.sin(phase) * sway, LOW + drop, EDGE + z * (this.depth + 4) + Math.cos(phase * 0.8) * sway);
    });
    positions.needsUpdate = true;
  }

  dispose(): void { this.points.geometry.dispose(); this.points.material.dispose(); this.points.removeFromParent(); }
}
