# Contributing

Bug reports are most useful with a small invented file that shows the problem. Please do not attach
real exports: abstracts are often under copyright.

1. `npm ci`
2. Make the change, with a test that fails without it.
3. `npm run check` must pass. The browser tests use your installed Chrome.

Some rules the code relies on:

- Only `src/db.ts` writes to storage. A decision moves the page on only after its transaction completes.
- Nothing about the lead's screening may enter the reviewer package.
- Record text becomes text nodes, never markup.
- Formulas and format rules need a source in `docs/methods.md`. Guesses are called heuristics.
- New dependencies need a good reason. There are none at run time.
