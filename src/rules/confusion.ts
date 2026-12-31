import { petrified } from './afflictions';
import { misfortune } from './animist';
import { attackPenalty, Degree } from './checks';
import { attack, damage } from './combat';
import type { Combatant } from './combatant';
import { afflict, clearHead, CONFUSED, type Span } from './effects';
import type { Encounter } from './encounter';
import { settledAttack } from './hooks';
import { strikeLabel } from './monsters';
import { resist } from './riders';
import type { EnemyAttack } from './types';

/** Confuse a creature. With a DC it can shake the confusion off with a Will save at the end of each of its turns. */
export function confuse(e: Encounter, t: Combatant, source: Combatant, span: Span, dc = 0): void {
  t.reaction = false;
  afflict(e, t, 'noReactions', 1, span, { source, name: CONFUSED });
  afflict(e, t, 'confused', 1, span, { source, name: CONFUSED,
    pulse: (battle, unit, _x, when) => {
      if (when === 'start') { if (!unit.hostile) idle(battle, unit, 'Confused'); }
      else if (dc > 0 && resist(battle, unit, 'will', dc) >= Degree.Success) clearHead(battle, unit);
    } });
}

/** Lose the whole turn. */
export function idle(e: Encounter, unit: Combatant, why: string): void {
  const lost = e.actions;
  e.actions = 0;
  e.extraAction = false;
  if (lost > 0) e.history.push(`${unit.name} · ${why} (−${lost} actions)`);
}

/** One action of a confused creature: it attacks whoever is in reach, friend or foe. False when it is not confused. */
export function rampage(e: Encounter, a: Combatant): boolean {
  if (a.level('confused') === 0 || e.actions <= 0) return false;
  if (a.prone && e.act('Stand', a.at)) return true;
  const usable = (t: Combatant) => a.monster!.attacks.filter(s => s.actionCost <= e.actions && e.board.lineOfEffect(a.at, t.at) &&
    (s.rangeIncrement > 0 ? a.at.feet(t.at) <= s.rangeIncrement : a.at.inReach(t.at, s.reach)));
  const others = e.order.filter(u => u !== a && u.hp > 0 && !petrified(e, u) && !a.from('charmed', u)), targets = others.filter(u => usable(u).length > 0);
  if (targets.length === 0) {
    const ways = others.map(u => e.board.distances(u.at)), nearest = (at: typeof a.at) => Math.min(...ways.map(way => way.get(at) ?? Infinity));
    const move = a.held ? undefined : [...e.moves()].sort(([p, m], [q, n]) => nearest(p) - nearest(q) || m.feet - n.feet)[0];
    if (move && nearest(move[0]) < nearest(a.at) && e.act('Stride', move[0])) return true;
    e.actions--;
    hitSelf(e, a);
    return true;
  }
  const t = targets[e.roll(targets.length) - 1], profile = usable(t).sort((s, u) => s.rangeIncrement - u.rangeIncrement)[0];
  e.actions -= profile.actionCost;
  e.history.push(`${a.name} · ${strikeLabel(a, profile.name)} → ${t.name}`);
  if (t.hostile) brawl(e, a, t, profile);
  else attack(e, t, 'Strike', profile);
  return true;
}

/** A creature Strikes one of its own side. */
function brawl(e: Encounter, a: Combatant, t: Combatant, profile: EnemyAttack): void {
  const roll = e.check(misfortune(e, a, e.roll(20)), a.toHit + profile.attackBonus - a.attack + attackPenalty(e.attacks++, profile.isAgile), t.ac, t);
  const degree = settledAttack(e, a, t, { weapon: true, ranged: profile.rangeIncrement > 0, profile, own: true }, roll);
  if (degree >= Degree.Success) damage(e, t, blow(e, profile) * (degree === Degree.CriticalSuccess ? 2 : 1), true, false);
}
const blow = (e: Encounter, { sides, dice, bonus }: Pick<EnemyAttack, 'sides' | 'dice' | 'bonus'>) => e.roll(sides, dice) + bonus;

/** A confused creature hits itself. It cannot miss or critically hit. */
export function hitSelf(e: Encounter, a: Combatant): void {
  e.history.push(`${a.name} · Hits itself`);
  damage(e, a, blow(e, a.monster?.attacks[0] ?? a), true, false);
}
