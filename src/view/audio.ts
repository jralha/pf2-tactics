import sounds from '../data/audio.json';
import { assetUrl } from './assets';

const FILES = sounds as Record<string, string[]>;
const MUSIC = Object.keys(FILES).filter(name => name.startsWith('music'));

/** Sound effects and looping music. Nothing plays until the first click, as browsers require. */
export class Audio {
  private context?: AudioContext;
  private effects?: GainNode;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly music = new window.Audio();
  private wanted = '';
  effectsVolume = 0.7;
  musicVolume = 0.35;

  constructor() {
    this.music.loop = true;
    const unlock = () => {
      this.context ??= new AudioContext();
      void this.context.resume();
      this.effects ??= new GainNode(this.context, { gain: this.effectsVolume });
      this.effects.connect(this.context.destination);
      if (this.wanted) void this.music.play().catch(() => {});
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
  }

  setVolumes(effects: number, music: number): void {
    this.effectsVolume = effects;
    this.musicVolume = music;
    if (this.effects) this.effects.gain.value = effects;
    this.music.volume = music;
  }

  /** Start the battle music for a party level. */
  playMusic(level: number): void {
    if (MUSIC.length === 0) return;
    const file = FILES[MUSIC[level % MUSIC.length]][0];
    if (file === this.wanted) return;
    this.wanted = file;
    this.music.src = assetUrl(file);
    this.music.volume = this.musicVolume;
    if (this.context) void this.music.play().catch(() => {});
  }

  play(name: string, volume = 1): void {
    const { context, effects } = this;
    const files = FILES[name];
    if (!context || !effects || !files?.length || this.effectsVolume === 0) return;
    const file = files[Math.floor(Math.random() * files.length)];
    let buffer = this.buffers.get(file);
    if (!buffer) {
      buffer = fetch(assetUrl(file)).then(r => r.arrayBuffer()).then(data => context.decodeAudioData(data)).catch(() => null);
      this.buffers.set(file, buffer);
    }
    void buffer.then(data => {
      if (!data) return;
      const source = new AudioBufferSourceNode(context, { buffer: data, playbackRate: 0.95 + Math.random() * 0.1 });
      source.connect(new GainNode(context, { gain: volume })).connect(effects);
      source.start();
    });
  }
}
