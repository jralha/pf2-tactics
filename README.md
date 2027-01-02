# PF2 Tactics

[![Play in your browser](https://img.shields.io/badge/play-in_your_browser-cf9a3c)](https://jralha.github.io/pf2-tactics/)
[![Publish the game](https://github.com/jralha/pf2-tactics/actions/workflows/pages.yml/badge.svg)](https://github.com/jralha/pf2-tactics/actions/workflows/pages.yml)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/code-PolyForm%20Noncommercial-blue)](LICENSE)

A free, open-source tactics game with Pathfinder Second Edition rules, drawn in Three.js as a small painted diorama.

**[Play it in your browser](https://jralha.github.io/pf2-tactics/)**, on a computer, phone or tablet. You can also install it from there and play offline.

![A battle in the halls of Gallowspire Crypt](docs/battle.png)

Pick five heroes from fifteen classes (Guardian, Investigator, Cleric, Magus, Wizard, Fighter, Rogue, Druid, Kineticist, Champion, Monk, Ranger, Animist, Commander, Bard) and fight at any level from 1 to 10. Each level has three difficulties (Moderate, Severe and Extreme) with three battles each, picked at random.

| Build every hero | See what you equip |
| --- | --- |
| ![The title screen, where you choose five heroes](docs/heroes.png) | ![The Party window, with a Fighter holding a halberd](docs/party.png) |

## Play

Open **<https://jralha.github.io/pf2-tactics/>**. Parties and options are saved in your browser.

To install the game, press **Install** on the title screen, or use your browser's menu. On an iPhone or iPad, open it in Safari, tap Share, then Add to Home Screen. An installed game keeps all its files (about 23 MB), so it also works without the internet. In a browser, **Options**, **Interface**, **Download everything** does the same.

To run your own copy on Windows, download the repository and double-click `Play PF2.cmd`. It needs [Node.js](https://nodejs.org) 22.12 or newer, and only the first start needs the internet. On other systems, run `npm install` and `npm run build`, then `npm run preview`.

| Input | Does |
| --- | --- |
| Left click | Pick a target or tile. With no action chosen, click a foe in reach to Strike or open ground to Stride. When you hold two weapons, or a weapon and a shield, the game asks which one to use |
| 1 to 5 | Open a menu in the action bar; then 1 to 9 choose from it |
| Space | End the turn. Before a battle, Space or Enter begins it |
| Esc | Close a menu, cancel aiming or close a window |
| Right drag, wheel | Move and zoom the camera |
| Q and E | Turn the camera |
| R | Switch between the low and high view |
| Home | Reset the camera |
| F, O | Full screen, options |
| Shift + click | Split Force Barrage shards, or stop at one target for two-target spells |

On a touch screen, the first tap looks and the second one acts:

| Touch | Does |
| --- | --- |
| Tap a tile, or an action in a menu | Show what would happen there, or what the action does |
| Tap it again, or press the button that appears | Go ahead |
| Hold a creature | Show everything about it |
| Drag | Move the camera, or a hero before the battle |
| Pinch, twist | Zoom and turn the camera. The buttons on the right turn it too |

The game starts by asking who fights, then for the level, difficulty and battlefield. Every battle gets a new field of 10 to 16 tiles a side, where archers and fast foes start far away and brawlers close. Place your heroes on the marked tiles, then begin. Tall grass, water and thorns are difficult terrain for anyone who can't fly or otherwise ignore them, tall grass lets you Take Cover, and dungeons have walls, corridors and doors that take an action to open. **Battles** and **Party** open those windows again. The Party window sets everything about a hero, starting from a suggested build. Each hero can have its own build at every level from 1 to 10. A level without one follows the nearest level below that has one, or else the nearest above:

- **Subclass and other class choices,** such as a Wizard's school and thesis, a Champion's cause, a Cleric's domain or a Bard's muse.
- **Attributes:** the starting ones, and the boosts at levels 5 and 10.
- **Gear:** weapons, a shield or shield boss, armor, and property runes. It also says which of a Kineticist's impulses are up when a battle starts.
- **Skills:** trained skills, skill increases, and which skills get a potency bonus.
- **Other feats:** heritage, ancestry and general feats. Skill feats that matter in a fight come by themselves once a hero qualifies.
- **Class feats, spells and cantrips.** A Wizard also fills the school's extra slots and decides what the thesis does with the others, a Bard picks a repertoire with its signature spells, and a Commander picks the tactics to prepare.
- **Features:** what each class gains up to level 20.

Every hero is human. **Reactions** says what each hero does when a reaction comes up, and can be set for each reaction:

| Mode | Does |
| --- | --- |
| Always React | Uses it every time |
| Smart React | Uses it when it would change something |
| Smart Ask | Asks when it would change something (the default) |
| Manual | Asks every time |
| Don't React | Never uses it |

A foe's exact HP, AC and saves are hidden until a hero succeeds at Recall Knowledge about its kind. Until then the game shows its HP as a percentage, and narrows down the AC and saves from the rolls you see: a miss that totals 24 shows the AC as over 24. Bonuses and penalties that applied to that roll are taken off first, so the range is about the foe's normal AC.

**Log** lists every roll and exports a replay. **Options** has three looks (Smooth, Painterly with large pixels, and Fast for slow computers), finer graphics settings under Advanced, menu size, sound and the controls. Changes show on the board at once.

## Rules

Rules follow Archives of Nethys: three actions, multiple attack penalty, degrees of success, cover, flanking, reactions, conditions, afflictions, focus spells, battle forms and spell slots. Every class feat from level 1 to 10 in `src/data/feats.json` can be chosen, and any spell in `src/rules/grimoire.ts` and `src/rules/grimoire2.ts` that is on the class's list can be prepared. Some feats and spells are left out or simplified; the ones that are simplified say what they do here. A few do nothing in these battles, because they cover things that never come up here, such as disguising a spell. The Party window says so beside each one.

Magic items follow Automatic Bonus Progression (GM Core pg. 83): attack, damage dice, AC, saves, Perception and skill bonuses come with levels. Property runes are chosen on top, with weapon slots at levels 2 and 10 and an armor slot at level 5. Only common gear, runes and feats are included, and crossbows are left out.

## Develop

```
npm install
npm run dev        # live reload
npm test           # rules, class numbers, random battles, replays
npm run build
```

- `src/rules/`: the rules, with no drawing code. The same seed and choices always give the same battle. `grimoire.ts` and `grimoire2.ts` list the spells, with shared parts in `riders.ts`, and each class has its own file. `character.ts` turns the player's choices into a legal hero, using `gear.ts`, `skills.ts` and `origins.ts` (heritages, ancestry, general and skill feats). `arms.ts` has weapon traits and runes in play, `maneuvers.ts` the skill actions, `stealth.ts` Hide and Sneak, and `aid.ts` the Aid reaction. The Kineticist is split into `gates.ts`, `impulses.ts` and `kineticist.ts`. The Champion, Monk, Ranger, the Wizard's schools (`schools.ts`) and the Investigator's methodologies (`methodologies.ts`) plug into a battle through the hooks in `hooks.ts`. So does the Animist (`animist.ts`), whose apparitions are in `apparitions.ts` and their spells in `apparitionSpells.ts`, the Commander (`commander.ts`) with the tactics in `tactics.ts`, and the Bard (`bard.ts`), whose known spells are worked out in `repertoire.ts` and occult spells are in `occult.ts`. The domains Clerics and Champions share are in `domains.ts` and their spells in `domainSpells.ts`. `theses.ts` works out a Wizard's slots, `subclasses.ts` lists the choices each class makes, `slots.ts` works out which class feat sits in which slot and what each slot can hold, and `plans.ts` keeps a build for each level. `reactions.ts` decides or asks about reactions, and `knowledge.ts` handles what the party knows about a foe. `battlefields.ts` lays out each battlefield from the seed.
- `src/view/`: the board, units, effects, sound and windows. `party.ts` is the Party window. `heroes.ts` dresses each hero for their class, subclass, armor, weapons and runes from one file of parts, `heroes.glb`, which `tools/make-heroes.py` packs. `weapons.ts` says which model each weapon uses and builds the rest in code. `touch.ts` reads taps, drags, pinches and twists, and `install.ts` handles installing and new versions.
- `src/offline/worker.js`: the service worker, which keeps the game's files for playing offline. `tools/offline.ts` lists every file in it when the game is built, so it only runs in a build (`npm run preview`), not in `npm run dev`.
- `src/data/`: feats, monsters (`bestiary.json`), encounters (`encounters.json`), and lists of models and sounds.
- `public/assets/`: art and sound, all free to use. Most of it is CC0, and some models are CC-BY and need credit. Sources and licences are in [CREDITS.md](CREDITS.md).

`?seed=5` fixes the dice and `?skip` skips the title screen.

Each push to `master` runs the tests and publishes the game with GitHub Pages (`.github/workflows/pages.yml`). Pull requests and other branches get the same checks (`.github/workflows/check.yml`).

## Contribute

Bug reports, rules corrections and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); [AGENTS.md](AGENTS.md) has the conventions the code relies on. What changed is in [CHANGELOG.md](CHANGELOG.md), and security problems go [here](SECURITY.md).

## Licences

| What | Licence |
| --- | --- |
| Program code | [PolyForm Noncommercial 1.0.0](LICENSE) |
| Most rules, including their text and numbers in `src/` | [ORC License](https://paizo.com/orclicense) |
| Rules from older books: Owlbear, Hill Giant, Salamander, the Kineticist and a few feats, spells and druid orders | Open Game License 1.0a |
| Art, sound and fonts | Mostly CC0, some CC-BY 3.0; see [CREDITS.md](CREDITS.md) |
| Paizo's trademarks and place names | Paizo's; not licensed by this project |

A free, unofficial fan game. PF2 Tactics uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy ([paizo.com/licenses/communityuse](https://paizo.com/licenses/communityuse)). We are expressly prohibited from charging you to use or access this content. PF2 Tactics is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit [paizo.com](https://paizo.com).

The code's licence lets you use, change and share it for any noncommercial purpose, but not sell it. Versions 0.1.0 and 0.2.0 were released under the MIT License and stay under it. A copy that keeps Paizo's names must also follow Paizo's policy and stay free. **Legal and credits**, on the title screen and in Options, has the full notices. Its text is in `src/view/legal.ts` and `src/data/legal.json`.
