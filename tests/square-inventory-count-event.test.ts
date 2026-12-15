import { describe, it, expect } from 'vitest';
import { parseSquareInventoryCountEvent } from '@/lib/square/inventory-count-event';

const row = (overrides: Record<string, unknown> = {}) => ({
  catalog_object_id: 'VAR_CANONICAL_00000000001',
  catalog_object_type: 'ITEM_VARIATION',
  location_id: 'LOCATION_CANONICAL_001',
  state: 'IN_STOCK',
  quantity: '4',
  calculated_at: '2026-12-04T15:00:00Z',
  ...overrides,
});

describe('Square inventory.count.updated payload safety', () => {
  it('parses the documented inventory_counts array, not the enclosing data.object as a single count', () => {
    const rows = parseSquareInventoryCountEvent({ inventory_counts: [row(), row({
      catalog_object_id: 'VAR_CANONICAL_00000000002',
      quantity: '0',
    })] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      variationId: 'VAR_CANONICAL_00000000001',
      locationId: 'LOCATION_CANONICAL_001',
      quantity: 4,
      state: 'IN_STOCK',
    });
    expect(rows[1].quantity).toBe(0);
  });

  it('does not invent zero when Square omits quantity, variation, or location', () => {
    expect(() => parseSquareInventoryCountEvent({ catalog_object_id: 'VAR', quantity: '4' }))
      .toThrow('SQUARE_INVENTORY_COUNTS_ARRAY_REQUIRED');
    expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ quantity: undefined })] }))
      .toThrow('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
    expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ location_id: '' })] }))
      .toThrow('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
    expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ catalog_object_id: '' })] }))
      .toThrow('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
  });

  it('rejects fractional, nonnumeric, and unsafe quantities instead of silently truncating', () => {
    for (const quantity of ['1.5', 'a2', '1e3', '9007199254740992']) {
      expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ quantity })] }))
        .toThrow();
    }
  });

  it('preserves negative counts and non-IN_STOCK state changes as reconciliation warnings', () => {
    const rows = parseSquareInventoryCountEvent({ inventory_counts: [
      row({ quantity: '-6' }),
      row({ state: 'WASTE', quantity: '2' }),
    ] });
    expect(rows.map(x => x.quantity)).toEqual([-6, 2]);
    expect(rows[1].state).toBe('WASTE');
  });

  it('rejects missing and invalid provider timestamps', () => {
    expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ calculated_at: null })] }))
      .toThrow('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
    expect(() => parseSquareInventoryCountEvent({ inventory_counts: [row({ calculated_at: 'not-a-date' })] }))
      .toThrow('SQUARE_INVENTORY_COUNT_FIELDS_INVALID');
  });
});
