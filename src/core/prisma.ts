import type { Flow } from './outcome.ts';

export const xml = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );

const LINE = 19;
const PAD = 14;
const short = (s: string) => {
  const chars = Array.from(s);
  return chars.length > 32 ? chars.slice(0, 31).join('') + '…' : s;
};

/**
 * The part of the PRISMA 2020 flow diagram (new reviews, databases and registers only) that title
 * and abstract screening can fill in. Wording follows the official template, CC BY 4.0.
 */
export function prismaSvg(flow: Flow): string {
  const n = (label: string, value: number) => `${label} (n = ${value})`;
  const sources = (kind: string) =>
    flow.sources.filter((s) => s.kind === kind).map((s) => `    ${n(short(s.name), s.count)}`);
  const left1 = [
    'Records identified from:',
    `  ${n('Databases', flow.databases)}`,
    ...sources('database'),
    `  ${n('Registers', flow.registers)}`,
    ...sources('register'),
  ];
  const right1 = [
    'Records removed before screening:',
    `  ${n('Duplicate records removed', flow.duplicates)}`,
    `  ${n('Marked ineligible by automation tools', 0)}`,
    `  ${n('Removed for other reasons', 0)}`,
  ];
  const height = (lines: string[]) => lines.length * LINE + PAD * 2 - 5;
  const [lx, rx, w] = [62, 418, 310];
  const parts: string[] = [];
  const box = (x: number, y: number, h: number, lines: string[]) => {
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#1b2b33"/>`);
    const top = y + (h - lines.length * LINE) / 2 + 14;
    lines.forEach((line, i) => {
      const text = line.trimStart();
      const indent = (line.length - text.length) * 7;
      parts.push(`<text x="${x + PAD + indent}" y="${top + i * LINE}">${xml(text)}</text>`);
    });
  };
  const arrow = (x1: number, y1: number, x2: number, y2: number) =>
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#1b2b33" marker-end="url(#tip)"/>`,
    );
  const band = (y: number, h: number, label: string) => {
    const cy = y + h / 2;
    parts.push(
      `<rect x="16" y="${y}" width="30" height="${h}" rx="4" fill="#d5e3e4" stroke="#1b2b33"/>`,
      `<text transform="translate(36 ${cy}) rotate(-90)" text-anchor="middle" font-weight="600">${label}</text>`,
    );
  };

  const top = 20;
  const h1 = Math.max(height(left1), height(right1));
  const y2 = top + h1 + 44;
  const h2 = 54;
  const y3 = y2 + h2 + 44;
  const mid = lx + w / 2;
  band(top, h1, 'Identification');
  band(y2, y3 + h2 - y2, 'Screening');
  box(lx, top, h1, left1);
  box(rx, top, h1, right1);
  box(lx, y2, h2, [n('Records screened', flow.screened)]);
  box(rx, y2, h2, [n('Records excluded', flow.excluded)]);
  box(lx, y3, h2, [n('Reports sought for retrieval', flow.sought)]);
  arrow(lx + w, top + h1 / 2, rx - 2, top + h1 / 2);
  arrow(mid, top + h1, mid, y2 - 2);
  arrow(lx + w, y2 + h2 / 2, rx - 2, y2 + h2 / 2);
  arrow(mid, y2 + h2, mid, y3 - 2);
  let y = y3 + h2 + 30;
  if (flow.pending) {
    parts.push(
      `<text x="${lx}" y="${y}" font-weight="700" fill="#9a2f20">DRAFT: ${flow.pending} ${flow.pending === 1 ? 'record is' : 'records are'} not settled yet and not counted as screened.</text>`,
    );
    y += LINE;
  }
  parts.push(
    `<text x="${lx}" y="${y}" font-size="11.5">Covers title and abstract screening only. Retrieval, eligibility and included studies follow later.</text>`,
    `<text x="${lx}" y="${y + 17}" font-size="11.5">Adapted from the PRISMA 2020 flow diagram, Page MJ, et al. BMJ 2021;372:n71. CC BY 4.0.</text>`,
  );
  const total = y + 34;
  const summary = `${flow.identified} records identified, ${flow.duplicates} duplicates removed, ${flow.screened} screened, ${flow.excluded} excluded, ${flow.sought} reports sought for retrieval, ${flow.pending} not settled.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 744 ${total}" width="744" height="${total}" role="img" aria-labelledby="flow-title flow-desc" font-family="Arial, Helvetica, sans-serif" font-size="13.5" fill="#16242b"><title id="flow-title">PRISMA 2020 flow, title and abstract screening</title><desc id="flow-desc">${summary}</desc><defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" fill="#1b2b33"/></marker></defs><rect width="744" height="${total}" fill="#fff"/>${parts.join('')}</svg>\n`;
}
