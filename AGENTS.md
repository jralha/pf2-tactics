# Working on PF2 Tactics

A Pathfinder 2e tactics game in TypeScript and Three.js. See README.md for the layout and commands.

- **Rules come from Archives of Nethys.** Check the page before changing a rule, and don't invent mechanics.
- **`src/rules/` never imports from `src/view/`** and never uses `Math.random`. All dice go through `Encounter.roll`, so a battle replays from its seed and choices.
- **Every offered target must be accepted.** If `options()` lists a target, `act()` must take it; the random battles in `tests/battles.test.ts` check this.
- **The view reads the battle log** (`Encounter.history`) to animate. A new kind of log line may need a case in `src/view/director.ts`.
- **Assets must be CC0**, with the source and licence recorded in `CREDITS.md`. Never use generative models for art or sound. Code-made assets are fine.
- Run `npm run typecheck` and `npm test` before committing. For visible changes, also look at the game.
- No AI attribution in commits, pull requests, code or docs.
