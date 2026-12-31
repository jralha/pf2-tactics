import { Degree } from './checks';
import { canStrike, damage, isOffGuard, NEXT_ATTACK, provoke, strike, type StrikeOptions, type StrikeResult, targetAt } from './combat';
import type { Combatant } from './combatant';
import { sizeOf } from './defenses';
import { afflict, frighten, ignite } from './effects';
import type { Encounter } from './encounter';
import type { Square } from './grid';
import { approach, athletics, dropHolds, offhandProfile, push, reposition, skillMod, stepSquares, travel, tripped } from './maneuvers';
import { recall } from './knowledge';
import type { EnemyAttack, Option } from './types';
import type { Weapon } from './subclasses';
import { reacts } from './reactions';

/** The Fighter's stance, extra reactions and once-a-battle abilities. */
export class FighterState {
  stance = '';
  /** Reactions that only make a Reactive Strike, or only Shield Block. */
  spareStrike = false;
  spareBlock = false;
  readonly assessedIds = new Set<number>();
  parry: '' | 'Dueling Parry' | 'Twin Parry' = '';
}

const STANCES = ['Point Blank Stance', 'Mobile Shot Stance', 'Disruptive Stance'];
const findFighter = (e: Encounter): Combatant | undefined => e.order.find(u => u.name === 'Fighter' && u.hp > 0);
const twoHanded = (a: Combatant): boolean => a.weapon?.hands === 2 && a.rangeIncrement === 0;
const smallEnough = (a: Combatant, t: Combatant): boolean => sizeOf(t.monster?.speciesName ?? '') <= (a.has('Powerful Shove') ? 2 : 0);

/** Whether a hero has a reaction left for a purpose. */
export const canReact = (e: Encounter, unit: Combatant, use: 'block' | 'strike'): boolean =>
  unit.reaction || (unit.name === 'Fighter' && (use === 'block' ? e.fighter.spareBlock : e.fighter.spareStrike));

/** Spend a reaction, taking an extra one that fits first. */
export function react(e: Encounter, unit: Combatant, use: 'block' | 'strike'): void {
  const f = e.fighter;
  if (unit.name === 'Fighter' && use === 'block' && f.spareBlock) f.spareBlock = false;
  else if (unit.name === 'Fighter' && use === 'strike' && f.spareStrike) f.spareStrike = false;
  else unit.reaction = false;
}

/** Restore the extra reactions and lower a parry. */
export function fighterTurnStart(e: Encounter, unit: Combatant): void {
  if (unit.name !== 'Fighter') return;
  e.fighter.spareStrike = unit.has('Tactical Reflexes');
  e.fighter.spareBlock = unit.has('Quick Shield Block');
  e.fighter.parry = '';
}

