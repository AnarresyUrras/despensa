import React from 'react';
import { Search, History } from 'lucide-react';

export const SearchBox = ({ placeholder, search, setSearch }) => (
  <div className="search">
    <Search size={16}/>
    <input
      placeholder={placeholder}
      value={search}
      onChange={e => setSearch(e.target.value)}
    />
  </div>
);

export const InventoryViewSwitch = ({ view, setView, logCount, resetSearch = true, setSearch }) => (
  <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
    <button
      type="button"
      className={view === 'stock' ? 'primary' : 'secondary'}
      onClick={() => { setView('stock'); if (resetSearch) setSearch(''); }}
    >
      Bestand
    </button>
    <button
      type="button"
      className={view === 'log' ? 'primary' : 'secondary'}
      onClick={() => { setView('log'); if (resetSearch) setSearch(''); }}
    >
      <History size={16}/> Bewegungen ({logCount})
    </button>
  </div>
);
