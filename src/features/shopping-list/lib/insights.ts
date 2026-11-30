export interface TripRow {
  name: string;
  /** ISO date of the trip */
  date: string;
  estimated: number;
  actual: number;
}

export interface Accuracy {
  /** trips with both an estimate and a real total */
  n: number;
  /** mean absolute percentage error of the estimate vs what was paid (0.08 = 8%), null without data */
  meanAbsPctError: number | null;
  /**
   * Calibration factor: EWMA (alpha 0.4, oldest -> newest) of actual / estimate, clamped to [0.5, 2].
   * Only trusted with >= 3 trips, otherwise 1.
   */
  factor: number;
  trend: TripRow[];
}

/** How good were our estimates? `trips` in any order; only rows with estimate > 0 and actual > 0 count. */
export function computeAccuracy(trips: TripRow[]): Accuracy {
  const rows = trips.filter((t) => t.estimated > 0 && t.actual > 0).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (rows.length === 0) return { n: 0, meanAbsPctError: null, factor: 1, trend: [] };
  const mape = rows.reduce((s, r) => s + Math.abs(r.actual - r.estimated) / r.actual, 0) / rows.length;
  let ewma = rows[0].actual / rows[0].estimated;
  for (const r of rows.slice(1)) ewma = 0.4 * (r.actual / r.estimated) + 0.6 * ewma;
  const factor = rows.length >= 3 ? Math.min(2, Math.max(0.5, ewma)) : 1;
  return { n: rows.length, meanAbsPctError: Math.round(mape * 1000) / 1000, factor: Math.round(factor * 1000) / 1000, trend: rows.slice(-8) };
}