/** Actions from the Fighter's feats. */
export function* fighterOptions(e: Encounter): Generator<Option> {
  const a = e.active, f = e.fighter;
  const foes = e.order.filter(u => u.hostile && u.hp > 0), ranged = a.rangeIncrement > 0;
  const at = (list: Combatant[]) => list.map(u => u.at);
  const melee = ranged ? [] : foes.filter(u => a.at.inReach(u.at, a.reach));
  const shots = ranged ? foes.filter(u => canStrike(e, a, u, 6)) : [];
  const press = e.attacks > 0, fresh = !e.flourished;
  const has = (name: string) => a.has(name);

  for (const stance of STANCES) if (has(stance) && f.stance !== stance) yield { name: stance, cost: 1, targets: ranged || stance === 'Disruptive Stance' ? [a.at] : [] };
  if (has('Combat Assessment')) yield { name: 'Combat Assessment', cost: 1, targets: at(melee.filter(u => !f.assessedIds.has(u.id))) };
  if (has('Double Slice')) yield { name: 'Double Slice', cost: 2, targets: a.offhand ? at(melee) : [] };
  if (has('Exacting Strike') && press) yield { name: 'Exacting Strike', cost: 1, targets: at([...melee, ...shots]) };
  if (has('Snagging Strike')) yield { name: 'Snagging Strike', cost: 1, targets: a.freeHand ? at(melee) : [] };
  if (has('Sudden Charge') && fresh) yield { name: 'Sudden Charge', cost: 2, targets: ranged ? [] : at(foes.filter(u => approach(e, a, u, e.speedOf(a) * 2))) };
  if (has('Vicious Swing') && fresh) yield { name: 'Vicious Swing', cost: 2, targets: at(melee) };
  if (has('Assisting Shot') && press) yield { name: 'Assisting Shot', cost: 1, targets: at(shots) };
  if (has('Brutish Shove') && press) yield { name: 'Brutish Shove', cost: 1, targets: twoHanded(a) ? at(melee) : [] };
  if (has('Combat Grab') && press) yield { name: 'Combat Grab', cost: 1, targets: a.freeHand ? at(melee) : [] };
  if (has('Dueling Parry (Fighter)') && f.parry === '') yield { name: 'Dueling Parry', cost: 1, targets: a.freeHand ? [a.at] : [] };
  if (has('Intimidating Strike')) yield { name: 'Intimidating Strike', cost: 2, targets: at(melee) };
  if (has('Lunge')) yield { name: 'Lunge', cost: 1, targets: ranged ? [] : at(foes.filter(u => a.at.inReach(u.at, a.reach + 5))) };
  if (has('Sleek Reposition') && press) yield { name: 'Sleek Reposition', cost: 1, targets: a.weapon?.group === 'polearm' ? at(melee) : [] };
  if (has('Double Shot') && fresh) {
    yield { name: 'Double Shot', cost: 2, targets: shots.length > 1 || has('Triple Shot') ? at(shots) : [] };
    if (has('Triple Shot')) yield { name: 'Triple Shot', cost: 3, targets: at(shots) };
  }
  if (has('Dual-Handed Assault') && fresh) yield { name: 'Dual-Handed Assault', cost: 1, targets: a.freeHand ? at(melee) : [] };
  if (has('Parting Shot')) yield { name: 'Parting Shot', cost: 2, targets: stepSquares(e, a).length > 0 ? at(shots) : [] };
  if (has('Quick Reversal') && fresh && press) yield { name: 'Quick Reversal', cost: 1, targets: at(melee.filter(u => flankers(e, a).includes(u))) };
  if (has('Slam Down') && fresh) yield { name: 'Slam Down', cost: 2, targets: a.freeHand || twoHanded(a) ? at(melee.filter(u => sizeOf(u.monster!.speciesName) <= 1)) : [] };
  if (has('Swipe') && fresh) yield { name: 'Swipe', cost: 2, targets: at(melee.filter(u => melee.some(v => v !== u && v.at.feet(u.at) <= 5))) };
  if (has('Twin Parry') && f.parry === '') yield { name: 'Twin Parry', cost: 1, targets: a.offhand ? [a.at] : [] };
  if (has('Advantageous Assault') && press) yield { name: 'Advantageous Assault', cost: 1, targets: at([...melee, ...shots].filter(u => u.prone || u.level('grabbed') > 0)) };
  if (has('Dazing Blow') && press) yield { name: 'Dazing Blow', cost: 1, targets: at(melee.filter(u => u.from('grabbed', a))) };
  if (has('Shatter Defenses') && press) yield { name: 'Shatter Defenses', cost: 1, targets: at(melee.filter(u => u.frightened > 0)) };
  if (has('Spear Dancer')) yield { name: 'Spear Dancer', cost: 1, targets: a.weapon?.group === 'polearm' ? at(melee) : [] };
  if (has('Incredible Aim')) yield { name: 'Incredible Aim', cost: 2, targets: at(shots) };
  if (has('Positioning Assault') && fresh) yield { name: 'Positioning Assault', cost: 2, targets: twoHanded(a) ? at(melee) : [] };
  if (has('Certain Strike') && press) yield { name: 'Certain Strike', cost: 1, targets: at(melee) };
  if (has('Debilitating Shot') && fresh) yield { name: 'Debilitating Shot', cost: 2, targets: at(shots) };
}

const flankers = (e: Encounter, a: Combatant): Combatant[] => {
  const near = e.order.filter(u => u.hostile && u.hp > 0 && u.at.inReach(a.at, u.reach));
  return near.filter(u => near.some(v => v !== u && Math.sign(u.at.x - a.at.x) === Math.sign(a.at.x - v.at.x) && Math.sign(u.at.y - a.at.y) === Math.sign(a.at.y - v.at.y)));
};

