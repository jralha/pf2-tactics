import type { ClassName } from '../rules/types';

/** What the basic and class actions do. Feats and spells describe themselves. */
export const ACTION_TEXT: Record<string, string> = {
  Stride: 'Move up to your Speed. Every second diagonal costs 10 feet.',
  Step: 'Move 5 feet without triggering reactions.',
  Crawl: 'Move 5 feet while prone.',
  Stand: 'Stand up from prone. Can trigger reactions.',
  'Take Cover': 'Gain +2 AC against attacks from the far side of a nearby wall, or +4 against ranged attacks while prone. Ends when you move or attack.',
  'Leave Cover': 'Stop taking cover.',
  Strike: 'Attack a creature within reach. Each further attack this turn takes a −5 penalty, then −10.',
  Demoralize: 'Intimidation against Will DC within 30 feet. Success frightens the target 1, a critical success 2. Once per creature.',
  'Avert Gaze': 'Gain +2 to saves against visual abilities, such as a medusa’s gaze, until your next turn.',
  'Raise Shield': 'Gain +2 AC until your next turn and let Shield Block absorb damage.',
  Taunt: 'Draw a foe’s attention. It takes −1 to attacks against your allies, and is off-guard if it attacks one.',
  'Devise a Stratagem': 'Roll the d20 now for your next Strike against this foe. That Strike uses Intelligence and adds strategic strike damage.',
  'Devise a Stratagem (Free)': 'As Devise a Stratagem, but free against a creature that is your lead.',
  Spellstrike: 'Strike and deliver a cantrip through your weapon. Counts as two attacks, and you must recharge afterwards.',
  Recharge: 'Recharge your Spellstrike.',
  'Arcane Cascade': 'After casting, enter a stance that adds damage to your melee Strikes.',
  Ignition: 'Cantrip. Spell attack for fire damage within 30 feet, with bigger dice in melee.',
  'Heal touch': 'Use the divine font to heal a creature you can touch.',
  Heal: 'Use the divine font to heal a creature within 30 feet, with 8 extra Hit Points per rank.',
  'Heal (3-Action)': 'Heal every living creature within 30 feet.',
  'Divine Lance': 'Cantrip. Spell attack within 60 feet.',
  'Electric Arc': 'Cantrip. Lightning strikes one or two foes within 30 feet. Basic Reflex save.',
  Frostbite: 'Cantrip. Cold damage to one foe within 60 feet. Basic Fortitude save.',
  Daze: 'Cantrip. Mental damage within 60 feet. Basic Will save; a critical failure stuns the target 1.',
  'Void Warp': 'Cantrip. Void damage within 30 feet. Basic Fortitude save; a critical failure enfeebles the target.',
  Shield: 'Cantrip. A shield of force gives +1 AC until your next turn and can block one hit.',
  'Force Bolt': 'Focus spell. An unerring bolt of force.',
  'Telekinetic Projectile': 'Cantrip. Spell attack with a hurled object.',
  'Drain Bonded Item': 'Free action. Cast a spell you have already cast today without a slot.',
  'Recall Knowledge': 'Study a creature to learn its weakest save.',
  Shove: 'Athletics against Fortitude DC. Push the target 5 feet, or 10 on a critical success.',
  'Familiar Focus': 'Your familiar restores 1 Focus Point.',
};

/** One line on each class, for the party sheet. */
export const CLASS_TEXT: Record<ClassName, string> = {
  Guardian: 'An armoured protector who taunts foes, blocks blows and takes hits meant for allies.',
  Investigator: 'A keen-eyed fighter who knows how a Strike will land before making it.',
  Cleric: 'A divine caster whose font of healing keeps the party standing.',
  Magus: 'A warrior who delivers spells through the edge of a blade.',
  Wizard: 'An arcane scholar with the widest range of destructive spells.',
};
