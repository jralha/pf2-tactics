import { ACTION_TEXT } from '../data/actions';
import type { Combatant } from '../rules/combatant';
import { type Feat, FEATS } from '../rules/feats';
import { SPELLS, type SpellSpec } from '../rules/spells';

export type Category = 'Move' | 'Attack' | 'Class' | 'Spells' | 'Skills';
export const CATEGORIES: Category[] = ['Attack', 'Move', 'Class', 'Spells', 'Skills'];

const MOVES = /^(Stride|Step|Crawl|Stand|Take Cover|Leave Cover)$/;
const SKILLS = /^(Demoralize|Recall Knowledge|Avert Gaze|Shove|Raise Shield|Raise Symbol)/;
const CANTRIPS = /^(Ignition|Divine Lance|Electric Arc|Frostbite|Daze|Void Warp|Shield|Telekinetic Projectile|Heal|Heal touch|Heal \(3-Action\))$/;
const SPELL_LIST = Object.values(SPELLS);

export function categoryOf(name: string): Category {
  if (MOVES.test(name)) return 'Move';
  if (SKILLS.test(name)) return 'Skills';
  if (/ R\d$/.test(name) || CANTRIPS.test(name) || /^(Bonded|Split|Scroll): /.test(name)) return 'Spells';
  if (/Strike\b|Spellstrike|Swipe|Smite|Fist$|Fang$/.test(name)) return 'Attack';
  return 'Class';
}

/** Spell names as players read them. */
export const prettyName = (name: string) => name.replace(/^Force Barrage (\d) R(\d)$/, 'Force Barrage, rank $2').replace(/ R(\d)$/, ', rank $1');

const findSpell = (name: string) => SPELL_LIST.find(s => name.replace(/^(Bonded|Split|Scroll): /, '').startsWith(s.name));

function spellText(spec: SpellSpec, name: string): string {
  const rank = Number(name.match(/ R(\d)$/)?.[1] ?? spec.baseRank), up = Math.max(0, rank - spec.baseRank);
  const parts: string[] = [];
  if (spec.variableActions) parts.push(`Shards of force that never miss. Each deals 1d4+1`);
  else if (spec.chromaticRay) parts.push('Heavy damage of a random energy type');
  else if (spec.dice > 0) parts.push(`${spec.dice + up * spec.heightenDice}d${spec.sides}${spec.extraDice ? ` + ${spec.extraDice + up * spec.extraHeightenDice}d${spec.extraSides}` : ''} damage`);
  if (spec.frightenedFailure) parts.push(`frightens on a failure (${spec.frightenedFailure})`);
  if (spec.persistentFireDice) parts.push('persistent fire on a failure');
  if (spec.knockback) parts.push('pushes the target');
  const area = spec.area === 'Single' ? 'One creature' : spec.area === 'TwoTargets' ? 'Up to two creatures' : `${spec.areaFeet}-foot ${spec.area.toLowerCase()}`;
  const defense = { AutoHit: 'no roll', SpellAttack: 'spell attack', Reflex: 'Reflex save', Fortitude: 'Fortitude save', Will: 'Will save', ReflexOrWill: 'Reflex or Will save' }[spec.defense];
  return `${parts.join(', ')}. ${area}, range ${spec.rangeFeet} feet, ${defense}.`;
}

/** The feat an action comes from, if any. */
export const featBehind = (unit: Combatant, action: string): Feat | undefined => {
  const plain = action.replace(/ \(.+\)$/, '').replace(/: .+$/, '');
  return unit.build?.selectedFeats.find(f => f.effect.grantsAction === plain || f.name === plain) ??
    FEATS.find(f => f.className === unit.name && (f.effect.grantsAction === plain || f.name === plain));
};

/** What an action does, in a sentence or two. */
export function describeAction(unit: Combatant, name: string): string {
  if (ACTION_TEXT[name]) return ACTION_TEXT[name];
  const spec = / R\d$|^(Bonded|Split|Scroll): /.test(name) ? findSpell(name) : undefined;
  if (spec) return spellText(spec, name);
  return featBehind(unit, name)?.effect.combatRule ?? '';
}

/** Conditions worth showing beside a unit. */
export function conditionsOf(unit: Combatant, affliction: string): string[] {
  const list: string[] = [];
  if (unit.blinded) list.push('Blinded'); else if (unit.dazzled > 0) list.push('Dazzled');
  if (unit.dying >= 4) list.push('Dead'); else if (unit.dying > 0) list.push(`Dying ${unit.dying}`);
  if (unit.wounded > 0) list.push(`Wounded ${unit.wounded}`);
  if (unit.frightened > 0) list.push(`Frightened ${unit.frightened}`);
  if (unit.prone && unit.hp > 0) list.push('Prone');
  if (unit.exposed) list.push('Off-guard');
  if (unit.taunted) list.push('Taunted');
  if (unit.fireDice > 0) list.push('Burning');
  if (unit.shield > 0) list.push('Shield raised');
  if (unit.takingCover) list.push('In cover');
  if (unit.cascade) list.push('Arcane Cascade');
  if (unit.heroic) list.push('Heroic Recovery');
  if (affliction) list.push(...affliction.split(/ · |, /));
  return list;
}
