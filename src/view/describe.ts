import { ACTION_TEXT } from '../data/actions';
import type { Combatant } from '../rules/combatant';
import { describeForm } from '../rules/druid';
import { conditionLabel } from '../rules/effects';
import type { Encounter } from '../rules/encounter';
import { describeBlast, impulseFeat } from '../rules/kineticist';
import { type Feat, FEATS } from '../rules/feats';
import { spellNamed, type SpellSpec } from '../rules/spells';
import { ORDER, ORDER_DONE, orderOf, tacticNamed } from '../rules/tactics';
import { h } from './dom';

export type Category = 'Move' | 'Attack' | 'Class' | 'Spells' | 'Skills';
export const CATEGORIES: Category[] = ['Attack', 'Move', 'Class', 'Spells', 'Skills'];

const MOVES = /^(Open Door|Close Door|Stride|Step|Sneak|Mobile Step|Advance|Kip Up|Free Step|Crawl|Stand|Take Cover|Leave Cover|Tumble Through|Rising Surf|Fly|Junction Stride|Junction Step|Steam Leap|Four Winds: .+)$/;
const SKILLS = /^(Demoralize|Recall Knowledge|Automatic Knowledge|Expeditious Inspection|Pointed Question|Quick Tincture: .+|Grapple|Disarm|Reposition|Bon Mot|Create a Diversion|Hide$|Distracting Performance|Dirty Trick|Evangelize|Disturbing Knowledge|Battle Medicine|First Aid: |Aid$|Parry$|Avert Gaze|Shove|Strategic Shove|Strategic Trip|Trip|Feint|Escape|Raise |Twin Parry|Dueling Parry|Spell Parry|Predictable!|Analyze Weakness|Magus's Analysis|Dazzling Display|Deimatic Display|Eat Fruit|Eat Produce|Reload Ballista)/;
/** Cantrips and shapes that are not in the spell list. */
const OWN_SPELLS = /^(Divine Lance|Daze|Void Warp|Shield|Telekinetic Projectile|Heal touch|Heal \(3-Action\)|Directed Channel Heal|Pop Blister|Force Bolt|Dismiss Form|Release Luminance|Still the Dust|Stir the Dust)$/;
/** Attacks that do not say so in their name. */
const ATTACKS = new Set(['Vicious Swing', 'Double Slice', 'Double Shot', 'Triple Shot', 'Twin Feint', 'Slam Down', 'Crashing Slam', 'Combat Grab', 'Dual-Handed Assault', 'Lunge', 'Proud Nail',
  'Twist The Knife', 'Underhanded Assault', 'Head Stomp', 'Sudden Charge', 'Juggernaut Charge', 'Combat Assessment', 'Assisting Shot', 'Debilitating Shot', 'Incredible Aim', 'Dazing Blow',
  'Advantageous Assault', 'Positioning Assault', 'Parting Shot', 'Rip and Tear', 'Brutal Crush', 'Force Fling', 'Shooting Star', 'Shield Wallop', 'Flying Tackle', 'Recharging Flurry',
  'Spinning Staff', 'Dimensional Assault', 'Brutish Shove', 'Quick Reversal', 'Shatter Defenses', 'Sleek Reposition', 'Spear Dancer', 'Mobile Shot', 'Stomp Ground', 'Shoulder Check',
  // Champion

  // Monk
  'Flurry of Blows', 'Flurry: Grapple and Trip', 'Flying Kick', 'Whirling Throw', 'Gorilla Pound', 'Momentous Charge', 'Tiger Slash', 'Wolf Drag', 'Blazing Streak', 'Cobra Envenom', 'Peafowl Strut', 'One-inch Punch', 'One-inch Punch (3 actions)',
  'Stand Still', 'Crane Flutter', 'Return Fire', 'Projectile Snatching', 'Mixed Maneuver: Grapple and Trip', 'Mixed Maneuver: Trip and Shove', 'Mixed Maneuver: Grapple and Reposition', 'Sleeper Hold',

  // Ranger
  'Twin Takedown', 'Hunted Shot', 'Guiding Shot', "Hunter's Aim", 'Deadly Aim', 'Penetrating Shot', 'Haft Beatdown',

  // Animist
  'Roaring Heart',
]);
/** Skill actions from a Bard's feats. */
const LORE = /^(Bestial Snarling|Combat Reading|Misdirecting Composition)/;

/** What an ally does on a Commander's order, or on the cue of a Bard's composition. */
const ORDERS: Record<string, string> = {
  Stride: 'Move right away, as their reaction.', Step: 'Move 5 feet without triggering reactions.', Strike: 'Strike with their own weapon and bonuses. It does not count towards your attacks this turn.',
  Shove: 'Athletics against Fortitude DC, pushing the foe 5 feet, or 10 on a critical success.', Reposition: 'Athletics against Fortitude DC, moving the foe up to 5 feet, or 10 on a critical success.', Trip: 'Athletics against Reflex DC. If the foe falls, another of the squad can cast a spell at it.',
  Swap: 'Trade places with an ally beside them. Nobody reacts to it.', Screen: 'Choose who they shield from reactions.', Leap: 'Leap up to 25 feet, over anything in the way.', Topple: 'Choose the foe that has to save or fall prone.',
  'Raise Shield': 'Gain +2 AC until their next turn.', Parry: 'Gain the AC bonus of their parry weapon until their next turn.', Shield: 'Cast the cantrip for +1 AC.',
};
/** The action itself, without whom it was ordered from. */
export const deedOf = (name: string): string => orderOf(name)?.verb ?? name;

/** A spell option's name without its source, actions and rank. */
export const spellName = (name: string) => deedOf(name).replace(/^(Bonded|Split|Scroll|Echo|Staff|Apparition|Reflection|Sustain|Channel|Crawling Fire): /, '').replace(/( \d)? R\d$/, '');
/** The spell an action casts, if any. */
export const spellOf = (name: string): SpellSpec | undefined => (OWN_SPELLS.test(deedOf(name)) ? undefined : spellNamed(spellName(name)));

export function categoryOf(name: string): Category {
  if (name.startsWith(ORDER) || tacticNamed(name) || name.startsWith('Shadows in the Moonlight')) return 'Class';
  if (MOVES.test(name) && !/ R\d$/.test(name)) return 'Move';
  if (SKILLS.test(name) || LORE.test(name)) return 'Skills';
  if (/ R\d$/.test(name) || OWN_SPELLS.test(name) || /^(Bonded|Split|Scroll|Echo|Staff|Apparition|Reflection|Sustain|Darkened Forest Form|Untamed Form|Untamed Shift|Plant Form): /.test(name) || spellOf(name)) return 'Spells';
  if (/Strike\b|^Throw |Spellstrike|Swipe|Smite|Fist$|Fang$|Blast( \(|$)|^(Lightning Rod|Fire Ballista)$/.test(name) || ATTACKS.has(name)) return 'Attack';
  return 'Class';
}

/** Spell names as players read them. */
export function prettyName(name: string): string {
  const order = orderOf(name);
  return name === ORDER_DONE ? 'Carry on' : !order ? plainName(name) : order.who === 'Commander' && /^(Set aside|Prepare) /.test(order.verb) ? order.verb : `${order.who}: ${plainName(order.verb)}`;
}
const plainName = (name: string) => name.replace(/ \([23] actions\)$/, '').replace(/( \d)? R(\d)$/, ', rank $2').replace(/^(Untamed Form|Plant Form|Untamed Shift|Darkened Forest Form|Apparition|Reflection): /, '').replace(/^Darkened Forest Form \((.+)\)$/, '$1');

const DEFENSES = { AutoHit: 'no roll', SpellAttack: 'spell attack', Reflex: 'Reflex save', Fortitude: 'Fortitude save', Will: 'Will save', ReflexOrWill: 'Reflex or Will save', None: 'no roll' };

/** The damage dice of a spell at a rank, or an empty string. */
function damageAt(spec: SpellSpec, rank: number): string {
  const up = Math.max(0, Math.trunc((rank - spec.baseRank) / spec.step));
  const main = spec.dice + up * spec.heightenDice, extra = spec.extraDice + up * spec.extraHeightenDice;
  return [main > 0 && spec.sides > 0 ? `${main}d${spec.sides}` : '', extra > 0 && spec.extraSides > 0 ? `${extra}d${spec.extraSides}` : ''].filter(Boolean).join(' + ');
}

/** What a spell does when cast at a rank. */
export function spellText(spec: SpellSpec, rank = spec.baseRank): string {
  if (spec.text) {
    const now = damageAt(spec, rank), scale = spec.traits.includes('impulse') ? 'level' : 'rank';
    return `${spec.text}${rank > spec.baseRank && now && !spec.byCost && spec.heightenDice > 0 ? ` At ${scale} ${rank}: ${now}.` : ''}${spec.rangeFeet > 5 && !/ range|within|reach|line|cone/.test(spec.text) ? ` Range ${spec.rangeFeet} feet.` : ''}`;
  }
  const parts: string[] = [];
  if (spec.variableActions) parts.push('Shards of force that never miss. Each deals 1d4+1');
  else if (spec.chromaticRay) parts.push('Heavy damage of a random energy type');
  else if (spec.dice > 0) parts.push(`${damageAt(spec, rank)} damage`);
  if (spec.frightenedFailure) parts.push(`frightens on a failure (${spec.frightenedFailure})`);
  if (spec.persistentFireDice) parts.push('persistent fire on a failure');
  if (spec.knockback) parts.push('pushes the target');
  const area = spec.area === 'Single' ? 'One creature' : spec.area === 'TwoTargets' ? 'Up to two creatures' : `${spec.areaFeet}-foot ${spec.area.toLowerCase()}`;
  const text = `${parts.join(', ')}. ${area}${spec.rangeFeet > 5 ? `, range ${spec.rangeFeet} feet` : ''}, ${DEFENSES[spec.defense]}.`;
  return text[0].toUpperCase() + text.slice(1);
}

/** The feat an action comes from, if any. */
export const featBehind = (unit: Combatant, action: string): Feat | undefined => {
  const plain = impulseFeat(action).replace(/^(Channel|Crawling Fire): /, '').replace(/: .+$/, '');
  return unit.build?.selectedFeats.find(f => f.effect.grantsAction === plain || f.name === plain) ??
    FEATS.find(f => f.className === unit.name && (f.effect.grantsAction === plain || f.name === plain));
};

const THROW_TEXT = 'Throw the weapon. Without the Returning rune it takes two actions, because you draw another.';

/** What an action does, in a sentence or two. */
export function describeAction(battle: Encounter, unit: Combatant, name: string): string {
  if (name === ORDER_DONE) return 'Go on with your turn. Whoever has not acted keeps their reaction.';
  const order = orderOf(name), who = order && battle.order.find(u => u.name === order.who);
  if (order && who) return ORDERS[order.verb] ?? tacticNamed(order.verb.replace(/^(Set aside|Prepare) /, ''))?.text ?? describeAction(battle, who, order.verb);
  const tactic = tacticNamed(name.replace(/ \(2 actions\)$/, ''));
  if (tactic) return tactic.text;
  const shape = name.match(/^(?:Untamed|Plant|Darkened Forest) Form: (.+)$/)?.[1] ?? spellName(name).match(/^(?:Darkened Forest|Devouring Dark|Animal|Aerial) Form \((.+)\)$/)?.[1];
  if (shape && !name.startsWith('Sustain: ')) return describeForm(battle, unit, shape, Number(name.match(/ R(\d)$/)?.[1] ?? battle.rank));
  const spec = spellOf(name);
  if (name.startsWith('Sustain: ')) return `Keep ${spellName(name)} going. ${spec?.text ?? ''}`;
  if (ACTION_TEXT[name]) return ACTION_TEXT[name];
  const blast = unit.name === 'Kineticist' ? describeBlast(battle, unit, name) : '';
  if (blast) return blast;
  if (spec) return `${name.startsWith('Channel: ') ? 'Open your aura and enter this stance. ' : ''}${spellText(spec, spec.traits.includes('impulse') ? battle.level : Number(name.match(/ R(\d)$/)?.[1] ?? battle.rank))}`;
  const kind = ACTION_TEXT[name.replace(/: .+$/, '')];
  if (kind) return kind;
  const natural = unit.form?.strikes.find(s => name === `${s.name} Strike`);
  if (natural) return `${natural.dice}d${natural.sides}+${natural.bonus} ${natural.damageType}, reach ${natural.reach} feet${natural.isAgile ? ', agile' : ''}${natural.effect ? `, ${natural.effect}` : ''}.`;
  if (unit.inHand && name === `${unit.inHand.name} Strike`) return `Strike with your weapon instead of your stance: d${unit.inHand.sides}.`;
  if (name.startsWith('Throw ')) return THROW_TEXT;
  const assured = name.match(/^(.+) \(Assurance\)$/)?.[1];
  if (assured) return `${ACTION_TEXT[assured]} Uses a fixed result of 10 plus your proficiency instead of a roll, so the penalty for earlier attacks does not matter.`;
  return featBehind(unit, name)?.effect.combatRule ?? '';
}

/** How much of its Hit Points a creature has left, as a bar. */
export function hpBar(unit: Combatant): HTMLElement {
  const share = Math.max(0, unit.hp / unit.maxHp);
  return h('span', { className: 'hp' }, h('i', { className: share <= 0.25 ? 'critical' : share <= 0.5 ? 'hurt' : '', style: `width:${share * 100}%` }));
}

/** Conditions worth showing beside a unit. */
export function conditionsOf(unit: Combatant, affliction: string): string[] {
  const list: string[] = [];
  if (unit.blinded) list.push('Blinded'); else if (unit.dazzled > 0) list.push('Dazzled');
  if (unit.dead) list.push('Dead'); else if (unit.dying > 0) list.push(`Dying ${unit.dying}`); else if (unit.hp <= 0 && !unit.hostile) list.push('Unconscious');
  if (unit.form) list.push(`${unit.form.name} form`);
  if (unit.wounded > 0) list.push(`Wounded ${unit.wounded}`);
  if (unit.frightened > 0) list.push(`Frightened ${unit.frightened}`);
  if (unit.prone && unit.hp > 0) list.push('Prone');
  if (unit.exposed) list.push('Off-guard');
  if (unit.taunted) list.push('Taunted');
  if (unit.fireDice > 0) list.push('Burning');
  for (const p of unit.persistent) list.push(p.kind === 'Bleed' ? 'Bleeding' : `Persistent ${p.kind.toLowerCase()}`);
  if (unit.tempHp > 0) list.push(`${unit.tempHp} temporary HP`);
  if (unit.shield > 0) list.push('Shield raised');
  if (unit.takingCover) list.push('In cover');
  if (unit.cascade) list.push('Arcane Cascade');
  if (unit.heroic) list.push('Heroic Recovery');
  // Conditions by name; plain bonuses by the spell or feat that gave them.
  for (const x of unit.effects) if (!unit.relieved(x.kind)) list.push(conditionLabel(x.kind, x.value) || (/^[A-Z]/.test(x.name) && x.name !== 'Untamed Form' ? x.name : ''));
  if (affliction) list.push(...affliction.split(/ · |, /));
  return [...new Set(list.filter(Boolean))];
}
