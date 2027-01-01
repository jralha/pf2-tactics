import * as THREE from 'three';

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Outlines, painterly colour grade and ordered dithering, all at the low resolution. */
const FRAGMENT = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 texel;
uniform float depthRange;
uniform float levels, dither, outline, brightness, contrast, saturation, vignette, glow, mono;
uniform vec3 shadowTint, lightTint;
uniform int surface;
uniform bool smoothed;
varying vec2 vUv;

float depthAt(vec2 offset) { return texture2D(tDepth, vUv + offset * texel).r * depthRange; }

float bayer(vec2 p) {
  vec2 q = mod(p, 4.0);
  float a = mod(q.x, 2.0) * 2.0 + mod(q.y, 2.0) * 3.0 - 4.0 * mod(q.x, 2.0) * mod(q.y, 2.0);
  vec2 h = floor(q / 2.0);
  float b = h.x * 2.0 + h.y * 3.0 - 4.0 * h.x * h.y;
  return (a * 4.0 + b) / 16.0;
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec3 color = texture2D(tColor, vUv).rgb;

  // Bright pixels bleed a little light into their neighbours.
  if (glow > 0.0) {
    vec3 light = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float turn = float(i) * 2.4;
      vec3 near = texture2D(tColor, vUv + vec2(cos(turn), sin(turn)) * (1.0 + float(i) * 0.6) * texel).rgb;
      light += max(near - 0.72, 0.0) * (1.0 - float(i) / 14.0);
    }
    color += light * glow * 0.22;
  }

  float here = depthAt(vec2(0.0));
  float edge = 0.0;
  if (smoothed) {
    // Counting the nearer neighbours fades the line at both sides, so slanted outlines have no steps.
    for (int i = 0; i < 8; i++) {
      float turn = float(i) * 0.7854;
      edge += smoothstep(0.35, 0.6, here - depthAt(vec2(cos(turn), sin(turn)) * 1.4));
    }
    edge = min(edge / 4.0, 1.0);
  } else {
    float nearest = min(min(depthAt(vec2(1.0, 0.0)), depthAt(vec2(-1.0, 0.0))), min(depthAt(vec2(0.0, 1.0)), depthAt(vec2(0.0, -1.0))));
    edge = smoothstep(0.35, 0.6, here - nearest);
  }
  edge *= step(here, depthRange * 0.98);
  color = mix(color, color * vec3(0.30, 0.24, 0.30), edge * outline);

  // One tint for shadows and one for lights, like gouache on toned paper.
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  color = mix(color * shadowTint, color * lightTint, smoothstep(0.12, 0.62, luma));
  color = mix(vec3(luma) * mix(vec3(1.0), lightTint, mono), color, saturation * (1.0 - mono));
  color = pow(max(color, 0.0), vec3(0.94));
  color = max((color - 0.35) * contrast + 0.35, 0.0) * brightness;

  vec2 middle = vUv - 0.5;
  color *= 1.0 - vignette * smoothstep(0.18, 0.62, dot(middle, middle) * 1.6);
  if (surface == 1) color *= 0.93 + 0.14 * hash(floor(gl_FragCoord.xy * vec2(0.5, 1.0))) * hash(floor(gl_FragCoord.xy * vec2(1.0, 0.5)) + 7.0) * 2.0;
  if (surface == 2) color *= mod(gl_FragCoord.y, 2.0) < 1.0 ? 0.8 : 1.06;

  // Small palettes need evenly spaced tones to the eye, or the dark ones turn to speckles.
  bool few = levels < 20.0;
  if (few) color = sqrt(color);
  color = floor(color * levels + bayer(gl_FragCoord.xy) * dither + 0.5 - dither * 0.494) / levels;
  if (few) color *= color;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Shadow tint, light tint and whether colour is dropped altogether. */
export const MOOD_GRADES = {
  painterly: { shadow: [0.93, 0.90, 1.07], light: [1.06, 1.01, 0.91], mono: 0 },
  natural: { shadow: [1, 1, 1], light: [1, 1, 1], mono: 0 },
  sunset: { shadow: [0.92, 0.80, 1.02], light: [1.18, 0.98, 0.76], mono: 0 },
  moonlit: { shadow: [0.62, 0.74, 1.05], light: [0.80, 0.92, 1.14], mono: 0 },
  parchment: { shadow: [1, 1, 1], light: [1.14, 1.0, 0.78], mono: 1 },
  ink: { shadow: [1, 1, 1], light: [1, 1, 1], mono: 1 },
} as const;
export type Grade = keyof typeof MOOD_GRADES;

