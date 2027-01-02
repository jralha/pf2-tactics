import { aid } from './aid';
import { sinkTo, uplift } from './bard';
import { heldWeapon, thrownProfile, weaponPotency } from './arms';
import { attackPenalty, Degree, resolveCheck, stack } from './checks';
import { tend, unsteadied } from './commander';
import { attack, damage, isFlanked, NEXT_ATTACK, provoke, strike, targetAt } from './combat';
import type { Combatant } from './combatant';
import { sizeOf, speaksCommon } from './defenses';
import { practice } from './domainSpells';
import { afflict, cure, frighten, mend } from './effects';
import { confuse } from './confusion';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { investigatorAllySkillMod } from './investigator';
import { classPenalty, maneuverBonus, skillBonus } from './hooks';
import { kineticistSkill } from './kineticist';
import { creatureKnowledgeDc, knowledgeSkill, recall, recallTargets, warfareLore } from './knowledge';
import { reacts } from './reactions';
import { hiddenFrom, stealth, stealthOptions } from './stealth';
import { EXPERT, MASTER, type Skill, SKILL_ATTRIBUTE, TRAINED } from './skills';
import { pushAway } from './spells';
import type { Option } from './types';

/** Proficiency with a skill, including the level a hero adds to skills they never trained. */
export function proficiency(e: Encounter, a: Combatant, skill: Skill): number {
  const rank = a.ranks[skill] ?? 0;
  if (rank > 0) return rank * 2 + e.level;
  if (a.has('Eclectic Skill')) return e.level;
  return a.has('Untrained Improvisation') ? Math.max(0, e.level - (e.level >= 7 ? 0 : e.level >= 5 ? 1 : 2)) : 0;
}

/** A skill modifier with penalties. Armor hinders Strength and Dexterity skills, except in attacks. */
export function skillMod(e: Encounter, a: Combatant, skill: Skill, attacking = false, item = 0): number {
  const attribute = SKILL_ATTRIBUTE[skill];
  const weak = attribute === 'str' ? a.level('enfeebled') : attribute === 'dex' ? a.level('clumsy') : a.level('stupefied');
  const armor = !attacking && (attribute === 'str' || attribute === 'dex') ? a.checkPenalty : 0;
  if (a.name === 'Commander') {
    const lore = drilledLore(e, a, skill);
    if (lore !== null) return lore;
  }
  const drilled = skill === 'Stealth' && !a.ranks.Stealth && a.level('led') > 0 ? Math.max(0, e.level - proficiency(e, a, skill)) : 0;
  return a[attribute] + proficiency(e, a, skill) + drilled + Math.max(item, a.skillItem[skill] ?? 0) + kineticistSkill(e, a, skill) + (skill === 'Athletics' ? a.level('athleticsStatus') : 0) - Math.max(a.shaken, weak) - armor;
}

/** What a Commander's Warfare Lore or Intelligence makes of a skill, or null when the skill itself is as good. */
function drilledLore(e: Encounter, c: Combatant, skill: Skill): number | null {
  const stands = (skill === 'Deception' && c.has('Deceptive Tactics')) || (skill === 'Stealth' && e.commander.prepared.includes('Shadows in the Moonlight')), smart = skill === 'Medicine' && c.has("Officer's Medical Training");
  if (!stands && !smart) return null;
  const armor = SKILL_ATTRIBUTE[skill] === 'dex' ? c.checkPenalty : 0, item = c.skillItem[skill] ?? 0;
  const usual = c[SKILL_ATTRIBUTE[skill]] + proficiency(e, c, skill) + item - Math.max(c.shaken, c.level(SKILL_ATTRIBUTE[skill] === 'dex' ? 'clumsy' : 'stupefied')) - armor;
  return Math.max(usual, smart ? c.int + proficiency(e, c, skill) + item - Math.max(c.shaken, c.level('stupefied')) : warfareLore(e, c).mod);
}

/** Whether a hero can use an action that needs training in a skill. */
const trained = (a: Combatant, skill: Skill): boolean => (a.ranks[skill] ?? 0) >= TRAINED || a.has('Clever Improviser') || a.has('Eclectic Skill');
/** The better of a skill and Performance, for a Bard whose feat lets one stand in for the other. */
const acted = (e: Encounter, a: Combatant, skill: Skill, feat: string): Skill => (a.has(feat) && skillMod(e, a, 'Performance') > skillMod(e, a, skill) ? 'Performance' : skill);

export const perceptionDc = (t: Combatant): number => 10 + t.perception - Math.max(t.shaken, t.level('willPenalty'));

/** Roll a skill check, with help from allies. */
export function skillCheck(e: Encounter, a: Combatant, skill: Skill, dc: number, { t, stat, mod = skillMod(e, a, skill), bonus = 0 }: { t?: Combatant; stat?: 'fort' | 'reflex' | 'will'; mod?: number; bonus?: number }): Degree {
  const help = t ? [investigatorAllySkillMod(e, a, t), aid(e, a, t), skillBonus(e, a, t, skill)] : [];
  help.push(uplift(e, a));
  if (!a.ranks[skill] && a.has('Incredible Improvisation') && !e.improvised.has(a.id)) { e.improvised.add(a.id); help.push(4); }
  return practiced(e, a, skill, e.roll(20), mod + stack(bonus, ...help), dc, stat ? t : undefined, stat);
}

