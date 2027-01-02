import { brushOff, countered, versed } from './bard';
import { basicSave, Degree } from './checks';
import { clericDivineRebuttal } from './cleric';
import { saveBonus, saveGuard } from './hooks';
import { adjust, attack, damage, strike } from './combat';
import { DAMAGE_KINDS, type DamageKind } from './defenses';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import { sq, type Square } from './grid';
import { heldWeapon } from './arms';
import { guardianAllyAreaReflexBonus, guardianStupefied, guardianTauntSavePenalty } from './guardian';
import { investigatorSaveMod } from './investigator';
import { magusSaveBonus } from './magus';
import { settleSave } from './saves';
import { rogueSaveBonus } from './rogue';
import { dampen } from './schools';
import { afflict, cure, frighten, ignite, layZone } from './effects';
import { inCone, inLine } from './spells';
import type { EnemyAbility, EnemyAttack } from './types';

/** Try the active creature's special abilities in order of priority. Returns true if one was used. */
export function monsterSpecial(e: Encounter, heroes: Combatant[]): boolean {
  const a = e.active;
  const cry = a.ability('Battle Cry');
  if (e.actions === 3 && cry) {
    e.actions--;
    for (const orc of e.order)
      if (orc.monster?.speciesName.startsWith('Orc ') && orc.at.feet(a.at) <= cry.areaFeet) orc.battleCry = 1;
    e.history.push(`${a.name} · Battle Cry`);
    return true;
  }
  const scream = a.ability('Bloodcurdling Screech');
  if (!a.screeched && scream) { screech(e, a, scream, heroes); return true; }
  return BREATHS.some(name => breathe(e, a, a.ability(name), heroes)) || sweep(e, heroes) || flamingStroke(e, heroes) || windStrike(e, heroes) || stoke(e, a, heroes) || frenzy(e, heroes);
}
const BREATHS = ['Winter Breath', 'Pyre Breath', 'Chill Breath'];

/** Resilient Mind helps against mental effects. */
const resilient = (hero: Combatant): number => (hero.has('Resilient Mind') ? 1 : 0);

function screech(e: Encounter, a: Combatant, scream: EnemyAbility, heroes: Combatant[]): void {
  a.screeched = true;
  e.actions--;
  e.history.push(`${a.name} · Bloodcurdling Screech`);
  e.commander.dread = scream.saveDc;
  for (const hero of heroes.filter(h => a.at.feet(h.at) <= scream.areaFeet)) {
    const die = e.roll(20);
    const mod = hero.save('will') + Math.max(hero.raisedSymbol ? 2 : 0, resilient(hero), versed(e, hero)) + magusSaveBonus(e, hero) + investigatorSaveMod(e, hero, a, true) + saveBonus(e, hero, { fear: true });
    const dc = scream.saveDc - a.shaken - guardianStupefied(e, a);
    const degree = countered(e, hero, 'auditory', dc, settleSave(e, hero, 'will', e.check(die, mod, dc), true));
    frighten(e, hero, 3 - degree);
  }
}

/** The best of the eight grid directions for an area: the one that catches the most heroes and none of the creature's allies. */
function bestArea(e: Encounter, a: Combatant, feet: number, heroes: Combatant[], inside: typeof inCone): { toward: Square; targets: Combatant[] } | null {
  let best: { toward: Square; targets: Combatant[] } | null = null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const toward = sq(a.at.x + dx, a.at.y + dy);
      const caught = (u: Combatant) => inside(a.at, toward, u.at, feet) && e.board.lineOfEffect(a.at, u.at);
      if (e.order.some(u => u.hostile && u !== a && u.hp > 0 && caught(u))) continue;
      const targets = heroes.filter(caught);
      if (targets.length > (best?.targets.length ?? 0)) best = { toward, targets };
    }
  return best;
}

/** The DC of a creature's area ability. It falls when the creature is shaken or ignores a taunt. */
function areaDc(e: Encounter, a: Combatant, dc: number, targets: Combatant[]): number {
  const penalty = a.taunted && targets.every(u => u.name !== 'Guardian');
  if (penalty) a.exposed = true;
  return dc - a.shaken - guardianStupefied(e, a) - (penalty ? guardianTauntSavePenalty(e, a, targets) : 0);
}

