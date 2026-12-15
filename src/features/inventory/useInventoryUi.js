import { useState } from 'react';
import { LOC_PANTRY } from '../../constants/locations.js';

export function useInventoryUi() {
  const [stockView, setStockView] = useState('stock');     // 'stock' | 'log'
  const [stockForm, setStockForm] = useState({
    name: '', location: LOC_PANTRY, closed: '1', opened: '0',
    unit: 'Packungen', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: ''
  });
  const [showStockForm, setShowStockForm] = useState(false);
  const [scanned, setScanned] = useState(null); // { ean, name, knownId }
  const [scanQty, setScanQty] = useState('1');
  const [stockCat, setStockCat] = useState('');



  function resetInventoryUi() {
    setStockView('stock');
    setStockForm({ name: '', location: LOC_PANTRY, closed: '1', opened: '0', unit: 'Packungen', expiry: '', min: '0', ean: '', packSize: '', packUnit: '', remainingPercent: '' });
    setShowStockForm(false);
    setScanned(null);
    setScanQty('1');
    setStockCat('');
  }

  return {
    stockView, setStockView, stockForm, setStockForm,
    showStockForm, setShowStockForm, scanned, setScanned,
    scanQty, setScanQty, stockCat, setStockCat,
    resetInventoryUi
  };
}