/** Make one skill check, and make it again with the bonus if Practice Makes Perfect helps. */
export function practiced(e: Encounter, a: Combatant, skill: Skill, die: number, mod: number, dc: number, t?: Combatant, stat?: 'fort' | 'reflex' | 'will'): Degree {
  const degree = e.check(die, mod, dc, t, stat), more = practice(e, a, skill, bonus => [resolveCheck(die, mod + bonus, dc)]);
  return more > 0 ? e.check(die, mod + more, dc, t, stat) : degree;
}

/** One skill check against several foes, each with its own modifier and DC. */
export function practicedAll(e: Encounter, a: Combatant, skill: Skill, die: number, foes: readonly { mod: number; dc: number }[]): Degree[] {
  const roll = (bonus: number) => foes.map(({ mod, dc }) => e.check(die, mod + bonus, dc));
  const degrees = roll(0), more = practice(e, a, skill, bonus => foes.map(({ mod, dc }) => resolveCheck(die, mod + bonus, dc)));
  return more > 0 ? roll(more) : degrees;
}

// --- Athletics ----------------------------------------------------------------------------------

export type Maneuver = 'Trip' | 'Shove' | 'Grapple' | 'Disarm' | 'Reposition';
const MANEUVERS: Record<Maneuver, { trait: 'trip' | 'shove' | 'disarm' | 'grapple' | null; stat: 'fort' | 'reflex'; trained?: boolean }> = {
  Trip: { trait: 'trip', stat: 'reflex' }, Shove: { trait: 'shove', stat: 'fort' }, Grapple: { trait: 'grapple', stat: 'fort' }, Disarm: { trait: 'disarm', stat: 'reflex', trained: true }, Reposition: { trait: null, stat: 'fort' },
};
const ASSURED = ' (Assurance)';

/** The weapon a hero can use for a maneuver in place of a free hand. Wolf jaws can Trip a foe they flank. */
const gripFor = (e: Encounter, a: Combatant, kind: Maneuver, t?: Combatant) => {
  const { trait } = MANEUVERS[kind];
  if (kind === 'Trip' && t && a.stance?.name === 'Wolf Stance' && isFlanked(e, a, t)) return a.weapon;
  return trait ? [a.weapon, a.offhand].find(w => w && w.rangeIncrement === 0 && w[trait]) ?? null : null;
};

/** Whether a creature is small enough for a maneuver: at most one size larger, or two with Titan Wrestler. */
export const manoeuvrable = (a: Combatant, t: Combatant): boolean => sizeOf(t.monster?.speciesName ?? '') <= (a.has('Titan Wrestler') ? 2 : 1);

/** Foes a hero can use a maneuver on. */
export function maneuverTargets(e: Encounter, a: Combatant, kind: Maneuver): Combatant[] {
  const weapon = gripFor(e, a, kind);
  const tentacles = kind === 'Grapple' && tentacled(a);
  if ((!a.handFree && !weapon && !tentacles) || (MANEUVERS[kind].trained && !trained(a, 'Athletics'))) return [];
  const reach = Math.max(tentacles ? 10 : 0, weapon ? (weapon === a.weapon ? a.reach : weapon.reach) : 0, a.handFree ? 5 + a.level('longReach') : 0);
  return e.order.filter(u => u.hostile && u.hp > 0 && a.at.inReach(u.at, reach) && manoeuvrable(a, u) &&
    (kind !== 'Trip' || !u.prone) && (kind !== 'Disarm' || (heldWeapon(u) !== undefined && !u.gripLost)) && (kind !== 'Grapple' || !u.from('restrained', a)));
}

/** An Athletics check for a maneuver. It takes and adds to the multiple attack penalty. */
export function athletics(e: Encounter, a: Combatant, t: Combatant, kind: Maneuver, attacks = e.attacks, assured = false): Degree {
  const { stat } = MANEUVERS[kind], weapon = gripFor(e, a, kind, t), dc = 10 + t.save(stat) - unsteadied(e, t, kind);
  // Assurance gives 10 plus proficiency and ignores every modifier.
  const degree = assured ? e.check(10, proficiency(e, a, 'Athletics'), dc, t, stat)
    : skillCheck(e, a, 'Athletics', dc, { t, stat, mod: skillMod(e, a, 'Athletics', true, weapon ? weaponPotency(e.level) : 0) + classPenalty(e, a, t, weapon?.agile ?? false, attackPenalty(attacks, weapon?.agile ?? false), attacks), bonus: Math.max(kind === 'Disarm' && t.level('disarmed') > 0 ? 2 : 0, maneuverBonus(e, a, kind)) });
  e.attacks++;
  return degree;
}

