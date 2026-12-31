# PF2 Tactics

A turn-based tactics game with Pathfinder Second Edition rules, drawn in Three.js as a small pixel-art diorama. For personal use.

Pick five heroes from eight classes (Guardian, Investigator, Cleric, Magus, Wizard, Fighter, Rogue, Druid) and fight at any level from 1 to 10. Each level has three difficulties (Moderate, Severe and Extreme) with three battles each, picked at random.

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

The game starts by asking who fights, then for the level, difficulty and battlefield. **Battles** and **Party** open those windows again. The party's feats window sets subclasses, class feats, prepared spells and cantrips, and shows each class up to level 20. **Reactions** says what each hero does when a reaction comes up, and can be set for each reaction:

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

Rules follow Archives of Nethys: three actions, multiple attack penalty, degrees of success, cover, flanking, reactions, conditions, afflictions, focus spells, battle forms and spell slots. Every class feat from level 1 to 10 in `src/data/feats.json` can be chosen, and any spell in `src/rules/grimoire.ts` that is on the class's list can be prepared. Some feats and spells are left out or simplified; the ones that are simplified say what they do here. A few do nothing in these battles, because they cover things that never come up here, such as disguising a spell. The Party window says so beside each one.

## Legal

A free, unofficial fan game. PF2 Tactics uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse). It is not published, endorsed, or specifically approved by Paizo. It must stay free to play.

Most rules are used under the ORC License. Three monsters (Owlbear, Hill Giant and Salamander) and a few feats, spells and druid orders have no newer version, so they come from older books under the Open Game License. **Legal and credits**, on the title screen and in Options, has both notices in full. Its text is in `src/view/legal.ts` and `src/data/legal.json`. When adding rules from a new book, add that book there; `tests/legal.test.ts` fails if a feat's book is missing.

## Develop

```
npm install
npm run dev        # live reload
npm test           # rules, class numbers, random battles, replays
npm run build
```

- `src/rules/`: the rules, with no drawing code. The same seed and choices always give the same battle. `grimoire.ts` lists the spells, and each class has its own file. `reactions.ts` decides or asks about reactions, and `knowledge.ts` handles what the party knows about a foe.
- `src/view/`: the board, units, effects, sound and windows.
- `src/data/`: feats, monsters (`bestiary.json`), encounters (`encounters.json`), maps, and lists of models and sounds.
- `public/assets/`: art and sound, all CC0. Sources are in [CREDITS.md](CREDITS.md).

`?seed=5` fixes the dice and `?skip` skips the title screen.

Each push to `master` runs the tests and publishes the game with GitHub Pages (`.github/workflows/pages.yml`). The site is open to anyone with the link, even though the repository is private; search engines are asked not to list it.
