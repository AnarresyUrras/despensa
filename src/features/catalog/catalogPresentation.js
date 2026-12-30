import { fmtUnitPrice } from '../../utils/prices.js';

const quantityOptions = { useGrouping: false, maximumSignificantDigits: 17 };

export function catalogPresentation(t, formats) {
  const number = value => Number.isFinite(value)
    ? formats.formatNumber(value, quantityOptions)
    : String(value ?? '');
  const eur = value => formats.formatEur(Number(value || 0));
  return {
    number,
    eur,
    reference: value => value == null ? '–' : eur(value),
    pack: product => product.packSizeKnown === false
      ? t('catalog.detail.unknownPack')
      : t('catalog.detail.packSize', { size: number(product.packSize), unit: product.unit ?? '' }),
    unitPrice: (price, size, unit) => fmtUnitPrice(price, size, unit, (amount, baseUnit) =>
      t('catalog.detail.unitPrice', { price: eur(amount), unit: baseUnit ?? '' }))
  };
}
