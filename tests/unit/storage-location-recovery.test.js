import { describe, expect, it } from 'vitest';
import { planStorageLocationMigration } from '../../src/domain/storageLocations.js';

const snapshot = stock => ({ categories: [], stock, catalog: [], kitchenLayouts: [] });

describe('legacy stock location recovery', () => {
  it('recovers exact labels deterministically without duplicating locations', async () => {
    const stock = [
      { id: 's1', location: 'Schrank 1' },
      { id: 's2', location: 'Pantry' },
      { id: 's3', location: 'Pantry' }
    ];
    const result = await planStorageLocationMigration(snapshot(stock));
    const reversed = await planStorageLocationMigration(snapshot([...stock].reverse()));
    expect(result.unresolved).toEqual([]);
    expect(result.locations).toEqual(reversed.locations);
    expect(result.locations.map(x => x.customName)).toEqual(['Pantry', 'Schrank 1']);
    expect(result.stockBindings[1].locationId).toBe(result.stockBindings[2].locationId);
    expect(result.locationMappings).toEqual([]);
  });

  it('does not guess missing labels or explicit unknown IDs', async () => {
    const result = await planStorageLocationMigration(snapshot([
      { id: 's1', location: '' },
      { id: 's2', location: 'Pantry', locationId: 'missing' }
    ]));
    expect(result.locations).toEqual([]);
    expect(result.unresolved.map(x => x.reason)).toEqual(['missing-name', 'unknown-id']);
  });

  it('does not invent locations when categories already exist', async () => {
    const result = await planStorageLocationMigration({
      ...snapshot([{ id: 's1', location: 'Pantry' }]),
      categories: [{ id: 'cat:schrank-1', name: 'Schrank 1' }]
    });
    expect(result.unresolved.map(x => x.reason)).toEqual(['unknown-name']);
  });
});
