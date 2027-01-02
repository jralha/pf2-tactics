# Working on PF2 Tactics

A Pathfinder 2e tactics game in TypeScript and Three.js. See README.md for the layout and commands, and CONTRIBUTING.md for how to send changes.

- **Rules come from Archives of Nethys.** Check the page before changing a rule, and don't invent mechanics. Always use the newest printing of a monster, spell, feat or rule.
- **`src/rules/` never imports from `src/view/`** and never uses `Math.random`. All dice go through `Encounter.roll`, so a battle replays from its seed and choices.
- **Every offered target must be accepted.** If `options()` lists a target, `act()` must take it; the random battles in `tests/battles.test.ts` check this.
- **Hero reactions go through `reacts`** in `src/rules/reactions.ts`, and are listed in `reactionsOf`, so the player's reaction modes apply. Decide before rolling or changing anything.
- **Rolls against a creature pass it to `Encounter.check`**, with the save if it isn't AC. That keeps unknown numbers out of the log and narrows down what the party knows.
- **Stored callbacks never hold on to the battle.** Reaction prompts and forecasts copy it, so an effect's `pulse` or a zone's `hazard` uses the battle and unit it is given, finds others by id, and keeps its state in `memo` or the zone.
- **Every hero comes from `resolve`** in `src/rules/character.ts`, which drops choices that are not legal and says why. New choices belong in `Build`, in `resolve` and in the random builds of `tests/support/play.ts`. Class choices beside the subclass go in `CHOICES` in `src/rules/subclasses.ts`. The player's choices are saved per level through `src/rules/plans.ts`. Class feat slots come from `classSlots` in `src/rules/slots.ts`.
- **New class rules plug in through `src/rules/hooks.ts`** as a `ClassRules` object, rather than as more calls in `combat.ts` and `encounter.ts`.
- **Battlefields come from `createBattlefield`** in `src/rules/battlefields.ts`, which gives the same field for the same seed. A new kind goes in `BIOMES`, with a mood in `src/view/stage.ts`. Use `board.isOpen` rather than `walls`, because doors can be shut, and never show an enemy's AC or saves without asking `battle.knows`. Show HP through `battle.hpText`, which gives only a percentage for an unknown enemy.
- **The view reads the battle log** (`Encounter.history`) to animate. A new kind of log line may need a case in `src/view/director.ts`.
- **Assets must be free to use and share in a free game.** CC0 is simplest; CC-BY and non-commercial licences are fine too, because the game is not sold. Record the source and licence in `CREDITS.md`. If the licence asks for credit, also add the model to `src/data/legal.json`, which the game shows. Never use generative models for art or sound. Code-made assets are fine.
- **Heroes are dressed in `src/view/heroes.ts`** from the parts in `heroes.glb`. A new class, armor or weapon needs a look there or in `src/view/weapons.ts`; `tests/looks.test.ts` checks this.
- **Everything must work by touch too.** Fingers can't hover, right-click or press keys, so the first tap looks and the second acts (`tap` in `src/main.ts`, `look` in `src/view/menu.ts`). Check new screens at 390×844 and 844×390.
- **Files in a build are kept for offline play** by `src/offline/worker.js`. Load files by paths that `tools/offline.ts` can list, and never from another website.
- Run `npm run typecheck` and `npm test` before committing. For visible changes, also look at the game, starting from the title screen.
- No AI attribution in commits, pull requests, code or docs.
