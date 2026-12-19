import { useState } from 'react';

export function useNavigationUi() {
  const [tab, setTab] = useState('home');
  const [search, setSearch] = useState('');
  const [scanTarget, setScanTarget] = useState(null); // 'stock' | 'catalog'



  function resetNavigationUi({ preserveTab = false } = {}) {
    if (!preserveTab) setTab('home');
    setSearch('');
    setScanTarget(null);
  }

  return {
    tab, setTab, search, setSearch,
    scanTarget, setScanTarget, resetNavigationUi
  };
}
