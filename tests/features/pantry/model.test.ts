import { describe, expect, it } from 'vitest';
import { PANTRY_SOURCES, PANTRY_STATUSES, PANTRY_UNITS } from '@/features/pantry/data/constants';
import { PANTRY_STATUSES as MODEL_STATUSES, PantryItem } from '@/models/PantryItem';

describe('PantryItem model contract', () => {
  const enumOf = (path: string) => (PantryItem.schema.path(path) as unknown as { options: { enum: readonly string[] } }).options.enum;

  it('the model enums match the feature constants (unit contract, sources, statuses)', () => {
    expect([...enumOf('unit')]).toEqual([...PANTRY_UNITS]);
    expect([...enumOf('source')]).toEqual([...PANTRY_SOURCES]);
    expect([...MODEL_STATUSES]).toEqual([...PANTRY_STATUSES]);
    expect([...MODEL_STATUSES]).toEqual(['active', 'consumed', 'wasted', 'donated']); // ARCHITECTURE section 5: no 'expired'
  });

  it('keeps the ARCHITECTURE section 5 fields and the shopping_list source other features write', () => {
    for (const path of ['user', 'name', 'foodId', 'quantity', 'unit', 'category', 'location', 'purchasedAt', 'expiresAt', 'opened', 'status', 'price', 'notes', 'consumedAt', 'wastedAt', 'wasteReason']) {
      expect(PantryItem.schema.path(path), path).toBeDefined();
    }
    expect(enumOf('source')).toContain('shopping_list');
  });
});
