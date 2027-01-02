import { preparedLitersForPack } from '../../domain/preparedYield.js';
import { stockFreezerBox } from '../../domain/stockFreezerPlacement.js';
import { stockUnitLabel } from '../inventory/inventoryDefaults.js';
import { legacyLocationId } from '../../domain/legacyLocationSelection.js';
import { isUsualRetailerLabel } from './usualRetailer.js';
import { catalogPresentation } from './catalogPresentation.js';
import './productDetail.css';

export function UsualRetailer({ product, t }) {
  return product.usualPrice > 0 && isUsualRetailerLabel(product.usualRetailer)
    ? <small className="ux07-usual-retailer">{t('catalog.detail.usualRetailer', { shop: product.usualRetailer })}</small> : null;
}

export function paidSummary(paid, comparable, t, display) {
  const unit = paid.packUnit === 'pieces' ? 'Stk' : paid.packUnit;
  return t(comparable === false ? 'catalog.detail.lastPaidOtherUnit' : 'catalog.detail.lastPaid', {
    price: display.eur(paid.amountCents / 100),
    packPrice: display.eur(paid.amountCents / paid.packageCount / 100),
    quantity: display.number(paid.packageCount) + ' × ' + display.pack({ packSize: paid.packSize, unit }),
    unitPrice: display.unitPrice(paid.amountCents / paid.packageCount / 100, paid.packSize, unit)
  });
}


// Product identity is canonical even when several placements have different
// display labels, or two entirely different products have identical names.
export const productPlacements = (stock, productId) => (stock ?? []).filter(row => row.productId === productId);

function StockLocations({ product, stock, locations, freezerLayouts, t, formats, display }) {
  const placements = productPlacements(stock, product.id);
  const byId = new Map((locations ?? []).map(location => [location.id, location]));
  const label = id => byId.get(id)?.displayName ?? byId.get(id)?.name;
  const defaultId = product.defaultLocationId ?? (!product.normalizedProduct ? legacyLocationId(locations ?? [], product.defaultLocation) : null);
  const defaultLabel = label(defaultId) ?? (!product.normalizedProduct ? product.defaultLocation : undefined);
  return <section className="catalog-product-placements" aria-label={t('catalog.detail.locations')}>
    <h3>{t('catalog.detail.locations')}</h3>
    {defaultLabel && <p className="muted">{t('catalog.detail.defaultLocation', { name: defaultLabel })}</p>}
    {!placements.length ? <p className="muted">{t('catalog.detail.noPlacements')}</p> : <ul>
      {placements.map(row => {
        const box = stockFreezerBox(freezerLayouts ?? [], row.freezerBoxId);
        const location = box ? t('inventory.stock.freezerPosition', { layout: box.layout.name,
          level: formats.formatNumber(box.compartment.level + 1), compartment: box.compartment.name })
          : label(row.locationId ?? (!product.normalizedProduct ? legacyLocationId(locations ?? [], row.location) : null))
            ?? row.displayLocation ?? row.location ?? t('catalog.detail.unknownLocation');
        return <li key={row.id}>
          <b>{location}</b>
          <span>{t('catalog.detail.placementCounts', { closed: display.number(row.closed), opened: display.number(row.opened), unit: stockUnitLabel(row.unit ?? '', t) })}</span>
          {row.min > 0 && <small className="muted">{t('catalog.detail.restockMinimum', { count: display.number(row.min) })}</small>}
        </li>;
      })}
    </ul>}
  </section>;
}

// Shared read model for the product panel in Offers and the contextual modal in
// Stock. Never calculates a unit price from a fallback package size or unknown
// unit. History updates remain separate, explicit workflows.
export function CatalogProductSummary({ product: p, stock, locations, freezerLayouts, t, formats, showPackage = false, showUnavailableUnitRate = false }) {
  const display = catalogPresentation(t, formats);
  const validPack = p.packSizeKnown !== false && Number.isFinite(p.packSize) && p.packSize > 0 && ['g', 'ml', 'Stk'].includes(p.unit);
  const validUnitPrice = Number.isFinite(p.usualPrice) && p.usualPrice > 0 && validPack;
  const reference = price => display.reference(Number.isFinite(price) && price > 0 ? price : null);
  const yieldLiters=preparedLitersForPack(p.normalizedProduct);
  return <div className="catalog-product-summary">
    {showPackage && <p className="muted catalog-product-package">{display.pack({ ...p, packSizeKnown: validPack })}</p>}
    <div className="ux07-price-summary">
      <div><small>{t(p.usualEstimated ? 'catalog.detail.estimatedUsual' : 'catalog.detail.usualPrice')}</small><strong>{reference(p.usualPrice)}</strong><UsualRetailer product={p} t={t}/></div>
      <div><small>{t('catalog.detail.targetPrice')}</small><strong>{reference(p.targetPrice)}</strong></div>
      <div><small>{t('catalog.detail.bestPrice')}</small><strong>{reference(p.bestPrice)}</strong>{p.bestPrice > 0 && !p.priceHistory?.length && !p.lastPaid && <small className="ux07-reference-price">{t('catalog.detail.referencePrice')}</small>}</div>
    </div>
    {(validUnitPrice || showUnavailableUnitRate) && <p className="muted">{t('catalog.detail.usualUnitPrice', { price: validUnitPrice ? display.unitPrice(p.usualPrice, p.packSize, p.unit) : '–' })}</p>}
    {p.lastPaid && <p className="muted">{paidSummary(p.lastPaid, p.lastPaidComparable, t, display)}</p>}
    {Number.isFinite(p.averageItemGrams) && p.averageItemGrams > 0 && <p className="muted catalog-product-package">{t('catalog.detail.averageItemWeight', { weight: display.number(p.averageItemGrams) })}</p>}
    {yieldLiters !== null && <p className="muted catalog-product-package">{t('catalog.detail.preparedYield',{liters:display.number(yieldLiters)})}</p>}
    {stock !== undefined && <StockLocations product={p} stock={stock} locations={locations} freezerLayouts={freezerLayouts} t={t} formats={formats} display={display}/>}
  </div>;
}
