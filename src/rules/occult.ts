import { Degree } from './checks';
import { clericIsUndead } from './cleric';
import { adjust, damage } from './combat';
import type { Combatant } from './combatant';
import { resolveDefense, speaksCommon } from './defenses';
import { afflict, frighten, mend } from './effects';
import type { Encounter } from './encounter';
import { linger } from './grimoire2';
import { recall, recallTargets } from './knowledge';
import { burn, drain, repeatAttack } from './riders';
import { APO, boon, type Cast, none, O, self, single, spell, type SpellSpec } from './spec';

// Occult spells that came with the Bard. Most are from Player Core and Player Core 2; Biting Words is from Impossible Magic.

const { CriticalSuccess, Success, Failure, CriticalFailure } = Degree;
// These spells name their own trait rules in functions, because this file can load before the ones it imports.
const mind = (_e: Encounter, _a: Combatant, t: Combatant) => resolveDefense(t.monster?.speciesName ?? '', 'Mental', 1) > 0;
const living = (e: Encounter, _a: Combatant, t: Combatant) => !clericIsUndead(e, t);
/** Words only hurt whoever understands them. */
const understands = (_e: Encounter, _a: Combatant, t: Combatant) => speaksCommon(t.monster?.speciesName ?? '');

/** The nearest other foes, for spells that take more targets at higher ranks. */
const crowd = (e: Encounter, a: Combatant, first: Combatant, more: number, feet: number): Combatant[] =>
  [first, ...e.order.filter(u => u !== first && u.hostile !== a.hostile && u.hp > 0 && u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at)).sort((x, y) => x.at.feet(first.at) - y.at.feet(first.at) || x.id - y.id).slice(0, more)];

/** Up to six quick Recall Knowledge checks, each about another kind of foe. */
function hypercognize({ e, caster }: Cast): void {
  const asked = new Set<string>();
  // The checks are part of casting a spell, so a Bard's song can't come between them.
  e.bard.quiet = true;
  for (let n = 0; n < 6; n++) {
    const open = recallTargets(e, caster), foe = e.order.filter(u => open.includes(u.at) && u.hostile && u.hp > 0 && !e.knows(u) && !asked.has(u.monster!.speciesName)).sort((x, y) => x.at.feet(caster.at) - y.at.feet(caster.at))[0];
    if (!foe) break;
    asked.add(foe.monster!.speciesName);
    e.history.push(`${caster.name} · Hypercognition → ${foe.name}`);
    recall(e, caster, foe);
  }
  e.bard.quiet = false;
}

