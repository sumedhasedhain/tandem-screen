// Writes the synthetic sample files. Every study, author and identifier is invented:
// DOIs use 10.5555 (Crossref's test prefix) and PubMed IDs start at 99000000.
import { writeFileSync } from 'node:fs';
import { sampleFiles } from './synthetic.ts';

for (const [name, text] of Object.entries(sampleFiles()))
  writeFileSync(new URL(`../samples/${name}`, import.meta.url), text);
