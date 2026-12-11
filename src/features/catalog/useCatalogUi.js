import { useState } from 'react';
import { LOC_PANTRY } from '../../constants/locations.js';

export function useCatalogUi() {
  const [catalogForm, setCatalogForm] = useState({
    name: '', size: '', unit: 'g', usual: '', target: '',
    location: LOC_PANTRY, ean: ''
  });
  const [offerPrice, setOfferPrice] = useState({}); // key: `${id}|${shop}`
  const [openHistory, setOpenHistory] = useState({});



  function resetCatalogUi() {
    setCatalogForm({ name: '', size: '', unit: 'g', usual: '', target: '', location: LOC_PANTRY, ean: '' });
    setOfferPrice({});
    setOpenHistory({});
  }

  return {
    catalogForm, setCatalogForm, offerPrice, setOfferPrice,
    openHistory, setOpenHistory, resetCatalogUi
  };
}
