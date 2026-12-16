import { Search, History, House } from 'lucide-react';
import { Button } from './Button.jsx';

export const SearchBox = ({ placeholder, search, setSearch }) => (
  <div className="search">
    <Search size={16} aria-hidden="true"/>
    <input
      placeholder={placeholder}
      aria-label={placeholder || 'Suchen'}
      value={search}
      onChange={e => setSearch(e.target.value)}
    />
  </div>
);

export const InventoryViewSwitch = ({ view, setView, logCount, resetSearch = true, setSearch, showLayout = false, showKitchen = false }) => (
  <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
    <Button
      variant={view === 'stock' ? 'primary' : 'secondary'}
      aria-pressed={view === 'stock'}
      onClick={() => { setView('stock'); if (resetSearch) setSearch(''); }}
    >
      Bestand
    </Button>
    {showLayout && <Button variant={view === 'layout' ? 'primary' : 'secondary'} aria-pressed={view === 'layout'}
      onClick={() => { setView('layout'); if (resetSearch) setSearch(''); }}>Lagerorte</Button>}
    <Button
      variant={view === 'log' ? 'primary' : 'secondary'}
      aria-pressed={view === 'log'}
      onClick={() => { setView('log'); if (resetSearch) setSearch(''); }}
    >
      <History size={16}/> Bewegungen ({logCount})
    </Button>
    {showKitchen && <Button variant={view === 'kitchen' ? 'primary' : 'secondary'} aria-pressed={view === 'kitchen'}
      onClick={() => setView('kitchen')}><House size={18} aria-hidden="true"/> Meine Küche</Button>}
  </div>
);
