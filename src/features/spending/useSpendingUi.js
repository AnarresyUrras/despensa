import { useState } from 'react';
import { today } from '../../utils/dates.js';

export function useSpendingUi() {
  const [spendingMode, setSpendingMode] = useState('purchases');
  const [spendMonth, setSpendMonth] = useState(today().slice(0, 7));
  const [purchaseForm, setPurchaseForm] = useState({
    date: today(), shop: 'Rewe', amount: '', note: ''
  });



  function resetSpendingUi() {
    setSpendingMode('purchases');
    setSpendMonth(today().slice(0, 7));
    setPurchaseForm({ date: today(), shop: 'Rewe', amount: '', note: '' });
  }

  return {
    spendingMode, setSpendingMode, spendMonth, setSpendMonth, purchaseForm, setPurchaseForm,
    resetSpendingUi
  };
}
