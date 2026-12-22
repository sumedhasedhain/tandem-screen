# Methods and sources

## File formats

- **RIS**: a two-character tag, two spaces, a hyphen; `TY` starts and `ER` ends a record; `N2` and `AB`
  both hold abstracts ([overview](<https://en.wikipedia.org/wiki/RIS_(file_format)>),
  [community specification](https://gris.readthedocs.io/en/latest/specification.html)). Reading is
  tolerant: wrapped lines, one space before the hyphen for known tags, and missing `ER` are accepted,
  and the last is reported. An accession number (`AN`) is taken for a PubMed ID only when the record
  names PubMed or MEDLINE as its database.
- **PubMed format**: tags as listed in the
  [PubMed help](https://pubmed.ncbi.nlm.nih.gov/help/#pubmed-format). The layout (tag padded to four
  characters, hyphen, continuation lines indented by six) was checked against a record returned by the
  NCBI E-utilities.
- **BibTeX**: entries, `@string`, `@comment`, `#` and the `and` separator as described at
  [bibtex.org](https://www.bibtex.org/Format/). A damaged entry keeps the fields before the damage and
  is reported with its line number.
- **Encoding**: byte order mark, then UTF-16 without a mark (by its zero bytes), then strict UTF-8,
  then Windows-1252. This is a heuristic, so the import preview shows the result and lets you change it.

## Duplicates

DOIs are compared without ASCII letter case, as the
[DOI name rules](https://www.iana.org/assignments/urn-formal/doi) require. Titles are
compared after removing case, accents and punctuation. Two titles are a candidate when their word sets
overlap by at least 0.7 and their character pairs by at least 0.85 (both Sørensen–Dice), with years at
most one apart or unknown. The thresholds are heuristics chosen on synthetic data. They decide what you
are asked about; they never remove a record.

"Confirm at once" is offered only where all members share a DOI or PubMed ID, none of their identifiers
disagree, and their titles are at least 0.9 alike.

## Decisions

Include and maybe send a record on to full text. This follows Covidence's documented convention that a
[maybe counts as a yes](https://support.covidence.org/help/voting-maybe) at this stage. Two exclusions
for different reasons are an agreement; the report shows both reasons.

## Agreement

For a table of proportions _p_, with row totals _p_<sub>i.</sub> and column totals _p_<sub>.i</sub>:

- observed agreement P<sub>o</sub> = Σ p<sub>ii</sub>, chance agreement
  P<sub>e</sub> = Σ p<sub>i.</sub> p<sub>.i</sub>
- κ = (P<sub>o</sub> − P<sub>e</sub>) / (1 − P<sub>e</sub>)
- var(κ) = (A + B − C) / ((1 − P<sub>e</sub>)² n), where
  - A = Σ p<sub>ii</sub> (1 − (p<sub>i.</sub> + p<sub>.i</sub>)(1 − κ))²
  - B = (1 − κ)² Σ<sub>i≠j</sub> p<sub>ij</sub> (p<sub>.i</sub> + p<sub>j.</sub>)²
  - C = (κ − P<sub>e</sub>(1 − κ))²
- 95% interval: κ ± 1.96 √var, cut at −1 and 1

The variance is that of Fleiss, Cohen and Everitt (1969), as given in the
[SAS/STAT documentation of PROC FREQ](https://support.sas.com/documentation/cdl/en/statug/68162/HTML/default/statug_freq_details74.htm).

Known-answer tests:

| Source                                                                                                                     | Table         | Published                                                | Checked                  |
| -------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------- | ------------------------ |
| [SAS/STAT agreement study](https://support.sas.com/documentation/cdl/en/statug/63962/HTML/default/statug_freq_sect004.htm) | 4 × 4, n = 88 | κ 0.3449, standard error 0.0724, 95% CI 0.2030 to 0.4868 | all four, to 4 decimals  |
| [Bland, An Introduction to Medical Statistics, table 20.5](https://www-users.york.ac.uk/~mb55/intro/kappa4.htm)            | 2 × 2, n = 94 | agreement 0.915, chance 0.572, κ 0.801                   | all three, to 3 decimals |

Bland uses a simpler standard error, so only his κ is compared. The interval is unreliable for small
samples and near ±1. When all decisions of both reviewers fall in one category, κ has no value and the
app says so. The main figure uses two categories (full text or exclude); the figure with maybe as its
own category is shown below it. Only the independent decisions count, never the resolutions.

The app does not label values as "good" or "poor". The
[Cochrane Handbook (version 5.1, section 7.2.6)](https://training.cochrane.org/handbook/archive/v5.1/chapter_7/7_2_6_measuring_agreement.htm)
warns that such cut-points are arbitrary.

## PRISMA 2020

Labels and order follow the official template for
[new reviews, databases and registers only](https://www.prisma-statement.org/prisma-2020-flow-diagram)
(Page MJ, et al. BMJ 2021;372:n71, CC BY 4.0). A property test with 500 random reviews checks:

- databases + registers = identified
- identified = duplicates removed + screened + not settled
- screened = excluded + sought for retrieval

A record counts as screened when its outcome is settled. The app never removes records by automation or
for other reasons, so those two lines are always 0.

## Spreadsheet formulas

In CSV exports, text that starts with `=`, `+`, `-`, `@` or their full-width forms gets an apostrophe in
front, following [OWASP on CSV injection](https://community.owasp.org/attacks/CSV_Injection). OWASP
notes that no method is reliable in every spreadsheet program.
