import { fullProductEdit } from './fullProductEdit.js';
import { contextualProductPriceEdit } from './contextualProductPrice.js';
import { effectiveLocationId, InvalidLegacyLocationError, legacyLocationName } from '../../domain/legacyLocationSelection.js';
import { assertFormUnchanged } from '../../services/outbox/outboxReview.js';
import { defaultTranslator } from '../../i18n/index.js';
import { num } from '../../utils/numbers.js';
import { parsePrice } from '../../utils/prices.js';
import { today } from '../../utils/dates.js';
import { inspectCatalogPackageCorrection, normalizedOfferEdit, normalizedOfferObservation, normalizedOfferStockCommand, observeNormalizedOffer } from './normalizedOffers.js';
import { addCatalogProductToStock, catalogPackageMetadata } from '../inventory/catalogStockRules.js';

function catalogPackageFields(size, unit) {
  const metadata = catalogPackageMetadata({ packSize: size, unit });
  return metadata.packSize === null
    ? { packSize: 1, unit: 'Stk', packSizeKnown: false }
    : { packSize: metadata.packSize, unit: metadata.packUnit, packSizeKnown: true };
}
import { recordPrice, removePrice } from './priceRules.js';
import { knownUsualRetailer } from './usualRetailer.js';

export function createCatalogActions({
  supabase,
  dataRef,
  setMessage,
  catalogForm,
  setCatalogForm,
  offerPrice,
  setOfferPrice,
  setEditing,
  editing = null,
  normalizedOffers,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry,
  t = defaultTranslator.t
}) {

  const currentNormalized = () => dataRef?.current?.storageVersion === 2;
  const fail = key => { setMessage(t(key)); return false; };
  const dispatchNormalized = (payload, onSuccess) => {
    if (!normalizedOffers?.ready) return fail('catalog.validation.normalizedUnavailable');
    if (!payload) return fail('catalog.validation.normalizedOffer');
    return runInventoryWorkflow('mutate_normalized_catalog_offer', payload, () => {
      normalizedOffers.refresh();
      onSuccess?.();
    });
  };

  const startNormalizedCatalogEdit = product => {
    if (!normalizedOffers?.ready) return fail('catalog.validation.normalizedUnavailable');
    const observed = observeNormalizedOffer(product);
    if (!observed) return false;
    setEditing({ kind: 'catalog', id: product.id, observed });
  };

  const addCatalog = e => {
    e.preventDefault();
    if (currentNormalized()) {
      const current = dataRef.current;
      const defaultLocationId = effectiveLocationId(catalogForm.defaultLocationId, normalizedOffers?.locations ?? []);
      return dispatchNormalized(normalizedOfferEdit(null, {
        name: catalogForm.name, packSize: catalogForm.size, unit: catalogForm.unit,
        usualPrice: catalogForm.usual, usualRetailer: catalogForm.usualRetailer, targetPrice: catalogForm.target, ean: catalogForm.ean, defaultLocationId
      }, 'product-' + crypto.randomUUID(), normalizedOffers?.locations ?? current.locations, current.retailers), () => {
        setCatalogForm(previous => ({ ...previous, name: '', size: '', usual: '', usualRetailer: '', target: '', ean: '' }));
      });
    }

    if (!catalogForm.name.trim() || !(+catalogForm.usual > 0)) return;
    if (catalogForm.usualRetailer && !knownUsualRetailer(catalogForm.usualRetailer, dataRef.current.retailers)) return fail('catalog.validation.usualRetailer');
    let defaultLocation;
    try {
      const locations = dataRef.current.categories;
      defaultLocation = legacyLocationName(locations, effectiveLocationId(catalogForm.defaultLocationId, locations));
    } catch (error) {
      setMessage(error instanceof InvalidLegacyLocationError ? t('catalog.validation.location') : error.message);
      return false;
    }

    update(d => d.catalog.push({
      id: crypto.randomUUID(),
      name: catalogForm.name.trim(),
      ...catalogPackageFields(catalogForm.size, catalogForm.unit),
      usualPrice: +catalogForm.usual,
      ...(catalogForm.usualRetailer ? { usualRetailer: catalogForm.usualRetailer } : {}),
      bestPrice: +catalogForm.usual,
      targetPrice: +catalogForm.target || +catalogForm.usual * 0.8,
      bought8Weeks: 0,
      defaultLocation,
      priceHistory: [],
      ean: catalogForm.ean
    }), () => {
      setCatalogForm({
      ...catalogForm,
        name: '', size: '', usual: '', usualRetailer: '', target: '', ean: ''
      });
    }, formRetry('add-catalog', catalogForm));
  };

  const saveContextualProductPrice = input => {
    if(!currentNormalized() || !normalizedOffers?.ready) return fail('catalog.validation.normalizedUnavailable');
    const current=dataRef.current;
    const payload=contextualProductPriceEdit(input,current,normalizedOffers.pricing,normalizedOffers.locations??[]);
    if(!payload)return {validationError:t('catalog.contextual.changedOrInvalid')};
    const correction=inspectCatalogPackageCorrection(current,payload);
    if(correction?.error)return {validationError:t(correction.error)};
    if(correction){
      if(correction.expectedStocks.length && !confirm(t('catalog.action.confirmPackageCorrection')))return {cancelled:true};
      payload.expectedStocks=correction.expectedStocks;
    }
    return dispatchNormalized(payload);
  };

  const saveFullProduct = input => {
    if(!currentNormalized() || !normalizedOffers?.ready) return {validationError:t('catalog.validation.normalizedUnavailable')};
    const current=dataRef.current;
    const {payload,error,name}=fullProductEdit(input,current,normalizedOffers.pricing,normalizedOffers.locations??[]);
    if(error)return {validationError:t(error,{name})};
    const correction=inspectCatalogPackageCorrection(current,payload,true);
    if(correction?.error)return {validationError:t(correction.error),blockingStocks:correction.blockingStocks};
    if(correction){
      if(correction.expectedStocks.length && !confirm(t('catalog.action.confirmPackageCorrection')))return {cancelled:true};
      payload.expectedStocks=correction.expectedStocks;
    }
    return dispatchNormalized(payload);
  };

  const saveCatalog = (id, f) => {
    if (currentNormalized()) {
      if (editing?.id !== id || !editing.observed) return fail('catalog.validation.normalizedOffer');
      const payload = normalizedOfferEdit(editing.observed, f, id, normalizedOffers?.locations ?? [], dataRef.current.retailers);
      if (!payload) return { validationError: t('catalog.validation.normalizedOffer') };
      const correction = inspectCatalogPackageCorrection(dataRef.current, payload);
      if (correction?.error) return { validationError: t(correction.error) };
      if (correction) {
        if (correction.expectedStocks.length && !confirm(t('catalog.action.confirmPackageCorrection'))) return;
        payload.expectedStocks = correction.expectedStocks;
      }
      return dispatchNormalized(payload, () => setEditing(null));
    }
    if (f.usualRetailer && (!(num(f.usualPrice) > 0) || !knownUsualRetailer(f.usualRetailer, dataRef.current.retailers,
      dataRef.current.catalog.find(entry => entry.id === id)?.usualRetailer))) return { validationError: t('catalog.validation.usualRetailer') };
    let defaultLocation;
    try {
      defaultLocation = legacyLocationName(dataRef.current.categories, f.defaultLocationId);
    } catch (error) {
      setMessage(error instanceof InvalidLegacyLocationError ? t('catalog.validation.location') : error.message);
      return false;
    }
    update(d => {
      const c = d.catalog.find(x => x.id === id);

      assertFormUnchanged(
        editing, 'catalog', id, c
      );

      if (!c) return;
      c.name = f.name.trim() || c.name;
      Object.assign(c, catalogPackageFields(f.packSize, f.unit));
      c.usualPrice = num(f.usualPrice);
      if (f.usualRetailer && c.usualPrice > 0) c.usualRetailer = f.usualRetailer;
      else if (Object.hasOwn(f, 'usualRetailer') || !(c.usualPrice > 0)) delete c.usualRetailer;
      c.bestPrice = num(f.bestPrice);
      c.targetPrice = num(f.targetPrice);
      c.defaultLocation = defaultLocation;
    }, () => setEditing(null), formRetry('edit-catalog-' + id, f));
  };

  const addToStock = product => {
    if (currentNormalized()) {
      const command = normalizedOfferStockCommand(dataRef.current, product);
      if (!command) return fail('catalog.validation.location');
      return runInventoryWorkflow(command.action, command.payload);
    }
    if (supabase) return runInventoryWorkflow('add_catalog_stock', { productId: product.id });
    update(d => {
      const s = addCatalogProductToStock(d, product, 1);
      logMove(d, s, 'in', 1, 'Aus Angebote', 'stock');
    });
  };

  const savePrice = (p, shop) => {
    const key = p.id + '|' + shop;
    if (currentNormalized()) return dispatchNormalized(normalizedOfferObservation(p, {
      shop, draftPrice: offerPrice[key], id: crypto.randomUUID(), date: today()
    }), () => setOfferPrice(previous => ({ ...previous, [key]: '' })));
    const v = parsePrice(offerPrice[key]);
    if (!v) return;

    update(d => recordPrice(d, p, shop, v), () => setOfferPrice(o => ({ ...o, [key]: '' })), formRetry('price-' + key, v));
  };

  const deletePrice = (p, entry) => currentNormalized() ?
    dispatchNormalized(normalizedOfferObservation(p, { removeId: entry.id })) :
    update(d => removePrice(d, p, entry));

  const deleteCatalog = p => {
    if (!confirm(t('catalog.action.remove', { name: p.name }))) return;
    if (currentNormalized()) {
      const observed = observeNormalizedOffer(p);
      return dispatchNormalized(observed && { id: p.id, ...observed, product: null, offer: null });
    }
    update(d => {
      d.catalog = d.catalog.filter(x => x.id !== p.id);
    });
  };

  return {
    addCatalog,
    startNormalizedCatalogEdit,
    saveCatalog,
    saveContextualProductPrice,
    saveFullProduct,
    addToStock,
    savePrice,
    deletePrice,
    deleteCatalog
  };
}
