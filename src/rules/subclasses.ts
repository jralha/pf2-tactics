import { APPARITIONS, apparitionText } from './apparitions';
import { DOMAINS } from './domains';
import { GATES } from './gates';

/** A choice made at level 1 that changes a class's gear, features and available feats. */
export interface Subclass { name: string; text: string }

export const HARMFUL = '(harmful font)';

/**
 * Subclasses from Player Core pg. 112, 124 and 166, and Impossible Magic pg. 14. The first is the default.
 * Investigator, Champion and Monk: Player Core 2 pg. 91, 103 and 114. Ranger and Wizard: Player Core pg. 154 and 198, and Impossible Magic pg. 108. Animist: War of Immortals pg. 14.
 * Bard: Player Core pg. 97, Howl of the Wild pg. 65 and Feybound pg. 36.
 * A Fighter has no subclass, so the list offers weapon styles instead.
 */
export const SUBCLASSES: Record<string, Subclass[]> = {
  Cleric: [
    { name: 'Cloistered Cleric', text: 'Unarmored spellcaster whose spells improve sooner. Divine font grants extra Heals.' },
    { name: 'Warpriest', text: 'Medium armor, a mace and a shield. Better Fortitude and weapon training, slower spell training.' },
    { name: `Cloistered Cleric ${HARMFUL}`, text: 'As a cloistered cleric, but the font grants extra Harms instead of Heals.' },
    { name: `Warpriest ${HARMFUL}`, text: 'As a warpriest, but the font grants extra Harms instead of Heals.' },
  ],
  Magus: [
    { name: 'Laughing Shadow', text: 'Longsword and a free hand. Arcane Cascade makes you faster and hits off-guard foes harder. Dimensional Assault teleports you into a Strike.' },
    { name: 'Inexorable Iron', text: 'Greatsword. Arcane Cascade grants temporary Hit Points every turn. Thunderous Strike adds a sonic cone.' },
    { name: 'Sparkling Targe', text: 'Longsword and shield. In Arcane Cascade your raised shield helps against magic. Shielding Strike raises it as you attack.' },
    { name: 'Starlit Span', text: 'Shortbow. Spellstrike from up to 60 feet away. Shooting Star cuts through cover.' },
    { name: 'Twisting Tree', text: 'A two-handed staff with 10-foot reach. Spinning Staff strikes two foes.' },
    { name: 'Twofold Tine', text: 'Longsword and shortsword. In Arcane Cascade, striking with one empowers the other. Force Fling throws a Strike 15 feet.' },
  ],
  Fighter: [
    { name: 'Sword and shield', text: 'Longsword and steel shield. Raise the shield for +2 AC and block blows with it.' },
    { name: 'Greatsword', text: 'A two-handed blade with the biggest damage die. Suits Vicious Swing and Slam Down.' },
    { name: 'Twin blades', text: 'Longsword and shortsword. Suits Double Slice and Twin Parry.' },
    { name: 'Free hand', text: 'Longsword and an empty hand, for grabbing, tripping and parrying.' },
    { name: 'Polearm', text: 'A guisarme with 10-foot reach that can trip. Reactive Strikes cover more ground.' },
    { name: 'Archer', text: 'Composite shortbow with a 60-foot range increment. Dexterity comes first.' },
  ],
  Rogue: [
    { name: 'Thief', text: 'Two shortswords. Adds Dexterity to damage with finesse weapons.' },
    { name: 'Scoundrel', text: 'Rapier and dagger. A Feint leaves the foe off-guard until the end of your next turn, and you can Step afterwards.' },
    { name: 'Ruffian', text: 'A mace, a free hand and medium armor. Strength comes first, and any simple weapon can sneak attack.' },
    { name: 'Mastermind', text: 'Shortbow. A successful Recall Knowledge leaves the foe off-guard to you.' },
  ],
  Investigator: [
    { name: 'Forensic Medicine', text: 'Battle Medicine heals more, by your level. Trained in Medicine.' },
    { name: 'Empiricism', text: 'Look over a scene in an instant: Recall Knowledge as a free action, once a battle. Trained in one more skill.' },
    { name: 'Interrogation', text: 'Pointed Question catches a foe in a contradiction, which leaves it off-guard to your stratagem this turn. Trained in Diplomacy.' },
    { name: 'Alchemical Sciences', text: 'Versatile vials, one per point of Intelligence, brew elixirs in the middle of a fight. Needs a free hand. Trained in Crafting.' },
  ],
  Wizard: [
    { name: 'Battle Magic', text: 'Force Bolt never misses. Extra slots hold spells such as Breathe Fire and Fireball.' },
    { name: 'Ars Grammatica', text: 'Protective Wards gives AC to the party around you. Extra slots hold spells such as Command. The advanced focus spell does nothing in a battle.' },
    { name: 'The Boundary', text: 'Extra slots hold spells such as Grim Tendrils and Translocate. The first focus spell needs summoned creatures, so it does nothing here, but the advanced one frightens every foe nearby.' },
    { name: 'Civic Wizardry', text: 'Earthworks churns the ground into difficult terrain. Extra slots hold spells such as Hydraulic Push.' },
    { name: 'Mentalism', text: 'Charming Push stops a foe from attacking you. Extra slots hold spells such as Sleep and Vision of Death.' },
    { name: 'Protean Form', text: 'Scramble Body sickens a foe. Extra slots hold spells such as Enlarge and Vampiric Feast.' },
    { name: 'Unified Magical Theory', text: 'No extra slots, but one more 1st-level feat, and Drain Bonded Item works once for every spell rank. Hand of the Apprentice hurls your weapon.' },
    { name: 'Breathtaking Influence', text: 'Appeal to Authority weakens a foe against your emotion spells. Extra slots hold spells such as Fear and Confusion.' },
    { name: 'Keen Inquiry', text: 'Fact Check retries a failed Recall Knowledge. Its curriculum has nothing to use in a battle, so there are no extra slots here.' },
    { name: 'Nexian Spaces', text: 'Extradimensional Cover shelters one square. Extra slots, from rank 2, hold spells such as Dimensional Drop and Flicker.' },
    { name: 'Quantic Control', text: 'Circle of Weakness makes those inside weak to one energy. Extra slots hold spells such as Pummeling Rubble and Living Terrain.' },
  ],
  Champion: [
    { name: 'Justice', text: 'Retributive Strike: when a foe near you hurts an ally, blunt the damage and hit back if you can reach.' },
    { name: 'Liberation', text: 'Liberating Step: blunt the damage to an ally, who can break free of a hold and Steps away if fewer foes can reach them there.' },
    { name: 'Redemption', text: 'Glimpse of Redemption: a foe that hurts an ally spares them when at least half the harm would be resisted anyway. Otherwise the damage is blunted and the foe is enfeebled 2.' },
    { name: 'Grandeur', text: 'Flash of Grandeur: blunt the damage to an ally and dazzle the foe with light that nothing can conceal it from.' },
    { name: 'Obedience', text: 'Iron Command: a foe that hurts you must drop prone or take mental damage, and your Strikes against it hurt more. Foes kneel when the pain could cost them half their remaining HP.' },
    { name: 'Desecration', text: 'Selfish Shield: blunt damage to yourself, and hit the attacker harder.' },
    { name: 'Iniquity', text: 'Destructive Vengeance: take more damage to burn the attacker, and hit it much harder.' },
  ],
  // The rules give a Monk no subclass, so the list offers fighting styles instead.
  Monk: [
    // A style only sets attributes, gear and suggested feats. The stance itself always comes from a feat.
    { name: 'Tiger', text: 'Bleeding claws and 10-foot Steps. The style suggests the Tiger Stance feat, which gives them, and starts with Dexterity.' },
    { name: 'Dragon', text: 'Heavy kicks with the biggest die, and a roar that frightens. The style suggests the Dragon Stance feat, which gives them, and starts with Strength.' },
    { name: 'Crane', text: 'Light wing strikes behind a better guard. The style suggests the Crane Stance feat, which gives them, and starts with Dexterity.' },
    { name: 'Wolf', text: 'Jaws that trip foes you flank and bite harder when they are off-guard. The style suggests the Wolf Stance feat, which gives them, and starts with Dexterity.' },
    { name: 'Mountain', text: 'Falling stone blows, and AC without Dexterity. The style suggests the Mountain Stance feat, which gives both, and starts with Strength. AC is low until you take the stance.' },
    { name: 'Open Hand', text: 'Grabs, trips and throws. The style suggests the Reflective Ripple Stance and maneuver feats, and starts with Strength.' },
    { name: 'Qi Adept', text: 'Qi spells that empower blows, blast and heal. The style suggests the feats that teach them, and starts with Dexterity and Wisdom.' },
    { name: 'Monastic Weapons', text: 'Fights with a staff as fluently as with a fist. The style suggests the Monastic Weaponry feat, which allows that, and starts with Strength.' },
  ],
  Ranger: [
    { name: 'Flurry', text: 'A much smaller multiple attack penalty against your prey. Suits two blades.' },
    { name: 'Precision', text: 'Your first hit each round on your prey deals 1d8 more damage. Suits a bow.' },
    { name: 'Outwit', text: '+2 to Deception, Intimidation, Stealth and Recall Knowledge against your prey, and +1 AC against its attacks.' },
  ],
  Druid: [
    { name: 'Storm', text: 'Tempest Surge batters one foe with lightning. Starts with Storm Born.' },
    { name: 'Untamed', text: 'Untamed Form turns you into a beast. Untamed Shift grows claws. Starts with both order spells and 2 Focus Points.' },
    { name: 'Leaf', text: 'Cornucopia grows healing fruit. Starts with a leshy familiar, which restores a Focus Point.' },
    { name: 'Flame', text: 'Wildfire sets the ground alight. Starts with Fire Lung.' },
    { name: 'Stone', text: 'Crushing Ground traps and batters one foe. Starts with Steadying Stone.' },
    { name: 'Wave', text: 'Rising Surf carries you 35 feet over rough ground. Starts with Shore Step.' },
  ],
  Kineticist: GATES,
  Animist: [
    { name: 'Liturgist', text: 'Calls on each apparition in turn. Starts with Circle of Spirits, which swaps your primary apparition. From level 9, a Step or Tumble Through also Sustains a vessel or apparition spell.' },
    { name: 'Medium', text: 'Lets an apparition take over. Starts with Relinquish Control. From level 9 you have two primary apparitions, and both their vessel spells.' },
    { name: 'Seer', text: 'Sees what others cannot. Starts with Apparition Sense. Its bonuses against spirits, haunts and incorporeal undead do little here, because no such foe appears.' },
    { name: 'Shaman', text: 'Walks with a spirit familiar, which restores a Focus Point once per battle. From level 7 the familiar also holds one more apparition spell slot, three ranks below your highest.' },
  ],
  Bard: [
    { name: 'Maestro', text: 'Plays songs that last. Starts with Lingering Composition, which stretches a composition over three or four rounds, and knows Soothe.' },
    { name: 'Warrior', text: 'Sings in the thick of battle. Starts with Martial Performance, which extends Courageous Anthem when you hurt a foe with a Strike, and knows Fear.' },
    { name: 'Enigma', text: 'Knows a little about everything. Starts with Bardic Lore, which can Recall Knowledge about any foe, and knows Sure Strike.' },
    { name: 'Polymath', text: 'Turns a hand to anything. Starts with Versatile Performance, which Demoralizes with Performance. Its spell, Phantasmal Minion, does nothing in battle.' },
    { name: 'Trickster', text: 'Fools everyone. Starts with Bamboozling Performance, which Feints and Creates a Diversion with Performance, and knows Biting Words.' },
    { name: 'Zoophonia', text: 'Speaks with beasts. Starts with Zoophonic Communication. That and its spell, Summon Animal, do nothing here, because there are no tame animals.' },
  ],
};

