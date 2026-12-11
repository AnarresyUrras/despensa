import { useState } from 'react';

export function useShoppingUi() {
  const [shoppingName, setShoppingName] = useState('');



  function resetShoppingUi() {
    setShoppingName('');
  }

  return {
    shoppingName, setShoppingName, resetShoppingUi
  };
}
