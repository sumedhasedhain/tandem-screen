import { decisionsCsv, includedCsv, includedRecords, toRis } from '../core/export.ts';
import { kappaText } from '../core/kappa.ts';
import { activeRecords, agreementOf, changedLater, flowOf, outcomeOf } from '../core/outcome.ts';
import { prismaSvg } from '../core/prisma.ts';
import { review, say, type View } from './app.ts';
import { button, download, fileName, h, plural } from './dom.ts';

export function reportStage(): View {
  const r = review();
  const p = r.project;
  const flow = flowOf(r);
  if (!flow.identified)
    return {
      element: h(
        'div',
        { class: 'column' },
        h('h2', {}, 'Report'),
        h(
          'p',
          { class: 'empty' },
          'There is nothing to report yet. Add your search results first.',
        ),
      ),
    };

  const svg = prismaSvg(flow);
  const figure = h('div', {
    class: 'figure scroll',
    tabindex: '0',
    role: 'group',
    'aria-label': 'Flow diagram',
  });
  figure.append(
    document.importNode(
      new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement,
      true,
    ),
  );

  const reasons = new Map<string, number>();
  for (const x of activeRecords(r)) {
    const o = outcomeOf(r, x.id);
    if (o.state !== 'exclude') continue;
    const reason = o.reason || 'No reason given';
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const { advance } = agreementOf(r);
  const changed = changedLater(r);
  const included = includedRecords(r).length;
  const save = (suffix: string, type: string, text: () => string) => () => {
    download(fileName(p.title, suffix), type, text());
    say('Saved to your downloads.');
  };

  return {
    element: h(
      'div',
      { class: 'column wide' },
      h('h2', {}, 'Report'),
      flow.pending
        ? h(
            'p',
            { class: 'warning' },
            `Draft: ${plural(flow.pending, 'record')} ${flow.pending === 1 ? 'is' : 'are'} not settled${flow.conflicts ? `, ${flow.conflicts} of them in conflict` : ''}. They are not in the exports of included records.`,
          )
        : null,
      p.partner
        ? null
        : h(
            'p',
            { class: 'notice' },
            'These numbers rest on one reviewer. They change when you merge the second reviewer’s decisions.',
          ),
      h('h3', {}, 'PRISMA 2020 flow'),
      figure,
      h(
        'div',
        { class: 'actions' },
        button(
          'Save diagram (SVG)',
          save('prisma-flow.svg', 'image/svg+xml', () => svg),
        ),
      ),
      p.partner && advance.n
        ? h(
            'div',
            { class: 'agreed' },
            h('h3', {}, 'Agreement before discussion'),
            h(
              'p',
              {},
              `${(advance.observed * 100).toFixed(1)}% of ${plural(advance.n, 'record')}; Cohen’s kappa ${kappaText(advance)}.`,
            ),
            changed ? h('p', { class: 'warning' }, changed) : null,
          )
        : null,
      h('h3', {}, 'Export'),
      h(
        'div',
        { class: 'actions' },
        button(
          `Included records, RIS (${included})`,
          save('included.ris', 'application/x-research-info-systems', () =>
            toRis(includedRecords(r)),
          ),
          { disabled: !included },
        ),
        button(
          `Included records, CSV (${included})`,
          save('included.csv', 'text/csv', () => includedCsv(r)),
          { disabled: !included },
        ),
        button(
          `All records with decisions, CSV (${r.records.length})`,
          save('decisions.csv', 'text/csv', () => decisionsCsv(r)),
        ),
      ),
      h(
        'p',
        { class: 'muted' },
        'Included means include or maybe: both go on to full text. In CSV files, a cell that a spreadsheet would run as a formula starts with an apostrophe.',
      ),
      reasons.size
        ? h(
            'table',
            {},
            h('caption', {}, 'Reasons for exclusion'),
            h(
              'thead',
              {},
              h(
                'tr',
                {},
                h('th', { scope: 'col' }, 'Reason'),
                h('th', { scope: 'col' }, 'Records'),
              ),
            ),
            h(
              'tbody',
              {},
              ...[...reasons]
                .sort((a, b) => b[1] - a[1])
                .map(([reason, n]) =>
                  h('tr', {}, h('th', { scope: 'row' }, reason), h('td', { class: 'num' }, n)),
                ),
            ),
          )
        : null,
    ),
  };
}
