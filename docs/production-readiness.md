# Production readiness

Version 0.1. Suitable for a real two-person screening if you save backups and read the limits.

| Area          | State                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Core workflow | Complete, and tested from import to settled report in two browser profiles                                              |
| Data safety   | Transactional writes; tests for reload, two tabs and failed writes                                                      |
| Speed         | With 5,000 records on the development machine: median 11 ms from key press to next record, about 1.3 s to import a file |
| Accessibility | axe finds no violations on the tested pages; keyboard complete. No test with people who use screen readers              |
| Browsers      | Chrome tested. Firefox and Safari untested                                                                              |
| Import        | Synthetic files in all three formats. Not yet tried on large real exports from every database                           |
| Dependencies  | None at run time                                                                                                        |

## Known risks

- **The browser owns the storage.** The app asks for persistent storage, but a browser may refuse, and
  clearing site data removes everything. Backups are the only protection, and people must make them.
- **Different address, different storage.** Moving the page to another host or port starts empty. Save a
  backup before, and restore it after.
- **Blinding depends on good faith.** The files are readable text.
- **The host is trusted.** Whoever serves the page can change its code. Teams with strict rules should
  host their own build.
- **No migration path yet.** The database and file formats are at version 1. A later format will need an
  upgrade step.
- **One person merges.** If both reviewers settled conflicts separately, nothing would combine the
  results, so only the lead's copy can merge.
- Duplicate search runs on the main thread: under one second for 5,000 synthetic titles, longer when
  very many titles are nearly the same.
