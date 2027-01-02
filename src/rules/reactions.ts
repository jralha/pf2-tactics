import { APPARITION_KEYS } from './apparitions';
import { reveal } from './stealth';
import type { Combatant } from './combatant';
import { advancedFeats, initialFeats } from './domains';
import type { Encounter } from './encounter';
import { cantripList } from './spells';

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
const advanced = (school: string) => (unit: Combatant) => unit.subclass === school && unit.has('Advanced School Spell');
const SHIELD_BLOCK: Reaction = { name: 'Shield Block', text: 'With a shield raised or the Shield cantrip up, reduce the damage of a hit by its Hardness.', has: u => (u.blocks && u.shieldMax > 0) || u.has('Emblazon Armament') || cantripList(u.name, u.chosenCantrips).includes('Shield') };
const cause = (name: string, reaction: string, text: string): Reaction => ({ name: reaction, text, has: unit => unit.subclass === name });
const attunedTo = (unit: Combatant, apparition: string): boolean => APPARITION_KEYS.some(key => unit.choice(key) === apparition);
const AID: Reaction = { name: 'Aid', text: 'After preparing to Aid an ally, or encouraging them with Uplifting Overture, help with what they do.', has: () => true };
const TEAMWORK: Reaction = { name: 'Tumbling Teamwork', text: 'Step to a better square after an ally tumbles through the foe beside you.', has: () => true };

