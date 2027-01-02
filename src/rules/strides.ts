import type { Combatant } from './combatant';
import { ignoresRough } from './druid';
import { runHazards } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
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

/** Step to a square 5 feet away. It triggers no reactions. */
export function stepTo(e: Encounter, u: Combatant, to: Square): void {
  const from = u.at;
  if (to === from) return;
  u.at = to;
  e.history.push(`${u.name} · Step ${from.feet(to)} ft`);
  kineticistOnMove(e, u, from, true);
  onMoved(e, u, from, true);
}
