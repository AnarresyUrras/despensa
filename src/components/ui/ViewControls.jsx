import { Search, History, House } from 'lucide-react';
import { Button } from './Button.jsx';
import { defaultFormatters, defaultTranslator } from '../../i18n/index.js';

export const SearchBox = ({ placeholder, search, setSearch, t = defaultTranslator.t }) => (
  <div className="search">
    <Search size={16} aria-hidden="true"/>
    <input
      placeholder={placeholder}
      aria-label={placeholder || t('shared.search.accessibleName')}
      value={search}
      onChange={e => setSearch(e.target.value)}
    />
  </div>
);

export const InventoryViewSwitch = ({ view, setView, logCount, resetSearch = true, setSearch, showLayout = false, showKitchen = false, t = defaultTranslator.t, formats = defaultFormatters }) => (
  <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
    <Button
      variant={view === 'stock' ? 'primary' : 'secondary'}
      aria-pressed={view === 'stock'}
      onClick={() => { setView('stock'); if (resetSearch) setSearch(''); }}
    >
      {t('shared.inventory.stock')}
    </Button>
    {showLayout && <Button variant={view === 'layout' ? 'primary' : 'secondary'} aria-pressed={view === 'layout'}
      onClick={() => { setView('layout'); if (resetSearch) setSearch(''); }}>{t('shared.inventory.locations')}</Button>}
    <Button
      variant={view === 'log' ? 'primary' : 'secondary'}
      aria-pressed={view === 'log'}
      onClick={() => { setView('log'); if (resetSearch) setSearch(''); }}
    >
      <History size={16}/> {t('shared.inventory.movements', {
        count: formats.formatNumber(logCount, { useGrouping: false })
      })}
    </Button>
    {showKitchen && <Button variant={view === 'kitchen' ? 'primary' : 'secondary'} aria-pressed={view === 'kitchen'}
      onClick={() => setView('kitchen')}><House size={18} aria-hidden="true"/> {t('shared.inventory.kitchen')}</Button>}
  </div>
);
