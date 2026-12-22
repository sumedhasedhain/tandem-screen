# tandem-screen

Two-reviewer title and abstract screening for systematic reviews, with no account and no server.

![The screening page: an abstract with marked keywords, decision keys, and the strip of decisions so far](docs/screenshots/screening.png)

A systematic review asks two people to judge every search result on their own, and to compare
afterwards. The usual tools for that are hosted: they cost money, or they need the records to be
uploaded to somebody else. tandem-screen is a static web page. Records and decisions stay in each
reviewer's browser, and the two reviewers exchange files.

It is for students and small teams who cannot pay for a hosted tool or may not upload their records.

## What it does

- **Import** RIS, PubMed (`.nbib`, `.txt`) and BibTeX. It detects the text encoding, shows what it
  read before adding anything, lists everything it could not read cleanly,
  and names the fields it does not keep.
- **Duplicates** by DOI, PubMed ID, or similar title with a year at most one apart. You confirm every
  removal, and records that look doubtful (other identifiers, "part 1" and "part 2") are shown but not
  ticked. Removed records stay stored and can come back until the record list is shared.
- **Screening from the keyboard**: include, maybe, exclude with a reason, notes, undo, keyword marking,
  search. The next record appears when the decision has been written to disk, not before.
- **A blind second reviewer.** The package for them holds the records, reasons and keywords, and
  nothing about your screening. Your copy will not open their decisions until you have finished yours.
- **Compare**: percent agreement and Cohen's kappa with a 95% confidence interval, then the conflicts
  one at a time, with both decisions and notes next to the record. The figures are fixed when the first
  conflict is settled, and later changes to a decision file are marked next to them.
- **PRISMA 2020 flow** numbers up to "reports sought for retrieval", as SVG, counted from the
  decisions themselves and marked as a draft while anything is open.
- **Export** the included records as RIS or CSV, and all records with both decisions as CSV.
- **Backup** of the whole review as one file, read back as a check before it is saved, and restored next
  to what is already there.
- Works offline after the first visit, and says when a newer version is ready.

| Duplicates                                     | Compare                                                       |
| ---------------------------------------------- | ------------------------------------------------------------- |
| ![Duplicates](docs/screenshots/duplicates.png) | ![A conflict between reviewers](docs/screenshots/compare.png) |

![Agreement: 88.5% and kappa 0.77 with its interval, and the table behind it](docs/screenshots/agreement.png)

| Report                                              | Phone                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![PRISMA flow diagram](docs/screenshots/report.png) | <img src="docs/screenshots/mobile.png" width="260" alt="Screening on a phone"> |

All records in the pictures and in `samples/` are synthetic.

## Quick start

You need Node 22 or newer.

```sh
git clone https://github.com/sumedhasedhain/tandem-screen.git
cd tandem-screen
npm ci
npm run build
npm run preview
```

Open <http://localhost:4111> and choose **Open sample review**.

To share it with your team, put the `dist` folder on any static web host (HTTPS, any path). Nothing
runs on the host. Opening `dist/index.html` directly from disk does not work, because browsers do not
load script modules from `file://`.

## How two people use it

1. The **lead reviewer** starts a review, adds the search results, and checks the duplicates.
2. Under **Compare**, the lead saves the reviewer package and sends that file to the second reviewer.
   From now on the record list is fixed.
3. Both screen. The **second reviewer** opens the page in their own browser, chooses **Open a file**,
   and later saves a decision file under **Hand over**.
4. When the lead has decided every record, they open that file under **Compare**. Agreement is
   calculated, and the conflicts are settled together.
5. **Report** has the flow diagram and the exports.

| Key             | Action                                                 |
| --------------- | ------------------------------------------------------ |
| `I` `M`         | Include, maybe                                         |
| `1` to `9`      | Exclude with that reason                               |
| `E`             | Exclude, then a number, or `E` again for no reason     |
| `U`             | Undo                                                   |
| `N`             | Note; `Esc` returns to the record                      |
| `J` `K` `→` `←` | Next and previous record                               |
| `?`             | Shows the list, and a switch to turn the shortcuts off |

