import { abstractSections, highlight, termPattern, type Segment } from '../core/highlight.ts';
import { titleKey } from '../core/text.ts';
import type { Criteria, Judgement, Rec } from '../core/types.ts';
import { add, h } from './dom.ts';

const segments = (parts: Segment[]) =>
  parts.map((p) => (p.mark ? h('mark', { class: p.mark }, p.text) : p.text));

export const citation = (r: Rec): string => {
  const authors =
    r.authors.length > 4 ? `${r.authors.slice(0, 3).join('; ')} et al.` : r.authors.join('; ');
  const place = [r.journal, [r.volume, r.issue && `(${r.issue})`].filter(Boolean).join('')]
    .filter(Boolean)
    .join(' ');
  return [authors, r.year, place, r.pages && `p. ${r.pages}`].filter(Boolean).join(' · ');
};

/** Title, citation and abstract, with the team's words marked. Everything becomes text nodes. */
export function recordBody(r: Rec, criteria: Criteria): Node[] {
  const include = termPattern(criteria.includeTerms);
  const exclude = termPattern(criteria.excludeTerms);
  const mark = (text: string) => segments(highlight(text, include, exclude));
  const abstract = h('div', { class: 'abstract' });
  if (!r.abstract)
    add(
      abstract,
      h(
        'p',
        { class: 'missing' },
        'No abstract in the imported file. Judge by the title, or choose maybe.',
      ),
    );
  else
    for (const { label, body } of abstractSections(r.abstract))
      add(abstract, h('p', {}, label && h('b', { class: 'label' }, label), ...mark(body)));
  const ids = [r.doi && `DOI ${r.doi}`, r.pmid && `PubMed ID ${r.pmid}`]
    .filter(Boolean)
    .join(' · ');
  return [
    h(
      'h2',
      { tabindex: '-1', id: 'record-title', 'data-focus': true },
      ...mark(r.title || '[No title]'),
    ),
    h('p', { class: 'citation' }, citation(r) || 'No citation details'),
    abstract,
    h(
      'p',
      { class: 'citation' },
      ids,
      r.keywords.length
        ? h('span', { class: 'keywords' }, `Keywords: ${r.keywords.join(', ')}`)
        : null,
    ),
  ];
}

export const DECIDED = { include: 'Include', maybe: 'Maybe', exclude: 'Exclude' } as const;

export const verdict = (j: Pick<Judgement, 'decision' | 'reason'> | undefined): string =>
  j?.decision ? DECIDED[j.decision] + (j.reason ? `: ${j.reason}` : '') : 'Not decided';

export const chip = (j: Pick<Judgement, 'decision' | 'reason'> | undefined) =>
  h('span', { class: `chip ${j?.decision ?? 'none'}` }, verdict(j));

/** A title with the words that the other title does not have underlined. */
export function titleDiff(title: string, against: string): Node[] {
  const known = new Set(titleKey(against).split(' '));
  return (title || '[No title]').split(/(\s+)/).map((word) => {
    const words = titleKey(word).split(' ').filter(Boolean);
    return words.length && title !== against && words.some((w) => !known.has(w))
      ? h('span', { class: 'differs' }, word)
      : document.createTextNode(word);
  });
}
