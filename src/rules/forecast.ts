import { Degree, resolveCheck } from './checks';
import { asOrdered } from './commander';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import { Square } from './grid';
import { findSpell } from './spells';

/** What an action would need, worked out without touching the battle or its dice. */
export interface Forecast {
  /** "attack" when the actor rolls, "save" when the target does. */
  kind: 'attack' | 'save';
  modifier: number;
  dc: number;
  /** Chance of each degree of success for whoever rolls, indexed by Degree. */
  odds: number[];
  /** Enemies whose reaction the action would trigger. */
  provokes: string[];
}

class Stop extends Error {}

/** Copy a battle deeply. Squares and stat blocks never change, so they are shared. */
export function cloneBattle(battle: Encounter): Encounter {
  const seen = new Map<object, object>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null || value instanceof Square || Object.isFrozen(value)) return value;
    const known = seen.get(value);
    if (known) return known;
    if (value instanceof Map) {
      const result = new Map();
      seen.set(value, result);
      for (const [k, v] of value) result.set(copy(k), copy(v));
      return result;
    }
    if (value instanceof Set) {
      const result = new Set();
      seen.set(value, result);
      for (const v of value) result.add(copy(v));
      return result;
    }
    const result: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
    seen.set(value, result);
    for (const [key, v] of Object.entries(value))
      (result as Record<string, unknown>)[key] = key === 'monster' || key === 'build' || key === 'roster' || key === 'commands' || key === 'history' ? shallow(v) : copy(v);
    return result;
  };
  const shallow = (value: unknown) => (Array.isArray(value) ? [...value] : value);
  return copy(battle) as Encounter;
}

function rollerOf(battle: Encounter, actor: Combatant, name: string): Forecast['kind'] {
  if (name === 'Topple') return 'save';
  if (name === 'Electric Arc' || name === 'Frostbite' || /^(Daze|Void Warp|Rebuke Death|Cast Down)/.test(name)) return 'save';
  const match = actor.hostile ? null : findSpell(battle, name);
  return !match || match.spell.defense === 'SpellAttack' || match.spell.traits.includes('attack') ? 'attack' : 'save';
}

/** The first roll an action would make against its target, or null when it needs none. */
export function forecast(battle: Encounter, name: string, at: Square): Forecast | null {
  const trial = cloneBattle(battle);
  const provokes: string[] = [];
  trial.asking = false;
  let found: { modifier: number; dc: number } | null = null;
  // Every die shows 10, so the trial says nothing about the real rolls to come.
  trial.roll = (sides, count = 1) => Math.min(10, Math.ceil(sides / 2)) * count;
  trial.check = (_die, modifier, dc) => {
    const reaction = trial.history.at(-1)?.match(/^(.+) · Reactive Strike$/);
    if (reaction) { provokes.push(reaction[1]); return Degree.Failure; }
    found = { modifier, dc };
    throw new Stop();
  };
  try { trial.act(name, at); } catch (error) { if (!(error instanceof Stop)) return null; }
  if (!found && provokes.length === 0) return null;
  const { modifier, dc } = found ?? { modifier: 0, dc: 0 };
  const odds = [0, 0, 0, 0];
  if (found) for (let die = 1; die <= 20; die++) odds[resolveCheck(die, modifier, dc)] += 0.05;
  return { kind: asOrdered(battle, name, plain => rollerOf(battle, battle.active, plain)), modifier, dc, odds, provokes };
}
