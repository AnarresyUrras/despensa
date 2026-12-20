import { useState } from 'react';

export function useCatalogUi() {
  const [catalogForm, setCatalogForm] = useState({
    name: '', size: '', unit: 'g', usual: '', target: '',
    defaultLocationId: '', ean: ''
  });
  const [offerPrice, setOfferPrice] = useState({}); // key: `${id}|${shop}`
  const [openHistory, setOpenHistory] = useState({});



  function resetCatalogUi() {
    setCatalogForm({ name: '', size: '', unit: 'g', usual: '', target: '', defaultLocationId: '', ean: '' });
    setOfferPrice({});
    setOpenHistory({});
  }

  return {
    catalogForm, setCatalogForm, offerPrice, setOfferPrice,
    openHistory, setOpenHistory, resetCatalogUi
  };
}
