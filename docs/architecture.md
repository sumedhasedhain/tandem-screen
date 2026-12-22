# Architecture

A static page in TypeScript, built with Vite. There are no runtime dependencies.

```
src/core   pure functions: parsers, duplicate search, kappa, outcomes, PRISMA, exports, file formats
src/db.ts  IndexedDB; the only module that writes
src/ui     one module for each step, plus the shell (app.ts) and the strip
src/sw.js  service worker for offline use
```

## Storage

Rows are keyed by `[project, record]`, in separate stores for records, own decisions, the partner's
decisions and resolutions. `history` is a log of every decision, only ever added to, and part of each
backup. `loadReview` reads one review into memory; nothing derived (progress, outcomes, PRISMA totals)
is stored, so totals cannot drift from the decisions.

### How decisions are kept

1. **A decision is one transaction.** It reads the stored row, compares it with what the tab was
   showing, and writes the row and the log entry together, with `durability: 'strict'`.
2. **The page moves on only after `complete`.** If the write fails, the record and the choice stay on
   screen, with "Try again" and "Save a backup file with it", which is built from memory. A failed decision and a failed note are
   tracked separately, so saving one cannot hide the other.
3. **Another tab cannot be overwritten.** Tabs tell each other about changes through a
   BroadcastChannel. If a message is missed, the comparison in step 1 refuses the write and the page
   shows the other tab's decision. Notes from two tabs are joined.
4. **Undo changes only its own decision.** If the stored decision is no longer the one being undone,
   nothing is written and the page says what is stored now.
5. **Notes are written at every keystroke** and before leaving a record.
6. **Key repeat is ignored**, so holding a key cannot decide a row of unseen records.
7. **Files never replace anything.** Packages and backups open as new reviews.
8. **A backup is read back before it is offered**, with the same code that restores it. If that fails,
   nothing is saved and the page says so. A property test restores backups after random sequences of
   imports, decisions, undo, notes, removals and duplicates.

Each has a test in `tests/db.test.ts` or `e2e/app.spec.ts`.

## Files between reviewers

All files are JSON with `format` and `version`. Reading rebuilds every object field by field and
refuses unknown values, wrong types and oversized lists.

| File      | Holds                                                              |
| --------- | ------------------------------------------------------------------ |
| package   | records, reasons, keywords, review id, record list id              |
| decisions | one reviewer's decisions, reasons and notes, with the same two ids |
| backup    | everything, including the log                                      |

### Blinding

- `packageFile` lists its fields one by one. A test checks that the package is byte for byte the same
  whether the lead has screened nothing or everything.
- The second reviewer's copy has no function that loads another person's decisions.
- `checkMerge` refuses the second reviewer's file while the lead has undecided records. It runs again
  inside the transaction that stores the decisions.
- A backup does show its owner's decisions. Its file name says private, and opening one asks first,
  with a warning for the other reviewer.
- After the merge the lead's own decisions are read-only. When the first conflict is settled, the other
  reviewer's decisions of that moment are stored with the review, and agreement is counted from them
  from then on. A newer decision file changes outcomes, not these figures, and the page and the report
  say how many decisions it changed. Resolutions are stored separately.

Saving the first package fixes the record list and gives it an id, worked out from the content of the
records. Only decision files with that id can be merged, so both reviewers always judged the same
records. The same list restored from an older backup gets the same id again.

## Duplicate search

Identifiers use a lookup table. Titles use prefix filtering: two word sets that overlap by 0.7 must
share a word among the rarest few of each, so only those words are indexed, and no qualifying pair is
missed. A property test compares it with checking every pair. A title, DOI or PubMed ID that more than 20
other records share is set aside; of a title that more than 20 resemble, only exact copies count. This also keeps the number of pairs in proportion to the records.

A removed copy still counts for the record that was kept, so nothing that matched it is forgotten.
Linked records form a group, but similar titles cannot chain one across more than two neighbouring
years. `looksSame` decides which records start ticked, always compared with the one that is kept.

## Offline copy

`sw.js` is written after everything else in the build. Its cache version is a hash of the name and
content of every shipped file, including the final `index.html` with the page policy. A new version waits
until all tabs are closed or the person chooses it in the notice; it never replaces a page in use.

## Security

- A content security policy is added at build time: scripts and styles from the same origin only,
  `connect-src 'none'`. The development server has no policy, because reloading needs a socket.
- Text reaches the page through `h()` as text nodes. ESLint forbids `innerHTML` and its relatives. The
  one parsed fragment is the flow diagram, which the app writes itself with escaped source names.
- A page policy does not cover the service worker. `sw.js` handles only same-origin `GET` requests for
  the app's own files and has no access to review data in its code.
