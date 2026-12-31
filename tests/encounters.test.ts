import { describe, expect, test } from 'vitest';
import { BUDGETS, DIFFICULTIES, MAX_LEVEL, rostersFor } from '../src/rules/bestiary';
import { Encounter } from '../src/rules/encounter';
import models from '../src/data/models.json';
import { MAPS } from './support/play';

const LEVELS = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1);

describe.each(LEVELS)('level %i encounters', level => {
  test('there are three different ones for each difficulty, within budget', () => {
    for (const difficulty of DIFFICULTIES) {
      const rosters = rostersFor(level, difficulty);
      expect(new Set(rosters.map(r => r.title)).size).toBe(3);
      expect(new Set(rosters.map(r => r.enemies.map(m => m.speciesName).join())).size).toBe(3);
      for (const r of rosters) {
        expect(Math.abs(r.totalXp - BUDGETS[difficulty]), r.title).toBeLessThanOrEqual(10);
        for (const m of r.enemies) expect(Math.abs(m.level - level), `${r.title}: ${m.name}`).toBeLessThanOrEqual(4);
      }
    }
  });
  test('each difficulty has battlefields where every fight starts on open ground', () => {
    for (const difficulty of DIFFICULTIES) {
      const starts = rostersFor(level, difficulty).flatMap((_, i) => {
        const units = new Encounter(level, 1, {}, undefined, difficulty, i).order;
        expect(new Set(units.map(u => u.at)).size).toBe(units.length);
        return units.map(u => u.at);
      });
      const fits = MAPS.filter(map => !map.cells.some(c => c.obstacle && starts.some(s => s.x === c.x && s.y === c.y)));
      expect(fits.length).toBeGreaterThanOrEqual(3);
    }
  });
});

test('every creature has a model', () => {
  const known = JSON.stringify(models);
  for (const level of LEVELS) for (const d of DIFFICULTIES) for (const r of rostersFor(level, d)) for (const m of r.enemies) expect(known).toContain(`"${m.speciesName}"`);
});
