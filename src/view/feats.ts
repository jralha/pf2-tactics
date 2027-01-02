import { type Feat, findFeat, grantedFeats } from '../rules/feats';
import { ELEMENTS } from '../rules/gates';
import { type Learner, type Offer, offersFor, seated, type Seating } from '../rules/slots';
import type { FeatActionCost } from '../rules/types';
import { h, pips } from './dom';

/** Feats that are legal choices but have nothing to act on in a single battle. */
const NO_EFFECT: Record<string, string> = {
  'Magnetic Field': 'Little effect here: only orc veterans, frost giants and fire giants wear metal armor.',
  'Rain of Rust': 'Little effect here: only orc veterans, frost giants and fire giants wear metal armor.',
  'Expand the Portal (Metal Skill)': 'Little effect here: Crafting has no use in a fight.',
  'Expand the Portal (Wood Skill)': 'Little effect here: Survival has no use in a fight.',
  'Magic Hands': 'No effect here: Treat Wounds takes ten minutes.',
  'Spellbook Prodigy': 'No effect here: it speeds up learning spells between battles.',
  'Convincing Illusion': 'No effect here: the Wizard prepares no illusions.',
  'Explosive Arrival': 'No effect here: the Wizard prepares no summoning spells.',
  'Conceal Spell': 'Little effect here: enemies do not react to visible casting.',
  'Nonlethal Spell': 'Little effect here: foes are defeated either way.',
  'Overwhelming Energy': 'No effect here: no enemy has energy resistance.',
  'Irresistible Magic': 'No effect here: no enemy has a bonus against magic.',
  Counterspell: 'No effect here: no enemy casts spells.',
  'Divine Castigation': 'No effect here: no enemy is undead, holy or unholy.',
  'Castigating Weapon': 'No effect here: no enemy is undead, holy or unholy.',
  'Sanctify Armament': 'No effect here: no enemy is undead, holy or unholy.',
  'Blind-Fight': 'Little effect here: it only helps you see through your own party’s mist.',
  'Shield your Eyes': 'Only a medusa uses visual effects.',
  'Person of Interest': 'Little effect here: it only names a lead, because Devise a Stratagem is always free.',

  'Advanced Domain (Destruction)': 'Little effect here: among the foes, only gargoyles have resistances.',
  'Advanced Domain (Fire)': 'Only matters against foes that use fire.',

  // Champion
  "Advanced Deity's Domain (Destruction)": 'Little effect here: among the foes, only gargoyles have resistances.',
  "Advanced Deity's Domain (Fire)": 'Only matters against foes that use fire.',
  'Divine Grace': 'Little effect here: only your own party’s spells could catch you.',
  'Oath of the Defender': 'Only helps against Young Cinder Dragons and wyverns.',
  'Oath of the Slayer': 'Only helps against Young Cinder Dragons and wyverns.',
  'Sense Unholiness': 'No effect here: no enemy is unholy.',

  // Monk
  'Wall Run': 'No effect here: there are no walls to climb.',
  'Elemental Fist': 'Matters against foes that are weak to electricity, fire or cold.',
  'Water Step': 'Only matters on maps with shallow water.',
  'Projectile Snatching': 'Only matters against foes that shoot or throw.',
  'Deflect Projectile': 'Only matters against foes that shoot or throw.',
  'Return Fire': 'Only matters against foes with bows.',

  // Ranger
  'Animal Empathy (Ranger)': 'No effect here: the wolves have made up their minds.',
  'Hazard Finder': 'No effect here: there are no traps or hazards.',
  'Terrain Master': 'No effect here: every battlefield already counts as your favored terrain.',
  "Warden's Step": 'No effect here: it helps while exploring.',
  'Far Shot': 'Little effect here: only thrown weapons and shortbows ever shoot past their range on this board.',
  "Peerless Warden (Hunter's Vision)": 'Little effect here: it only helps you see through your own party’s mist.',

  // Commander
  'Armor Regiment Training': 'No effect here: it helps on the march and at rest.',
  "Banner's Inspiration": 'Little effect here: frightened is the only mental condition that lasts, and few foes cause it.',
  "Standard-Bearer's Sacrifice": 'Only matters against foes that shoot or throw.',
  'Banner Twirl': 'Only matters against foes that shoot or throw.',

  // Bard
  'Zoophonic Communication': 'No effect here: the wolves have made up their minds.',
  'Zoophonic Composition': 'No effect here: there are no tame or summoned animals.',
  'Multifarious Muse (Zoophonia)': 'Its feat has no effect here, but it opens feats that do.',
  'Know-It-All': 'Little effect here: one success already reveals everything.',
  'Well-Versed': 'Only matters against foes that screech or gaze.',
  'Double Take': 'Only a medusa uses visual effects.',
  'Educate Allies': 'Only matters against foes that screech or gaze.',
  'Melodious Spell': 'Little effect here: enemies do not react to visible casting.',
  'Versatile Signature': 'No effect here: you can change your signature spells before every battle anyway.',
  'Song of Marching': 'No effect here: it helps on the road.',
  'Ears of the Forest': 'No effect here: there are no friendly animals.',
  Soulsight: 'No effect here: hidden foes are found in other ways.',
  'Annotate Composition': 'No effect here: whoever plays the score does no better than you would.',
  'Unusual Composition': 'No effect here: everyone can see and hear you already.',

  // Animist
  'Apparition Sense': 'No effect here: there are no spirits, haunts or undead to sense.',
  'Spirit Walk': 'No effect here: it helps while exploring.',
  'Incredible Familiar (Animist)': 'No effect here: the familiar’s other abilities have no use in a fight.',
  'Apparition Stabilization': 'Only matters against foes that can disrupt spells.',
};

