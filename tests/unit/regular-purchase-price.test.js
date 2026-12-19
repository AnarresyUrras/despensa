import { describe, expect, it } from 'vitest';
import { calculateRegularPurchasePrice } from '../../src/domain/regularPurchasePrice.js';

describe('calculateRegularPurchasePrice', () => {
  it('weights prices by physical quantity', () => {
    expect(calculateRegularPurchasePrice([
      { amountCents: 240, quantity: 2, onOffer: false },
      { amountCents: 180, quantity: 1, onOffer: false }
    ])).toBe(140);
  });

  it('excludes promotions and unknown promotion status', () => {
    expect(calculateRegularPurchasePrice([
      { amountCents: 180, quantity: 1, onOffer: false },
      { amountCents: 99, quantity: 1, onOffer: true },
      { amountCents: 80, quantity: 1 }
    ])).toBe(180);
  });

  it('returns no reference when no regular purchases exist', () => {
    expect(calculateRegularPurchasePrice([])).toBeNull();
    expect(calculateRegularPurchasePrice([
      { amountCents: 99, quantity: 1, onOffer: true }
    ])).toBeNull();
  });

  it('supports fractional physical quantities without rounding intermediate prices', () => {
    expect(calculateRegularPurchasePrice([
      { amountCents: 75, quantity: 0.5, onOffer: false },
      { amountCents: 200, quantity: 1.25, onOffer: false }
    ])).toBeCloseTo(275 / 1.75);
  });

  it.each([
    { amountCents: -1, quantity: 1 },
    { amountCents: 1.5, quantity: 1 },
    { amountCents: 100, quantity: 0 },
    { amountCents: 100, quantity: Infinity }
  ])('rejects invalid regular observations: %j', observation => {
    expect(() => calculateRegularPurchasePrice([
      { ...observation, onOffer: false }
    ])).toThrow(TypeError);
  });

  it('rejects unsafe accumulated monetary totals', () => {
    expect(() => calculateRegularPurchasePrice([
      { amountCents: Number.MAX_SAFE_INTEGER, quantity: 1, onOffer: false },
      { amountCents: 1, quantity: 1, onOffer: false }
    ])).toThrow(RangeError);
  });
});
