export interface Segment {
  text: string;
  mark: 'include' | 'exclude' | null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Terms match whole words, without case; a trailing or inner * stands for any letters. */
export function termPattern(terms: readonly string[]): RegExp | null {
  const parts = terms
    .map((t) => t.trim().replace(/\s+/g, ' '))
    .filter((t) => /[\p{L}\p{N}]/u.test(t))
    .sort((a, b) => b.length - a.length)
    .map((t) => {
      let wild = 0;
      return t
        .split(/(\*+| )/)
        .map((p) => {
          if (p === ' ') return '[\\s-]+';
          if (!p.startsWith('*')) return escape(p);
          // Two wildcards at most: terms arrive in files, and more would make matching slow.
          return ++wild > 2 ? '' : '[\\p{L}\\p{N}]{0,40}';
        })
        .join('');
    });
  return parts.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
    : null;
}

export function highlight(text: string, include: RegExp | null, exclude: RegExp | null): Segment[] {
  const hits: { from: number; to: number; mark: 'include' | 'exclude' }[] = [];
  for (const [pattern, mark] of [
    [exclude, 'exclude'],
    [include, 'include'],
  ] as const) {
    if (!pattern) continue;
    for (const m of text.matchAll(pattern))
      if (m[0]) hits.push({ from: m.index, to: m.index + m[0].length, mark });
  }
  hits.sort((a, b) => a.from - b.from || b.to - a.to);
  const out: Segment[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.from < at) continue;
    if (h.from > at) out.push({ text: text.slice(at, h.from), mark: null });
    out.push({ text: text.slice(h.from, h.to), mark: h.mark });
    at = h.to;
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: null });
  return out;
}

/** Splits a structured abstract ("METHODS: ...") so that each section starts on its own line. */
export function abstractSections(text: string): { label: string; body: string }[] {
  const re = /(?:^|(?<=[.?!)\]]\s))([A-Z][A-Z]{2}[A-Z ,&/-]{1,45}):\s/g;
  const starts = [...text.matchAll(re)];
  if (!starts.length) return [{ label: '', body: text }];
  const out: { label: string; body: string }[] = [];
  const lead = text.slice(0, starts[0]!.index).trim();
  if (lead) out.push({ label: '', body: lead });
  starts.forEach((m, i) =>
    out.push({
      label: m[1]!,
      body: text.slice(m.index + m[0].length, starts[i + 1]?.index).trim(),
    }),
  );
  return out;
}