/** One hero's save against a creature's ability. `bonus` is a circumstance bonus from a reaction. */
function heroSave(e: Encounter, a: Combatant, hero: Combatant, which: 'fort' | 'reflex', dc: number, { area = false, bonus = 0, kind = 'Other' as DamageKind } = {}): Degree {
  const reflex = which === 'reflex', better = reflex ? dampen(e, hero, kind) : 0, die = e.roll(20);
  const circumstance = Math.max(bonus, saveGuard(e, hero, which), hero.raisedSymbol ? 2 : 0, area && reflex ? guardianAllyAreaReflexBonus(e, hero) : 0);
  // Every ability here that calls for a Reflex save deals damage, which full plate helps against.
  const mod = hero.save(which) + (reflex ? hero.bulwark : 0) + circumstance + magusSaveBonus(e, hero) + investigatorSaveMod(e, hero, a);
  return Math.min(Degree.CriticalSuccess, settleSave(e, hero, which, e.check(die, mod + (reflex ? rogueSaveBonus(e, hero, circumstance) : 0), dc)) + better);
}

/** A Bard can talk down a critically failed save. */
const brushed = (e: Encounter, a: Combatant, hero: Combatant, save: Degree, name: string) =>
  (save === Degree.CriticalFailure ? brushOff(e, hero, a, save, Degree.Failure, `You critically fail your save against ${name}.`) : { damage: save, rest: save });

/** Breathe on every hero in a cone, if the breath is ready. */
function breathe(e: Encounter, a: Combatant, breath: EnemyAbility | undefined, heroes: Combatant[]): boolean {
  const cost = breath?.kind === 'OneAction' ? 1 : 2;
  if (!breath || e.actions < cost || a.nextBreath > e.round) return false;
  const area = bestArea(e, a, breath.areaFeet, heroes, inCone);
  if (!area) return false;
  const { targets, toward } = area;
  e.actions -= cost;
  a.nextBreath = e.round + e.roll(4);
  const amount = e.roll(breath.sides, breath.dice);
  e.history.push(`${a.name} · ${breath.name}`);
  const dc = areaDc(e, a, breath.saveDc, targets), rebuttal = clericDivineRebuttal(e, a, targets);
  const kind = DAMAGE_KINDS.find(k => k.toLowerCase() === breath.damageType) ?? 'Other';
  for (const target of targets) {
    const save = heroSave(e, a, target, 'reflex', dc, { area: true, bonus: target.name === 'Cleric' ? 0 : rebuttal, kind });
    const { damage: hurt, rest: degree } = brushed(e, a, target, save, breath.name);
    damage(e, target, adjust(e, target, kind, basicSave(amount, hurt)), false, hurt === Degree.CriticalFailure);
    if (target.hp <= 0) continue;
    if (breath.name === 'Pyre Breath' && degree === Degree.CriticalFailure) ignite(e, target, { kind: 'Fire', dice: 2, sides: 6, flat: 0 });
    if (breath.name === 'Chill Breath' && degree <= Degree.Failure) afflict(e, target, 'immobilized', 1, 'battle', { source: a, name: 'Chill Breath', dc: breath.saveDc });
  }
  if (breath.name === 'Pyre Breath')
    layZone(e, { name: 'Smoke', owner: a.id, turns: 10, hides: true, squares: e.board.cells().filter(c => inCone(a.at, toward, c, breath.areaFeet) && e.board.lineOfEffect(a.at, c)) });
  return true;
}

/** The ice from Chill Breath hurts whoever is still stuck in it at the end of their turn. */
export function frozenTurnEnd(e: Encounter, unit: Combatant): void {
  if (unit.hp <= 0 || !unit.effects.some(x => x.name === 'Chill Breath')) return;
  e.history.push(`${unit.name} · Frozen in place`);
  damage(e, unit, adjust(e, unit, 'Cold', e.roll(6, 2)), false, false);
}

