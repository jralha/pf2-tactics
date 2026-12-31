import { describe, expect, test } from 'vitest';
import { BUDGETS, DIFFICULTIES, MAX_LEVEL, rostersFor } from '../src/rules/bestiary';
import models from '../src/data/models.json';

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
});

test('every creature has a model', () => {
  const known = JSON.stringify(models);
  for (const level of LEVELS) for (const d of DIFFICULTIES) for (const r of rostersFor(level, d)) for (const m of r.enemies) expect(known).toContain(`"${m.speciesName}"`);
});
