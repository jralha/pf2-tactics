// A Commander's tactics: what there is to learn, and how many fit the folio and the day's drill. What they do in a battle is in commander.ts.

export type TacticKind = 'Mobility' | 'Offensive' | 'Expert';
export interface Tactic {
  name: string; kind: TacticKind; cost: 1 | 2; text: string;
  /** Waves the banner, so it has to be in hand or on the weapon, and the Commander can't respond to it. */
  brandish: boolean;
  /** Why it is never used here, for a tactic that has nothing to act on. */
  idle?: string;
  source: string;
}

const tactic = (name: string, kind: TacticKind, cost: 1 | 2, brandish: boolean, page: string, text: string, idle?: string): Tactic => ({ name, kind, cost, brandish, text, idle, source: page.startsWith('P') ? page : `Battlecry! pg. ${page}` });
/** Starts the name of an order to a squadmate, as in "Order: Fighter, Strike". */
export const ORDER = 'Order: ', ORDER_DONE = `${ORDER}Done`;
/** Who an order is for, and what they do. */
export function orderOf(name: string): { who: string; verb: string } | null {
  const match = name.match(/^Order: ([^,]+), (.+)$/);
  return match && { who: match[1], verb: match[2] };
}
const DESTINY = "Pathfinder #223: Hell's Destiny pg. 227";

/** Every common tactic up to expert, which is as far as level 10 goes. Battlecry! pg. 25 to 27. */
export const TACTICS: Tactic[] = [
  tactic('Strike Hard!', 'Offensive', 2, true, '26', 'A squadmate in your banner’s aura Strikes as a reaction.'),
  tactic('Gather to Me!', 'Mobility', 1, false, '25', 'Every squadmate can Stride as a reaction, and has to end up in your banner’s aura or as close to it as they can get.'),
  tactic('Pincer Attack', 'Offensive', 1, false, '26', 'You and every squadmate can Step as a reaction. A foe beside one of you is then off-guard to melee attacks from the others who responded, until your next turn.'),
  tactic('Tactical Takedown', 'Offensive', 2, false, '26', 'Two of the squad in your banner’s aura can Stride half their Speed as a reaction. A foe that both end up beside makes a Reflex save against your class DC or falls prone.'),
  tactic('Shields Up!', 'Offensive', 1, false, '26', 'Everyone in your banner’s aura can Raise a Shield as a reaction, or parry with a parry weapon, or cast the Shield cantrip if they have it.'),
  tactic('Double Team', 'Offensive', 2, false, '26', 'One of the squad Shoves or Repositions a foe for free. If that leaves the foe beside another of the squad, they can Strike it in melee as a reaction.'),
  tactic('Coordinating Maneuvers', 'Offensive', 1, true, '26', 'A squadmate in your banner’s aura Steps for free. If that brings them beside a foe, they can Reposition it as a reaction.'),
  tactic('Defensive Retreat', 'Mobility', 2, true, '25', 'Each squadmate in your banner’s aura can Step up to three times for free, away from foes.'),
  tactic('End it!', 'Offensive', 2, true, '26', 'Only when you outnumber the foes and one has fallen since the start of your last turn. You and your allies in the aura Step towards a foe for free. Foes within 10 feet of any of you flee for a round on a failed Will save, and are frightened 2 as well on a critical failure. Foes of a higher level than yours save one degree better.'),
  tactic('Passage of Lines', 'Mobility', 1, false, '25', 'Everyone in your banner’s aura can trade places with an ally beside them.'),
  tactic('Protective Screen', 'Mobility', 1, true, '25', 'A squadmate Strides towards another one in your banner’s aura as a reaction. If they end up beside each other, the other can cast and shoot without triggering reactions until the end of their next turn, as long as the two stay together.'),
  tactic('Shadows in the Moonlight', 'Mobility', 1, false, DESTINY, 'You and the squad in your banner’s aura Hide and Sneak better until the end of your next turn: +2 if you are an expert in Warfare Lore, +3 if you are a master. With two actions, two squadmates can also Hide or Sneak for free. While this is prepared, you can use Warfare Lore in place of Stealth to Hide and Sneak.'),
  tactic('Naval Training', 'Mobility', 1, false, '25', 'You and every squadmate swim until the end of your next turn, so water is not difficult terrain.'),
  tactic('Mountaineering Training', 'Mobility', 1, false, '25', 'You and every squadmate gain a climb Speed of 20 feet.', 'No effect here: there is nothing to climb.'),
  tactic('Reload!', 'Offensive', 1, false, '26', 'Every squadmate can reload a weapon as a reaction.', 'No effect here: no weapon in the game needs reloading.'),
  tactic('Demoralizing Charge', 'Expert', 2, true, '27', 'Two squadmates in your banner’s aura Stride towards a foe for free, and can Strike it in melee as a reaction. A foe they hit is frightened 1 on a failed Will save, or 2 on a critical failure. The save is harder when both attack the same foe.'),
  tactic('Slip and Sizzle', 'Expert', 2, false, '27', 'One of the squad Trips a foe beside them as a reaction. If it falls, another can cast a ranged spell of up to two actions that damages it, as a reaction too. After a spell from a slot or Focus Point, the caster is slowed 1 on their next turn and starts it without a reaction.'),
  tactic('Buckle-cut blitz', 'Expert', 2, true, '26', 'Two squadmates in your banner’s aura can Stride as a reaction. Foes they pass are clumsy 1 for a round on a failed Reflex save, or 2 on a critical failure. They take the way that passes the most foes.'),
  tactic('Stupefying Raid', 'Expert', 2, true, '27', 'Two squadmates in your banner’s aura can Stride as a reaction. Foes they pass are stupefied 1 for a round on a failed Will save, or 2 on a critical failure. They take the way that passes the most foes.'),
  tactic('Take the High Ground', 'Expert', 1, false, '27', 'A squadmate in your banner’s aura Strides towards another of the squad for free. If they end up beside each other, the first can Leap 25 feet as a reaction.'),
  tactic('Alley-oop', 'Expert', 1, false, '26', 'A squadmate tosses a consumable to another, who uses it as a reaction.', 'No effect here: nobody carries consumables.'),
];