/** Attempt a maneuver, at the current multiple attack penalty or an earlier one. */
export function resolveManeuver(e: Encounter, a: Combatant, t: Combatant, kind: Maneuver, assured = false, attacks = e.attacks): Degree {
  const degree = athletics(e, a, t, kind, attacks, assured), crit = degree === Degree.CriticalSuccess;
  switch (kind) {
    case 'Trip': tripped(e, a, t, degree); break;
    case 'Shove':
      shoved(e, a, t, degree);
      if (degree >= Degree.Success) e.recent = { id: t.id, dealt: 0, sneak: false, melee: true, crit: false, felled: false, natural: '', shoved: true };
      break;
    case 'Grapple': grappled(e, a, t, degree); break;
    case 'Disarm':
      if (crit) { t.gripLost = true; cure(t, 'disarmed'); e.history.push(`${t.name} · Drops its ${heldWeapon(t)!.name}`); }
      else if (degree === Degree.Success) afflict(e, t, 'disarmed', 2, 'battle', { name: 'Disarm' });
      else if (degree === Degree.CriticalFailure) { afflict(e, a, 'offGuard', 1, 'start', { name: 'Disarm' }); }
      break;
    case 'Reposition':
      if (degree >= Degree.Success) reposition(e, a, t, crit ? 2 : 1);
      else if (degree === Degree.CriticalFailure) reposition(e, t, a, 1);
      break;
  }
  return degree;
}

/** What a Grapple does. The hold lasts to the end of the hero's next turn, unless they move. */
export function grappled(e: Encounter, a: Combatant, t: Combatant, degree: Degree): void {
  if (degree < Degree.Success) {
    for (const kind of ['grabbed', 'restrained'] as const) t.effects = t.effects.filter(x => !(x.kind === kind && x.source === a.id && x.name === 'Grapple'));
    if (degree === Degree.CriticalFailure) fall(e, a);
    return;
  }
  for (const kind of ['grabbed', 'restrained'] as const) t.effects = t.effects.filter(x => !(x.kind === kind && x.source === a.id && x.name === 'Grapple'));
  afflict(e, t, degree === Degree.CriticalSuccess ? 'restrained' : 'grabbed', 1, 'end', { name: 'Grapple', dc: 10 + skillMod(e, a, 'Athletics', true) + (a.stance?.name === 'Clinging Shadows Stance' ? 2 : 0) });
  e.grips.set(a.id, a.at);
  if (a.has('Crushing Grab')) damage(e, t, a.str, true, false);
}

/** What a Trip does. */
export function tripped(e: Encounter, a: Combatant, t: Combatant, degree: Degree, sides = 6): void {
  if (degree >= Degree.Success) {
    const open = t.prone || t.exposed;
    t.prone = true;
    e.history.push(`${t.name} · Prone`);
    if (degree === Degree.CriticalSuccess) damage(e, t, e.roll(sides), true, false);
    if (a.has('The Harder They Fall') && open && t.hp > 0) damage(e, t, e.roll(6) + (degree === Degree.CriticalSuccess ? e.roll(6, sneakDice(e)) : 0), true, false);
  } else if (degree === Degree.CriticalFailure) fall(e, a);
}
const sneakDice = (e: Encounter): number => (e.level >= 5 ? 2 : 1);

export function shoved(e: Encounter, a: Combatant, t: Combatant, degree: Degree): void {
  if (degree >= Degree.Success) push(e, a, t, degree === Degree.CriticalSuccess ? 2 : 1);
  else if (degree === Degree.CriticalFailure) fall(e, a);
}

/** Push a creature away. With Powerful Shove, hitting an obstacle hurts. */
export function push(e: Encounter, a: Combatant, t: Combatant, steps: number): boolean {
  const from = t.at;
  pushAway(e, a.at, t, steps);
  if (a.has('Powerful Shove') && t.at.feet(from) < steps * 5) damage(e, t, Math.max(1, a.str), true, false);
  return t.at !== from;
}

function fall(e: Encounter, a: Combatant): void {
  a.prone = true;
  e.history.push(`${a.name} · Prone`);
}

/** Try to break free of the hardest hold. */
export function escape(e: Encounter, a: Combatant): void {
  const hold = a.holds[0];
  e.history.push(`${a.name} · Escape`);
  let best = a.attack - a.shaken + attackPenalty(e.attacks, a.agile && !a.hostile), used: Skill | null = null;
  if (a.hostile) best = Math.max(best, (a.monster?.athletics ?? -99) - a.shaken + attackPenalty(e.attacks));
  else for (const skill of ['Athletics', 'Acrobatics'] as const) {
    const rank = a.ranks[skill] ?? 0, step = a.has('Slippery Prey') && rank >= TRAINED ? (rank >= MASTER ? 3 : 4) : 5;
    const mod = skillMod(e, a, skill, true) - step * Math.min(2, e.attacks);
    if (mod > best) { best = mod; used = skill; }
  }
  const degree = used ? practiced(e, a, used, e.roll(20), best + uplift(e, a), hold.dc) : e.check(e.roll(20), best, hold.dc);
  e.attacks++;
  if (degree < Degree.Success) return;
  // Breaking free also ends the slowing part of the same effect.
  a.effects = a.effects.filter(x => x !== hold && !(x.name === hold.name && x.source === hold.source));
  e.history.push(`${a.name} · Breaks free`);
}

// --- Tricks and words ---------------------------------------------------------------------------

