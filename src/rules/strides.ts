import type { Combatant } from './combatant';
import { ignoresRough } from './druid';
import { runHazards } from './effects';
import type { Encounter } from './encounter';
import { sq, type Square } from './grid';
import { onMoved, surefooted } from './hooks';
import { kineticistOnMove } from './kineticist';
import { travel } from './maneuvers';

// Strides that are part of a spell, tactic or activity, by whoever makes them.

/** Squares a creature can reach with one Stride, without its own. Nobody stops on a downed hero. */
export function strideSquares(e: Encounter, u: Combatant, feet = e.speedOf(u), odd = false): Square[] {
  if (u.prone || u.held) return [];
  const others = e.order.filter(o => o !== u && (!o.hostile || o.hp > 0)), at = (foe: boolean) => new Set(others.filter(o => (o.hostile !== u.hostile && o.hp > 0) === foe).map(o => o.at));
  return [...e.board.moves(u.at, feet, odd, at(false), at(true), surefooted(e, u, ignoresRough(u, e))).keys()];
}

/** Stride to a square, with everything that follows a move. Returns false when the mover is stopped or falls. */
export function strideTo(e: Encounter, u: Combatant, to: Square, safe = false): boolean {
  const from = u.at;
  if (to === from) return true;
  if (!travel(e, u, to, safe)) return false;
  runHazards(e, u, 'enter', from);
  kineticistOnMove(e, u, from, false);
  onMoved(e, u, from, false);
  return u.hp > 0;
}

/** The foes a mover passes on the way to a square, on the way that takes it beside the most of them. */
export function passing(e: Encounter, u: Combatant, to: Square, foes: readonly Combatant[], feet = e.speedOf(u)): Combatant[] {
  const light = surefooted(e, u, ignoresRough(u, e)), ignores = typeof light === 'function' ? light : () => light, blocked = new Set(foes.map(f => f.at)), { board } = e;
  const beside = (at: Square) => foes.reduce((mask, f, i) => (f.at.feet(at) <= 5 ? mask | (1 << i) : mask), 0), count = (mask: number) => foes.filter((_f, i) => mask & (1 << i)).length;
  const buckets: { at: Square; odd: boolean; mask: number }[][] = [[{ at: u.at, odd: false, mask: beside(u.at) }]], seen = new Set<string>();
  let best = beside(u.at) | beside(to);
  for (let step = 0; step * 5 <= feet; step++) for (const { at, odd, mask } of buckets[step] ?? []) {
    const key = `${at.x},${at.y},${odd},${mask}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (at === to && count(mask) > count(best)) best = mask;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const next = sq(at.x + dx, at.y + dy), diagonal = dx !== 0 && dy !== 0;
      if (next === at || !board.isOpen(next) || blocked.has(next) || (diagonal && (!board.isOpen(sq(next.x, at.y)) || !board.isOpen(sq(at.x, next.y))))) continue;
      const slow = ignores(next) ? 0 : Math.max(board.rough.has(next) ? 1 : 0, (board.mire.get(next) ?? 0) / 5);
      (buckets[step + (diagonal && odd ? 2 : 1) + slow] ??= []).push({ at: next, odd: odd !== diagonal, mask: mask | beside(next) });
    }
  }
  return foes.filter((_f, i) => best & (1 << i));
}

/** Step to a square 5 feet away. It triggers no reactions. */
export function stepTo(e: Encounter, u: Combatant, to: Square): void {
  const from = u.at;
  if (to === from) return;
  u.at = to;
  e.history.push(`${u.name} · Step ${from.feet(to)} ft`);
  kineticistOnMove(e, u, from, true);
  onMoved(e, u, from, true);
}
