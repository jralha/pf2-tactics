import { concealedFrom, coverBonus } from './combat';
import type { Combatant } from './combatant';
import { afflict } from './effects';
import { uplift } from './bard';
import { Degree } from './checks';
import type { Encounter } from './encounter';
import { skillBonus } from './hooks';
import { perceptionDc, practicedAll, skillMod } from './maneuvers';
import type { Option } from './types';

// Hide and Sneak, from Player Core pg. 244. Foes do not Seek; they find a hero by reaching a spot that leaves the hero no cover.

/** Marks a foe that a hero is hidden from. It is off-guard to that hero. */
const LOST = 'Lost sight';

/** Whether a hero is hidden from a foe. */
export const hiddenFrom = (foe: Combatant, hero: Combatant): boolean => foe.effects.some(x => x.name === LOST && x.source === hero.id);

/** What a hero's cover adds to Stealth against a foe, or null with neither cover nor concealment. Only standard cover or better hides anyone. */
function shelter(e: Encounter, foe: Combatant, hero: Combatant, at = hero.at): number | null {
  const from = hero.at;
  hero.at = at;
  try {
    const cover = e.board.lineOfEffect(foe.at, at) ? coverBonus(e, foe.at, hero, true) : 4;
    return cover >= 2 ? cover : concealedFrom(e, foe, hero) || hero.has('Camouflage') ? 0 : null;
  } finally { hero.at = from; }
}

const watchers = (e: Encounter): Combatant[] => e.order.filter(u => u.hostile && u.hp > 0);
const forget = (foe: Combatant, hero: Combatant): void => { foe.effects = foe.effects.filter(x => x.name !== LOST || x.source !== hero.id); };

/** Doing anything but Hide, Sneak or Step gives a hero away. */
export function reveal(e: Encounter, hero: Combatant): void {
  if (hero.hostile || !e.order.some(u => hiddenFrom(u, hero))) return;
  for (const foe of e.order) forget(foe, hero);
  e.history.push(`${hero.name} · No longer hidden`);
}

/** A foe that gets a clear view of a hidden hero sees them. */
export function settleHiding(e: Encounter): void {
  for (const hero of e.order.filter(u => !u.hostile)) for (const foe of e.order)
    if (hiddenFrom(foe, hero) && (hero.hp <= 0 || shelter(e, foe, hero) === null)) {
      forget(foe, hero);
      if (hero.hp > 0 && foe.hp > 0) e.history.push(`${foe.name} · Spots ${hero.name}`);
    }
}

export function* stealthOptions(e: Encounter): Generator<Option> {
  const a = e.active, foes = watchers(e), lost = foes.filter(u => hiddenFrom(u, a));
  yield { name: 'Hide', cost: 1, targets: foes.some(u => !lost.includes(u) && shelter(e, u, a) !== null) ? [a.at] : [] };
  const feet = a.has('Swift Sneak') || a.has('Nature Prowler') ? Infinity : Math.trunc(e.speedOf(a) / 10) * 5;
  yield { name: 'Sneak', cost: 1, targets: a.prone || lost.length === 0 ? [] : [...e.moves()].filter(([at, travel]) => travel.feet <= feet && lost.some(u => shelter(e, u, a, at) !== null)).map(([at]) => at) };
}

/** One Stealth check against the Perception DC of every foe that could lose sight of the hero. */
export function stealth(e: Encounter, a: Combatant, sneaking: boolean): void {
  const foes = watchers(e).map(foe => ({ foe, bonus: shelter(e, foe, a) })).filter(x => hiddenFrom(x.foe, a) === sneaking && x.bonus !== null);
  if (foes.length === 0) return;
  const help = uplift(e, a), die = e.roll(20), mod = skillMod(e, a, 'Stealth') + Math.min(0, help);
  const degrees = practicedAll(e, a, 'Stealth', die, foes.map(({ foe, bonus }) => ({ mod: mod + Math.max(bonus!, help, skillBonus(e, a, foe, 'Stealth')), dc: perceptionDc(foe) })));
  for (const [i, { foe }] of foes.entries()) {
    const unseen = degrees[i] >= Degree.Success;
    if (!unseen) { if (sneaking) { forget(foe, a); e.history.push(`${foe.name} · Spots ${a.name}`); } continue; }
    if (sneaking) continue;
    afflict(e, foe, 'offGuardTo', 1, 'battle', { source: a, name: LOST });
    e.history.push(`${foe.name} · Loses sight of ${a.name}`);
  }
}

/** Whether a foe can react to a hero who moves unseen. */
export const notices = (foe: Combatant, hero: Combatant, sneaking: boolean): boolean => !sneaking || !hiddenFrom(foe, hero);
