import { defaultTranslator } from '../../i18n/index.js';
import { effectiveLocationId, legacyLocationName } from '../../domain/legacyLocationSelection.js';
import { num } from '../../utils/numbers.js';
import { defaultStock } from './stockRules.js';
import { normalizePackageMetadata } from './stockPackageRules.js';
import { stockPackageFromForm } from './stockPackageForm.js';
import { lookupEan } from '../../services/openFoodFacts.js';
import { findBarcodeProduct, normalizedBarcodeStock, pantryBarcodeLocations } from './normalizedBarcodeStock.js';

export function createBarcodeActions({
  supabase,
  captureScope,
  isCurrentScope,
  scanTarget,
  setScanTarget,
  setMessage,
  dataRef,
  scanLocationId,
  setScanned,
  setScanQty,
  setShowStockForm,
  setStockForm,
  setCatalogForm,
  onCatalogBarcodeMatch,
  scanned,
  scanQty,
  adjustInventory,
  runInventoryWorkflow,
  update,
  logMove,
  formRetry,
  onStockSaved,
  t = defaultTranslator.t
}) {

  async function handleScan(ean) {
    const scope = captureScope();
    if (!isCurrentScope(scope)) return;
    const target = scanTarget;
    setScanTarget(null);
    setMessage(t(target === 'stock' ? 'inventory.scan.lookup' : 'catalog.scan.lookup', { code: ean }));

    const data = dataRef.current;
    const normalized = target === 'stock' && Boolean(supabase) && data.storageVersion === 2;
    const known = normalized ? findBarcodeProduct(data, ean) : data.stock.find(s => s.ean === ean);

    if (target === 'stock') {
      const locationId = effectiveLocationId(scanLocationId,
        normalized ? pantryBarcodeLocations(data.locations) : data.categories);
      const info = known ? null : await lookupEan(ean);
      if (!isCurrentScope(scope)) return;
      const name = known?.name || info?.name || '';

      if (name) {
        const packageMetadata = normalizePackageMetadata(
          (known && normalized ? { ...known, packUnit: known.packUnit === 'pieces' ? 'Stk' : known.packUnit } : known) || {
            packSize: info?.size,
            packUnit: info?.unit
          }
        );

        setScanned({
          ean,
          name,
          knownId: normalized ? null : known?.id || null,
          ...(normalized ? { normalized: true, productId: known?.id ?? null } : {}),
          ...packageMetadata
        });
        setScanQty('1');
        setShowStockForm(false);
        setMessage(
          known
            ? t(normalized ? 'inventory.scan.knownCatalog' : 'inventory.scan.known', { name })
            : t('inventory.scan.recognized', { name })
        );
      } else {
        // Lesen/Erkennen fehlgeschlagen -> Formular zum manuellen Eintragen öffnen
        setScanned(null);
        setStockForm(f => ({
          ...f,
          name: '',
          ean,
          locationId,
          ...(normalized ? { closed: '1', opened: '0', min: '0', expiry: '', unit: 'Packungen' } : {}),
          packSize: null,
          packUnit: null,
          remainingPercent: '',
          openedRemaining: null,
          remainingEstimated: false,
          ...(f.consumptionDraft !== undefined ? { consumptionDraft: null } : {})
        }));
        setShowStockForm(true);
        setMessage(t('inventory.scan.notFound', { code: ean }));
      }
      return;
    }

    const revealCatalogMatch = snapshot => {
      if (!supabase || snapshot.storageVersion !== 2) return false;
      const product = findBarcodeProduct(snapshot, ean);
      if (!product) return false;
      onCatalogBarcodeMatch?.(product);
      setMessage(t('catalog.scan.existing', { name: product.name }));
      return true;
    };
    if (revealCatalogMatch(data)) return;
    const info = await lookupEan(ean);
    if (!isCurrentScope(scope)) return;
    const current = dataRef.current;
    // Another member might have added the same product during the lookup.
    if (revealCatalogMatch(current)) return;
    const locations = supabase && current.storageVersion === 2
      ? pantryBarcodeLocations(current.locations)
      : current.categories;
    setCatalogForm(f => ({
      ...f,
      defaultLocationId: effectiveLocationId(f.defaultLocationId, locations),
      name: info?.name || f.name,
      size: info?.size ? String(info.size) : '',
      unit: info?.unit || 'g',
      ean
    }));
    setMessage(
      info
        ? t('catalog.scan.recognized')
        : t('catalog.scan.notFound', { code: ean })
    );
  }

  // Gescanntes Produkt speichern (neu oder zu vorhandenem Produkt addieren)
  const saveScanned = consumptionRuleChange => {
    if (!scanned) return;
    if (supabase && dataRef.current.storageVersion === 2) {
      if (!scanned.normalized || consumptionRuleChange) {
        setMessage(t(scanned.normalized ? 'inventory.scan.consumptionUnavailable' : 'inventory.scan.productChanged'));
        return false;
      }
      try {
        const [action, payload] = normalizedBarcodeStock(dataRef.current, scanLocationId, scanned, scanQty, t);
        return runInventoryWorkflow(action, payload, () => {
          setMessage(t('inventory.scan.saved', { name: scanned.name }));
          onStockSaved?.();
          setScanned(null);
        });
      } catch (error) {
        setMessage(error.message);
        return false;
      }
    }
    if (scanned.normalized) {
      setMessage(t('inventory.scan.productChanged'));
      return false;
    }
    if (consumptionRuleChange && (!supabase || scanned.knownId)) {
      setMessage(t('inventory.scan.consumptionUnavailable'));
      return false;
    }

    let packageMetadata;

    if (!scanned.knownId) {
      try {
        packageMetadata = stockPackageFromForm({
          packSize: scanned.packSize,
          packUnit: scanned.packUnit,
          opened: 0,
          remainingPercent: ''
        }, null, t);
      } catch (error) {
        setMessage(error.message);
        return false;
      }
    }
    const n = Math.max(1, Math.round(num(scanQty)) || 1);
    let loc;
    if (!scanned.knownId) {
      try {
        const locations = dataRef.current.categories;
        loc = legacyLocationName(locations, effectiveLocationId(scanLocationId, locations));
      } catch (error) {
        setMessage(error.message);
        return false;
      }
    }
    if (supabase && scanned.knownId) {
      return adjustInventory(scanned.knownId, 'closed', n, () => {
        setMessage(t('inventory.scan.saved', { name: scanned.name }));
        onStockSaved?.();
        setScanned(null);
      });
    }

    if (supabase) {
      const stock = {
        ...defaultStock(scanned.name, loc),
        ...packageMetadata,
        closed: n,
        ean: scanned.ean
      };
      return runInventoryWorkflow('create_stock', { stock, ...(consumptionRuleChange ? { consumptionRuleChange } : {}) }, () => {
        setMessage(t('inventory.scan.saved', { name: scanned.name }));
        onStockSaved?.();
        setScanned(null);
      });
    }
    update(d => {
      if (scanned.knownId) {
        const st = d.stock.find(x => x.id === scanned.knownId);
        if (st) {
          st.closed += n;
          logMove(d, st, 'in', n, 'Gescannt', 'stock');
        }
      } else {
        const st = {
        ...defaultStock(scanned.name, loc),
        ...packageMetadata,
        closed: n,
        ean: scanned.ean
      };
        d.stock.push(st);
        logMove(d, st, 'in', n, 'Neues Produkt (Barcode)', 'stock');
      }
    }, () => {
      setMessage(t('inventory.scan.saved', { name: scanned.name }));
      onStockSaved?.();
      setScanned(null);
    }, formRetry('scan-stock', [scanned, scanQty, loc]));
  };

  return {
    handleScan,
    saveScanned
  };
}