/** Stoke the Flames: hurt every burning hero. The dragon spends its last action on it. */
function stoke(e: Encounter, a: Combatant, heroes: Combatant[]): boolean {
  const flames = a.ability('Stoke the Flames');
  const burning = flames && e.actions === 1 ? heroes.filter(h => h.fireDice > 0 && h.at.feet(a.at) <= flames.areaFeet) : [];
  if (!flames || burning.length === 0) return false;
  e.actions--;
  e.history.push(`${a.name} · Stoke the Flames`);
  const amount = e.roll(flames.sides, flames.dice);
  for (const hero of burning) damage(e, hero, adjust(e, hero, 'Fire', amount), false, false);
  return true;
}

/** Boiling Blood: a dragon critically hit in melee burns its attacker. */
export function boilingBlood(e: Encounter, attacker: Combatant, dragon: Combatant): void {
  const blood = dragon.ability('Boiling Blood');
  if (!blood || !dragon.reaction || dragon.hp <= 0 || attacker.hp <= 0) return;
  dragon.reaction = false;
  const dc = blood.saveDc - dragon.shaken - guardianStupefied(e, dragon);
  e.history.push(`${dragon.name} · Boiling Blood`, `${attacker.name} · Boiling Blood save (DC ${dc})`);
  const { damage: degree } = brushed(e, dragon, attacker, heroSave(e, dragon, attacker, 'reflex', dc, { kind: 'Fire' }), 'Boiling Blood');
  damage(e, attacker, adjust(e, attacker, 'Fire', basicSave(e.roll(blood.sides, blood.dice), degree)), false, degree === Degree.CriticalFailure);
}

/** Swat Projectile: a stone giant's reaction to a physical ranged attack. Returns its bonus to AC. */
export function swatProjectile(e: Encounter, giant: Combatant): number {
  if (!giant.reaction || !giant.ability('Swat Projectile')) return 0;
  giant.reaction = false;
  giant.gripLost = true;
  e.history.push(`${giant.name} · Swat Projectile`);
  return 4;
}

/** What a creature calls the action behind a Strike. Stone giants make the rocks they throw. */
export const strikeLabel = (a: Combatant, attackName: string): string => (attackName === 'Rock' && a.ability('Create Boulder') ? 'Create Boulder' : attackName);

/** Create Boulder can knock down whoever it hits. */
export function afterMonsterStrike(e: Encounter, a: Combatant, hero: Combatant, profile: EnemyAttack, degree: Degree): void {
  const boulder = a.ability('Create Boulder');
  if (profile.name !== 'Rock' || !boulder || degree < Degree.Success || hero.hp <= 0 || hero.prone) return;
  const dc = boulder.saveDc - a.shaken - guardianStupefied(e, a);
  e.history.push(`${hero.name} · Create Boulder save (DC ${dc})`);
  if (heroSave(e, a, hero, 'reflex', dc) >= Degree.Success) return;
  hero.prone = true;
  e.history.push(`${hero.name} · Prone`);
}

/** Pick up a weapon knocked to the ground, or get a firm grip on one again. Returns true if it took an action. */
export function recoverGrip(e: Encounter): boolean {
  const a = e.active, weapon = heldWeapon(a);
  if (!weapon || a.level('restrained') > 0 || !(a.gripLost || (a.level('disarmed') > 0 && e.actions === 3))) return false;
  e.actions--;
  const dropped = a.gripLost;
  e.history.push(`${a.name} · ${dropped ? 'Takes up' : 'Steadies'} its ${weapon.name}`);
  a.gripLost = false;
  cure(a, 'disarmed');
  return true;
}

/** Whether a creature's senses ignore the concealment of a zone. */
export const seesThrough = (a: Combatant, zone: string): boolean =>
  (zone === 'Smoke' && a.ability('Smoke Vision') !== undefined) || (zone === 'Mist' && a.ability('Cloudsight') !== undefined);

/** Flaming Stroke: one greatsword roll against every hero in a 15-foot line. Used only on two or more. */
function flamingStroke(e: Encounter, heroes: Combatant[]): boolean {
  const giant = e.active;
  if (!giant.ability('Flaming Stroke') || e.actions < 2) return false;
  const targets = bestArea(e, giant, 15, heroes, inLine)?.targets ?? [];
  if (targets.length < 2) return false;
  const sword = { ...giant.monster!.attacks[0], effect: 'plus 1d6 fire' }, previous = e.attacks;
  e.actions -= 2;
  e.history.push(`${giant.name} · Flaming Stroke`);
  const die = e.roll(20);
  for (const hero of targets) {
    if (giant.hp <= 0) break;
    e.attacks = previous;
    attack(e, hero, 'Strike', sword, die, -2);
  }
  e.attacks = previous + 1;
  return true;
}