/** Another choice a class makes, such as a Wizard's thesis. The first option is the default. */
export interface Choice {
  key: string; label: string;
  /** The level it comes at. */
  level: number;
  options: Subclass[];
  /** Whether a subclass gets to choose. */
  when?: (subclass: string) => boolean;
}

const APPARITION_OPTIONS: Subclass[] = APPARITIONS.map(a => ({ name: a.name, text: apparitionText(a) }));

/** Choices beside the subclass, by class. Player Core pg. 195, Player Core 2 pg. 88 and 118, and War of Immortals pg. 16. */
export const CHOICES: Record<string, Choice[]> = {
  // Each apparition can be attuned once; `resolve` sees to that.
  Animist: [
    { key: 'apparition1', label: 'Primary apparition', level: 1, options: APPARITION_OPTIONS },
    { key: 'apparition2', label: 'Second apparition', level: 1, options: APPARITION_OPTIONS },
    { key: 'apparition3', label: 'Third apparition', level: 7, options: APPARITION_OPTIONS },
  ],
  Wizard: [{ key: 'thesis', label: 'Arcane thesis', level: 1, options: [
    { name: 'Spell Blending', text: 'Trade two slots of one rank for one more slot up to two ranks higher.' },
    { name: 'Experimental Spellshaping', text: 'One more feat, for a 1st-level spellshape.' },
    { name: 'Improved Familiar Attunement', text: 'Gain the Familiar feat and one more cantrip. From level 7 the familiar also holds one more spell slot, three ranks below your highest.' },
    { name: 'Spell Substitution', text: 'Swap prepared spells in ten quiet minutes. Does nothing during a battle.' },
    { name: 'Staff Nexus', text: 'A staff with a cantrip and a 1st-rank spell. Slots you give up charge it, and each charge casts that spell. Hold a staff to use it.' },
  ] }],
  // A Warpriest has to take Domain Initiate for a domain.
  Cleric: [{ key: 'domain', label: 'Domain', level: 1, when: subclass => baseSubclass(subclass) === 'Cloistered Cleric', options: DOMAINS.map(({ name, text }) => ({ name, text })) }],
  Champion: [
    { key: 'devotion', label: 'Devotion spell', level: 1, options: [
      { name: 'Lay on Hands', text: 'Restore 6 HP per rank by touch with one action, and give anyone but yourself +2 AC for a round.' },
      { name: 'Shields of the Spirit', text: 'Raise your shield to give allies in your aura +1 AC and burn foes that attack them. Needs a shield.' },
      { name: 'Touch of the Void', text: 'Harm a foe by touch with one action, 1d6 void per rank, and lower its AC for a round.' },
    ] },
    { key: 'blessing', label: 'Blessing of the devoted', level: 3, options: [
      { name: 'Blessed Armament', text: 'Critical specialization with your weapon, and a Fearsome rune beyond its usual number. A thrown weapon that is Fearsome already gets Returning.' },
      { name: 'Blessed Shield', text: 'Your shield has 8 Hardness and 64 HP at level 3. From level 4, when shields are already reinforced, it has 1 more Hardness.' },
      { name: 'Blessed Swiftness', text: '+5 feet of Speed, and allies in your aura get +2 AC against reactions to their movement.' },
    ] },
  ],
  Monk: [{ key: 'path', label: 'Path to perfection', level: 7, options: [
    { name: 'Reflex', text: 'Master in Reflex saves, and a success becomes a critical success.' },
    { name: 'Fortitude', text: 'Master in Fortitude saves, and a success becomes a critical success.' },
    { name: 'Will', text: 'Master in Will saves, and a success becomes a critical success.' },
  ] }],
};

export const choicesFor = (className: string, subclass: string, level: number): Choice[] =>
  (CHOICES[className] ?? []).filter(c => c.level <= level && (!c.when || c.when(subclass)));

export const defaultSubclass = (className: string): string => SUBCLASSES[className]?.[0].name ?? '';

/** The part of a subclass that decides statistics and gear, without the font. */
export const baseSubclass = (subclass: string): string => subclass.replace(` ${HARMFUL}`, '');
