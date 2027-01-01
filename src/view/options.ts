import { h } from './dom';
import { installRows } from './install';
import { openLegal } from './legal';
import type { Grade } from './pixels';
import { closeDialog, heading, openDialog } from './sheets';
import type { SceneOptions } from './stage';
import { usingTouch } from './touch';

export interface Settings extends SceneOptions {
  effects: number;
  music: number;
  speed: number;
  /** Amount of particles in spells and hits. */
  particles: number;
  names: 'all' | 'active' | 'none';
  bars: 'all' | 'hurt' | 'none';
  words: boolean;
  /** Size of menus and text. */
  scale: number;
  /** Highest frame rate, 0 for no limit. */
  frames: number;
  counter: boolean;
  /** Which set of presets the options were saved with. */
  look: number;
}

const PICTURE = { shading: 4, shadows: 'hard', shadowSize: 2048, levels: 26, dither: 0.85, outline: 1, glow: 0.5, scenery: true, air: true, motion: true, particles: 1 } as const;
/** Bundles of the options that decide how the picture looks and how hard the computer works. */
const PRESETS = {
  Smooth: { text: 'Full resolution, soft edges', values: { ...PICTURE, pixel: 1, shading: 24, shadows: 'soft', shadowSize: 4096, levels: 255, dither: 0, outline: 0.6, particles: 1.7 } },
  Painterly: { text: 'Large pixels, painted colours', values: { ...PICTURE, pixel: 0 } },
  Fast: { text: 'For slow computers', values: { ...PICTURE, pixel: 4, shading: 3, shadows: 'off', shadowSize: 1024, glow: 0, scenery: false, air: false, motion: false, particles: 0.4 } },
} satisfies Record<string, { text: string; values: Partial<Settings> }>;
type Preset = keyof typeof PRESETS;

export const DEFAULTS: Settings = {
  ...PRESETS.Smooth.values, grade: 'painterly', brightness: 1, contrast: 1, saturation: 1, vignette: 0.2, surface: 0,
  tiles: 1, palette: 'standard', shake: 1, pitch: 33,
  effects: 0.7, music: 0.35, speed: 1, names: 'all', bars: 'all', words: true, scale: 1, frames: 0, counter: false, look: 2,
};

/** Presets of the first look. Painterly was the default, so a save that has one untouched never chose against Smooth. */
const RETIRED: Partial<Settings>[] = [
  PRESETS.Painterly.values,
  { ...PICTURE, pixel: 4, shading: 3, shadowSize: 1024, levels: 12, glow: 0 },
  { ...PICTURE, pixel: 2, shading: 6, shadows: 'soft', shadowSize: 4096, levels: 48, dither: 0.4, particles: 1.7 },
];
const matches = (settings: Settings, values: Partial<Settings>) => Object.entries(values).every(([key, value]) => settings[key as keyof Settings] === value);

/** Saved options over the defaults. Anything unknown or of the wrong type is ignored. */
export function readSettings(saved: Record<string, unknown> = {}): Settings {
  const known = Object.entries(saved).filter(([key, value]) => key in DEFAULTS && typeof value === typeof DEFAULTS[key as keyof Settings]);
  if (known.length === 0 || 'look' in saved) return { ...DEFAULTS, ...Object.fromEntries(known) };
  const old: Settings = { ...DEFAULTS, ...PRESETS.Painterly.values, ...Object.fromEntries(known) };
  return RETIRED.some(values => matches(old, values)) ? { ...old, ...PRESETS.Smooth.values } : old;
}

type Tab = 'Graphics' | 'Interface' | 'Sound' | 'Controls';
let tab: Tab = 'Graphics';
/** Whether the finer graphics options are unfolded. */
let advanced = false;

const KEYS: [string, string][] = [
  ['1 to 9', 'Open a menu, then choose from it'], ['Space', 'Begin the battle or end the turn'], ['Esc', 'Go back or cancel aiming'], ['Left click', 'Aim, Strike a foe in reach or walk'],
  ['Shift + click', 'Split shards, or aim both rays at one foe'], ['Right drag', 'Move the camera'], ['Wheel', 'Zoom'], ['Q, E', 'Turn the camera'], ['R', 'Overhead view'],
  ['Home', 'Reset the camera'], ['F', 'Full screen'], ['O', 'Options'],
];

