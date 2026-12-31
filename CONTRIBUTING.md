# Contributing

Bug reports, rules corrections and pull requests are all welcome. By taking part you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Report something

[Open an issue](https://github.com/jralha/pf2-tactics/issues/new/choose). For a rule that works differently from the book, link its page on [Archives of Nethys](https://2e.aonprd.com/). For a bug, say who was fighting and at what level; **Log** in the game exports a replay that helps a lot.

## Change something

1. For anything large, open an issue first so we can agree on it.
2. Fork the repository and make a branch.
3. Run `npm install`, then `npm run dev` to play with live reload.
4. Read [AGENTS.md](AGENTS.md). It lists the conventions the code relies on, for people and coding agents alike.
5. Run `npm run typecheck` and `npm test`, and look at the game if the change is visible.
6. Open a pull request against `master`. The same checks run there.

## Rules content

- Check every rule against Archives of Nethys, in its newest printing. Don't invent mechanics.
- Write the text in your own words where you can, and say in it when a rule is simplified.
- If it comes from a book the game doesn't use yet, credit the book in `src/data/legal.json`. A test fails if a feat's book is missing.
- Use only rules published under the ORC License or the Open Game License. Leave out Paizo's art, logos and story text.

## Art and sound

- It must be free to share. CC0 and CC-BY are best.
- Nothing made with a generative model.
- Record the source, author, licence and changes in [CREDITS.md](CREDITS.md). If the licence asks for credit, add it to `src/data/legal.json` too, which the game shows.

## Licence of what you send

Code you contribute is under the [PolyForm Noncommercial License](LICENSE), like the rest of the project. Rules and assets keep the licences they came with.
