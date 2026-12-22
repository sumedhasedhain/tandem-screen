import { activeRecords, conflictsOf } from '../core/outcome.ts';
import type { Decision, Review } from '../core/types.ts';

const HEIGHT = 58;
const RAILS = [17, 43];
const REACH = 11;

/**
 * The tandem strip: one rail for each reviewer, one mark for each record, in list order. Include
 * stands above the rail, exclude hangs below it, maybe sits on it. The text beside it carries the
 * same numbers, so the canvas is decoration for assistive technology.
 */
export function drawStrip(canvas: HTMLCanvasElement, review: Review, current: number) {
  const ctx = canvas.getContext('2d');
  const width = canvas.clientWidth;
  if (!ctx || !width) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = HEIGHT * scale;
  ctx.scale(scale, scale);
  // Reading the custom property itself would give "light-dark(...)"; a real property is resolved.
  const css = getComputedStyle(canvas);
  const color = (name: string) => {
    canvas.style.color = `var(${name})`;
    return css.color;
  };
  const records = activeRecords(review);
  const step = width / Math.max(records.length, 1);
  const bar = Math.max(1, Math.min(7, step * 0.7));
  const x = (i: number) => i * step + (step - bar) / 2;

  const rail = (y: number, of: (id: number) => Decision | null | undefined) => {
    ctx.fillStyle = color('--strip-rule');
    ctx.fillRect(0, y - 0.5, width, 1);
    records.forEach((r, i) => {
      const d = of(r.id);
      if (!d) return;
      ctx.fillStyle = color(`--${d}`);
      if (d === 'maybe') ctx.fillRect(x(i), y - 3, bar, 6);
      else ctx.fillRect(x(i), d === 'include' ? y - REACH : y, bar, REACH);
    });
  };
  rail(RAILS[0]!, (id) => review.mine.get(id)?.decision);

  if (review.project.partner) {
    ctx.fillStyle = color('--ink');
    const index = new Map(records.map((r, i) => [r.id, i]));
    for (const c of conflictsOf(review)) {
      if (review.resolutions.has(c.id)) continue;
      ctx.fillRect(x(index.get(c.id)!) + bar / 2 - 0.5, RAILS[0]!, 1, RAILS[1]! - RAILS[0]!);
    }
    rail(RAILS[1]!, (id) => review.partner.get(id)?.decision);
  } else {
    // Sealed: a dashed rail, whatever the other reviewer may have done.
    ctx.strokeStyle = color('--strip-rule');
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(0, RAILS[1]!);
    ctx.lineTo(width, RAILS[1]!);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (current >= 0) {
    ctx.fillStyle = color('--ink');
    const cx = x(current) + bar / 2;
    ctx.fillRect(cx - 1, 0, 2, RAILS[0]! + REACH + 2);
    ctx.beginPath();
    ctx.moveTo(cx - 5, 0);
    ctx.lineTo(cx + 5, 0);
    ctx.lineTo(cx, 6);
    ctx.fill();
  }
}
