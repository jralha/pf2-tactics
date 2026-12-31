import { provoke, targetAt } from './combat';
import type { Combatant } from './combatant';
import { Degree } from './checks';
import { speaksCommon } from './defenses';
import { afflict, grantTempHp, mend } from './effects';
import type { Encounter } from './encounter';
import type { ClassRules } from './hooks';
import { recall, recallTargets } from './knowledge';
import { skillCheck } from './maneuvers';

// The Investigator's methodologies. Player Core 2 pg. 103. Forensic Medicine lives with Battle Medicine.

const INSPECTION = 'Expeditious Inspection', QUESTION = 'Pointed Question', TINCTURE = 'Quick Tincture: ';

/** An elixir the Alchemical Sciences can brew. The best version for the level is always the one made. */
interface Elixir { name: string; level: number; fits: (t: Combatant) => boolean; drink: (e: Encounter, t: Combatant) => void }

const minute = (kind: 'speedBonus' | 'regeneration', value: number, name: string) => (e: Encounter, t: Combatant) => afflict(e, t, kind, value, 'minute', { name });
/** The value for a level, from steps that each start at one. */
const at = (level: number, ...steps: [from: number, value: number][]): number => steps.filter(([from]) => level >= from).at(-1)?.[1] ?? 0;

/** Player Core 2 pg. 286 and 288, and Treasure Vault pg. 60. */
export const ELIXIRS: Elixir[] = [
  { name: 'Elixir of Life', level: 1, fits: t => t.hp < t.maxHp, drink: (e, t) => mend(e, t, e.level >= 9 ? e.roll(6, 5) + 12 : e.level >= 5 ? e.roll(6, 3) + 6 : e.roll(6), false) },
  { name: 'Numbing Tonic', level: 1, fits: t => t.hp > 0 && !t.effects.some(x => x.name === 'Numbing Tonic'), drink: (e, t) => {
    const amount = at(e.level, [1, 2], [5, 5], [9, 10]);
    grantTempHp(e, t, amount);
    afflict(e, t, 'lingering', amount, 'minute', { name: 'Numbing Tonic', pulse: (battle, unit, x, when) => { if (when === 'start') grantTempHp(battle, unit, x.value); } });
  } },
  { name: 'Soothing Tonic', level: 2, fits: t => t.hp > 0 && t.level('regeneration') === 0, drink: (e, t) => minute('regeneration', at(e.level, [2, 1], [5, 3], [10, 5]), 'Soothing Tonic')(e, t) },
  { name: "Cheetah's Elixir", level: 1, fits: t => t.hp > 0 && t.level('speedBonus') === 0, drink: (e, t) => minute('speedBonus', e.level >= 5 ? 10 : 5, "Cheetah's Elixir")(e, t) },
  { name: 'Mistform Elixir', level: 4, fits: t => t.hp > 0 && t.level('concealed') === 0, drink: (e, t) => afflict(e, t, 'concealed', 1, e.level >= 6 ? 'minute' : 3, { name: 'Mistform Elixir' }) },
];

/** Versatile vials left to brew with. */
export const vialsLeft = (e: Encounter, a: Combatant): number => (a.subclass === 'Alchemical Sciences' ? Math.max(0, a.int - e.investigator.vialsUsed) : 0);

const asked = (a: Combatant, t: Combatant) => `${QUESTION} ${a.id}:${t.id}`;

/** How the methodologies plug into a battle. */
export const methodology: ClassRules = {
  *options(e, a) {
    if (a.name !== 'Investigator') return;
    if (a.subclass === 'Empiricism' && !e.investigator.inspected) yield { name: INSPECTION, cost: 0, targets: recallTargets(e, a) };
    if (a.subclass === 'Interrogation')
      yield { name: QUESTION, cost: 1, targets: e.order.filter(u => u.hostile && u.hp > 0 && speaksCommon(u.monster!.speciesName) && !e.immune.has(asked(a, u)) && e.board.lineOfEffect(a.at, u.at)).map(u => u.at) };
    if (vialsLeft(e, a) > 0 && a.handFree) {
      const near = e.order.filter(u => !u.hostile && !u.dead && u.at.feet(a.at) <= 5);
      for (const x of ELIXIRS) if (x.level <= e.level) yield { name: TINCTURE + x.name, cost: 2, targets: near.filter(u => x.fits(u)).map(u => u.at) };
    }
  },
  act(e, name, square) {
    const a = e.active;
    if (a.name !== 'Investigator') return false;
    if (name === INSPECTION) {
      const t = targetAt(e, square);
      e.investigator.inspected = true;
      e.history.push(`${a.name} · ${INSPECTION} → ${t.name}`);
      recall(e, a, t);
      return true;
    }
    if (name === QUESTION) {
      const t = targetAt(e, square);
      e.history.push(`${a.name} · ${QUESTION} → ${t.name}`);
      e.immune.add(asked(a, t));
      if (skillCheck(e, a, 'Diplomacy', 10 + t.save('will'), { t, stat: 'will' }) < Degree.Success) return true;
      e.investigator.questioned = t.id;
      e.history.push(`${t.name} · Off-guard to the next stratagem`);
      return true;
    }
    const elixir = name.startsWith(TINCTURE) ? ELIXIRS.find(x => TINCTURE + x.name === name) : undefined;
    if (!elixir) return false;
    const t = targetAt(e, square, u => !u.hostile && !u.dead);
    e.history.push(`${a.name} · ${name} → ${t.name}`);
    e.investigator.vialsUsed++;
    if (!provoke(e, a, true)) elixir.drink(e, t);
    return true;
  },
  // A foe caught in a contradiction drops its guard to the stratagem, but to nothing else.
  opening: (e, a, t) => a.name === 'Investigator' && a === e.active && e.devised === t && e.investigator.questioned === t.id,
  turnEnd(e, unit) { if (unit.name === 'Investigator') e.investigator.questioned = null; },
};
