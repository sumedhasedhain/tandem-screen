# Changelog

## Unreleased

Fixed after an independent review:

- Backups made after an undo and a removed file could not be restored. They are now checked before they
  are saved, and damaged ones from before open again.
- DOIs that contain `<` were cut, which made different articles look the same. DOIs from links no longer
  keep the rest of the link.
- Repeated abstract lines, and wrapped lines that start like a tag, were lost from RIS files.
- Agreement is fixed when the first conflict is settled; later changes are marked.
- Undo no longer removes a newer decision made in another tab.
- A list restored from before sharing accepts the other reviewer's finished file.
- Every changed file, also `index.html` and the icon, reaches people who have an older copy, and a notice
  says when a new version is ready.
- Doubtful duplicates are no longer ticked, titles do not chain through the years, and thousands of equal
  titles no longer stop the page.
- A decision on a record whose file was removed in another tab is refused instead of damaging backups.
- Leaving a page quickly no longer shows an error about a review that is not open.
- Long lines no longer run out of the boxes of the flow diagram.

Added: group authors from PubMed files, PubMed IDs from more RIS and BibTeX fields, agreement in the
report, a list of fields that are not kept.

## 0.1.0

First version.

- Import of RIS, PubMed and BibTeX files with encoding detection and a preview
- Duplicate search by DOI, PubMed ID and similar title, with review and undo
- Keyboard screening with reasons, notes, keyword marking, undo and a searchable list
- Reviewer package, decision file and backup
- Percent agreement, Cohen's kappa with 95% confidence interval, and conflict resolution
- PRISMA 2020 flow diagram as SVG for title and abstract screening
- Export of included records as RIS and CSV, and of all decisions as CSV
- Offline use after the first visit
