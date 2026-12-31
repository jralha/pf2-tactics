import { reveal } from './stealth';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';

/** How a hero decides whether to use a reaction. */
export const REACTION_MODES = ['Always React', 'Smart React', 'Smart Ask', 'Manual', 'Don’t React'] as const;
export type ReactionMode = (typeof REACTION_MODES)[number];
export const DEFAULT_MODE: ReactionMode = 'Smart Ask';

export const MODE_TEXT: Record<ReactionMode, string> = {
  'Always React': 'Uses it every time, even when it changes nothing.',
  'Smart React': 'Uses it without asking when it would change something.',
  'Smart Ask': 'Asks you, but only when it would change something.',
  Manual: 'Asks you every time.',
  'Don’t React': 'Never uses it.',
};

export const modeKey = (hero: string, reaction: string): string => `${hero}:${reaction}`;

/**
 * Stops a command because the player has to decide on a reaction. The interface asks, then runs the same
 * command again from its start with the answer. The dice are seeded, so everything before it repeats.
 */
export class Question extends Error {
  constructor(readonly unit: Combatant, readonly reaction: string, readonly text: string) { super(`${unit.name}: ${reaction}?`); }
}

/** Whether a unit uses a reaction it is able to use. `matters` says whether it would change anything. A hidden hero who reacts is seen. */
export function reacts(e: Encounter, unit: Combatant, reaction: string, text: string, matters = true): boolean {
  const used = decides(e, unit, reaction, text, matters);
  if (used) reveal(e, unit);
  return used;
}
function decides(e: Encounter, unit: Combatant, reaction: string, text: string, matters: boolean): boolean {
  if (unit.hostile) return matters;
  const mode = e.modes.get(modeKey(unit.name, reaction)) ?? DEFAULT_MODE;
  if (mode === 'Always React') return true;
  if (mode === 'Don’t React') return false;
  // With nobody to ask, asking modes fall back to using a reaction when it helps.
  if (mode === 'Smart React' || !e.asking) return matters;
  if (mode === 'Smart Ask' && !matters) return false;
  const answer = e.answers.shift();
  if (answer === undefined) throw new Question(unit, reaction, text);
  (e.commands.at(-1)!.answers ??= []).push(answer);
  return answer;
}

interface Reaction { name: string; text: string; has: (unit: Combatant) => boolean }

const feat = (name: string, text: string, needs = name): Reaction => ({ name, text, has: unit => unit.has(needs) });
const SHIELD_BLOCK: Reaction = { name: 'Shield Block', text: 'Raised shield: reduce the damage of a hit by its Hardness.', has: u => (u.blocks && u.shieldMax > 0) || u.has('Emblazon Armament') };
const AID: Reaction = { name: 'Aid', text: 'After preparing to Aid an ally, distract the foe they act against.', has: () => true };
const TEAMWORK: Reaction = { name: 'Tumbling Teamwork', text: 'Step to a better square after an ally tumbles through the foe beside you.', has: () => true };

/** Every reaction each class can have. */
const REACTIONS: Record<string, Reaction[]> = {
  Guardian: [
    { name: 'Intercept Attack', text: 'Take a hit meant for an ally within 10 feet.', has: () => true }, SHIELD_BLOCK,
    feat('Reactive Strike', 'Strike a foe that moves or shoots within reach.'), feat('Reactive Shield', 'Raise a shield when a melee Strike hits.'), feat('Shield From Arrows', '+4 AC for an adjacent ally against a ranged Strike.'),
  ],
  Investigator: [
    feat('Clue In', 'Share the Detective’s Readiness bonus with an ally who is making a save against a lead.', "Detective's Readiness"), feat('Clue Them All In', 'Give allies a bonus to skill checks against a lead.'),
    feat('Suspect of Opportunity', 'Make a foe that targets you a lead. Once per battle.'), feat('Exploit Blunder', 'Step away when the target of your stratagem misses you.'),
  ],
  Cleric: [
    SHIELD_BLOCK, feat('Rapid Response', 'Stride to an ally who was just knocked out.'), feat('Divine Rebuttal', 'Strike a foe in reach whose magic targets allies, for a bonus to their saves.'),
    feat('Zealous Rush', 'Stride towards the nearest foe after a spell on yourself.'),
  ],
  Magus: [
    SHIELD_BLOCK, feat('Emergency Targe', 'Raise a shield against a hit or a failed save.'), feat('Shielded Tome', 'Block a hit with a raised tome.'),
    feat('Reactive Strike', 'Strike a foe that moves or shoots within reach.'), feat('Capture Magic', 'Enter or strengthen Arcane Cascade after a successful save.'),
  ],
  Wizard: [
    { name: 'Shield Block', text: 'With the Shield cantrip up, reduce the damage of a hit. The shield breaks.', has: () => true },
    feat('Energy Absorption', 'Resist energy damage from a foe for a Focus Point.', 'Advanced School Spell'),
  ],
  Fighter: [
    { name: 'Reactive Strike', text: 'Strike a foe that moves or shoots within reach.', has: () => true }, SHIELD_BLOCK,
    feat('Shield Warden', 'Use Shield Block for an adjacent ally.'), feat('Reactive Shield', 'Raise a shield when a melee Strike hits.'), feat('Cut from the Air', '+4 AC against a ranged Strike.'),
    feat('Guardian’s Deflection', '+2 AC for an ally in reach against a hit.', "Guardian's Deflection (Fighter)"), feat('Dueling Riposte', 'Strike a foe that critically misses you while parrying.'), feat('Twin Riposte', 'Strike a foe that critically misses you while parrying.'),
  ],
  Rogue: [
    feat('Nimble Dodge', '+2 AC against an attack.'), feat('Nimble Roll', '+2 to a Reflex save.'), feat('Sidestep', 'Turn an attack that missed you onto another foe.'),
    feat('Opportune Backstab', 'Strike a foe in reach that an ally just hit.'), feat("You're Next", 'Demoralize a foe after felling one.'),
  ],
  Kineticist: [
    feat('Deflecting Wave', 'Resist acid, fire, bludgeoning or slashing damage from a foe.'), feat('Consume Power', 'Resist energy damage and power your next metal impulse.'),
    feat('Calcifying Sand', 'Resist a close melee hit and slow the attacker, or turn it to stone. Ends your aura.'), feat('Volcanic Escape', 'Burn a foe in your aura that hit you and leap away. Ends your aura.'),
    { ...SHIELD_BLOCK, has: u => u.has('Metal Carapace') || u.has('Hardwood Armor') },
  ],
  Druid: [feat('Storm Retribution', 'Answer a critical hit with Tempest Surge, for a Focus Point.'), feat('Fiery Retort', 'Burn a foe that attacks you in melee. Once per minute.')],
};

/** The reactions a hero has. An ally's feat can give one more. */
export function reactionsOf(unit: Combatant, party: readonly Combatant[] = [unit]): Reaction[] {
  if (unit.hostile) return [];
  const own = (REACTIONS[unit.name] ?? []).filter(r => r.has(unit));
  if (!own.some(r => r.name === SHIELD_BLOCK.name) && SHIELD_BLOCK.has(unit)) own.push(SHIELD_BLOCK);
  return [...own, AID, ...(party.some(u => u !== unit && u.has(TEAMWORK.name)) ? [TEAMWORK] : [])];
}