export const OCCULT_SPELLS: SpellSpec[] = [
  // Rank 1
  spell({ name: 'Biting Words', traditions: O, traits: ['attack'], kind: 'Sonic', baseRank: 1, rangeFeet: 30, ...single, defense: 'SpellAttack', dice: 2, sides: 6, heightenDice: 2, fits: understands,
    sustainAims: true, sustain: repeatAttack, lingers: true, uses: 2,
    text: 'Spell attack for 2d6 sonic against a foe that understands you, plus 2d6 per rank. On later turns you can spend an action to attack again, three times in all.' }),
  spell({ name: 'Soothe', traditions: O, traits: ['healing'], baseRank: 1, ...boon, rangeFeet: 30, fits: (_e, _a, t) => !t.dead && t.hp < t.maxHp,
    text: 'An ally within 30 feet regains 1d10+4 HP, plus 1d10+4 per rank, and has +2 to saves against fear and other mental effects for a minute.',
    effect: ({ e, caster, rank, targets }) => {
      for (const t of targets) {
        mend(e, t, e.roll(10, rank) + 4 * rank);
        afflict(e, t, 'mindWard', 2, 'minute', { source: caster, name: 'Soothe' });
      }
    } }),
  spell({ name: 'Phantom Pain', traditions: O, traits: ['mental'], kind: 'Mental', baseRank: 1, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: mind,
    text: '2d4 mental damage and 1d4 persistent, plus 2d4 and 1d4 per rank. A Will save avoids the persistent damage on a success, and everything on a critical success. A failure also makes the foe sickened 1, or 2 on a critical failure.',
    rider: ({ e, caster, rank }, t, save) => {
      if (save === CriticalSuccess) return;
      damage(e, t, adjust(e, t, 'Mental', e.roll(4, 2 * rank) + caster.level('inspired')), false, false);
      if (save === Success || t.hp <= 0) return;
      burn(e, t, 'Mental', rank, 4);
      afflict(e, t, 'sickened', save === CriticalFailure ? 2 : 1, 'minute', { source: caster, name: 'Phantom Pain' });
    } }),

  // Rank 2
  spell({ name: 'Blistering Invective', traditions: O, traits: ['mental'], kind: 'Fire', baseRank: 2, step: 2, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: mind, saveMod: (_e, t) => (speaksCommon(t.monster?.speciesName ?? '') ? 0 : 4),
    gather: (e, a, spec, at) => { const first = e.order.find(u => u.at === at && u.hostile !== a.hostile && u.hp > 0); return first ? crowd(e, a, first, spec.most, spec.rangeFeet) : []; },
    byRank: rank => ({ most: 2 * Math.trunc((rank - 2) / 2) }),
    text: 'Insults set a foe ablaze for 2d6 persistent fire. Will save: half on a success, frightened 1 on a failure, and frightened 2 with double damage on a critical failure. A foe that does not understand you has +4. From rank 4 it burns two more foes, for 2d6 more.',
    rider: ({ e, up }, t, save) => {
      linger(e, t, 'Fire', save, 2 + 2 * up, 6);
      if (save <= Failure) frighten(e, t, save === CriticalFailure ? 2 : 1);
    } }),

  // Rank 3
  spell({ name: 'Hypercognition', traditions: O, traits: ['verbal'], baseRank: 3, ...self, actions: 1, fits: (e, a) => e.order.some(u => u.hostile && u.hp > 0 && !e.knows(u) && recallTargets(e, a).includes(u.at)),
    text: 'Recall Knowledge about up to six unknown kinds of foe at once, for one action.', effect: hypercognize }),

  // Rank 4
  spell({ name: 'Chroma Leach', traditions: O, baseRank: 4, rangeFeet: 5, ...single, ...none, defense: 'Fortitude', fits: living,
    text: 'A touch drains colour and strength. Fortitude save. Success: enfeebled 2 for a round. Failure: enfeebled 2 and drained 1, and until your next turn the foe must succeed at a Will save whenever it wants to move. Critical failure: drained 2.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const more = { source: caster, name: 'Chroma Leach' };
      afflict(e, t, 'enfeebled', 2, save === Success ? 'start' : save === Failure ? 'minute' : 'battle', more);
      if (save === Success) return;
      afflict(e, t, 'listless', 1, 'start', { ...more, dc: caster.spellDc });
      drain(e, t, save === CriticalFailure ? 2 : 1, caster, 'Chroma Leach');
    } }),

  // Rank 5
  spell({ name: 'Synaptic Pulse', traditions: O, traits: ['mental'], baseRank: 5, rangeFeet: 0, area: 'Emanation', areaFeet: 30, ...none, defense: 'Will', selective: true, incapacitation: true,
    text: 'Every foe within 30 feet makes a Will save. Success: stunned 1. Failure: stunned 2. Critical failure: stunned for a whole round. Incapacitation.',
    rider: ({ e, caster }, t, save) => { if (save < CriticalSuccess) afflict(e, t, 'stunned', 3 - save, 'minute', { source: caster, name: 'Synaptic Pulse' }); } }),
  spell({ name: 'Synesthesia', traditions: O, traits: ['mental'], baseRank: 5, rangeFeet: 30, ...single, ...none, defense: 'Will', fits: (e, a, t) => mind(e, a, t) && !t.effects.some(x => x.name === 'Synesthesia'),
    text: 'The foe hears colours and smells sounds: clumsy 3, 10 feet slower, and everyone is concealed from it. Will save: until your next turn on a success, a minute on a failure, and stunned 2 as well on a critical failure.',
    rider: ({ e, caster }, t, save) => {
      if (save === CriticalSuccess) return;
      const span = save === Success ? 'start' : 'minute', more = { source: caster, name: 'Synesthesia' };
      afflict(e, t, 'clumsy', 3, span, more);
      afflict(e, t, 'speedPenalty', 10, span, more);
      afflict(e, t, 'dazzled', 1, span, more);
      if (save === CriticalFailure) afflict(e, t, 'stunned', 2, 'minute', more);
    } }),
  spell({ name: 'Mariner’s Curse', traditions: APO, baseRank: 5, rangeFeet: 5, ...single, ...none, defense: 'Will', fits: (_e, _a, t) => !t.effects.some(x => x.name === 'Mariner’s Curse'),
    text: 'A touch brings on a seasickness that does not pass. Will save: sickened 1 on a success or failure, and 2 on a critical failure.',
    rider: ({ e, caster }, t, save) => { if (save < CriticalSuccess) afflict(e, t, 'sickened', save === CriticalFailure ? 2 : 1, 'battle', { source: caster, name: 'Mariner’s Curse' }); } }),
];