const TOUCHES: [string, string][] = [
  ['Tap', 'Look at a tile, or read about an action'], ['Tap again', 'Act there, or choose the action'], ['Hold', 'Everything about a creature'], ['Drag', 'Move the camera, or a hero before the battle'],
  ['Pinch', 'Zoom'], ['Twist', 'Turn the camera'],
];

export const toggleFullScreen = (): void => {
  void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch(() => {});
};

/** Every option, in a drawer that leaves the board visible so changes show at once. */
export function openOptions(settings: Settings, onChange: () => void): void {
  type Key<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];
  const set = <K extends keyof Settings>(key: K, value: Settings[K], redraw = false) => { settings[key] = value; onChange(); if (redraw) draw(); else markPreset(); };
  const active = () => (Object.keys(PRESETS) as Preset[]).find(name => matches(settings, PRESETS[name].values));
  const markPreset = () => { const now = active(); for (const b of document.querySelectorAll<HTMLElement>('.presets button')) b.classList.toggle('on', b.dataset.name === now); };

  const slider = (label: string, key: Key<number>, min: number, max: number, step: number, show: (value: number) => string) => {
    const output = h('output', {}, show(settings[key]));
    return h('label', { className: 'option' }, h('span', {}, label), h('input', {
      type: 'range', min, max, step, value: settings[key],
      onInput: (e: Event) => { const value = Number((e.target as HTMLInputElement).value); output.textContent = show(value); set(key, value); },
    }), output);
  };
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const share = (label: string, key: Key<number>, min = 0, max = 1) => slider(label, key, min, max, 0.05, percent);
  /** A row of buttons, one per choice. */
  const choice = <K extends keyof Settings>(label: string, key: K, options: [string, Settings[K]][]) => h('div', { className: 'option choice', role: 'group', ariaLabel: label }, h('span', {}, label),
    h('div', { className: 'segments' }, options.map(([text, value]) => h('button', {
      className: settings[key] === value ? 'on' : '', ariaPressed: String(settings[key] === value), onClick: () => set(key, value, true),
    }, text))));
  const list = <K extends keyof Settings>(label: string, key: K, options: [string, Settings[K]][]) => h('label', { className: 'option' }, h('span', {}, label),
    h('select', { onChange: (e: Event) => set(key, options[(e.target as HTMLSelectElement).selectedIndex][1]) },
      options.map(([text, value]) => h('option', { selected: settings[key] === value }, text))));
  const toggle = (label: string, key: Key<boolean>) => h('label', { className: 'option switch' }, h('span', {}, label),
    h('input', { type: 'checkbox', checked: settings[key], onChange: (e: Event) => set(key, (e.target as HTMLInputElement).checked) }));
  const group = (title: string, ...rows: HTMLElement[]) => h('section', {}, h('h3', {}, title), rows);

  const pages: Record<Tab, () => HTMLElement[]> = {
    Graphics: () => [
      h('section', { className: 'presets' }, h('h3', {}, 'Preset'), h('div', {}, Object.entries(PRESETS).map(([name, { text, values }]) => {
        const button = h('button', { onClick: () => { Object.assign(settings, values); onChange(); draw(); } }, h('b', {}, name), h('small', {}, text));
        button.dataset.name = name;
        return button;
      }))),
      h('details', { className: 'advanced', open: advanced, onToggle: (e: Event) => { advanced = (e.target as HTMLDetailsElement).open; } }, h('summary', {}, 'Advanced'),
        group('Pixels and colour',
          list('Pixel size', 'pixel', [['Suit the window', 0], ['1, full resolution', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['8', 8]]),
          list('Colours', 'levels', [['All', 255], ['Many', 48], ['Painted', 26], ['Few', 12], ['Very few', 7]]),
          choice('Dithering', 'dither', [['Off', 0], ['Light', 0.4], ['Normal', 0.85], ['Heavy', 1]]),
          choice('Outlines', 'outline', [['Off', 0], ['Soft', 0.6], ['Strong', 1]]),
          list('Colour mood', 'grade', [['Painterly', 'painterly'], ['Natural', 'natural'], ['Golden hour', 'sunset'], ['Moonlit', 'moonlit'], ['Old parchment', 'parchment'], ['Ink', 'ink']] as [string, Grade][]),
          share('Brightness', 'brightness', 0.6, 1.5), share('Contrast', 'contrast', 0.6, 1.5), share('Saturation', 'saturation', 0, 1.6),
          choice('Surface', 'surface', [['Plain', 0], ['Canvas', 1], ['Scanlines', 2]])),
        group('Light',
          choice('Shading', 'shading', [['2 tones', 2], ['3', 3], ['4', 4], ['6', 6], ['Smooth', 24]]),
          choice('Shadows', 'shadows', [['Off', 'off'], ['Hard', 'hard'], ['Soft', 'soft']]),
          choice('Shadow detail', 'shadowSize', [['Low', 1024], ['Medium', 2048], ['High', 4096]]),
          share('Glow', 'glow'), share('Dark corners', 'vignette')),
        group('Scene',
          toggle('Scenery around the board', 'scenery'), toggle('Weather and drifting motes', 'air'), toggle('Moving sky and water', 'motion'),
          choice('Spell particles', 'particles', [['Few', 0.4], ['Normal', 1], ['Many', 1.7]]),
          share('Screen shake', 'shake'), slider('Camera angle', 'pitch', 22, 55, 1, value => `${value}°`)),
        group('Performance',
          choice('Frame limit', 'frames', [['None', 0], ['60', 60], ['30', 30]]), toggle('Show frame rate', 'counter'))),
    ],
    Interface: () => [
      group('Menus', choice('Menu size', 'scale', [['Small', 0.85], ['Normal', 1], ['Large', 1.15], ['Huge', 1.3]]),
        ...(document.fullscreenEnabled ? [h('div', { className: 'option' }, h('span', {}, 'Full screen'), h('button', { className: 'plain-button', onClick: toggleFullScreen }, 'Turn on or off'))] : []), ...installRows()),
      group('Board', share('Tile highlights', 'tiles', 0.4, 1.4),
        choice('Tile and team colours', 'palette', [['Standard', 'standard'], ['Colour-blind safe', 'safe']])),
      group('Units', choice('Names', 'names', [['Everyone', 'all'], ['Acting unit', 'active'], ['Off', 'none']]),
        choice('Health bars', 'bars', [['Everyone', 'all'], ['Wounded', 'hurt'], ['Off', 'none']]), toggle('Damage numbers and words', 'words')),
      group('Pace', choice('Animation speed', 'speed', [['Slow', 0.7], ['Normal', 1], ['Fast', 1.8], ['Very fast', 4]])),
    ],
    Sound: () => [group('Volume', share('Sound effects', 'effects'), share('Music', 'music'))],
    Controls: () => {
      const touch = ['Touch', TOUCHES] as const, keys = ['Mouse and keyboard', KEYS] as const;
      return (usingTouch() ? [touch, keys] : [keys, touch]).map(([title, rows]) => group(title, h('dl', { className: 'keys' }, rows.map(([what, does]) => h('div', {}, h('dt', {}, what), h('dd', {}, does))))));
    },
  };

  const draw = () => {
    const scroll = document.querySelector('.options-body')?.scrollTop ?? 0;
    openDialog('sheet options', heading('Options'),
      h('div', { className: 'tabs', role: 'tablist' }, (Object.keys(pages) as Tab[]).map(name =>
        h('button', { className: name === tab ? 'on' : '', role: 'tab', ariaSelected: String(name === tab), onClick: () => { tab = name; draw(); document.querySelector('.options-body')!.scrollTop = 0; } }, name))),
      h('div', { className: 'options-body' }, pages[tab]()),
      h('footer', { className: 'sheet-foot' }, h('button', { onClick: () => { Object.assign(settings, DEFAULTS); onChange(); draw(); } }, 'Reset all options'), h('button', { onClick: () => openLegal(draw) }, 'Legal and credits'), h('span', { className: 'spacer' }),
        h('button', { className: 'primary', onClick: closeDialog }, 'Done')));
    document.querySelector('.options-body')!.scrollTop = scroll;
    markPreset();
  };
  draw();
}
