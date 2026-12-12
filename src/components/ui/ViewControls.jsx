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

export const InventoryViewSwitch = ({ view, setView, logCount, resetSearch = true, setSearch, showLayout = false }) => (
  <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
    <button
      type="button"
      className={view === 'stock' ? 'primary' : 'secondary'}
      onClick={() => { setView('stock'); if (resetSearch) setSearch(''); }}
    >
      Bestand
    </button>
    {showLayout && <button type="button" className={view === 'layout' ? 'primary' : 'secondary'}
      onClick={() => { setView('layout'); if (resetSearch) setSearch(''); }}>Lagerorte</button>}
    <button
      type="button"
      className={view === 'log' ? 'primary' : 'secondary'}
      onClick={() => { setView('log'); if (resetSearch) setSearch(''); }}
    >
      <History size={16}/> Bewegungen ({logCount})
    </button>
  </div>
);