export interface PictureOptions {
  /** Size of an art pixel in screen pixels, 0 to suit the window. */
  pixel: number;
  /** Shades per colour channel. */
  levels: number;
  dither: number;
  outline: number;
  grade: Grade;
  brightness: number;
  contrast: number;
  saturation: number;
  vignette: number;
  glow: number;
  /** 0 none, 1 canvas grain, 2 scanlines. */
  surface: number;
}

/** Rows of art pixels when their size follows the window. */
const AUTO_LINES = 420;

/** Renders the scene at a low resolution and enlarges it with hard pixels, or at full resolution with soft edges. */
export class PixelRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly screen: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Scene();
  /** Screen pixels per art pixel. */
  scale = 3;
  private pixel = 0;

  /** Whether the picture is drawn at full resolution, without visible pixels. */
  get smooth(): boolean { return this.pixel === 1; }

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    const depthTexture = new THREE.DepthTexture(1, 1);
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType, depthTexture,
    });
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: this.target.texture }, tDepth: { value: depthTexture },
        texel: { value: new THREE.Vector2() }, depthRange: { value: 1 },
        levels: { value: 26 }, dither: { value: 0.85 }, outline: { value: 1 }, brightness: { value: 1 }, contrast: { value: 1 }, saturation: { value: 0.94 },
        vignette: { value: 0 }, glow: { value: 0 }, mono: { value: 0 }, surface: { value: 0 }, smoothed: { value: false },
        shadowTint: { value: new THREE.Vector3(1, 1, 1) }, lightTint: { value: new THREE.Vector3(1, 1, 1) },
      },
    }));
    this.quad.add(this.screen);
  }

  /** Change how the finished picture is treated. Call resize afterwards. */
  setPicture(options: PictureOptions): void {
    const { uniforms } = this.screen.material, { shadow, light, mono } = MOOD_GRADES[options.grade];
    this.pixel = options.pixel;
    uniforms.smoothed.value = this.smooth;
    const samples = this.smooth ? 4 : 0;
    if (this.target.samples !== samples) { this.target.samples = samples; this.target.dispose(); }
    for (const key of ['levels', 'dither', 'outline', 'brightness', 'contrast', 'vignette', 'glow', 'surface'] as const) uniforms[key].value = options[key];
    // The house style is slightly faded, so 1 on the slider means 0.94.
    uniforms.saturation.value = options.saturation * 0.94;
    uniforms.mono.value = mono;
    uniforms.shadowTint.value.set(...shadow);
    uniforms.lightTint.value.set(...light);
  }

  /** Fit the canvas to its element. Returns the aspect ratio. */
  resize(): number {
    const ratio = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth * ratio, height = this.canvas.clientHeight * ratio;
    this.scale = Math.max(1, Math.round(this.pixel > 0 ? this.pixel * ratio : height / AUTO_LINES));
    // Phones have few but fine pixels, so the smooth look draws up to two for each of theirs.
    if (this.smooth && this.canvas.clientWidth * this.canvas.clientHeight < 600_000) this.scale = ratio / Math.min(ratio, 2);
    const w = Math.max(1, Math.ceil(width / this.scale)), h = Math.max(1, Math.ceil(height / this.scale));
    // The canvas itself stays low-resolution; CSS enlarges it with image-rendering: pixelated.
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.target.setSize(w, h);
    this.screen.material.uniforms.texel.value.set(1 / w, 1 / h);
    return w / h;
  }

  render(scene: THREE.Scene, camera: THREE.OrthographicCamera): void {
    this.screen.material.uniforms.depthRange.value = camera.far - camera.near;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quad, this.flat);
  }

  /** Draw a scene into a small image, for portraits. */
  snapshot(scene: THREE.Scene, camera: THREE.Camera, size: number): string {
    const target = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, samples: this.smooth ? 4 : 0 });
    target.texture.colorSpace = THREE.SRGBColorSpace;
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    const pixels = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
    this.renderer.setRenderTarget(null);
    target.dispose();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) image.data.set(pixels.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }
}