const FLOURISHES = new Set(['Sudden Charge', 'Vicious Swing', 'Double Shot', 'Triple Shot', 'Dual-Handed Assault', 'Quick Reversal', 'Slam Down', 'Swipe', 'Positioning Assault', 'Debilitating Shot']);
const OWN_ACTIONS = new Set([...STANCES, 'Combat Assessment', 'Double Slice', 'Exacting Strike', 'Snagging Strike', 'Sudden Charge', 'Vicious Swing', 'Assisting Shot', 'Brutish Shove', 'Combat Grab', 'Dueling Parry',
  'Intimidating Strike', 'Lunge', 'Sleek Reposition', 'Double Shot', 'Triple Shot', 'Dual-Handed Assault', 'Parting Shot', 'Quick Reversal', 'Slam Down', 'Swipe', 'Twin Parry', 'Advantageous Assault', 'Dazing Blow',
  'Shatter Defenses', 'Spear Dancer', 'Incredible Aim', 'Positioning Assault', 'Certain Strike', 'Debilitating Shot']);

/** Resolve a Fighter feat action. Returns false for anything else. */
export function fighterAct(e: Encounter, name: string, at: Square): boolean {
  if (!OWN_ACTIONS.has(name)) return false;
  const a = e.active, f = e.fighter;
  if (FLOURISHES.has(name)) e.flourished = true;
  if (STANCES.includes(name)) { f.stance = name; e.history.push(`${a.name} · ${name}`); return true; }
  if (name === 'Dueling Parry' || name === 'Twin Parry') {
    f.parry = name;
    afflict(e, a, 'acCircumstance', name === 'Dueling Parry' ? 2 : 1, 'start', { name });
    e.history.push(`${a.name} · ${name}`);
    return true;
  }
  const t = targetAt(e, at);
  e.history.push(`${a.name} · ${name} → ${t.name}`);
  // Shooting beside an enemy can provoke.
  if (a.rangeIncrement > 0 && name !== 'Parting Shot' && f.stance !== 'Mobile Shot Stance' && provoke(e, a, false)) return true;
  const hit = (options: StrikeOptions = {}, foe = t) => strike(e, foe, 'Strike', options);
  const landed = (r: StrikeResult) => r.degree >= Degree.Success;
  const crit = (r: StrikeResult) => r.degree === Degree.CriticalSuccess;
  const prior = e.attacks;

  switch (name) {
    case 'Combat Assessment': {
      f.assessedIds.add(t.id);
      const r = hit();
      if (landed(r) && t.hp > 0) recall(e, a, t, crit(r) ? 2 : 0);
      break;
    }
    case 'Double Slice': {
      const first = hit({ hold: true, counts: 0 }), second = hit({ profile: offhandProfile(a), hold: true, counts: 0 });
      e.attacks = prior + 2;
      const total = (landed(first) ? first.dealt : 0) + (landed(second) ? second.dealt : 0);
      if (total > 0) damage(e, t, total, true, crit(first) || crit(second));
      break;
    }
    case 'Exacting Strike': if (hit().degree === Degree.Failure) e.attacks = prior; break;
    case 'Snagging Strike': if (landed(hit())) afflict(e, t, 'offGuard', 1, 'start', { name }); break;
    case 'Sudden Charge': {
      const goal = approach(e, a, t, e.speedOf(a) * 2);
      if (goal && travel(e, a, goal) && t.hp > 0) hit();
      break;
    }
    case 'Vicious Swing': hit({ extraDice: e.level >= 10 ? 2 : 1, counts: a.has('Furious Focus') && twoHanded(a) ? 1 : 2 }); break;
    case 'Assisting Shot': { const r = hit(); if (landed(r)) afflict(e, t, 'assisted', crit(r) ? 2 : 1, 'start', { name: NEXT_ATTACK }); break; }
    case 'Brutish Shove': {
      const r = hit();
      if (r.degree === Degree.CriticalFailure || (landed(r) && !smallEnough(a, t))) break;
      afflict(e, t, 'offGuard', 1, 'turn', { name });
      if (landed(r) && t.hp > 0) push(e, a, t, crit(r) ? 2 : 1);
      break;
    }
    case 'Combat Grab': if (landed(hit())) afflict(e, t, 'grabbed', 1, 'end', { name, dc: 10 + skillMod(e, a, 'Athletics') }); break;
    case 'Intimidating Strike': { const r = hit(); if (landed(r) && r.dealt > 0) frighten(e, t, crit(r) ? 2 : 1); break; }
    case 'Lunge': hit(); break;
    case 'Sleek Reposition': {
      const r = hit();
      if (r.degree === Degree.Failure) afflict(e, t, 'offGuard', 1, 'turn', { name });
      if (landed(r) && t.hp > 0 && smallEnough(a, t)) reposition(e, a, t, crit(r) ? 2 : 1);
      break;
    }
    case 'Double Shot': {
      const second = e.aims ? e.aims[1] : a.has('Triple Shot') ? at : e.order.filter(u => u.hostile && u.hp > 0 && u !== t && canStrike(e, a, u, 6)).sort((x, y) => x.at.feet(t.at) - y.at.feet(t.at))[0]?.at;
      hit({ bonus: -2, counts: 0 });
      const other = e.order.find(u => u.hostile && u.hp > 0 && u.at === (second ?? (a.has('Triple Shot') ? at : null)));
      if (other) hit({ bonus: -2, counts: 0 }, other);
      e.attacks = prior + 2;
      break;
    }
    case 'Triple Shot':
      for (let i = 0; i < 3 && t.hp > 0; i++) hit({ bonus: -4, counts: 0 });
      e.attacks = prior + 3;
      break;
    case 'Dual-Handed Assault': hit({ profile: { ...ownProfile(a), sides: 10 } }); break;
    case 'Parting Shot': {
      const away = stepSquares(e, a).sort((p, q) => q.feet(t.at) - p.feet(t.at))[0];
      if (away) { a.at = away; e.history.push(`${a.name} · Step 5 ft`); }
      if (f.stance !== 'Mobile Shot Stance' && provoke(e, a, false)) break;
      if (canStrike(e, a, t, 6)) hit({ offGuard: true });
      break;
    }
    case 'Quick Reversal': {
      const other = flankers(e, a).find(u => u !== t && a.at.inReach(u.at, a.reach));
      hit();
      if (other && other.hp > 0) { const after = e.attacks; e.attacks = prior; hit({ counts: 0 }, other); e.attacks = after; }
      break;
    }
    case 'Slam Down': {
      const r = hit();
      if (landed(r) && r.dealt > 0 && t.hp > 0) {
        if (a.has('Crashing Slam')) tripped(e, a, t, Degree.CriticalSuccess, twoHanded(a) ? a.sides : 6);
        else tripped(e, a, t, athletics(e, a, t, 'Trip', prior));
      }
      e.attacks = prior + 2;
      break;
    }
    case 'Swipe': {
      const near = (u: Combatant) => u !== t && u.hostile && u.hp > 0 && a.at.inReach(u.at, a.reach) && u.at.feet(t.at) <= 5;
      const other = e.order.find(u => near(u) && (!e.aims || e.aims.includes(u.at)));
      const die = e.roll(20), damageRoll = { amount: null };
      hit({ die, damageRoll, counts: 0 });
      if (other && other.hp > 0) hit({ die, damageRoll, counts: 0 }, other);
      e.attacks = prior + 2;
      break;
    }
    case 'Advantageous Assault': {
      const extra = a.dice + (twoHanded(a) ? 2 : 0);
      if (hit({ extraDamage: extra }).degree === Degree.Failure) damage(e, t, extra, true, false);
      break;
    }
    case 'Dazing Blow': {
      if (!landed(hit()) || t.hp <= 0) break;
      let save = e.check(e.roll(20), t.save('fort'), a.classDc - a.shaken, t, 'fort', true);
      if ((t.monster?.level ?? 0) > e.level) save = Math.min(Degree.CriticalSuccess, save + 1);
      afflict(e, t, 'stunned', 3 - save, 'minute', { name });
      break;
    }
    case 'Shatter Defenses': {
      const already = isOffGuard(e, a, t, true), r = hit();
      if (!landed(r) || r.dealt <= 0) break;
      if (already) afflict(e, t, 'dread', 1, 'start', { name });
      afflict(e, t, 'offGuard', 1, 'minute', { name });
      break;
    }
    case 'Spear Dancer': hit(); e.freeStep = true; break;
    case 'Incredible Aim': hit({ bonus: 2 }); break;
    case 'Positioning Assault': if (landed(hit()) && t.hp > 0) reposition(e, a, t, 1); break;
    case 'Certain Strike': if (hit().degree === Degree.Failure) damage(e, t, Math.max(1, a.bonus + fighterDamage(e, a, t, false)), true, false); break;
    case 'Debilitating Shot': { const r = hit(); if (landed(r) && r.dealt > 0) afflict(e, t, 'slowed', 1, 'theirs', { name }); break; }
  }
  return true;
}

