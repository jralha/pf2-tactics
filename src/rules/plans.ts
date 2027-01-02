import { completeBuild } from './character';
import { nameDomain } from './domains';
import type { Build, Builds } from './encounter';
import { grantedFeats } from './feats';
import type { Seats } from './slots';
import { defaultSubclass } from './subclasses';
import { CLASS_NAMES } from './types';

/** What a player chose for one hero at one level. Anything left out is suggested, and so are the feats when they are. */
export type Plan = Partial<Build> & { /** The slot the player put each class feat in. */ seats?: Seats };
/** Every hero's choices, by level and then class. */
export type Plans = Record<number, Record<string, Plan>>;

/** Levels a hero can be planned for. */
export const PLAN_LEVELS = 10;

/** The level whose choices a hero uses: its own, or else the nearest planned one below, or else above. Null when there is none. */
export function sourceLevel(plans: Plans, name: string, level: number): number | null {
  const planned = Object.keys(plans).map(Number).filter(at => plans[at][name]).sort((a, b) => a - b);
  return planned.filter(at => at <= level).at(-1) ?? planned[0] ?? null;
}

/** The choices a hero uses at a level. */
export function planAt(plans: Plans, name: string, level: number): Plan {
  const from = sourceLevel(plans, name, level);
  return from === null ? {} : plans[from][name];
}

/** A legal hero for a level, from the choices made for it. */
export function buildAt(plans: Plans, name: string, level: number): Build {
  const plan = planAt(plans, name, level);
  return completeBuild(name, level, plan, plan.feats ?? null);
}

/** Every class at a level. */
export const buildsAt = (plans: Plans, level: number): Builds => Object.fromEntries(CLASS_NAMES.map(name => [name, buildAt(plans, name, level)]));

/** Change a hero's choices at one level. The level starts from the choices it used so far. */
export function amend(plans: Plans, name: string, level: number, change: (plan: Plan) => void): void {
  const heroes = (plans[level] ??= {});
  heroes[name] ??= structuredClone(planAt(plans, name, level));
  change(heroes[name]);
}

/** Forget a hero's own choices at a level, so it follows the nearest planned one again. */
export function forget(plans: Plans, name: string, level: number): void {
  if (!plans[level]) return;
  delete plans[level][name];
  if (Object.keys(plans[level]).length === 0) delete plans[level];
}

/** Use a hero's choices at one level for every other level. */
export function spread(plans: Plans, name: string, level: number): void {
  const plan = structuredClone(planAt(plans, name, level));
  for (const at of Object.keys(plans).map(Number)) forget(plans, name, at);
  (plans[level] ??= {})[name] = plan;
}

/** Older saves had one build per class, made at the level last played, and a list of the classes with hand-picked feats. */
export function plansFrom(saved: { level?: number; plans?: Plans; builds?: Record<string, Plan>; custom?: string[] }): Plans {
  if (saved.plans) return renamed(saved.plans);
  const heroes = Object.entries(saved.builds ?? {}).map(([name, build]): [string, Plan] => {
    const { feats, ...rest } = build;
    // Howling Blizzard replaced Cone of Cold.
    if (rest.spells) rest.spells = Object.fromEntries(Object.entries(rest.spells).map(([rank, names]) => [rank, names.map(n => (n === 'Cone of Cold' ? 'Howling Blizzard' : n))]));
    return [name, saved.custom?.includes(name) ? { ...rest, feats: feats ?? [] } : rest];
  }).filter(([, plan]) => Object.values(plan).some(value => value !== undefined));
  return heroes.length > 0 ? renamed({ [saved.level ?? 1]: Object.fromEntries(heroes) }) : {};
}

/** Saves from before there were other domains name the healing domain's feats without it, and a Cloistered Cleric used to need a feat for the first one. */
function renamed(plans: Plans): Plans {
  const old = (plan: Plan): boolean => !!plan.feats?.some(feat => nameDomain(feat) !== feat);
  if (!Object.values(plans).some(heroes => Object.values(heroes).some(old))) return plans;
  const change = (name: string, plan: Plan): Plan => {
    if (!old(plan)) return plan;
    const granted = grantedFeats(name, plan.choices, plan.subclass ?? defaultSubclass(name));
    return { ...plan, feats: plan.feats!.filter(feat => nameDomain(feat) === feat || !granted.includes(nameDomain(feat))).map(nameDomain) };
  };
  return Object.fromEntries(Object.entries(plans).map(([level, heroes]) => [level, Object.fromEntries(Object.entries(heroes).map(([name, plan]) => [name, change(name, plan)]))]));
}