const COSTS: Record<FeatActionCost, string | number> = { Passive: 'Passive', Free: 0, Reaction: 'Reaction', OneAction: 1, TwoActions: 2, ThreeActions: 3 };
const costMark = (cost: FeatActionCost) => (typeof COSTS[cost] === 'number' ? pips(COSTS[cost] as number) : h('span', { className: 'cost' }, COSTS[cost]));

type Content = (Node | false)[];
const title = (feat: Feat) => h('span', { className: 'feat-name' }, feat.name, costMark(feat.actionCost));
const note = (feat: Feat) => NO_EFFECT[feat.name] && h('span', { className: 'feat-why' }, NO_EFFECT[feat.name]);
/** What a Kineticist's impulse is made of. */
const kindOf = (feat: Feat): string => (feat.className === 'Kineticist' && feat.traits.includes('Impulse') ? `${feat.traits.filter(t => (ELEMENTS as readonly string[]).includes(t)).join(' and ')} impulse` : '');

/** A row for each class feat slot, showing what fills it. */
export function featSlotList(hero: Learner, now: Seating, onOpen: (key: string) => void): Content {
  const { slots, placed } = seated(hero, now.feats, now.seats), granted = grantedFeats(hero.className, hero.choices, hero.subclass, hero.level, now.feats);
  return [
    h('p', { className: 'note' }, slots.length === 0 ? 'The first class feat comes at level 2.' : `${now.feats.length} of ${slots.length} chosen for level ${hero.level}. Press a slot to choose its feat.`),
    ...slots.map(({ key, level, label }, i) => {
      const feat = findFeat(hero.className, placed[i]), early = /^threshold/.test(key) && !feat && slots.some((s, j) => j < i && /^threshold/.test(s.key) && !placed[j]);
      return h('button', { className: `feat-slot${feat ? '' : ' open'}`, 'data-slot': key, disabled: early, ariaLabel: `Level ${level}, ${label}: ${feat?.name ?? 'choose a feat'}`, onClick: () => onOpen(key) },
        h('span', { className: 'slot-at' }, h('b', {}, `Level ${level}`), h('small', {}, label)),
        h('span', { className: 'slot-feat' }, feat ? [title(feat), h('span', { className: 'feat-text' }, feat.description), note(feat)] : h('span', { className: 'feat-name' }, early ? 'Make the earlier threshold’s choice first' : 'Choose a feat')));
    }),
    ...granted.map(name => findFeat(hero.className, name)!).map(feat => h('div', { className: 'feat-slot granted' },
      h('span', { className: 'slot-at' }, h('b', {}, 'Granted'), h('small', {}, 'Takes no slot')), h('span', { className: 'slot-feat' }, title(feat), h('span', { className: 'feat-text' }, feat.description), note(feat)))),
  ];
}

