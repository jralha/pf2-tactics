# PF2 Tactics

A turn-based tactics game with Pathfinder Second Edition rules, drawn in Three.js as a small pixel-art diorama. For personal use.

Pick five heroes from nine classes (Guardian, Investigator, Cleric, Magus, Wizard, Fighter, Rogue, Druid, Kineticist) and fight at any level from 1 to 10. Each level has three difficulties (Moderate, Severe and Extreme) with three battles each, picked at random.

## Play

Double-click `Play PF2.cmd`. It needs [Node.js](https://nodejs.org) 22 or newer. The first start downloads the build tools; after that it works offline.

| Input | Does |
| --- | --- |
| Left click | Pick a target or tile. With no action chosen, click a foe in reach to Strike or open ground to Stride |
| 1 to 5 | Open a menu in the action bar; then 1 to 9 choose from it |
| Space | End the turn |
| Esc | Close a menu, cancel aiming or close a window |
| Right drag, wheel | Move and zoom the camera |
| Q and E | Turn the camera |
| R | Switch between the low and high view |
| G | Show or hide the grid |
| Home | Reset the camera |
| F, O | Full screen, options |
| Shift + click | Split Force Barrage shards, or stop at one target for two-target spells |

The game starts by asking who fights, then for the level, difficulty and battlefield. **Battles** and **Party** open those windows again. The Party window sets everything about a hero, starting from a suggested build:

- **Attributes:** the starting ones, and the boosts at levels 5 and 10.
- **Gear:** weapons, a shield or shield boss, armor, and property runes.
- **Skills:** trained skills, skill increases, and which skills get a potency bonus.
- **Other feats:** heritage, ancestry and general feats. Skill feats that matter in a fight come by themselves once a hero qualifies.
- **Class feats, spells and cantrips.**
- **Features:** what each class gains up to level 20.

Every hero is human. **Reactions** says what each hero does when a reaction comes up, and can be set for each reaction:

| Mode | Does |
| --- | --- |
| Always React | Uses it every time |
| Smart React | Uses it when it would change something |
| Smart Ask | Asks when it would change something (the default) |
| Manual | Asks every time |
| Don't React | Never uses it |

A foe's AC and saves are hidden until a hero succeeds at Recall Knowledge about its kind. Until then the game narrows them down from the rolls you see: a miss that totals 24 shows the AC as over 24. Bonuses and penalties that applied to that roll are taken off first, so the range is about the foe's normal AC.

**Log** lists every roll and exports a replay. **Options** has graphics presets and settings, menu size, sound and the controls; changes show on the board at once.

## Rules

Rules follow Archives of Nethys: three actions, multiple attack penalty, degrees of success, cover, flanking, reactions, conditions, afflictions, focus spells, battle forms and spell slots. Every class feat from level 1 to 10 in `src/data/feats.json` can be chosen, and any spell in `src/rules/grimoire.ts` and `src/rules/grimoire2.ts` that is on the class's list can be prepared. Some feats and spells are left out or simplified; the ones that are simplified say what they do here. A few do nothing in these battles, because they cover things that never come up here, such as disguising a spell. The Party window says so beside each one.

Magic items follow Automatic Bonus Progression (GM Core pg. 83): attack, damage dice, AC, saves, Perception and skill bonuses come with levels. Property runes are chosen on top, with weapon slots at levels 2 and 10 and an armor slot at level 5. Only common gear, runes and feats are included, and crossbows are left out.

## Legal

A free, unofficial fan game. PF2 Tactics uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse). It is not published, endorsed, or specifically approved by Paizo. It must stay free to play.

Most rules are used under the ORC License. Three monsters (Owlbear, Hill Giant and Salamander), the Kineticist class and a few feats, spells and druid orders have no newer version, so they come from older books under the Open Game License. **Legal and credits**, on the title screen and in Options, has both notices in full. Its text is in `src/view/legal.ts` and `src/data/legal.json`. When adding rules from a new book, add that book there; `tests/legal.test.ts` fails if a feat's book is missing.

## Develop

```
npm install
npm run dev        # live reload
npm test           # rules, class numbers, random battles, replays
npm run build
```

- `src/rules/`: the rules, with no drawing code. The same seed and choices always give the same battle. `grimoire.ts` and `grimoire2.ts` list the spells, with shared parts in `riders.ts`, and each class has its own file. `character.ts` turns the player's choices into a legal hero, using `gear.ts`, `skills.ts` and `origins.ts` (heritages, ancestry, general and skill feats). `arms.ts` has weapon traits and runes in play, `maneuvers.ts` the skill actions, `stealth.ts` Hide and Sneak, and `aid.ts` the Aid reaction. The Kineticist is split into `gates.ts`, `impulses.ts` and `kineticist.ts`. `reactions.ts` decides or asks about reactions, and `knowledge.ts` handles what the party knows about a foe.
- `src/view/`: the board, units, effects, sound and windows. `party.ts` is the Party window, and `weapons.ts` builds the weapons heroes hold.
- `src/data/`: feats, monsters (`bestiary.json`), encounters (`encounters.json`), maps, and lists of models and sounds.
- `public/assets/`: art and sound, all CC0. Sources are in [CREDITS.md](CREDITS.md).

`?seed=5` fixes the dice and `?skip` skips the title screen.

Each push to `master` runs the tests and publishes the game with GitHub Pages (`.github/workflows/pages.yml`). The site is open to anyone with the link, even though the repository is private; search engines are asked not to list it.
