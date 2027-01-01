import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Gestures, type TouchActions } from '../src/view/touch';

let log: string[], picks: boolean, gestures: Gestures;
beforeEach(() => {
  vi.useFakeTimers();
  log = [];
  picks = false;
  const note = (name: string) => (...values: number[]) => { log.push([name, ...values.map(v => Math.round(v * 100) / 100)].join(' ')); };
  const actions: TouchActions = {
    press: () => picks, carry: note('carry'), release: note('release'), abandon: note('abandon'), tap: note('tap'), hold: note('hold'), pan: note('pan'), pinch: note('pinch'), twist: note('twist'),
  };
  gestures = new Gestures(actions);
});
afterEach(() => { vi.useRealTimers(); });

test('a short press taps, even when the finger slips a little', () => {
  gestures.down(1, 100, 100);
  gestures.move(1, 104, 103);
  gestures.up(1, 104, 103);
  vi.advanceTimersByTime(2000);
  expect(log).toEqual(['tap 104 103']);
});

test('a long press holds once and does not tap', () => {
  gestures.down(1, 100, 100);
  vi.advanceTimersByTime(600);
  gestures.move(1, 160, 100);
  gestures.up(1, 160, 100);
  expect(log).toEqual(['hold 100 100']);
});

test('a drag moves the camera by as much as the finger', () => {
  gestures.down(1, 100, 100);
  gestures.move(1, 120, 100);
  gestures.move(1, 125, 110);
  vi.advanceTimersByTime(2000);
  gestures.up(1, 125, 110);
  expect(log).toEqual(['pan 20 0', 'pan 5 10']);
});

test('a drag that starts on a hero carries the hero', () => {
  picks = true;
  gestures.down(1, 100, 100);
  gestures.move(1, 140, 100);
  gestures.up(1, 150, 100);
  expect(log).toEqual(['carry 140 100', 'release 150 100']);
});

test('a second finger puts a carried hero back and zooms instead', () => {
  picks = true;
  gestures.down(1, 100, 100);
  gestures.move(1, 120, 100);
  gestures.down(2, 220, 100);
  gestures.move(2, 320, 100);
  gestures.up(2, 320, 100);
  gestures.up(1, 120, 100);
  expect(log).toEqual(['carry 120 100', 'abandon', 'pan 50 0', 'pinch 2 220 100']);
});

test('a twist turns the view once, and a small one does nothing', () => {
  const twist = (degrees: number) => {
    gestures.down(1, 200, 200);
    gestures.down(2, 300, 200);
    for (let d = 2; d <= degrees; d += 2) gestures.move(2, 200 + 100 * Math.cos((d * Math.PI) / 180), 200 + 100 * Math.sin((d * Math.PI) / 180));
    gestures.up(2, 0, 0);
    gestures.up(1, 0, 0);
    return log.splice(0).filter(line => line.startsWith('twist'));
  };
  expect(twist(20)).toEqual([]);
  expect(twist(60)).toEqual(['twist 1']);
});

test('a finger the browser takes away does nothing more', () => {
  gestures.down(1, 100, 100);
  gestures.cancel(1);
  gestures.up(1, 100, 100);
  vi.advanceTimersByTime(2000);
  expect(log).toEqual([]);
});