export const tacticNamed = (name: string): Tactic | undefined => TACTICS.find(t => t.name === name);

/** The level at which a Commander learns expert tactics. */
export const EXPERT_LEVEL = 7;
const EXPANSIONS = ['Tactical Expansion', 'Tactical Expansion (Again)'];

/** How many tactics the folio holds. Battlecry! pg. 22 and 23. */
export const folioSize = (level: number, feats: readonly string[]): number => 5 + (level >= EXPERT_LEVEL ? 2 : 0) + 2 * EXPANSIONS.filter(f => feats.includes(f)).length;
/** How many of them can be expert ones: those learned from level 7 on. */
const expertRoom = (level: number, feats: readonly string[]): number => (level < EXPERT_LEVEL ? 0 : 2 + 2 * EXPANSIONS.filter(f => feats.includes(f)).length);
/** How many are prepared each day. */
export const preparedCount = (level: number, feats: readonly string[]): number => 3 + (level >= EXPERT_LEVEL ? 1 : 0) + (feats.includes('Efficient Preparation') ? 1 : 0);

/** The tactics in an order that suits most parties. */
const PLAN = ['Strike Hard!', 'Gather to Me!', 'Pincer Attack', 'Tactical Takedown', 'Shields Up!', 'Double Team', 'Defensive Retreat', 'Passage of Lines', 'End it!', 'Protective Screen', 'Coordinating Maneuvers'];
const EXPERT_PLAN = ['Strike Hard!', 'Demoralizing Charge', 'Gather to Me!', 'Slip and Sizzle', ...PLAN.slice(2)];

/** The tactics a Commander knows, the prepared ones first. Gaps are filled from the usual plan. */
export function folioFor(level: number, feats: readonly string[], chosen: readonly string[] = []): string[] {
  const known = fitTactics(level, feats, chosen).kept;
  for (const name of [...(level >= EXPERT_LEVEL ? EXPERT_PLAN : PLAN), ...TACTICS.map(t => t.name)]) if (known.length < folioSize(level, feats) && fitTactics(level, feats, [...known, name]).errors.length === 0) known.push(name);
  return known;
}

/** Warfare Lore rises with the class. */
export const warfareRank = (level: number): number => (level >= 15 ? 4 : level >= EXPERT_LEVEL ? 3 : level >= 3 ? 2 : 1);

/** Keep the tactics that fit, and say why the others do not. */
export function fitTactics(level: number, feats: readonly string[], chosen: readonly string[]): { kept: string[]; errors: string[] } {
  const kept: string[] = [], errors: string[] = [];
  for (const name of chosen) {
    const t = tacticNamed(name);
    if (!t) errors.push(`'${name}' is not a tactic.`);
    else if (kept.includes(name)) errors.push(`${name} is in the folio already.`);
    else if (kept.length >= folioSize(level, feats)) errors.push(`The folio holds ${folioSize(level, feats)} tactics.`);
    else if (t.kind === 'Expert' && kept.filter(n => tacticNamed(n)!.kind === 'Expert').length >= expertRoom(level, feats)) errors.push(level < EXPERT_LEVEL ? `${name} comes at level ${EXPERT_LEVEL}.` : `${name}: only ${expertRoom(level, feats)} tactics can be expert ones.`);
    else kept.push(name);
  }
  return { kept, errors };
}
