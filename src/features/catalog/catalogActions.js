import { assertFormUnchanged } from '../../services/outbox/outboxReview.js';
import { num } from '../../utils/numbers.js';
import { parsePrice } from '../../utils/prices.js';
import { addCatalogProductToStock, catalogPackageMetadata } from '../inventory/catalogStockRules.js';

function catalogPackageFields(size, unit) {
  const metadata = catalogPackageMetadata({ packSize: size, unit });
  return metadata.packSize === null
    ? { packSize: 1, unit: 'Stk', packSizeKnown: false }
    : { packSize: metadata.packSize, unit: metadata.packUnit, packSizeKnown: true };
}
import { recordPrice, removePrice } from './priceRules.js';

export function createCatalogActions({
  supabase,
  catalogForm,
  setCatalogForm,
  offerPrice,
  setOfferPrice,
  setEditing,
  editing = null,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry
}) {

  const addCatalog = e => {
    e.preventDefault();

    if (!catalogForm.name.trim() || !(+catalogForm.usual > 0)) return;

    update(d => d.catalog.push({
      id: crypto.randomUUID(),
      name: catalogForm.name.trim(),
      ...catalogPackageFields(catalogForm.size, catalogForm.unit),
      usualPrice: +catalogForm.usual,
      bestPrice: +catalogForm.usual,
      targetPrice: +catalogForm.target || +catalogForm.usual * 0.8,
      bought8Weeks: 0,
      defaultLocation: catalogForm.location,
      priceHistory: [],
      ean: catalogForm.ean
    }), () => {
      setCatalogForm({
      ...catalogForm,
        name: '', size: '', usual: '', target: '', ean: ''
      });
    }, formRetry('add-catalog', catalogForm));
  };

  const saveCatalog = (id, f) => {
    update(d => {
      const c = d.catalog.find(x => x.id === id);

      assertFormUnchanged(
        editing, 'catalog', id, c
      );

      if (!c) return;
      c.name = f.name.trim() || c.name;
      Object.assign(c, catalogPackageFields(f.packSize, f.unit));
      c.usualPrice = num(f.usualPrice);
      c.bestPrice = num(f.bestPrice);
      c.targetPrice = num(f.targetPrice);
      c.defaultLocation = f.defaultLocation;
    }, () => setEditing(null), formRetry('edit-catalog-' + id, f));
  };

  const addToStock = product => {
    if (supabase) return runInventoryWorkflow('add_catalog_stock', { productId: product.id });
    update(d => {
      const s = addCatalogProductToStock(d, product, 1);
      logMove(d, s, 'in', 1, 'Aus Angebote', 'stock');
    });
  };

  const savePrice = (p, shop) => {
    const key = p.id + '|' + shop;
    const v = parsePrice(offerPrice[key]);
    if (!v) return;

    update(d => recordPrice(d, p, shop, v), () => setOfferPrice(o => ({ ...o, [key]: '' })), formRetry('price-' + key, v));
  };

  const deletePrice = (p, entry) =>
    update(d => removePrice(d, p, entry));

  const deleteCatalog = p => {
    if (!confirm(`„${p.name}“ aus der Beobachtung entfernen?`)) return;
    update(d => {
      d.catalog = d.catalog.filter(x => x.id !== p.id);
    });
  };

  return {
    addCatalog,
    saveCatalog,
    addToStock,
    savePrice,
    deletePrice,
    deleteCatalog
  };
}