/** Reactions from domain spells. */
const DOMAIN: Reaction[] = [
  { name: 'Practice Makes Perfect', text: 'Add 2 to a failed skill check of yours or an ally within 30 feet, or 3 for a master, for a Focus Point.', has: u => initialFeats('Toil').some(f => u.has(f)) },
  { name: 'Delay Consequence', text: 'Put off a hit on you or an ally within 30 feet until your next turn, for a Focus Point.', has: u => initialFeats('Time').some(f => u.has(f)) },
  { name: 'Flame Barrier', text: 'Resist 15 fire damage to you or an ally within 60 feet, for a Focus Point.', has: u => advancedFeats('Fire').some(f => u.has(f)) },
  { name: 'Enduring Might', text: 'Resist all the damage of an attack or effect on you, for a Focus Point.', has: u => advancedFeats('Might').some(f => u.has(f)) },
];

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
    feat('Zealous Rush', 'Stride towards the nearest foe after a spell on yourself.'), ...DOMAIN,
  ],
  Magus: [
    SHIELD_BLOCK, feat('Emergency Targe', 'Raise a shield against a hit or a failed save.'), feat('Shielded Tome', 'Block a hit with a raised tome.'),
    feat('Reactive Strike', 'Strike a foe that moves or shoots within reach.'), feat('Capture Magic', 'Enter or strengthen Arcane Cascade after a successful save.'),
  ],
  Wizard: [
    { name: 'Shield Block', text: 'With the Shield cantrip up, reduce the damage of a hit. The shield breaks.', has: () => true },
    { name: 'Energy Absorption', text: 'Resist energy damage from a foe for a Focus Point.', has: advanced('Battle Magic') },
    { name: 'Fact Check', text: 'Retry a hero’s failed Recall Knowledge for a Focus Point.', has: u => u.subclass === 'Keen Inquiry' },
    { name: 'Community Restoration', text: 'After a spell from a slot helps an ally, give both of you temporary HP for a Focus Point.', has: advanced('Civic Wizardry') },
    { name: 'Interdisciplinary Incantation', text: 'Learn an arcane spell as an ally casts it, for a Focus Point.', has: advanced('Unified Magical Theory') },
    { name: 'Quantic Dampening', text: 'While the spell lasts, improve a nearby hero’s Reflex save against energy.', has: advanced('Quantic Control') },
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
  Champion: [
    cause('Justice', 'Retributive Strike', 'Resist damage a foe in your aura deals to an ally, and Strike the foe if you can reach it.'), cause('Liberation', 'Liberating Step', 'Resist damage a foe in your aura deals to an ally, who can break free and Step.'),
    cause('Redemption', 'Glimpse of Redemption', 'Make a foe in your aura spare the ally it hurt, or be enfeebled as you resist the damage.'), cause('Grandeur', 'Flash of Grandeur', 'Resist damage a foe in your aura deals to an ally, and dazzle the foe.'),
    cause('Obedience', 'Iron Command', 'A foe in your aura that hurts you must drop prone or take mental damage.'), cause('Desecration', 'Selfish Shield', 'Resist damage from a foe in your aura and hit it harder.'),
    cause('Iniquity', 'Destructive Vengeance', 'Take more damage from a foe in your aura to burn it, and hit it harder.'), SHIELD_BLOCK,
    feat('Shield of Reckoning', 'Block a blow at an ally and use your champion’s reaction, both with one reaction.'), feat('Shield Warden', 'Use Shield Block for an adjacent ally.'), feat('Reactive Strike', 'Strike a foe that moves or shoots within reach.'),
    feat('Divine Grace', '+2 to a save against a spell.'), ...DOMAIN,
  ],
  Monk: [
    feat('Deflect Projectile', '+4 AC against a physical ranged attack.'), feat('Stand Still', 'Strike a foe that is about to move within reach. A critical hit stops it.'), feat('Crane Flutter', '+3 AC in Crane Stance, and Strike back when the attack misses.'),
    feat('Scattering in Spring', '+2 AC in Twisting Petal Stance, and Shove or Feint when the attack misses.'), feat('Rippling Spin', 'After a hit in Reflective Ripple Stance, Step and Trip or Disarm the attacker.'),
    feat('Prevailing Position', 'Leave your stance for +4 AC or +4 to a Reflex save.'), feat('Align Qi', 'Heal after a qi spell. Once per battle.'), feat('Pinning Fire', 'Pin a foe that both shots of a flurry hit.'),
  ],
  Ranger: [
    feat('Disrupt Prey', 'Strike your prey as it moves or handles something within reach. A critical hit stops it.'), feat('Twin Riposte', 'Strike a foe that critically misses you while parrying.'),
  ],
  Animist: [
    { name: 'Shield Block', text: 'With a shield raised or the Shield cantrip up, reduce the damage of a hit. The cantrip’s shield breaks.', has: u => (u.blocks && u.shieldMax > 0) || attunedTo(u, 'Witness to Ancient Battles') },
    { name: 'Reactive Strike', text: 'During Embodiment of Battle, strike a foe that moves or shoots within reach.', has: u => attunedTo(u, 'Witness to Ancient Battles') },
    { name: 'Interposing Earth', text: 'Raise a slab of stone against a Strike or for a Reflex save, with an apparition spell slot.', has: u => attunedTo(u, 'Steward of Stone and Fire') },
    feat('Blazing Spirit', 'Resist a melee hit and burn the attacker. Once per battle.'),
  ],
  Commander: [
    SHIELD_BLOCK, feat('Defensive Swap', 'Trade places with an ally when one of you is attacked, so that the other takes the blow.'), feat('Reactive Strike', 'Strike a foe that moves or shoots within reach.'), feat('Shield Warden', 'Use Shield Block for an adjacent ally.'),
    feat("Standard-Bearer's Sacrifice", 'Make a foe that shoots an ally aim at you instead.'),
  ],
  Bard: [
    SHIELD_BLOCK, { name: 'Counter Performance', text: 'After you or an ally within 60 feet fails a save against a sound or a sight, roll Performance in its place, for a Focus Point.', has: () => true },
    feat("Loremaster's Etude", 'You or an ally within 30 feet rolls twice to Recall Knowledge, for a Focus Point. It is a free action.'), feat('Double Take', 'Look away from a gaze you failed to save against, until your next turn. Once per battle.'),
    feat('Emotional Push', 'Make a foe that fails its save against an emotion spell off-guard to your next attack.'), feat('Educate Allies', 'Share the bonus from Well-Versed with allies who have your composition.'),
    feat('Accompany', 'Pay for an ally’s spell with a Focus Point or a higher slot of your own.'), feat('Reflexive Courage', 'While inspired by Courageous Anthem, strike a foe that moves, shoots, casts a spell or handles something within reach.'),
    feat('Just A Flesh Wound', 'Talk down a critical hit or a critically failed save. Once per battle.'), feat('Ode to Ouroboros', 'Keep an ally within 60 feet from dying, for a Focus Point.'),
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
