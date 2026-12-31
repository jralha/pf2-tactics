import { expect, test } from 'vitest';
import { DEFAULTS, readSettings } from '../src/view/options';

const PAINTERLY = { pixel: 0, shading: 4, shadows: 'hard', shadowSize: 2048, levels: 26, dither: 0.85, outline: 1, particles: 1 };

test('the smooth look is the default', () => {
  expect(readSettings()).toEqual(DEFAULTS);
  expect(DEFAULTS).toMatchObject({ pixel: 1, levels: 255, dither: 0, shadows: 'soft' });
});

test('an older save with an untouched preset moves to the smooth look once', () => {
  const moved = readSettings({ ...PAINTERLY, music: 0.1 });
  expect(moved).toEqual({ ...DEFAULTS, music: 0.1 });
  expect(readSettings({ ...moved, ...PAINTERLY })).toMatchObject(PAINTERLY);
});

test('an older save with its own graphics, or the Fast preset, keeps them', () => {
  expect(readSettings({ ...PAINTERLY, levels: 48 })).toMatchObject({ ...PAINTERLY, levels: 48 });
  expect(readSettings({ ...PAINTERLY, pixel: 4, shading: 3, shadows: 'off', shadowSize: 1024, glow: 0, scenery: false, air: false, motion: false, particles: 0.4 })).toMatchObject({ pixel: 4, shadows: 'off' });
});