const BAMBOOZLE = 'Bamboozling Performance';
/** Deception against Perception DC. */
export function feint(e: Encounter, a: Combatant, t: Combatant): Degree {
  e.history.push(`${a.name} · Feint → ${t.name}`);
  const degree = skillCheck(e, a, acted(e, a, 'Deception', BAMBOOZLE), perceptionDc(t), { t, bonus: maneuverBonus(e, a, 'Feint') });
  if (degree === Degree.CriticalFailure) afflict(e, a, 'offGuardMelee', 1, 'end', { source: t, name: 'Feint' });
  if (degree >= Degree.Success) {
    const crit = degree === Degree.CriticalSuccess;
    if (a.subclass === 'Scoundrel') {
      if (crit) afflict(e, t, 'offGuard', 1, 'end', { name: 'Feint' });
      else afflict(e, t, 'offGuardMelee', 1, 'end', { name: 'Feint' });
      if (a.has('Distracting Feint')) afflict(e, t, 'reflexPenalty', 2, 'end', { name: 'Feint' });
    } else if (crit) afflict(e, t, 'offGuardMelee', 1, 'end', { name: 'Feint' });
    else afflict(e, t, 'offGuardMelee', 1, 'turn', { name: 'next attack' });
    // Overextending Feint would replace the usual effect, so it is only worth it for a foe that is off-guard already.
    if (a.has('Overextending Feint')) afflict(e, t, 'duped', 2, 'theirs', { name: crit ? 'Feint' : 'once' });
    e.history.push(`${t.name} · Off-guard to ${a.name}`);
  }
  if (a.subclass === 'Scoundrel') e.freeStep = true;
  return degree;
}

/** Marks foes that lost track of a hero. Anything but a Step ends it. */
export const DIVERSION = 'Diversion';

/** One check against the Perception of every foe in sight. Each is harder to fool a second time. */
function divert(e: Encounter, a: Combatant, skill: Skill, hidden: Combatant, bonus = 0): void {
  skill = acted(e, a, skill, BAMBOOZLE);
  const help = uplift(e, a), total = skillMod(e, a, skill) + Math.min(0, help), die = e.roll(20);
  const foes = e.order.filter(u => u.hostile && u.hp > 0 && e.board.lineOfEffect(a.at, u.at)).map(foe => {
    const key = `${a.id}:${foe.id}`, dc = perceptionDc(foe) + (e.wary.has(key) ? (a.has(BAMBOOZLE) ? 2 : 4) : 0);
    e.wary.add(key);
    return { foe, dc, mod: total + Math.max(bonus, help, skillBonus(e, a, foe, skill)) };
  });
  const degrees = practicedAll(e, a, skill, die, foes);
  for (const [i, { foe }] of foes.entries()) {
    if (degrees[i] < Degree.Success) continue;
    afflict(e, foe, 'offGuardTo', 1, 'end', { source: hidden, name: DIVERSION });
    e.history.push(`${foe.name} · Off-guard to ${hidden.name}`);
  }
}

/** Dirty Trick: Thievery against Reflex DC. A critical success lasts until the foe spends an action on it. */
function dirtyTrick(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Dirty Trick → ${t.name}`);
  if (provoke(e, a, true, false, false, true)) return;
  const degree = skillCheck(e, a, 'Thievery', 10 + t.save('reflex'), { t, stat: 'reflex', mod: skillMod(e, a, 'Thievery', true) + classPenalty(e, a, t, false, attackPenalty(e.attacks)) });
  e.attacks++;
  if (degree >= Degree.Success) afflict(e, t, 'clumsy', 1, degree === Degree.CriticalSuccess ? 'battle' : 'start', { name: 'Dirty Trick' });
  else if (degree === Degree.CriticalFailure) fall(e, a);
}

function bonMot(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Bon Mot → ${t.name}`);
  const degree = skillCheck(e, a, 'Diplomacy', 10 + t.save('will'), { t, stat: 'will' });
  if (degree >= Degree.Success) {
    afflict(e, t, 'willPenalty', degree === Degree.CriticalSuccess ? 3 : 2, 'minute', { name: 'Bon Mot' });
    cure(a, 'willPenalty', undefined, 'Bon Mot');
  } else if (degree === Degree.CriticalFailure) afflict(e, a, 'willPenalty', 2, 'minute', { name: 'Bon Mot' });
}

