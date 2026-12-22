import { activeRecords } from '../core/outcome.ts';
import { LIMITS, type Decision, type Judgement, type Rec } from '../core/types.ts';
import * as db from '../db.ts';
import {
  announce,
  app,
  clearError,
  explain,
  go,
  redrawStrip,
  refreshHeader,
  review,
  saveBackup,
  say,
  showError,
  undecided,
  type View,
} from './app.ts';
import { criteriaDialog } from './criteria.ts';
import { add, button, h, plural, when } from './dom.ts';
import { chip, citation, DECIDED, recordBody, verdict } from './record.ts';
import { shortcutsDialog, shortcutsOn } from './shortcuts.ts';

/** Kept while the app is open, so that visiting another step does not lose the place. */
const place = new Map<string, { recordId: number; undo: Undo[] }>();
type Choice = Pick<Judgement, 'decision' | 'reason'>;
interface Undo {
  recordId: number;
  before: Choice;
  /** What was decided. Undo works only while this is still what is stored. */
  after: Choice;
}

const same = (a: Choice | undefined, d: Decision | null, reason: string) =>
  (a?.decision ?? null) === d && (a?.reason ?? '') === reason;

export function screenStage(): View {
  const { project: p } = review();
  const records = activeRecords(review());
  if (!records.length)
    return {
      element: h(
        'div',
        { class: 'column' },
        h('h2', {}, 'Screen'),
        h(
          'p',
          { class: 'empty' },
          'There is nothing to screen yet. Add your search results first.',
        ),
        button('Go to records', () => go(p.id), { class: 'primary' }),
      ),
    };

  const frozen = p.partner !== null;
  const mine = (r: Rec) => review().mine.get(r.id);
  const state = place.get(p.id) ?? { recordId: -1, undo: [] };
  place.set(p.id, state);
  let at = records.findIndex((r) => r.id === state.recordId);
  if (at < 0)
    at = Math.max(
      0,
      records.findIndex((r) => !mine(r)?.decision),
    );
  let armed = false;
  let busy = false;
  // Writes that failed. A decision and a note can both be waiting, and neither may hide the other.
  let failedDecision: {
    record: Rec;
    decision: Decision | null;
    reason: string;
    undone: Undo | null;
  } | null = null;
  let failedNote = false;
  let lastError: unknown;
  const failed = () => failedDecision !== null || failedNote;
  /** The note as this tab last knew it on disk, to tell typing here from a change elsewhere. */
  let noteBase = '';

  // ---- Parts of the page ----
  const article = h('article', { class: 'sheet' });
  const verdictLine = h('p', { class: 'verdict' });
  const position = h('p', { class: 'position' });
  const tally = h('p', { class: 'tally' });
  const note = h('textarea', {
    id: 'note',
    rows: 5,
    maxlength: LIMITS.note,
    readonly: frozen,
    oninput: () => void saveNote(),
  });
  const noteState = h('small', { class: 'muted' });
  const reasons = h('div', {
    class: 'reasons',
    role: 'group',
    'aria-label': 'Exclude with a reason',
  });
  const listing = h('div', { class: 'listing', hidden: true });
  const reading = h('div', { class: 'reading' });

  const big = (d: Decision, key: string) =>
    button(h('span', {}, h('kbd', {}, key), ` ${DECIDED[d]}`), () => press(d), {
      class: `decide ${d}`,
      disabled: frozen,
    });
  const includeButton = big('include', 'I');
  const maybeButton = big('maybe', 'M');
  const excludeButton = big('exclude', 'E');
  const undoButton = button(h('span', {}, h('kbd', {}, 'U'), ' Undo'), () => undo(), {
    class: 'quiet',
  });
  const bar = h(
    'div',
    { class: 'bar', role: 'group', 'aria-label': 'Decision' },
    h('div', { class: 'main-row' }, includeButton, maybeButton, excludeButton, undoButton),
    reasons,
  );
  const listToggle = button('Show list', () => toggleList(), {
    class: 'quiet',
    id: 'list-toggle',
    'aria-expanded': 'false',
  });

  const element = h(
    'div',
    { class: 'screening' },
    h(
      'div',
      { class: 'tools' },
      tally,
      listToggle,
      button('Reasons and keywords', () => criteriaDialog(), { class: 'quiet', id: 'criteria' }),
      button('Keyboard', () => shortcutsDialog(showShortcuts), {
        class: 'quiet keyboard',
        id: 'keyboard',
      }),
    ),
    listing,
    reading,
  );
  add(
    reading,
    article,
    h(
      'aside',
      { 'aria-label': 'Place in the list and note' },
      position,
      h(
        'div',
        { class: 'row' },
        button(h('span', {}, h('kbd', {}, 'K'), ' Previous'), () => move(-1), { class: 'quiet' }),
        button(h('span', {}, h('kbd', {}, 'J'), ' Next'), () => move(1), { class: 'quiet' }),
      ),
      verdictLine,
      h('label', { class: 'field' }, h('span', {}, 'Note ', h('kbd', {}, 'N')), note),
      noteState,
    ),
    bar,
  );
  if (frozen)
    element.prepend(
      h(
        'p',
        { class: 'notice' },
        'Both sets of decisions were compared, so these are final. Settle differences under Compare.',
      ),
    );

  const showShortcuts = () => element.classList.toggle('no-keys', !shortcutsOn());
  showShortcuts();

  // ---- Showing ----
  const current = () => records[at]!;

  const showVerdict = () => {
    const j = mine(current());
    verdictLine.replaceChildren(
      chip(j),
      j?.decision ? h('small', { class: 'muted' }, ` ${when(j.at)}`) : '',
    );
    for (const [b, d] of [
      [includeButton, 'include'],
      [maybeButton, 'maybe'],
      [excludeButton, 'exclude'],
    ] as const)
      b.setAttribute('aria-pressed', String(j?.decision === d));
    bar.classList.toggle('armed', armed);
    excludeButton.setAttribute('aria-expanded', String(armed));
    reasons.replaceChildren(
      ...review().project.reasons.map((reason, i) =>
        button(h('span', {}, h('kbd', {}, i + 1), ` ${reason}`), () => decide('exclude', reason), {
          class: 'reason',
          disabled: frozen,
          'aria-pressed': j?.decision === 'exclude' && j.reason === reason ? 'true' : 'false',
        }),
      ),
      button(h('span', {}, h('kbd', {}, 'E'), ' No reason given'), () => decide('exclude', ''), {
        class: 'reason none',
        disabled: frozen,
        'aria-pressed': j?.decision === 'exclude' && !j.reason ? 'true' : 'false',
      }),
    );
    undoButton.toggleAttribute('disabled', frozen || !state.undo.length);
    const counts = { include: 0, maybe: 0, exclude: 0 };
    for (const r of records) {
      const d = mine(r)?.decision;
      if (d) counts[d]++;
    }
    const left = undecided();
    tally.replaceChildren(
      h('span', { class: 'include' }, `${counts.include} include`),
      h('span', { class: 'maybe' }, `${counts.maybe} maybe`),
      h('span', { class: 'exclude' }, `${counts.exclude} exclude`),
      h('span', {}, left ? `${left.toLocaleString('en')} to go` : 'all decided'),
    );
  };

  const show = (focus: boolean) => {
    const r = current();
    state.recordId = r.id;
    app.current = at;
    armed = false;
    article.replaceChildren(...recordBody(r, review().project));
    position.textContent = `Record ${(at + 1).toLocaleString('en')} of ${records.length.toLocaleString('en')}`;
    note.value = noteBase = mine(r)?.note ?? '';
    noteState.textContent = '';
    showVerdict();
    refreshHeader();
    if (focus) {
      article.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      // On a phone the head of the page would push each new record out of sight.
      if (window.innerWidth <= 860) article.scrollIntoView({ block: 'start' });
      else window.scrollTo(0, 0);
    }
  };

  // ---- Saving ----
  const store = async (
    r: Rec,
    change: db.JudgementChange,
    seen: Partial<Judgement> | undefined = mine(r),
  ) => {
    const saved = await db.saveJudgement(p.id, r.id, change, seen);
    review().mine.set(r.id, saved);
    announce(p.id, r.id);
  };

  /** Shows everything that is not on disk yet, with ways out that lose nothing. */
  const showFailure = (error: unknown) => {
    lastError = error;
    const what = [
      failedDecision &&
        (failedDecision.decision ? `“${verdict(failedDecision)}”` : 'the undone decision'),
      failedNote && 'your note',
    ].filter(Boolean);
    showError(
      `NOT saved: ${what.join(' and ')}. ${explain(error)} You stay on this record until it is saved.`,
      button('Try again', () => retry(), { class: 'primary' }),
      button('Save a backup file with it', () => backupWithPending()),
      button('Drop it', () => {
        if (failedDecision?.undone) state.undo.push(failedDecision.undone);
        failedDecision = null;
        failedNote = false;
        clearError();
        note.value = noteBase = mine(current())?.note ?? '';
        noteState.textContent = '';
        showVerdict();
      }),
    );
  };
  const settleAlert = () => {
    if (failed()) showFailure(lastError);
    else clearError();
  };

  const backupWithPending = () => {
    const r = current();
    const copy = { ...review(), mine: new Map(review().mine) };
    const shown = failedDecision ?? mine(r);
    copy.mine.set(r.id, {
      recordId: r.id,
      decision: shown?.decision ?? null,
      reason: shown?.reason ?? '',
      note: note.value,
      at: new Date().toISOString(),
    });
    return saveBackup(copy);
  };

  const retry = async () => {
    if (busy) return;
    busy = true;
    try {
      if (failedNote) await saveNote();
      const f = failedDecision;
      if (failedNote || !f) return;
      if (await write(f.record, f.decision, f.reason, f.undone))
        advance(f.record, f.decision, f.reason);
    } finally {
      busy = false;
    }
  };

  /** Takes over a note written in another tab. Text typed here meanwhile is kept below it. */
  const joinNote = (other: string) => {
    if (note.value === noteBase) note.value = other;
    else if (other && !note.value.includes(other))
      note.value = `${other}\n${note.value}`.slice(0, LIMITS.note);
    noteBase = other;
  };

  let noteRun: Promise<void> | null = null;
  /** Writes the note after every keystroke; while one write runs, the newest text waits. */
  const saveNote = (): Promise<void> => {
    noteRun ??= (async () => {
      const r = current();
      try {
        while (note.value !== (mine(r)?.note ?? '')) {
          noteState.textContent = 'Saving…';
          const text = note.value;
          try {
            await store(r, { note: text });
            noteBase = text;
          } catch (error) {
            if (!(error instanceof db.StaleError)) throw error;
            // Another tab wrote a note here too: keep both texts.
            if (error.current) review().mine.set(r.id, error.current);
            joinNote(error.current?.note ?? '');
          }
        }
        if (failedNote) {
          failedNote = false;
          settleAlert();
        }
        noteState.textContent = 'Note saved';
      } catch (error) {
        noteState.textContent = 'Not saved';
        failedNote = true;
        showFailure(error);
      } finally {
        noteRun = null;
      }
    })();
    return noteRun;
  };

  /** Everything typed is stored, or the person stays here and sees why not. */
  const settled = async (): Promise<boolean> => {
    if (!frozen) {
      await noteRun;
      if (note.value !== (mine(current())?.note ?? '')) await saveNote();
    }
    return !failed();
  };

  const write = async (
    r: Rec,
    decision: Decision | null,
    reason: string,
    undone: Undo | null = null,
  ): Promise<boolean> => {
    try {
      const old = mine(r);
      const before = { decision: old?.decision ?? null, reason: old?.reason ?? '' };
      const after = { decision, reason };
      await store(r, after, undone ? undone.after : old);
      if (!undone) state.undo.push({ recordId: r.id, before, after });
      failedDecision = null;
      settleAlert();
      return true;
    } catch (error) {
      if (error instanceof db.StaleError) {
        failedDecision = null;
        if (error.current) review().mine.set(r.id, error.current);
        else review().mine.delete(r.id);
        showVerdict();
        showError(
          undone
            ? `Nothing was undone. Another tab changed this record later, to “${verdict(error.current)}”.`
            : `Another tab already recorded “${verdict(error.current)}” for this record. Nothing was overwritten. Decide again if you want to change it.`,
        );
        return false;
      }
      failedDecision = { record: r, decision, reason, undone };
      showFailure(error);
      return false;
    }
  };

  const advance = (r: Rec, decision: Decision | null, reason: string) => {
    if (!decision) {
      show(true);
      return;
    }
    const from = records.indexOf(r);
    const open = (x: Rec) => !mine(x)?.decision;
    let next = records.findIndex((x, i) => i > from && open(x));
    if (next < 0) next = records.findIndex(open);
    const done = `${verdict({ decision, reason })}. `;
    if (next < 0) {
      // Nothing is open any more: stay in list order, and say what comes next at the end.
      at = Math.min(from + 1, records.length - 1);
      show(true);
      say(`${done}All ${records.length} records are decided.`, false);
      finished();
      return;
    }
    at = next;
    show(true);
    say(`${done}Now record ${at + 1} of ${records.length}.`, false);
  };

  const decide = async (decision: Decision, reason: string) => {
    if (busy || frozen || failed()) return;
    busy = true;
    try {
      const r = current();
      if (!(await settled())) return;
      if (!same(mine(r), decision, reason) && !(await write(r, decision, reason))) return;
      advance(r, decision, reason);
    } finally {
      busy = false;
    }
  };

  const undo = async () => {
    if (busy || frozen || failed()) return;
    busy = true;
    try {
      const last = state.undo.at(-1);
      if (!last) {
        say('There is nothing to undo since you opened this page.');
        return;
      }
      if (!(await settled())) return;
      const index = records.findIndex((r) => r.id === last.recordId);
      state.undo.pop();
      if (index < 0) return;
      at = index;
      show(true);
      if (await write(records[index]!, last.before.decision, last.before.reason, last)) {
        show(true);
        say(`Undone. This record is back to: ${verdict(mine(records[index]!))}.`);
      }
    } finally {
      busy = false;
    }
  };

  const move = async (by: number) => {
    if (busy) return;
    busy = true;
    try {
      const to = at + by;
      if (to < 0 || to >= records.length) {
        say(by > 0 ? 'This is the last record.' : 'This is the first record.');
        return;
      }
      if (!(await settled())) return;
      at = to;
      show(true);
    } finally {
      busy = false;
    }
  };

  const press = (d: Decision) => {
    if (d !== 'exclude') return decide(d, '');
    if (armed) return decide('exclude', '');
    armed = true;
    showVerdict();
    say('Exclude: choose a reason by number, or press E again for no reason. Esc cancels.', false);
    return undefined;
  };

  // ---- End of the list ----
  const finished = () => {
    element.querySelector('.finished')?.remove();
    if (undecided() || frozen) return;
    element.querySelector('.tools')!.after(
      h(
        'div',
        { class: 'finished notice row' },
        h(
          'p',
          {},
          `All ${plural(records.length, 'record')} are decided. You can still change any of them${p.role === 'lead' ? ' until you merge the other reviewer’s file' : ' and hand over again'}.`,
        ),
        button(p.role === 'lead' ? 'Next: compare' : 'Next: hand over', () => go(p.id, 'compare'), {
          class: 'primary',
        }),
      ),
    );
  };

  // ---- The list ----
  const PAGE = 50;
  const search = h('input', { type: 'search', id: 'list-search' });
  const filter = h(
    'select',
    { id: 'list-filter' },
    ...(
      [
        ['all', 'All records'],
        ['open', 'Not decided'],
        ['include', 'Include'],
        ['maybe', 'Maybe'],
        ['exclude', 'Exclude'],
        ['note', 'With a note'],
      ] as const
    ).map(([value, label]) => h('option', { value }, label)),
  );
  const rows = h('ol', { class: 'rows' });
  const pager = h('div', { class: 'row pager' });
  let page = 0;
  const showList = () => {
    const text = search.value.trim().toLowerCase();
    const wanted = filter.value;
    const found = records.flatMap((r, i) => {
      const j = mine(r);
      const fits =
        wanted === 'all' ||
        (wanted === 'open' && !j?.decision) ||
        (wanted === 'note' && !!j?.note) ||
        j?.decision === wanted;
      return fits &&
        (!text || `${r.title} ${r.authors.join(' ')} ${r.abstract}`.toLowerCase().includes(text))
        ? [i]
        : [];
    });
    page = Math.min(page, Math.max(0, Math.ceil(found.length / PAGE) - 1));
    rows.replaceChildren(
      ...found.slice(page * PAGE, (page + 1) * PAGE).map((i) => {
        const r = records[i]!;
        return h(
          'li',
          { value: i + 1 },
          button(r.title || '[No title]', () => openFromList(i), { class: 'link' }),
          h('span', { class: 'citation' }, citation(r)),
          chip(mine(r)),
        );
      }),
    );
    pager.replaceChildren(
      h(
        'span',
        { role: 'status' },
        found.length
          ? `${(page * PAGE + 1).toLocaleString('en')} to ${Math.min(found.length, (page + 1) * PAGE).toLocaleString('en')} of ${found.length.toLocaleString('en')}`
          : 'No record matches.',
      ),
      button(
        'Earlier',
        () => {
          page--;
          showList();
        },
        { class: 'quiet', disabled: page === 0 },
      ),
      button(
        'Later',
        () => {
          page++;
          showList();
        },
        {
          class: 'quiet',
          disabled: (page + 1) * PAGE >= found.length,
        },
      ),
    );
  };
  for (const el of [search, filter])
    el.addEventListener('input', () => {
      page = 0;
      showList();
    });
  add(
    listing,
    h(
      'div',
      { class: 'row' },
      h('label', { class: 'field' }, h('span', {}, 'Search'), search),
      h('label', { class: 'field' }, h('span', {}, 'Show'), filter),
    ),
    rows,
    pager,
  );
  const toggleList = async () => {
    if (listing.hidden && !(await settled())) return;
    listing.hidden = !listing.hidden;
    reading.hidden = !listing.hidden;
    listToggle.textContent = listing.hidden ? 'Show list' : 'Back to the record';
    listToggle.setAttribute('aria-expanded', String(!listing.hidden));
    if (!listing.hidden) {
      page = 0;
      showList();
      search.focus();
    } else show(true);
  };
  const openFromList = (i: number) => {
    at = i;
    void toggleList();
  };

  const key = (event: KeyboardEvent): boolean => {
    if (!listing.hidden) return false;
    if (event.key === 'Escape' && armed) {
      armed = false;
      showVerdict();
      say('Exclude cancelled.');
      return true;
    }
    if (!shortcutsOn()) return false;
    const reason = /^[1-9]$/.test(event.key)
      ? review().project.reasons[Number(event.key) - 1]
      : undefined;
    if (reason) {
      void decide('exclude', reason);
      return true;
    }
    const act: Record<string, () => unknown> = {
      i: () => press('include'),
      m: () => press('maybe'),
      e: () => press('exclude'),
      u: undo,
      j: () => move(1),
      arrowright: () => move(1),
      k: () => move(-1),
      arrowleft: () => move(-1),
      n: () => note.focus(),
      '?': () => shortcutsDialog(showShortcuts),
    };
    const run = act[event.key.toLowerCase()];
    if (!run) return false;
    void run();
    return true;
  };
  note.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') article.querySelector<HTMLElement>('h2')?.focus();
  });

  show(false);
  finished();
  return {
    element,
    key,
    leave: settled,
    dirty: () => failed() || noteRun !== null,
    shown: () => {
      app.current = at;
      redrawStrip();
    },
    refresh: (id) => {
      if (id === current().id) joinNote(mine(current())?.note ?? '');
      showVerdict();
      refreshHeader();
      if (!listing.hidden) showList();
    },
  };
}
