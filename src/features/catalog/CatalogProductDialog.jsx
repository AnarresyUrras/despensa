import { useId } from 'react';
import { X } from 'lucide-react';
import { ModalSurface } from '../../components/ui/ModalSurface.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { ProductPriceHistory } from '../pricing/PriceAnalysis.jsx';
import { CatalogProductSummary } from './CatalogProductSummary.jsx';

export function CatalogProductDialog({ product, fallbackName, stock, locations, freezerLayouts, priceHistory,
  priceHistoryDate, renderPriceEditor, renderProductEditor, initiallyOpen, onEditPlacement, busy, onClose, getReturnFocus, t, formats }) {
  const heading = useId();
  return <ModalSurface labelledBy={heading} onClose={onClose} closeDisabled={busy} getReturnFocus={getReturnFocus}
    className="catalog-product-dialog">
    <div className="modal-heading">
      <h2 id={heading}>{product?.name ?? fallbackName}</h2>
      <Button data-modal-initial-focus variant="secondary" disabled={busy} onClick={onClose}>
        <X size={16} aria-hidden="true"/> {t('catalog.price.close')}
      </Button>
    </div>
    {!product ? <p role="status">{t('catalog.detail.unavailable')}</p> : <>
      <CatalogProductSummary product={product} stock={stock} locations={locations} freezerLayouts={freezerLayouts}
        showPackage t={t} formats={formats}/>
      {renderProductEditor ? renderProductEditor(product,{initiallyOpen,locations,onEditPlacement,onCancel:initiallyOpen?onClose:undefined}) : renderPriceEditor?.(product)}
      {product.normalizedProduct && priceHistory !== undefined && <ProductPriceHistory product={product}
        observations={priceHistory} end={priceHistoryDate} t={t} formats={formats}/>}
      {!product.normalizedProduct && <details className="catalog-product-history">
        <summary>{t('catalog.history.heading')}</summary>
        {!product.priceHistory?.length ? <p className="muted">{t('catalog.history.empty')}</p> : <ul>
          {[...product.priceHistory].reverse().map((row, index) => <li key={row.id ?? index}>
            <span>{row.shop ?? '–'} · {formats.formatDate(row.date)}</span>
            <strong>{formats.formatEur(row.price)}</strong>
          </li>)}
        </ul>}
      </details>}
    </>}
  </ModalSurface>;
}
