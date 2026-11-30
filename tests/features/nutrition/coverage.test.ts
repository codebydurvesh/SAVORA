import { describe, expect, it } from 'vitest';
import { coverageBand, coverageFraction } from '@/features/nutrition/lib/coverage';

describe('coverageFraction (0-1, clamp only - never divides by 100)', () => {
  it('passes valid fractions through unchanged', () => {
    expect(coverageFraction(0)).toBe(0);
    expect(coverageFraction(0.42)).toBe(0.42);
    expect(coverageFraction(1)).toBe(1);
  });
  it('clamps instead of rescaling and survives garbage', () => {
    expect(coverageFraction(85)).toBe(1); // NOT 0.85: stored values are fractions already
    expect(coverageFraction(-0.3)).toBe(0);
    expect(coverageFraction(NaN)).toBe(0);
    expect(coverageFraction(undefined)).toBe(0);
    expect(coverageFraction('0.5')).toBe(0.5);
  });
  it('bands: >= 0.9 complete, >= 0.6 approximate, otherwise incomplete', () => {
    expect(coverageBand(0.95)).toBe('complete');
    expect(coverageBand(0.9)).toBe('complete');
    expect(coverageBand(0.6)).toBe('approximate');
    expect(coverageBand(0.59)).toBe('incomplete');
  });
});