/** Wind Strike: a heavier ranseur Strike, then a roar of wind around the giant. It spares other giants by holding back when they are close. */
function windStrike(e: Encounter, heroes: Combatant[]): boolean {
  const giant = e.active, wind = giant.ability('Wind Strike'), ranseur = giant.monster!.attacks[0];
  if (!wind || e.actions < 2 || e.attacks > 0) return false;
  const near = (u: Combatant) => u.at.feet(giant.at) <= wind.areaFeet && e.board.lineOfEffect(giant.at, u.at);
  const target = heroes.find(h => giant.at.inReach(h.at, ranseur.reach) && e.board.lineOfEffect(giant.at, h.at));
  if (!target || e.order.some(u => u.hostile && u !== giant && u.hp > 0 && near(u))) return false;
  e.actions -= 2;
  e.history.push(`${giant.name} · Wind Strike → ${target.name}`);
  strike(e, target, 'Strike', { profile: ranseur, extraDamage: e.roll(8, 4) });
  const caught = heroes.filter(h => h.hp > 0 && near(h));
  if (giant.hp <= 0 || caught.length === 0) return true;
  e.history.push(`${giant.name} · Roaring wind`);
  const dc = areaDc(e, giant, wind.saveDc, caught), light = e.roll(8, 2), heavy = e.roll(8, 4);
  for (const hero of caught) {
    const degree = heroSave(e, giant, hero, 'fort', dc, { area: true });
    damage(e, hero, adjust(e, hero, 'Sonic', [heavy * 2, heavy, light, 0][degree]), false, degree === Degree.CriticalFailure);
    if (degree !== Degree.CriticalFailure || hero.hp <= 0 || hero.prone) continue;
    hero.prone = true;
    e.history.push(`${hero.name} · Prone`);
  }
  return true;
}

/** Wide Swing and Axe Swipe: strike two heroes at once. */
function sweep(e: Encounter, heroes: Combatant[]): boolean {
  const attacker = e.active;
  const ability = attacker.ability('Wide Swing') ?? attacker.ability('Axe Swipe');
  if (!ability) return false;
  const wide = ability.name === 'Wide Swing';
  const cost = wide ? 1 : 2;
  if (e.actions < cost) return false;
  const weapon = attacker.monster!.attacks.find(s => s.reach > 0)!;
  const reachable = heroes.filter(h => attacker.at.inReach(h.at, weapon.reach) && e.board.lineOfEffect(attacker.at, h.at));
  for (const first of reachable) {
    const second = reachable.find(h => h !== first && (wide || first.at.feet(h.at) <= 5));
    if (!second) continue;
    e.actions -= cost;
    const previous = e.attacks;
    const die = wide ? e.roll(20) : null;
    e.history.push(`${attacker.name} · ${ability.name}`);
    attack(e, first, 'Strike', weapon, die);
    e.attacks = previous;
    if (second.hp > 0 && attacker.hp > 0) attack(e, second, 'Strike', weapon, die);
    e.attacks = previous + 2;
    return true;
  }
  return false;
}

/** Draconic Frenzy: two claws and a wing. */
function frenzy(e: Encounter, heroes: Combatant[]): boolean {
  const dragon = e.active;
  if (e.actions < 2 || !dragon.ability('Draconic Frenzy') || !heroes.some(h => h.at.feet(dragon.at) <= 5)) return false;
  e.actions -= 2;
  e.history.push(`${dragon.name} · Draconic Frenzy`);
  for (const part of ['Claw', 'Claw', 'Wing']) {
    const limb = dragon.monster!.attacks.find(s => s.name === part)!;
    const target = heroes.find(h => h.hp > 0 && dragon.at.inReach(h.at, limb.reach));
    if (target && dragon.hp > 0) attack(e, target, 'Strike', limb);
  }
  return true;
}
