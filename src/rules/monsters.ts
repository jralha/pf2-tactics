import { basicSave, Degree } from './checks';
import { clericDivineRebuttal } from './cleric';
import { adjust, attack, damage } from './combat';
import { DAMAGE_KINDS } from './defenses';
import type { Combatant } from './combatant';
import type { Encounter } from './encounter';
import { guardianAllyAreaReflexBonus, guardianStupefied, guardianTauntSavePenalty } from './guardian';
import { investigatorSaveMod } from './investigator';
import { magusEmergencyTargeSave, magusOnSave, magusSaveBonus, magusSpellResistance } from './magus';
import { settleSave } from './saves';
import { rogueSaveBonus } from './rogue';
import { fighterBeforeEnemy } from './fighter';
import { frighten } from './effects';
import type { EnemyAbility } from './types';
import { wizardEnemyDcPenalty, wizardSaveBonus, wizardTryCounterspell } from './wizard';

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
  if (sweep(e, heroes)) return true;
  const breath = a.ability('Breath Weapon');
  if (e.actions < 2 || !breath) return false;
  if (a.nextBreath > e.round) return dragonCantrip(e, a, heroes) || frenzy(e, heroes);
  const targets = bestCone(e, a, breath.areaFeet, heroes);
  if (targets.length === 0) return dragonCantrip(e, a, heroes);
  breathe(e, a, breath, targets);
  return true;
}

/** Resilient Mind helps against mental effects. */
const resilient = (hero: Combatant): number => (hero.has('Resilient Mind') ? 1 : 0);

function screech(e: Encounter, a: Combatant, scream: EnemyAbility, heroes: Combatant[]): void {
  a.screeched = true;
  e.actions--;
  e.history.push(`${a.name} · Bloodcurdling Screech`);
  for (const hero of heroes.filter(h => a.at.feet(h.at) <= scream.areaFeet)) {
    const die = e.roll(20);
    const mod = hero.save('will') + Math.max(hero.raisedSymbol ? 2 : 0, resilient(hero)) + magusSaveBonus(e, hero) + investigatorSaveMod(e, hero, a, true);
    const degree = settleSave(e, hero, 'will', e.check(die, mod, scream.saveDc - a.shaken - guardianStupefied(e, a)), true);
    frighten(e, hero, 3 - degree);
  }
}

/** The 90-degree cone, along one of the eight grid directions, that catches the most heroes. */
function bestCone(e: Encounter, a: Combatant, feet: number, heroes: Combatant[]): Combatant[] {
  let best: Combatant[] = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const cone = heroes.filter(h => {
        const x = h.at.x - a.at.x, y = h.at.y - a.at.y;
        return e.board.lineOfEffect(a.at, h.at) && a.at.feet(h.at) <= feet && x * dx + y * dy >= Math.abs(x * dy - y * dx);
      });
      if (cone.length > best.length) best = cone;
    }
  return best;
}

function breathe(e: Encounter, a: Combatant, breath: EnemyAbility, targets: Combatant[]): void {
  e.actions -= 2;
  a.nextBreath = e.round + e.roll(4);
  const amount = e.roll(breath.sides, breath.dice) + breath.bonus;
  e.history.push(`${a.name} · ${breath.damageType} breath`);
  const penalty = a.taunted && targets.every(u => u.name !== 'Guardian');
  if (penalty) a.exposed = true;
  const rebuttal = clericDivineRebuttal(e, a, targets);
  const dc = breath.saveDc - a.shaken - guardianStupefied(e, a) - (penalty ? guardianTauntSavePenalty(e, a, targets) : 0);
  const kind = DAMAGE_KINDS.find(k => k === breath.damageType || k.toLowerCase() === breath.damageType?.toLowerCase()) ?? 'Other';
  for (const target of targets) {
    const die = e.roll(20);
    const circumstance = Math.max(target.name === 'Cleric' ? 0 : rebuttal, target.raisedSymbol ? 2 : 0, guardianAllyAreaReflexBonus(e, target));
    const mod = target.save('reflex') + circumstance + magusSaveBonus(e, target) + investigatorSaveMod(e, target, a);
    const degree = settleSave(e, target, 'reflex', e.check(die, mod + rogueSaveBonus(e, target, circumstance), dc));
    damage(e, target, adjust(e, target, kind, basicSave(amount, degree)), false, degree === Degree.CriticalFailure);
  }
}

/** The young red dragon spellcaster's Daze. AoN Spells 1482. */
function dragonCantrip(e: Encounter, dragon: Combatant, heroes: Combatant[]): boolean {
  const target = heroes[0];
  if (dragon.name !== 'Young Red Dragon' || dragon.at.feet(target.at) > 60 || !e.board.lineOfEffect(dragon.at, target.at) ||
    (dragon.castDaze && dragon.at.feet(target.at) <= 5)) return false;
  e.actions -= 2;
  dragon.castDaze = true;
  if (fighterBeforeEnemy(e, dragon, 'cast')) return true;
  if (wizardTryCounterspell(e, dragon, 'Daze', 4, 29)) return true;
  e.history.push(`Young Red Dragon · Daze R4 → ${target.name}`);
  const penalty = dragon.taunted && target.name !== 'Guardian';
  if (penalty) dragon.exposed = true;
  const dc = 29 - dragon.shaken - guardianStupefied(e, dragon) - (penalty ? guardianTauntSavePenalty(e, dragon, [target]) : 0);
  const bonus = target.save('will') + investigatorSaveMod(e, target, dragon, true) + magusSaveBonus(e, target) +
    Math.max(target.raisedSymbol ? 2 : 0, resilient(target), clericDivineRebuttal(e, dragon, [target]));
  const die = e.roll(20);
  const mod = bonus + wizardSaveBonus(e, target, true), finalDc = dc - wizardEnemyDcPenalty(e, dragon, target);
  const save = settleSave(e, target, 'will', magusEmergencyTargeSave(e, target, die, mod, finalDc, e.check(die, mod, finalDc)));
  magusOnSave(e, target, save);
  if (save === Degree.CriticalFailure) target.dazed = true;
  damage(e, target, Math.max(0, basicSave(e.roll(6, 2), save) - magusSpellResistance(e, target)), false, save === Degree.CriticalFailure);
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
  if (!dragon.ability('Draconic Frenzy') || !heroes.some(h => h.at.feet(dragon.at) <= 5)) return false;
  e.actions -= 2;
  e.history.push('Draconic Frenzy');
  for (const part of ['Claw', 'Claw', 'Wing']) {
    const strike = dragon.monster!.attacks.find(s => s.name === part)!;
    const target = heroes.find(h => h.hp > 0 && dragon.at.inReach(h.at, strike.reach));
    if (target && dragon.hp > 0) attack(e, target, 'Strike', strike);
  }
  return true;
}