/** The main weapon as a Strike profile, for attacks that change it. */
function ownProfile(a: Combatant): EnemyAttack {
  return { name: a.weapon!.name, attackBonus: a.attack, dice: a.dice, sides: a.sides, bonus: a.bonus, damageType: 'Physical', reach: a.reach, rangeIncrement: a.rangeIncrement, isAgile: a.agile, actionCost: 1, effect: null };
}

/** Assisting Shot helps whoever attacks next. */
export function fighterAttackMod(_e: Encounter, a: Combatant, t: Combatant): number {
  return t.effects.reduce((best, x) => (x.kind === 'assisted' && x.source !== a.id && !a.hostile ? Math.max(best, x.value) : best), 0);
}

/** Extra weapon damage from the Fighter's stance and feats. */
export function fighterDamage(e: Encounter, a: Combatant, t: Combatant, ranged: boolean): number {
  if (a.name !== 'Fighter') return 0;
  const close = ranged && e.fighter.stance === 'Point Blank Stance' && a.at.feet(t.at) <= a.rangeIncrement ? 2 : 0;
  return Math.max(close, a.has('Fearsome Brute') ? 2 * t.frightened : 0);
}

/** Cut from the Air: +4 AC against a ranged Strike. */
export function fighterDefend(e: Encounter, a: Combatant, t: Combatant, ranged: boolean, offGuard: boolean): number {
  if (t.name !== 'Fighter' || !ranged || offGuard || !a.hostile || !t.reaction || !t.has('Cut from the Air') || (t.rangeIncrement > 0)) return 0;
  if (!reacts(e, t, 'Cut from the Air', `${a.name} shoots at you. Gives +4 AC.`)) return 0;
  t.reaction = false;
  e.history.push(`${t.name} · Cut from the Air`);
  return 4;
}

