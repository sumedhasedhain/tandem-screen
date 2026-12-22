import { looksSame, pairKey, type DuplicateGroup } from '../core/dedupe.ts';
import type { Rec } from '../core/types.ts';
import * as db from '../db.ts';
import { change, duplicateSearch, go, later, refreshHeader, review, type View } from './app.ts';
import { add, button, h, plural } from './dom.ts';
import { citation, titleDiff, verdict } from './record.ts';

const PAGE = 20;

export function duplicatesStage(): View {
  const r = review();
  const p = r.project;
  const byId = new Map(r.records.map((x) => [x.id, x]));
  const body = h('div', {}, h('p', { class: 'loading' }, 'Looking for duplicates…'));
  const element = h(
    'div',
    { class: 'column wide' },
    h('h2', { tabindex: '-1', id: 'duplicates-title', 'data-focus': true }, 'Duplicates'),
    body,
  );
  const removed = r.records.filter((x) => x.dupOf !== null);

  const show = () => {
    if (!body.isConnected) return;
    const { groups, common } = duplicateSearch();
    const certain = groups.filter((g) => g.certain);
    body.replaceChildren();
    if (p.setId)
      add(
        body,
        h(
          'p',
          { class: 'notice' },
          'The record list is shared with the second reviewer and can no longer change.',
        ),
      );
    else if (!r.records.length)
      add(
        body,
        h('p', { class: 'empty' }, 'There are no records yet. Add your search results first.'),
      );
    else if (!groups.length)
      add(
        body,
        h('p', { class: 'empty' }, 'No possible duplicates are waiting for you.'),
        h(
          'p',
          {},
          button('Next: screen', () => go(p.id, 'screen'), { class: 'primary' }),
        ),
      );
    else {
      add(
        body,
        h(
          'p',
          {},
          `${plural(groups.length, 'group')} to check. Records match by DOI, by PubMed ID, or by a similar title with the publication year at most one apart. Nothing is removed until you say so, and removed records can come back.`,
        ),
      );
      if (certain.length)
        add(
          body,
          h(
            'div',
            { class: 'notice row' },
            h(
              'p',
              {},
              `In ${plural(certain.length, 'group')}, the DOI or PubMed ID is the same and the titles are nearly identical.`,
            ),
            button(
              `Confirm ${certain.length === 1 ? 'it' : `these ${certain.length}`} at once`,
              () =>
                change(
                  () =>
                    db.saveDuplicates(p.id, {
                      duplicates: certain.flatMap((g) =>
                        g.ids
                          .filter((id) => id !== g.keep)
                          .map((id): [number, number] => [id, g.keep]),
                      ),
                      distinct: [],
                    }),
                  `${plural(certain.length, 'group')} confirmed.`,
                ),
            ),
          ),
        );
      groups.slice(0, PAGE).forEach((g, i) => add(body, groupCard(g, i + 1)));
      if (groups.length > PAGE)
        add(
          body,
          h(
            'p',
            { class: 'muted' },
            `${plural(groups.length - PAGE, 'more group')} will follow when these are settled.`,
          ),
        );
    }
    if (common.count)
      add(
        body,
        h(
          'p',
          { class: 'notice' },
          `${plural(common.count, 'record')} ${common.count === 1 ? 'has a' : 'have a'} title, DOI or PubMed ID that more than 20 others share or resemble${common.example ? `, for example “${common.example}”` : ''}. That is too common to be a sign of a duplicate, so they are listed only when something else matches, or when up to 20 titles are exactly the same.`,
        ),
      );
    if (removed.length) add(body, removedList(removed, byId, !!p.setId));
    refreshHeader();
  };

  const groupCard = (g: DuplicateGroup, number: number) => {
    const members = g.ids.map((id) => byId.get(id)!);
    let keep = g.keep;
    // What the person ticked or unticked; the rest follows from a comparison with the kept record.
    const chosen = new Map<number, boolean>();
    const isSame = (m: Rec) => chosen.get(m.id) ?? looksSame(m, byId.get(keep)!);
    const same = { has: (id: number) => id === keep || isSame(byId.get(id)!) };
    const cards = h('div', { class: 'members' });
    const confirm = button('', () => {
      const dups = g.ids.filter((id) => id !== keep && same.has(id));
      const others = g.ids.filter((id) => !same.has(id));
      return change(
        () =>
          db.saveDuplicates(p.id, {
            duplicates: dups.map((id): [number, number] => [id, keep]),
            distinct: others.flatMap((id) => [keep, ...dups].map((x) => pairKey(id, x))),
          }),
        `${plural(dups.length, 'duplicate')} removed.`,
      ).then(focusTitle);
    });
    const unticked = h(
      'p',
      { class: 'muted' },
      'Records that are not ticked stay in the list as different records.',
    );
    const label = () => {
      const n = g.ids.filter((id) => id !== keep && same.has(id)).length;
      confirm.textContent = n
        ? `Remove ${plural(n, 'duplicate')}, keep the other`
        : 'Tick the records that are the same';
      confirm.toggleAttribute('disabled', n === 0);
      unticked.hidden = n === 0 || n === g.ids.length - 1;
    };
    const draw = () => {
      cards.replaceChildren(
        ...members.map((m) => {
          const radio = h('input', {
            type: 'radio',
            name: `keep-${g.ids[0]}`,
            checked: m.id === keep,
          });
          radio.addEventListener('change', () => {
            keep = m.id;
            draw();
            cards.querySelector<HTMLElement>('input[type=radio]:checked')?.focus();
          });
          const box = h('input', { type: 'checkbox', checked: same.has(m.id) });
          box.addEventListener('change', () => {
            chosen.set(m.id, box.checked);
            label();
          });
          const decided = r.mine.get(m.id);
          return h(
            'div',
            { class: m.id === keep ? 'member kept' : 'member' },
            h('p', { class: 'title' }, ...titleDiff(m.title, byId.get(keep)!.title)),
            h('p', { class: 'citation' }, citation(m)),
            h(
              'p',
              { class: 'citation' },
              [
                p.imports.find((i) => i.id === m.importId)?.source,
                m.doi ? `DOI ${m.doi}` : 'no DOI',
                m.pmid ? `PubMed ID ${m.pmid}` : 'no PubMed ID',
                m.abstract ? 'has abstract' : 'no abstract',
                decided?.decision && `already screened: ${verdict(decided)}`,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            h(
              'div',
              { class: 'choice' },
              h('label', {}, radio, 'Keep this one'),
              m.id === keep ? null : h('label', {}, box, 'Same record as the kept one'),
            ),
          );
        }),
      );
      label();
    };
    draw();
    return h(
      'section',
      { class: 'group', 'aria-label': `Group ${number}: ${g.why.join(', ')}` },
      h('p', { class: 'why' }, g.why.join(' · ')),
      cards,
      unticked,
      h(
        'div',
        { class: 'actions' },
        confirm,
        button(g.ids.length === 2 ? 'These are different' : 'All of these are different', () =>
          change(
            () =>
              db.saveDuplicates(p.id, {
                duplicates: [],
                distinct: g.ids.flatMap((a, i) => g.ids.slice(i + 1).map((b) => pairKey(a, b))),
              }),
            'Kept as different records.',
          ).then(focusTitle),
        ),
      ),
    );
  };

  return { element, shown: () => later(show) };
}

const focusTitle = () =>
  document.querySelector<HTMLElement>('#duplicates-title')?.focus({ preventScroll: true });

function removedList(removed: Rec[], byId: Map<number, Rec>, locked: boolean): HTMLElement {
  const list = h('ul', {});
  const details = h(
    'details',
    { class: 'removed' },
    h('summary', {}, `${plural(removed.length, 'record')} removed as duplicate`),
    list,
  );
  let shown = 0;
  const more = button('Show more', () => page(), { class: 'quiet' });
  const page = () => {
    for (const x of removed.slice(shown, shown + 100))
      add(
        list,
        h(
          'li',
          {},
          h(
            'div',
            {},
            x.title || '[No title]',
            h(
              'p',
              { class: 'citation' },
              `${citation(x)} · duplicate of: ${byId.get(x.dupOf!)?.title ?? ''}`,
            ),
          ),
          locked
            ? null
            : button(
                'Bring back',
                () =>
                  change(
                    () => db.restoreDuplicate(review().project.id, x.id),
                    'The record is back in the list.',
                  ),
                { class: 'quiet' },
              ),
        ),
      );
    shown += 100;
    if (shown < removed.length) details.append(more);
    else more.remove();
  };
  page();
  return details;
}
