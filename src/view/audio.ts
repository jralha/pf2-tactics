import sounds from '../data/audio.json';
import { assetUrl } from './assets';

const FILES = sounds as Record<string, string[]>;
/** What browsers accept as the player's go-ahead for sound. */
const UNLOCKS = ['pointerdown', 'pointerup', 'keydown'];
const MUSIC = Object.keys(FILES).filter(name => name.startsWith('music'));

/** Sound effects and looping music. Nothing plays until the first click, as browsers require. */
export class Audio {
  private context?: AudioContext;
  private effects?: GainNode;
  /** The volume of the music. Phones ignore the volume of the player itself. */
  private level?: GainNode;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly music = new window.Audio();
  private wanted = '';
  effectsVolume = 0.7;
  musicVolume = 0.35;

  constructor() {
    this.music.loop = true;
    const unlock = () => {
      this.context ??= new AudioContext();
      this.effects ??= new GainNode(this.context, { gain: this.effectsVolume });
      this.effects.connect(this.context.destination);
      if (!this.level) {
        this.level = new GainNode(this.context, { gain: this.musicVolume });
        this.context.createMediaElementSource(this.music).connect(this.level).connect(this.context.destination);
        this.music.volume = 1;
      }
      if (this.wanted && !document.hidden) void this.music.play().catch(() => {});
      // A finger only counts once it lifts, so the first event may not be enough.
      void this.context.resume().then(() => { for (const type of UNLOCKS) window.removeEventListener(type, unlock); });
    };
    for (const type of UNLOCKS) window.addEventListener(type, unlock);
    // A game in the background of a phone falls silent.
    document.addEventListener('visibilitychange', () => {
      if (!this.context) return;
      if (document.hidden) { this.music.pause(); void this.context.suspend(); }
      else { void this.context.resume(); if (this.wanted) void this.music.play().catch(() => {}); }
    });
  }

  setVolumes(effects: number, music: number): void {
    this.effectsVolume = effects;
    this.musicVolume = music;
    if (this.effects) this.effects.gain.value = effects;
    if (this.level) this.level.gain.value = music; else this.music.volume = music;
  }

  /** Start the battle music for a party level. */
  playMusic(level: number): void {
    if (MUSIC.length === 0) return;
    const file = FILES[MUSIC[level % MUSIC.length]][0];
    if (file === this.wanted) return;
    this.wanted = file;
    this.music.src = assetUrl(file);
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
