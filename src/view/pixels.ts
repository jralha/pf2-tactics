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
varying vec2 vUv;

float depthAt(vec2 offset) { return texture2D(tDepth, vUv + offset * texel).r * depthRange; }

float bayer(vec2 p) {
  vec2 q = mod(p, 4.0);
  float a = mod(q.x, 2.0) * 2.0 + mod(q.y, 2.0) * 3.0 - 4.0 * mod(q.x, 2.0) * mod(q.y, 2.0);
  vec2 h = floor(q / 2.0);
  float b = h.x * 2.0 + h.y * 3.0 - 4.0 * h.x * h.y;
  return (a * 4.0 + b) / 16.0;
}

void main() {
  vec3 color = texture2D(tColor, vUv).rgb;
  float here = depthAt(vec2(0.0));
  float nearest = min(min(depthAt(vec2(1.0, 0.0)), depthAt(vec2(-1.0, 0.0))), min(depthAt(vec2(0.0, 1.0)), depthAt(vec2(0.0, -1.0))));
  float edge = smoothstep(0.35, 0.6, here - nearest) * step(here, depthRange * 0.98);
  color = mix(color, color * vec3(0.30, 0.24, 0.30), edge);

  // Warm lights, violet shadows and a slight fade, like gouache on toned paper.
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  color = mix(color * vec3(0.93, 0.90, 1.07), color * vec3(1.06, 1.01, 0.91), smoothstep(0.12, 0.62, luma));
  color = mix(vec3(luma), color, 0.94);
  color = pow(max(color, 0.0), vec3(0.94));

  float levels = 26.0;
  color = floor(color * levels + bayer(gl_FragCoord.xy) * 0.85 + 0.08) / levels;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Renders the scene at a low resolution and enlarges it with hard pixels. */
export class PixelRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly screen: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad = new THREE.Scene();
  /** Screen pixels per art pixel. */
  scale = 3;
  /** Lines of art pixels to aim for. Fewer lines give bigger pixels. */
  lines = 420;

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
      },
    }));
    this.quad.add(this.screen);
  }

  /** Fit the canvas to its element. Returns the aspect ratio. */
  resize(): number {
    const ratio = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth * ratio, height = this.canvas.clientHeight * ratio;
    this.scale = Math.max(1, Math.round(height / this.lines));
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
    const target = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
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
