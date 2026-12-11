import { useState } from 'react';
import { today } from '../../utils/dates.js';

export function useSpendingUi() {
  const [spendMonth, setSpendMonth] = useState(today().slice(0, 7));
  const [purchaseForm, setPurchaseForm] = useState({
    date: today(), shop: 'Rewe', amount: '', note: ''
  });



  function resetSpendingUi() {
    setSpendMonth(today().slice(0, 7));
    setPurchaseForm({ date: today(), shop: 'Rewe', amount: '', note: '' });
  }

  return {
    spendMonth, setSpendMonth, purchaseForm, setPurchaseForm,
    resetSpendingUi
  };
}
