import { LIMITS } from '../core/types.ts';
import * as db from '../db.ts';
import { app, change, review } from './app.ts';
import { button, dialog, h } from './dom.ts';
import { field } from './home.ts';

const lines = (value: string, max: number) =>
  [...new Set(value.split('\n').map((l) => l.trim().slice(0, LIMITS.name)))]
    .filter(Boolean)
    .slice(0, max);

export async function criteriaDialog() {
  if (app.view?.leave && !(await app.view.leave())) return;
  const p = review().project;
  dialog('Reasons and keywords', (close) => {
    const area = (values: string[], rows: number) => {
      const el = h('textarea', { rows });
      el.value = values.join('\n');
      return el;
    };
    const reasons = area(p.reasons, 6);
    const include = area(p.includeTerms, 4);
    const exclude = area(p.excludeTerms, 4);
    return [
      h(
        'form',
        {
          onsubmit: (event) => {
            event.preventDefault();
            void change(
              () =>
                db.saveCriteria(p.id, {
                  reasons: lines(reasons.value, LIMITS.reasons),
                  includeTerms: lines(include.value, LIMITS.terms),
                  excludeTerms: lines(exclude.value, LIMITS.terms),
                }),
              'Reasons and keywords saved.',
            ).then(close);
          },
        },
        field(
          'Reasons to exclude',
          reasons,
          'One per line, nine at most. They get the keys 1 to 9 in this order. Decisions already made keep their reason.',
        ),
        field(
          'Mark these words as pointing to include',
          include,
          'One per line. randomi* also finds randomised and randomized.',
        ),
        field('Mark these words as pointing to exclude', exclude, 'One per line.'),
        p.role === 'lead' && !p.setId
          ? h('p', { class: 'muted' }, 'The second reviewer gets these lists with the package.')
          : null,
        h(
          'div',
          { class: 'actions' },
          h('button', { type: 'submit', class: 'primary' }, 'Save'),
          button('Cancel', close),
        ),
      ),
    ];
  });
}