"Maybe" counts as going on to full text, as in
[Covidence](https://support.covidence.org/help/voting-maybe). Include against maybe is therefore not a
conflict; include or maybe against exclude is.

## Where your data is

In this browser's IndexedDB storage, on this computer, and in the files you save. The built page
carries a content security policy with `connect-src 'none'`, so its scripts cannot open connections.

A browser can delete site data: when you clear it, when the disk is full, or after a long time without
a visit. **Save a backup after every session.** Private windows forget everything when they close.

## Limits

- Title and abstract screening only. There is no full-text stage, so the flow diagram stops there.
- Two reviewers. A third is refused rather than half supported.
- Blinding is enforced by the app, not by encryption. Decision files and backups are readable JSON, so
  a reviewer who opens one in a text editor will see what is in it.
- The title similarity threshold is a heuristic. Without a shared DOI or PubMed ID, these duplicates are
  not found: a shortened title (for example without its subtitle), the same title two or more years
  apart, and a short title with two or more spelling differences.
- A title that more than 20 other records share, such as "Editorial", is not used to find duplicates. When
  more than 20 only resemble it, just exact copies are offered. The page says how many records that
  concerns.
- LaTeX in BibTeX is decoded for common accents and symbols only.
- 20,000 records for each review; tested with 5,000.
- The confidence interval is a large-sample approximation. See [docs/methods.md](docs/methods.md).
- Automated tests run in Chrome or Chromium only. Firefox and Safari have not been tested.

## Alternatives

Read in December 2026; check their pages for the current state.

| Tool                                                                                               | What its page says                                                                                                                                  | Choose it when                                                             |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [Covidence](https://www.covidence.org/pricing/)                                                    | Hosted. 339 USD a year for one review, trial with 500 records.                                                                                      | You want full text, extraction and support, and can pay or have a licence. |
| [Rayyan](https://www.rayyan.ai/pricing/)                                                           | Free plan with 3 active reviews and 2 free reviewers; PRISMA diagrams are in paid plans.                                                            | You want live collaboration and may upload records.                        |
| [ASReview LAB](https://github.com/asreview/asreview)                                               | Python program that orders records by active learning.                                                                                              | You have thousands of records and want to stop early.                      |
| [TiAb Review Plugin](https://arxiv.org/html/2604.08602)                                            | Chrome extension, MIT licence, no server of its own. A Google Sheet is the shared database, with a blind mode, machine learning, and PRISMA counts. | Your team already works in Google Drive.                                   |
| [NanoScreen](https://chromewebstore.google.com/detail/nanoscreen/pdeloibbabdojbfinohcocnjgfmplanf) | Browser extension with local processing, for Excel and CSV files. Its listing does not mention a second reviewer.                                   | You screen alone, from a spreadsheet.                                      |

TiAb Review Plugin is the closest one. The difference is the exchange: tandem-screen needs no Google
account and no shared sheet, because the reviewers pass files, and the second reviewer's copy never
contains the first reviewer's decisions. It has no machine learning and no full-text stage.

## Development

```sh
npm run dev          # http://localhost:4111
npm test             # unit and storage tests
npm run test:e2e     # builds, then runs Playwright with the installed Chrome
npm run check        # format, lint, unit and browser tests
npm run screenshots  # regenerates docs/screenshots
```

See [architecture](docs/architecture.md), [methods and sources](docs/methods.md),
[production readiness](docs/production-readiness.md), [roadmap](ROADMAP.md) and
[contributing](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). The wording of the flow diagram is adapted from the
[PRISMA 2020 flow diagram](https://www.prisma-statement.org/prisma-2020-flow-diagram), CC BY 4.0.