interface Roll { die: number; mod: number; ac: number; circumstance: number }

/** Reactive Shield and Guardian's Deflection, used when they would turn a hit aside. */
export function fighterShields(e: Encounter, a: Combatant, t: Combatant, melee: boolean, roll: Roll, degree: Degree): Degree {
  if (!a.hostile || degree < Degree.Success) return degree;
  const f = findFighter(e);
  if (!f || !f.reaction) return degree;
  const gain = Math.max(0, 2 - roll.circumstance);
  const total = roll.die + roll.mod;
  const better = gain > 0 && (degree === Degree.CriticalSuccess ? total < roll.ac + gain + 10 && roll.die !== 20 : total < roll.ac + gain && roll.die !== 20);
  const text = `${a.name} ${degree === Degree.CriticalSuccess ? 'critically hits' : 'hits'} ${t === f ? 'you' : t.name}. +2 AC ${!better ? 'would not change that' : degree === Degree.CriticalSuccess ? 'makes it a normal hit' : 'makes it a miss'}.`;
  if (t === f && melee && f.has('Reactive Shield') && f.shieldMax > 0 && f.shield === 0 && f.shieldHp > Math.trunc(f.shieldMax / 2) && reacts(e, f, 'Reactive Shield', text, better)) {
    f.reaction = false;
    f.shield = 2;
    e.history.push(`${f.name} · Reactive Shield`);
  } else if (t !== f && !t.hostile && f.has("Guardian's Deflection (Fighter)") && f.freeHand && f.at.inReach(t.at, f.reach) && reacts(e, f, 'Guardian’s Deflection', text, better)) {
    f.reaction = false;
    e.history.push(`${f.name} · Guardian's Deflection → ${t.name}`);
  } else return degree;
  return e.check(roll.die, roll.mod, roll.ac + gain);
}

/** Critical specialization, and ripostes against a foe that misses badly. */
export function fighterOnAttack(e: Encounter, a: Combatant, t: Combatant, melee: boolean, degree: Degree, _result: StrikeResult): void {
  if (a.name === 'Fighter' && degree === Degree.CriticalSuccess && e.level >= 5 && t.hp > 0 && a.weapon) specialize(e, a, t, a.weapon);
  if (t.name !== 'Fighter' || !melee || degree !== Degree.CriticalFailure || !a.hostile || !t.reaction || t.hp <= 0 || !t.at.inReach(a.at, t.reach)) return;
  const { parry } = e.fighter;
  if ((parry === 'Dueling Parry' && t.has('Dueling Riposte')) || (parry === 'Twin Parry' && t.has('Twin Riposte'))) {
    if (!reacts(e, t, parry === 'Twin Parry' ? 'Twin Riposte' : 'Dueling Riposte', `${a.name} critically missed you. Strike it.`)) return;
    t.reaction = false;
    e.history.push(`${t.name} · ${parry === 'Twin Parry' ? 'Twin' : 'Dueling'} Riposte → ${a.name}`);
    strike(e, a, 'Strike', { by: t });
    if (a.hp <= 0 && a === e.active) e.actions = 0;
  }
}

