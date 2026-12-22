export interface Agreement {
  n: number;
  observed: number;
  expected: number;
  /** null when kappa is not defined: no pairs, or both reviewers used one identical category. */
  kappa: number | null;
  standardError: number | null;
  interval: [number, number] | null;
}

/**
 * Cohen's kappa for a square table (rows: reviewer 1, columns: reviewer 2), with the large-sample
 * standard error of Fleiss, Cohen and Everitt (1969) as documented for SAS PROC FREQ. See
 * docs/methods.md for the formula and sources.
 */
export function cohenKappa(table: readonly (readonly number[])[]): Agreement {
  const n = table.flat().reduce((a, b) => a + b, 0);
  if (n === 0)
    return { n, observed: NaN, expected: NaN, kappa: null, standardError: null, interval: null };
  const p = table.map((row) => row.map((count) => count / n));
  const row = p.map((r) => r.reduce((a, b) => a + b, 0));
  const col = p.map((_, j) => p.reduce((sum, r) => sum + r[j]!, 0));
  const observed = p.reduce((sum, r, i) => sum + r[i]!, 0);
  const expected = row.reduce((sum, r, i) => sum + r * col[i]!, 0);
  if (1 - expected < 1e-12)
    return { n, observed, expected, kappa: null, standardError: null, interval: null };

  const kappa = (observed - expected) / (1 - expected);
  let a = 0;
  let b = 0;
  p.forEach((r, i) =>
    r.forEach((pij, j) => {
      if (i === j) a += pij * (1 - (row[i]! + col[i]!) * (1 - kappa)) ** 2;
      else b += pij * (col[i]! + row[j]!) ** 2;
    }),
  );
  b *= (1 - kappa) ** 2;
  const c = (kappa - expected * (1 - kappa)) ** 2;
  const standardError = Math.sqrt(Math.max(0, a + b - c) / ((1 - expected) ** 2 * n));
  const half = 1.959963984540054 * standardError;
  return {
    n,
    observed,
    expected,
    kappa,
    standardError,
    interval: [Math.max(-1, kappa - half), Math.min(1, kappa + half)],
  };
}

export function kappaText({ kappa, standardError, interval }: Agreement): string {
  if (kappa === null || !interval) return 'not defined, because all decisions fall in one category';
  // With perfect agreement, or one reviewer always choosing the same, the formula gives an error of
  // 0. An interval without width would look like certainty.
  return (standardError ?? 0) < 1e-6
    ? `${kappa.toFixed(2)} (no confidence interval: the standard error is 0 for this table)`
    : `${kappa.toFixed(2)} (95% CI ${interval[0].toFixed(2)} to ${interval[1].toFixed(2)})`;
}