/** The feats that can go in one slot. `onPick` gets an empty string to leave it open. */
export function featMenu(hero: Learner, now: Seating, key: string, onBack: () => void, onPick: (name: string) => void): Content {
  const { slots, placed } = seated(hero, now.feats, now.seats), i = slots.findIndex(s => s.key === key), { level, label } = slots[i], current = placed[i];
  const offers = offersFor(hero, now, key), chosen = offers.find(o => o.feat.name === current), open = offers.filter(o => !o.why && o !== chosen), shut = offers.filter(o => o.why);
  const row = ({ feat, loses, why }: Offer) => {
    const on = feat.name === current, content = [title(feat), h('span', { className: 'feat-level' }, kindOf(feat)), h('span', { className: 'feat-text' }, feat.description), note(feat),
      why && h('span', { className: 'feat-why' }, why), loses.length > 0 && h('span', { className: 'feat-why' }, `Takes out ${loses.join(' and ')}.`)];
    const props = { className: `feat${on ? ' picked' : why ? ' locked' : ''}`, 'data-words': `${feat.name} ${feat.traits.join(' ')} ${feat.description}`.toLowerCase() };
    return why ? h('div', props, content) : h('button', { ...props, ariaPressed: String(on), onClick: () => onPick(feat.name) }, content);
  };
  /** Highest level first, because those are usually what a new slot is for. */
  const byLevel = (list: Offer[]) => [...new Set(list.map(o => o.feat.level))].sort((a, b) => b - a).map(at => h('section', {}, h('h4', {}, `Level ${at} feats`), list.filter(o => o.feat.level === at).map(row)));
  const menu = h('div', { className: 'feat-menu', onKeydown: (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onBack(); } } },
    h('header', {}, h('button', { className: 'back', onClick: onBack }, 'All slots'), h('h4', {}, `Level ${level}, ${label.toLowerCase()}`),
      current && h('button', { onClick: () => onPick('') }, 'Empty this slot')),
    offers.length > 8 && h('input', { type: 'search', placeholder: 'Search by name, trait or effect', ariaLabel: 'Search feats', onInput: (event: Event) => search((event.target as HTMLInputElement).value) }),
    chosen && h('section', {}, h('h4', {}, 'In this slot'), row(chosen)),
    open.length === 0 && h('p', { className: 'note' }, chosen ? 'Nothing else fits this slot now.' : 'Nothing fits this slot now.'), byLevel(open),
    shut.length > 0 && h('details', {}, h('summary', {}, `Not available now (${shut.length})`), byLevel(shut)),
    h('p', { className: 'note none', hidden: true }, 'No feat matches.'));
  const search = (text: string) => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    for (const feat of menu.querySelectorAll<HTMLElement>('.feat')) feat.hidden = !words.every(word => feat.dataset.words!.includes(word));
    for (const section of menu.querySelectorAll('section')) section.hidden = !section.querySelector('.feat:not([hidden])');
    const more = menu.querySelector('details');
    if (more) { more.hidden = !more.querySelector('.feat:not([hidden])'); more.open = words.length > 0 && !menu.querySelector(':scope > section:not([hidden])'); }
    menu.querySelector<HTMLElement>('.none')!.hidden = !!menu.querySelector('.feat:not([hidden])');
  };
  return [menu];
}