/** The critical specialization effect of a weapon group. */
export function specialize(e: Encounter, a: Combatant, t: Combatant, weapon: Weapon): void {
  switch (weapon.group) {
    case 'sword': afflict(e, t, 'offGuard', 1, 'start', { source: a, name: 'Critical specialization' }); break;
    case 'knife': ignite(e, t, { kind: 'Bleed', dice: 1, sides: 6, flat: e.level >= 10 ? 2 : e.level >= 2 ? 1 : 0 }); break;
    case 'club': push(e, a, t, 2); break;
    case 'spear': afflict(e, t, 'clumsy', 1, 'start', { source: a, name: 'Critical specialization' }); break;
    case 'polearm': push(e, a, t, 1); break;
    case 'bow':
      if ([...e.board.walls].some(w => w.feet(t.at) <= 5)) afflict(e, t, 'immobilized', 1, 'minute', { source: a, name: 'Pinned', dc: 10 });
      break;
  }
}

/**
 * Reactive Strike by the Fighter against a foe that moves, shoots or casts in reach. Returns true when the
 * triggering action is lost.
 */
export function fighterBeforeEnemy(e: Encounter, foe: Combatant, cause: 'move' | 'ranged' | 'cast'): boolean {
  dropHolds(e);
  const f = findFighter(e);
  if (!f || !canReact(e, f, 'strike')) return false;
  const archer = f.rangeIncrement > 0;
  if (archer && e.fighter.stance !== 'Mobile Shot Stance') return false;
  if (!f.at.inReach(foe.at, archer ? 5 : f.reach)) return false;
  if (!reacts(e, f, 'Reactive Strike', `${foe.name} ${cause === 'move' ? 'is about to move' : cause === 'ranged' ? 'is about to shoot' : 'is casting'} within reach.`)) return false;
  react(e, f, 'strike');
  e.history.push(`${f.name} · Reactive Strike → ${foe.name}`);
  const { degree } = strike(e, foe, 'Strike', { by: f });
  if (foe.hp <= 0) { e.actions = 0; return true; }
  if (degree >= Degree.Success && f.has('Disorienting Opening')) afflict(e, foe, 'offGuard', 1, 'start', { source: f, name: 'Disorienting Opening' });
  const needed = e.fighter.stance === 'Disruptive Stance' ? Degree.Success : Degree.CriticalSuccess;
  if (cause !== 'cast' || degree < needed) return false;
  e.history.push(`${foe.name} · Spell disrupted`);
  return true;
}

/** Shield Warden: block a blow meant for an adjacent ally. */
export function fighterMitigateDamage(e: Encounter, target: Combatant, amount: number, physical: boolean): number {
  if (amount <= 0 || !physical || target.hostile || target.name === 'Fighter' || !e.active.hostile) return amount;
  const f = findFighter(e);
  if (!f || !f.has('Shield Warden') || f.shield < 2 || !canReact(e, f, 'block') || f.at.feet(target.at) > 5) return amount;
  if (!reacts(e, f, 'Shield Warden', `${amount} damage to ${target.name}. Blocks up to ${f.hardness}.`)) return amount;
  react(e, f, 'block');
  const through = Math.max(0, amount - f.hardness);
  f.shieldHp = Math.max(0, f.shieldHp - through);
  if (f.shieldHp <= Math.trunc(f.shieldMax / 2)) f.shield = 0;
  e.history.push(`${f.name} · Shield Warden → ${target.name}`);
  return through;
}

/** Aggressive Block: shove the attacker away, or leave it off-guard when it cannot move. */
export function fighterAfterBlock(e: Encounter, unit: Combatant): void {
  const foe = e.active;
  if (!unit.has('Aggressive Block') || !foe.hostile || foe.hp <= 0 || foe.at.feet(unit.at) > 5 || !smallEnough(unit, foe)) return;
  e.history.push(`${unit.name} · Aggressive Block → ${foe.name}`);
  if (!push(e, unit, foe, 1)) afflict(e, foe, 'offGuard', 1, 'start', { source: unit, name: 'Aggressive Block' });
}

/** Forget Shatter Defenses once a creature is no longer frightened. */
export function settleNerves(unit: Combatant): void {
  if (unit.frightened === 0 && unit.effects.some(x => x.name === 'Shatter Defenses' && x.kind === 'offGuard'))
    unit.effects = unit.effects.filter(x => !(x.name === 'Shatter Defenses' && x.kind === 'offGuard'));
}
