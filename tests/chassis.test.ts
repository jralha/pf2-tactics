import { expect, test } from 'vitest';
import { chassisFor } from '../src/rules/chassis';
import expected from './fixtures/chassis.json';

// Class numbers for levels 1 to 20, recorded so that a change to them is always deliberate.
test.each(expected.map(c => [c.className, c.level, c] as const))('%s level %i', (name, level, want) => {
  const got = chassisFor(name, level) as unknown as Record<string, unknown>;
  const { features, ...numbers } = want;
  expect(got).toMatchObject(numbers);
  expect(got.features).toEqual(features);
});
