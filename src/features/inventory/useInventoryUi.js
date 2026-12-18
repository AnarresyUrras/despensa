import { useState } from 'react';

export function useInventoryUi() {
  const [stockView, setStockView] = useState('stock');     // 'stock' | 'log'
  const [stockForm, setStockForm] = useState({
    name: '', locationId: '', closed: '1', opened: '0',
    unit: 'Packungen', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: ''
  });
  const [showStockForm, setShowStockForm] = useState(false);
  const [scanned, setScanned] = useState(null); // { ean, name, knownId }
  const [scanQty, setScanQty] = useState('1');
  const [scanLocationId, setScanLocationId] = useState('');



  function resetInventoryUi() {
    setStockView('stock');
    setStockForm({ name: '', locationId: '', closed: '1', opened: '0', unit: 'Packungen', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: '' });
    setShowStockForm(false);
    setScanned(null);
    setScanQty('1');
    setScanLocationId('');
  }

  return {
    stockView, setStockView, stockForm, setStockForm,
    showStockForm, setShowStockForm, scanned, setScanned,
    scanQty, setScanQty, scanLocationId, setScanLocationId,
    resetInventoryUi
  };
}
