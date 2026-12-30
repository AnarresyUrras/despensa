import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ScannedStockReview } from '../../src/features/inventory/ScannedStockReview.jsx';

const pantry = 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be';
const scanned = { normalized: true, productId: 'product-5c0d317a-bef2-4c7b-80f7-2e6efb959229',
  knownId: null, ean: '4070308151748', name: 'Hafer', packSize: 400, packUnit: 'g' };
const props = overrides => ({
  scanned, effectiveScanLocationId: pantry, setScanLocationId: vi.fn(),
  locations: [{ id: pantry, name: 'Schrank 1' }], scanQty: '3', setScanQty: vi.fn(),
  setScanned: vi.fn(), saveScanned: vi.fn(), connection: { available: true }, ...overrides
});
afterEach(cleanup);

describe('the v2 barcode review', () => {
  it('lets a known catalog product use an explicit destination without editing its packaging or consumption rules', () => {
    const p = props();
    render(<ScannedStockReview {...p}/>);
    const dest = screen.getByRole('combobox');
    expect(dest.value).toBe(pantry);
    expect(screen.getByText('Katalogprodukt')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Food Facts' })).toBeNull();
    expect(screen.getAllByRole('spinbutton')).toHaveLength(1);
    fireEvent.submit(screen.getByRole('group'));
    expect(p.saveScanned).toHaveBeenCalledWith(undefined);
  });

  it('keeps new packaging editable but does not enable saving to a vanished location', () => {
    const p = props({ scanned: { ...scanned, productId: null }, locations: [] });
    render(<ScannedStockReview {...p}/>);
    expect(screen.getAllByRole('combobox')).toHaveLength(2);
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Open Food Facts' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ODbL 1.0' })).toBeTruthy();
    expect(within(screen.getByRole('group')).getByRole('button', { name: 'Im Bestand speichern' }).disabled).toBe(true);
    expect(p.saveScanned).not.toHaveBeenCalled();
  });
});