function evangelize(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Evangelize → ${t.name}`);
  e.immune.add(`Evangelize ${a.id}:${t.id}`);
  const degree = skillCheck(e, a, 'Diplomacy', 10 + t.save('will'), { t, stat: 'will' });
  afflict(e, t, 'stupefied', degree - 1, 'start', { name: 'Evangelize' });
}

function disturbingKnowledge(e: Encounter, a: Combatant, t: Combatant): void {
  e.history.push(`${a.name} · Disturbing Knowledge → ${t.name}`);
  e.immune.add(`Disturbing Knowledge ${a.id}:${t.id}`);
  const degree = skillCheck(e, a, 'Occultism', 10 + t.save('will'), { t, stat: 'will' });
  if (degree >= Degree.Success) frighten(e, t, 1);
  if (degree === Degree.CriticalSuccess) confuse(e, t, a, 'start');
  if (degree === Degree.CriticalFailure) frighten(e, a, 1);
}

/** An Intimidation check to Demoralize, with a circumstance bonus from what causes it. */
export function demoralize(e: Encounter, a: Combatant, t: Combatant, bonus = 0, penalty = 0): Degree {
  t.demoralizedBy.add(a.id);
  const looming = !a.has('Intimidating Prowess') ? 0 : a.str >= 5 && (a.ranks.Intimidation ?? 0) >= MASTER ? 2 : 1;
  const mute = speaksCommon(t.monster?.speciesName ?? '') || a.has('Intimidating Glare') || looming > 0 || (a.has('Eerie Environs') && hiddenFrom(t, a)) ? 0 : 4;
  const skill = acted(e, a, 'Intimidation', 'Versatile Performance');
  const degree = skillCheck(e, a, skill, 10 + t.save('will'), { t, stat: 'will', mod: skillMod(e, a, skill) - mute - penalty, bonus: Math.max(bonus, looming) });
  frighten(e, t, degree - 1);
  if (degree === Degree.CriticalSuccess && a.has('Terrified Retreat') && (t.monster?.level ?? 0) < e.level) afflict(e, t, 'fleeing', 1, 'start', { source: a, name: 'Terrified Retreat' });
  return degree;
}

/** Battle Cry: Demoralize the nearest foe as the battle starts. */
export function battleCries(e: Encounter): void {
  for (const a of e.order.filter(u => !u.hostile && u.has('Battle Cry'))) {
    const t = e.order.filter(u => u.hostile && u.at.feet(a.at) <= 30 && u.frightened === 0 && e.board.lineOfEffect(a.at, u.at)).sort((x, y) => x.at.feet(a.at) - y.at.feet(a.at))[0];
    if (!t) continue;
    e.history.push(`${a.name} · Battle Cry → ${t.name}`);
    demoralize(e, a, t);
  }
}

// --- Medicine -----------------------------------------------------------------------------------

/** What a Medicine check can be aimed at: a harder one heals more. */
const TREATMENTS = [{ label: '', rank: TRAINED, dc: 15, extra: 0 }, { label: ' (Expert)', rank: EXPERT, dc: 20, extra: 10 }, { label: ' (Master)', rank: MASTER, dc: 30, extra: 30 }];

function battleMedicine(e: Encounter, a: Combatant, t: Combatant, { dc, extra }: { dc: number; extra: number }): void {
  e.history.push(`${a.name} · Battle Medicine → ${t.name}`);
  if (provoke(e, a, true, false, false, true)) return;
  e.immune.add(`Battle Medicine ${a.id}:${t.id}`);
  tend(e, a, t);
  const degree = skillCheck(e, a, 'Medicine', dc, {});
  if (degree >= Degree.Success) mend(e, t, e.roll(8, degree === Degree.CriticalSuccess ? 4 : 2) + extra + (t.has('Robust Health') ? e.level : 0) + (a.subclass === 'Forensic Medicine' ? e.level : 0), false);
  else if (degree === Degree.CriticalFailure) damage(e, t, e.roll(8), false, false);
}

const bleeding = (u: Combatant) => u.persistent.find(p => p.kind === 'Bleed');

function firstAid(e: Encounter, a: Combatant, t: Combatant, stabilize: boolean): void {
  e.history.push(`${a.name} · First Aid → ${t.name}`);
  if (provoke(e, a, true, false, false, true)) return;
  const degree = skillCheck(e, a, 'Medicine', stabilize ? 15 + t.dying : 15, {});
  if (stabilize) {
    if (degree >= Degree.Success) { t.dying = 0; t.wounded++; e.history.push(`${t.name} · Stable`); }
    else if (degree === Degree.CriticalFailure) { t.dying = sinkTo(e, t, t.dying + 1); e.history.push(`${t.name} · Dying ${t.dying}`); }
    return;
  }
  const wound = bleeding(t)!;
  if (degree >= Degree.Success) {
    if (e.roll(20) < 10) return;
    t.persistent = t.persistent.filter(p => p !== wound);
    e.history.push(`${t.name} · The bleeding stops`);
  } else if (degree === Degree.CriticalFailure) damage(e, t, (wound.dice > 0 ? e.roll(wound.sides, wound.dice) : 0) + wound.flat, false, false);
}

// --- Options ------------------------------------------------------------------------------------

/** Skill actions, maneuvers and throws that every hero can use. */
export function* maneuverOptions(e: Encounter): Generator<Option> {
  const a = e.active, foes = e.order.filter(u => u.hostile && u.hp > 0), friends = e.order.filter(u => !u.hostile && u !== a);
  const at = (list: Combatant[]) => list.map(u => u.at);
  const near = (feet: number, when: (u: Combatant) => boolean = () => true) => at(foes.filter(u => u.at.feet(a.at) <= feet && e.board.lineOfEffect(a.at, u.at) && when(u)));
  const beside = (when: (u: Combatant) => boolean) => at(e.order.filter(u => !u.hostile && u.at.feet(a.at) <= 5 && when(u)));

  for (const offhand of [false, true]) {
    const weapon = offhand ? a.offhand : a.weapon;
    if (!weapon || weapon.thrown === 0) continue;
    const free = a.weaponRunes.includes('Returning') || a.has('Quick Draw');
    yield { name: `Throw ${weapon.name}`, cost: free ? 1 : 2, targets: near(weapon.thrown * a.farther * 6) };
    if (a.offhand?.name === a.weapon?.name) break;
  }
  if (a.weaponRunes.includes('Extending') && a.rangeIncrement === 0) yield { name: 'Extending Strike', cost: 2, targets: near(60) };
  if (!a.has('Punishing Shove')) yield { name: 'Shove', cost: 1, targets: at(maneuverTargets(e, a, 'Shove')) };
  for (const kind of ['Trip', 'Grapple', 'Disarm', 'Reposition'] as const) yield { name: kind, cost: 1, targets: at(maneuverTargets(e, a, kind)) };
  // A fixed result only helps once penalties have built up.
  if (a.has('Assurance') && e.attacks > 0) for (const kind of Object.keys(MANEUVERS) as Maneuver[]) yield { name: kind + ASSURED, cost: 1, targets: at(maneuverTargets(e, a, kind)) };

  if (trained(a, 'Deception') || a.has('Deceptive Tactics') || a.has(BAMBOOZLE)) {
    yield { name: 'Feint', cost: 1, targets: near(a.rangeIncrement > 0 ? 5 : a.reach).filter(cell => a.at.inReach(cell, a.rangeIncrement > 0 ? 5 : a.reach)) };
  }
  if (foes.some(u => !u.effects.some(x => x.name === DIVERSION && x.source === a.id) && e.board.lineOfEffect(a.at, u.at))) yield { name: 'Create a Diversion', cost: 1, targets: [a.at] };
  yield* stealthOptions(e);
  if (a.has('Distracting Performance')) yield { name: 'Distracting Performance', cost: 1, targets: at(friends.filter(u => u.hp > 0)) };
  yield { name: 'Tumble Through', cost: 1, targets: a.prone ? [] : at(foes.filter(u => farSide(e, a, u))) };
  if (a.has('Dirty Trick') && a.handFree) yield { name: 'Dirty Trick', cost: 1, targets: near(5, u => !u.effects.some(x => x.name === 'Dirty Trick')) };
  const hears = (u: Combatant) => speaksCommon(u.monster!.speciesName);
  if (a.has('Bon Mot')) yield { name: 'Bon Mot', cost: 1, targets: near(30, u => hears(u) && !u.effects.some(x => x.name === 'Bon Mot')) };
  if (a.has('Evangelize')) yield { name: 'Evangelize', cost: 1, targets: near(30, u => hears(u) && !e.immune.has(`Evangelize ${a.id}:${u.id}`)) };
  if (a.has('Disturbing Knowledge')) yield { name: 'Disturbing Knowledge', cost: 2, targets: near(30, u => !e.immune.has(`Disturbing Knowledge ${a.id}:${u.id}`)) };
  if (a.has('Automatic Knowledge') && !e.recalled) {
    const known = new Set(recallTargets(e, a));
    // The result is fixed, so it is only offered when it is enough.
    yield { name: 'Automatic Knowledge', cost: 0, targets: at(foes.filter(u => known.has(u.at) && certain(e, a, u))) };
  }
  if (a.has('Battle Medicine')) for (const x of TREATMENTS)
    if ((a.ranks.Medicine ?? 0) >= x.rank) yield { name: `Battle Medicine${x.label}`, cost: 1, targets: beside(u => u.hp < u.maxHp && !u.dead && !e.immune.has(`Battle Medicine ${a.id}:${u.id}`)) };
  yield { name: 'First Aid: Stabilize', cost: 2, targets: beside(u => u.hp <= 0 && u.dying > 0 && !u.dead) };
  yield { name: 'First Aid: Stop Bleeding', cost: 2, targets: beside(u => u.hp > 0 && bleeding(u) !== undefined) };
  yield { name: 'Aid', cost: 1, targets: a.reaction && !e.aiding.has(a.id) ? at(friends.filter(u => u.hp > 0)) : [] };
  const parry = [a.weapon, a.offhand].some(w => w?.parry);
  if (parry && !a.effects.some(x => x.name === 'Parry')) yield { name: 'Parry', cost: 1, targets: [a.at] };
  if (a.armorRunes.includes('Invisibility') && e.vanished < (e.level >= 10 ? 3 : 1) && a.level('invisible') === 0) yield { name: 'Invisibility Rune', cost: 1, targets: [a.at] };
  if (a.armorRunes.includes('Mobile') && !e.glided) yield { name: 'Mobile Step', cost: 1, targets: a.prone ? [] : [...e.moves()].filter(([cell, travel]) => travel.feet === 10 && !e.board.rough.has(cell) && !e.board.mire.has(cell)).map(([cell]) => cell) };
}

/** Squares for the free Stride from an Advancing rune. */
export const advanceSquares = (e: Encounter, a: Combatant): Square[] => (a.prone ? [] : [...e.moves()].filter(([, travel]) => travel.feet <= 15).map(([cell]) => cell));

/** Whether a fixed Recall Knowledge result identifies a creature. */
function certain(e: Encounter, a: Combatant, t: Combatant): boolean {
  const skill = knowledgeSkill(t, a);
  return (a.ranks[skill] ?? 0) >= EXPERT && 10 + proficiency(e, a, skill) >= creatureKnowledgeDc(t.monster!.level);
}

/** Resolve a skill action, maneuver or throw. Returns false for anything else. */
export function maneuver(e: Encounter, name: string, at: Square): boolean {
  const a = e.active;
  const kind = name.replace(ASSURED, '');
  if (kind in MANEUVERS) {
    const t = targetAt(e, at);
    e.history.push(`${a.name} · ${name} → ${t.name}`);
    resolveManeuver(e, a, t, kind as Maneuver, name !== kind);
    return true;
  }
  if (name.startsWith('Throw ')) {
    const t = targetAt(e, at), offhand = a.weapon!.name !== name.slice('Throw '.length);
    e.history.push(`${a.name} · ${name} → ${t.name}`);
    if (!provoke(e, a, false)) attack(e, t, 'Strike', thrownProfile(a, offhand));
    return true;
  }
  const treatment = TREATMENTS.find(x => name === `Battle Medicine${x.label}`);
  if (treatment) { battleMedicine(e, a, targetAt(e, at, u => !u.hostile && !u.dead), treatment); return true; }
  switch (name) {
    case 'Escape': escape(e, a); return true;
    case 'Free Step': { const feet = a.at.feet(at); e.freeStep = false; a.at = at; e.history.push(`${a.name} · Step ${feet} ft`); return true; }
    case 'Mobile Step': e.glided = true; a.at = at; e.history.push(`${a.name} · Step 10 ft`); return true;
    case 'Advance': { const feet = a.at.feet(at); e.advance = false; a.at = at; e.history.push(`${a.name} · Stride ${feet} ft`); return true; }
    case 'Extending Strike': {
      const t = targetAt(e, at);
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      strike(e, t, 'Strike');
      return true;
    }
    case 'Feint': feint(e, a, targetAt(e, at)); return true;
    case 'Create a Diversion': e.history.push(`${a.name} · ${name}`); divert(e, a, 'Deception', a); return true;
    case 'Hide': e.history.push(`${a.name} · Hide`); stealth(e, a, false); return true;
    case 'Distracting Performance': {
      const ally = targetAt(e, at, u => !u.hostile && u.hp > 0);
      e.history.push(`${a.name} · ${name} → ${ally.name}`);
      divert(e, a, 'Performance', ally);
      return true;
    }
    case 'Tumble Through': tumble(e, a, targetAt(e, at)); return true;
    case 'Dirty Trick': dirtyTrick(e, a, targetAt(e, at)); return true;
    case 'Bon Mot': bonMot(e, a, targetAt(e, at)); return true;
    case 'Evangelize': evangelize(e, a, targetAt(e, at)); return true;
    case 'Disturbing Knowledge': disturbingKnowledge(e, a, targetAt(e, at)); return true;
    case 'Automatic Knowledge': {
      const t = targetAt(e, at);
      e.recalled = true;
      e.history.push(`${a.name} · ${name} → ${t.name}`);
      recall(e, a, t, 0, false, true);
      return true;
    }
    case 'First Aid: Stabilize': firstAid(e, a, targetAt(e, at, u => !u.hostile && u.dying > 0 && !u.dead), true); return true;
    case 'First Aid: Stop Bleeding': firstAid(e, a, targetAt(e, at, u => !u.hostile && u.hp > 0), false); return true;
    case 'Aid': {
      const ally = targetAt(e, at, u => !u.hostile && u.hp > 0);
      e.aiding.set(a.id, ally.id);
      e.history.push(`${a.name} · Prepares to Aid ${ally.name}`);
      return true;
    }
    case 'Parry': afflict(e, a, 'acCircumstance', 1, 'start', { name }); e.history.push(`${a.name} · Parry`); return true;
    case 'Invisibility Rune': e.vanished++; e.history.push(`${a.name} · Invisibility rune`); afflict(e, a, 'invisible', 1, 'minute', { name: 'Invisibility' }); return true;
    default: return false;
  }
}

/** The open square directly behind a foe. */
function farSide(e: Encounter, a: Combatant, t: Combatant): Square | undefined {
  if (a.held || a.at.feet(t.at) > 5 || e.speedOf(a) < 15) return undefined;
  const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at));
  return e.board.cells().find(c => c.x === 2 * t.at.x - a.at.x && c.y === 2 * t.at.y - a.at.y && !taken.has(c) && e.board.lineOfEffect(t.at, c));
}

function tumble(e: Encounter, a: Combatant, t: Combatant): void {
  const goal = farSide(e, a, t)!;
  e.history.push(`${a.name} · Tumble Through → ${t.name}`);
  const degree = skillCheck(e, a, 'Acrobatics', 10 + t.save('reflex'), { t, stat: 'reflex' });
  if (provoke(e, a, false, false, true) || degree < Degree.Success) return;
  a.at = goal;
  e.history.push(`${a.name} · Stride 15 ft`);
  if (a.has('Tumble Behind (Rogue)')) afflict(e, t, 'offGuardTo', 1, 'turn', { name: NEXT_ATTACK });
  if (a.has('Tumbling Teamwork')) teamwork(e, a, t);
}

/** Tumbling Teamwork: an ally beside the foe Steps to a better square beside it, as a reaction. */
function teamwork(e: Encounter, a: Combatant, t: Combatant): void {
  const taken = new Set(e.order.filter(u => !u.hostile || u.hp > 0).map(u => u.at)), heroes = e.order.filter(u => !u.hostile && u.hp > 0);
  const flanks = (at: Square, self: Combatant) => heroes.some(u => u !== self && u.at.inReach(t.at, u.reach) && u.at.x + at.x === 2 * t.at.x && u.at.y + at.y === 2 * t.at.y);
  for (const ally of heroes) {
    if (ally === a || !ally.reaction || ally.held || ally.prone || ally.at.feet(t.at) > 5 || flanks(ally.at, ally)) continue;
    const goal = e.board.cells().find(c => c.feet(ally.at) === 5 && c.feet(t.at) <= 5 && !taken.has(c) && !e.board.rough.has(c) && e.board.lineOfEffect(ally.at, c) && flanks(c, ally));
    if (!goal || !reacts(e, ally, 'Tumbling Teamwork', `${a.name} tumbled through ${t.name}. Step to flank it.`)) continue;
    ally.reaction = false;
    ally.at = goal;
    e.history.push(`${ally.name} · Tumbling Teamwork · Step 5 ft`);
    return;
  }
}

/** Tiger Stance lengthens a Step to 10 feet. */
export const longStep = (e: Encounter, a: Combatant): boolean => a.stance?.name === 'Tiger Stance' && e.speedOf(a) >= 20;

/** Squares a hero can Step to. Feather Step allows difficult terrain. */
export function stepSquares(e: Encounter, a: Combatant): Square[] {
  if (a.prone) return [];
  const light = a.has('Feather Step'), long = longStep(e, a), clear = (cell: Square) => !e.board.rough.has(cell) && !e.board.mire.has(cell);
  return [...e.moves()].filter(([cell, travel]) => (a.at.feet(cell) === 5 && (light || (travel.feet === 5 && clear(cell)))) || (long && travel.feet === 10 && clear(cell))).map(([cell]) => cell);
}

/** The nearest square within a distance from which a hero reaches a foe. Undefined when there is none. */
export function approach(e: Encounter, a: Combatant, t: Combatant, feet: number, reach = a.reach): Square | undefined {
  if (a.at.inReach(t.at, reach)) return a.at;
  if (a.prone || a.held) return undefined;
  const allies = new Set(e.order.filter(u => !u.hostile && u !== a).map(u => u.at)), foes = new Set(e.order.filter(u => u.hostile && u.hp > 0).map(u => u.at));
  return [...e.board.moves(a.at, feet, e.odd, allies, foes)].filter(([cell]) => cell.inReach(t.at, reach)).sort(([, m], [, n]) => m.feet - n.feet)[0]?.[0];
}

/** Move as part of an activity. Returns false when a reaction stops the hero. */
export function travel(e: Encounter, a: Combatant, to: Square, safe = false): boolean {
  if (to === a.at) return true;
  if (!safe && provoke(e, a, false, false, true)) return false;
  const feet = a.at.feet(to);
  a.at = to;
  e.history.push(`${a.name} · Stride ${feet} ft`);
  return a.hp > 0;
}

/** Move a creature to the open square nearest it where the most allies of the mover can reach it. */
export function reposition(e: Encounter, a: Combatant, t: Combatant, steps: number): void {
  const taken = new Set(e.order.filter(u => u !== t && (!u.hostile || u.hp > 0)).map(u => u.at));
  const threat = (at: Square) => e.order.filter(u => u.hostile === a.hostile && u.hp > 0 && at.inReach(at === u.at ? at : u.at, u.reach)).length;
  const best = e.board.cells().filter(c => !taken.has(c) && c.feet(t.at) <= steps * 5 && c.inReach(a.at, a.reach) && e.board.lineOfEffect(t.at, c))
    .sort((p, q) => threat(q) - threat(p) || p.feet(t.at) - q.feet(t.at))[0];
  if (!best || best === t.at) return;
  e.history.push(`${t.name} · Pushed ${best.feet(t.at)} ft`);
  t.at = best;
}

/** An Animist in Devouring Dark Form grapples with tentacles, 10 feet away. */
const tentacled = (a: Combatant): boolean => a.effects.some(x => x.name === 'Devouring Dark Form');

const HERO_HOLDS = new Set(['Combat Grab', 'Snagging Strike', 'Grapple']);

/** End the hold a hero has on a foe that has left their reach, or a Grapple once the hero moves. */
export function dropHolds(e: Encounter): void {
  for (const u of e.order) for (const x of u.effects.filter(y => HERO_HOLDS.has(y.name))) {
    const holder = e.order.find(o => o.id === x.source);
    if (!holder || holder.hp <= 0 || !holder.at.inReach(u.at, x.name !== 'Grapple' ? 5 : tentacled(holder) ? 10 : holder.weapon?.grapple ? holder.reach : 5) || (x.name === 'Grapple' && e.grips.get(holder.id) !== holder.at)) u.effects = u.effects.filter(y => y !== x);
  }
}
