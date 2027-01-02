import type { Choices, Feat } from './feats';
import { bonusSlots, featsFor, featSlots, findFeat, MAX_FEAT_LEVEL, validateSelection } from './feats';
import { type FeatSlot, gateSlots, seatFeats } from './gates';
import type { Ranks } from './skills';

// Which class feat sits in which slot. A build only lists its feats; the slots follow from that list, and from the places the player picked.

/** What decides a hero's class feat slots and the feats they can hold. */
export interface Learner { className: string; level: number; subclass: string; ranks: Ranks; /** Slots from Natural Ambition. */ extra: number; choices: Choices }
/** The slot the player put each feat in, by the slot's key. */
export type Seats = Readonly<Record<string, string>>;
export interface Seating { feats: string[]; seats: Seats }
/** A feat that could go in a slot, the chosen feats that would have to go, and why it cannot be taken. */
export interface Offer { feat: Feat; loses: string[]; why: string | null }

/** Every class feat slot of a hero, in order of level. */
export function classSlots({ className, level, subclass, extra, choices }: Learner, feats: readonly string[]): FeatSlot[] {
  if (className === 'Kineticist') return gateSlots(level, subclass, feats, extra, featsFor(className, MAX_FEAT_LEVEL).filter(f => f.traits.includes('Impulse')));
  const bonus = bonusSlots(className, level, subclass, choices), seen = new Map<string, number>();
  const slot = (kind: string, at: number, label: string, test = (_: { traits: string[] }) => true): FeatSlot => {
    const key = `${kind}-${at}`, count = (seen.get(key) ?? 0) + 1, fits: FeatSlot['fits'] = f => f.level <= at && test(f);
    seen.set(key, count);
    return { key: count > 1 ? `${key}-${count}` : key, level: at, label, takes: fits, fits };
  };
  const all = featSlots(className, level, extra + bonus.extra), plain = featSlots(className, level);
  const ordinary = plain.map((at, i) => slot(className === 'Fighter' && at === 8 && plain[i + 1] === 8 ? 'flexible' : 'class', at, className === 'Fighter' && at === 8 && plain[i + 1] === 8 ? 'Combat Flexibility' : 'Class feat'));
  const added = Array.from({ length: all.length - plain.length }, (_, i) => (i < extra ? slot('ambition', 1, 'Natural Ambition') : slot('school', 1, 'From your school')));
  const shapes = bonus.shapes.map(at => slot('shape', at, 'Spellshape', f => f.traits.includes('Spellshape')));
  return [...ordinary, ...added, ...shapes].sort((a, b) => a.level - b.level);
}

/** The feat in each slot, with an empty string for an open one. */
export function seated(hero: Learner, feats: readonly string[], seats: Seats = {}, /** A slot whose feat has to stay. */ fixed?: string): { slots: FeatSlot[]; placed: string[]; whole: boolean } {
  const slots = classSlots(hero, feats), homes = new Map(Object.entries(seats).map(([key, name]) => [name, key]));
  const { held, left } = seatFeats(slots, feats.map(name => findFeat(hero.className, name)!), f => homes.get(f.name), fixed && seats[fixed]);
  return { slots, placed: slots.map(s => held.get(s)?.name ?? ''), whole: left.length === 0 };
}

const errorsOf = ({ className, level, subclass, ranks, extra, choices }: Learner, feats: string[]) => validateSelection(className, level, feats, subclass, ranks, extra, choices).errors;

/** Put a feat in a slot, or empty it. Feats that are no longer legal beside it go. Null when the feat cannot go there. */
export function seat(hero: Learner, { feats, seats }: Seating, key: string, name: string): Seating | null {
  const { slots, placed } = seated(hero, feats, seats);
  const wanted = slots.map((s, i): [string, string] => [s.key, s.key === key ? name : placed[i]]).filter(([, feat]) => feat), all = Object.fromEntries(wanted);
  const fixed = name ? key : undefined, fits = (names: string[]) => errorsOf(hero, names).length === 0 && seated(hero, names, all, fixed).whole;
  const order = wanted.map(([, feat]) => feat);
  let kept = order;
  if (!fits(order)) {
    // Add them one by one, the new feat first. Some have to wait for a feat they need.
    const queue = name ? [name, ...order.filter(n => n !== name)] : order;
    const still = (names: string[]) => { const { slots: after, placed: at } = seated(hero, names, all, fixed); return after.every((s, i) => !at[i] || all[s.key] === at[i]); };
    kept = [];
    // Those that can stay where they are come before those that have to move.
    for (const may of [(names: string[]) => fits(names) && still(names), fits]) for (let grew = true; grew;) {
      grew = false;
      for (const feat of queue) {
        if (kept.includes(feat)) continue;
        const more = order.filter(n => n === feat || kept.includes(n));
        if (may(more)) { kept = more; grew = true; }
      }
    }
    if (name && !kept.includes(name)) return null;
  }
  const last = seated(hero, kept, all, fixed);
  return { feats: learned(hero, last.placed.filter(Boolean)), seats: Object.fromEntries(last.slots.map((s, i) => [s.key, last.placed[i]]).filter(([, feat]) => feat)) };
}

/** The same feats in an order in which each is legal beside the ones before it. */
function learned(hero: Learner, names: string[]): string[] {
  const done: string[] = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const name of names) if (!done.includes(name) && errorsOf(hero, [...done, name]).length === 0) { done.push(name); grew = true; }
  }
  return done;
}

/** Every feat made for a slot: those that can go in it, and why the others cannot. */
export function offersFor(hero: Learner, now: Seating, key: string): Offer[] {
  const { slots, placed } = seated(hero, now.feats, now.seats), i = slots.findIndex(s => s.key === key), others = placed.filter((n, j) => n && j !== i);
  return featsFor(hero.className, hero.level).filter(slots[i].takes).map(feat => {
    const at = placed.indexOf(feat.name);
    if (at >= 0 && at !== i) return { feat, loses: [], why: `Already chosen at level ${slots[at].level}.` };
    const next = seat(hero, now, key, feat.name);
    if (next) return { feat, loses: others.filter(n => !next.feats.includes(n)), why: null };
    const errors = errorsOf(hero, [...others, feat.name]), own = errors.find(e => e.startsWith(`${feat.name}: `)) ?? errors[0] ?? 'It does not fit this slot.';
    return { feat, loses: [], why: own.replace(`${feat.name}: `, '') };
  });
}
