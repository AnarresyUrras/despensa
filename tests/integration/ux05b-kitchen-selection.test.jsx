import { describe, expect, test, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(max-width: 767px)',
    addEventListener() {}, removeEventListener() {} }));
});

const categories = [
  { id: 'cat:a', name: 'Schrank A' },
  { id: 'cat:b', name: 'Schrank B' },
  { id: 'cat:c', name: 'Schrank C' }
];
const stock = [
  { id: 'stock:a', name: 'Fictional rice', location: 'Schrank A', closed: 3, opened: 1, unit: 'Packungen' },
  { id: 'stock:b', name: 'Fictional pasta', location: 'Schrank B', closed: 2, opened: 0, unit: 'Packungen' },
  { id: 'stock:other', name: 'Fictional oats', location: 'Old location', closed: 1, opened: 0, unit: 'Packungen' }
];
const groups = [
  ...categories.map(cat => ({ cat, items: stock.filter(product => product.location === cat.name) })),
  { cat: { id: '_other', name: 'Sonstige' }, items: [stock[2]], virtual: true }
];
const furniture = (id, name, x, locationId) => ({
  id, name, type: 'upper-cabinet', color: '#E3EDDF', x, y: 0, width: 4, height: 4, locationId
});
const layout = {
  id: 'kitchen-layout:fictional',
  walls: [{ id: 'wall:a', name: 'Wand A', width: 20, height: 10, furniture: [
    furniture('f:a', 'Reisschrank', 0, 'cat:a'),
    furniture('f:b', 'Nudelschrank', 4, 'cat:b'),
    furniture('f:c', 'Leerer Schrank', 8, 'cat:c'),
    furniture('f:stale', 'Alter Schrank', 12, 'cat:missing'),
    furniture('f:unmapped', 'Freier Schrank', 16, null)
  ] }]
};

function openKitchen(kitchenLayout = layout) {
  const consumeStock = vi.fn();
  const saveStock = vi.fn();
  const deleteStock = vi.fn();
  render(<InventoryView stockView="stock" viewControl={null} locations={categories}
    stockGroups={groups} stockCount={stock.length} searchBox={() => null} isEditing={() => false}
    kitchenLayout={kitchenLayout} consumeStock={consumeStock} saveStock={saveStock} deleteStock={deleteStock}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Meine Küche', exact: true }));
  return { consumeStock, saveStock, deleteStock };
}

const kitchen = () => screen.getByRole('region', { name: 'Meine Küche – Wandansicht' });
const plan = name => within(kitchen()).getByRole('button', { name: new RegExp(`^Wand [AB] – ${name}:.*Plan`) });
const product = name => screen.queryByText(name, { selector: 'b.sc-name' });
const showAll = () => fireEvent.click(within(kitchen()).getByRole('button', { name: 'Alle Lagerorte anzeigen' }));
const locationToggle = name => screen.getByRole('button', { name: `Lagerort ${name}`, exact: true });
function openLocation(name) {
  const toggle = locationToggle(name);
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
}

describe('UX-05B: kitchen storage selection', () => {
  test('selects a mapped location in the existing inventory view without duplicating or writing products', () => {
    const before = structuredClone(groups);
    const { consumeStock, saveStock, deleteStock } = openKitchen();
    fireEvent.click(plan('Reisschrank'));
    expect(plan('Reisschrank').getAttribute('aria-pressed')).toBe('true');
    expect(product('Fictional rice')).toBeTruthy();
    expect(product('Fictional pasta')).toBeNull();
    expect(product('Fictional oats')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional rice' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Produkt ein- oder ausklappen: Fictional rice' }));
    expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional rice' })).toHaveLength(1);
    expect(consumeStock).not.toHaveBeenCalled();
    expect(saveStock).not.toHaveBeenCalled();
    expect(deleteStock).not.toHaveBeenCalled();
    expect(groups).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional rice' }));
    expect(consumeStock).toHaveBeenCalledExactlyOnceWith('stock:a', 'closed');
    showAll();
    expect(locationToggle('Sonstige').getAttribute('aria-expanded')).toBe('false');
    expect(locationToggle('Wand A – Nudelschrank').getAttribute('aria-expanded')).toBe('false');
    openLocation('Sonstige');
    openLocation('Wand A – Nudelschrank');
    expect(product('Fictional oats')).toBeTruthy();
    expect(product('Fictional pasta')).toBeTruthy();
    expect(plan('Reisschrank').getAttribute('aria-pressed')).toBe('false');
  });

  test('allows selection through the compact native alternative and shows empty locations', () => {
    openKitchen();
    const alternative = within(kitchen()).getByRole('combobox', { name: 'Möbel auswählen' });
    fireEvent.change(alternative, { target: { value: 'f:c' } });
    expect(alternative.value).toBe('f:c');
    expect(plan('Leerer Schrank').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Noch keine Produkte.')).toBeTruthy();
    expect(product('Fictional rice')).toBeNull();
    showAll();
    expect(locationToggle('Wand A – Reisschrank').getAttribute('aria-expanded')).toBe('false');
    openLocation('Wand A – Reisschrank');
    expect(product('Fictional rice')).toBeTruthy();
  });

  test('unmapped and stale furniture never show unrelated products and all inventory remains accessible', () => {
    const { consumeStock, saveStock, deleteStock } = openKitchen();
    fireEvent.click(plan('Reisschrank'));
    expect(product('Fictional pasta')).toBeNull();
    for (const name of ['Alter Schrank', 'Freier Schrank']) {
      fireEvent.click(plan(name));
      expect(plan(name).getAttribute('aria-pressed')).toBe('true');
      expect(within(kitchen()).getByText(/Es werden keine Produkte verschoben/)).toBeTruthy();
      expect(within(kitchen()).queryByRole('button', { name: 'Lagerort Wand A – Reisschrank' })).toBeNull();
      showAll();
      for (const name of ['Wand A – Reisschrank', 'Wand A – Nudelschrank', 'Wand A – Leerer Schrank', 'Sonstige']) {
        openLocation(name);
      }
      expect(product('Fictional rice')).toBeTruthy();
      expect(product('Fictional pasta')).toBeTruthy();
      expect(product('Fictional oats')).toBeTruthy();
      expect(screen.getByLabelText('Lagerort filtern').value).toBe('all');
    }
    expect(consumeStock).not.toHaveBeenCalled();
    expect(saveStock).not.toHaveBeenCalled();
    expect(deleteStock).not.toHaveBeenCalled();
  });
});

describe('UX-05B: kitchen search highlighting', () => {
  const twoWalls = { ...layout, walls: [...layout.walls, {
    id: 'wall:b', name: 'Wand B', width: 20, height: 10, furniture: [furniture('f:second', 'Zweiter Schrank', 0, 'cat:b')]
  }] };

  function openSearch(initialSearch) {
    const consumeStock = vi.fn();
    const props = { stockView: 'stock', viewControl: null, locations: categories,
      stockGroups: groups, stockCount: stock.length, searchBox: () => null, isEditing: () => false,
      kitchenLayout: twoWalls, consumeStock };
    const { rerender } = render(<InventoryView {...props} search={initialSearch}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Meine Küche', exact: true }));
    return { consumeStock, search: next => rerender(<InventoryView {...props} search={next}/>) };
  }

  test('highlights matches on every wall without automatically changing selection', () => {
    const before = structuredClone(groups);
    const { consumeStock, search } = openSearch('pasta');
    const wallA = within(within(kitchen()).getByRole('group', { name: 'Küchenwand auswählen' })).getByRole('button', { name: /Wand A/ });
    const wallB = within(within(kitchen()).getByRole('group', { name: 'Küchenwand auswählen' })).getByRole('button', { name: /Wand B/ });
    expect(wallA.getAttribute('aria-pressed')).toBe('true');
    expect(wallB.getAttribute('data-search-match')).toBe('true');
    expect(wallB.textContent).toContain('1 Treffer');
    expect(plan('Nudelschrank').getAttribute('data-search-match')).toBe('true');
    expect(plan('Reisschrank').getAttribute('data-search-match')).toBe('false');
    fireEvent.click(wallB);
    expect(plan('Zweiter Schrank').getAttribute('data-search-match')).toBe('true');
    fireEvent.click(plan('Zweiter Schrank'));
    search('rice');
    expect(wallB.getAttribute('aria-pressed')).toBe('true');
    expect(plan('Zweiter Schrank').getAttribute('aria-pressed')).toBe('true');
    expect(plan('Zweiter Schrank').getAttribute('data-search-match')).toBe('false');
    expect(wallA.getAttribute('data-search-match')).toBe('true');
    expect(consumeStock).not.toHaveBeenCalled();
    expect(groups).toEqual(before);
  });

  test('reports unassigned matches and clears highlights without hiding unmatched stock permanently', () => {
    const { search } = openSearch('oats');
    expect(within(kitchen()).getByText(/1 ohne Möbelzuordnung/)).toBeTruthy();
    expect(product('Fictional oats')).toBeTruthy();
    expect(plan('Reisschrank').getAttribute('data-search-match')).toBe('false');
    search('missing');
    expect(within(kitchen()).getByText('0 Treffer', { selector: 'b' })).toBeTruthy();
    search('');
    expect(within(kitchen()).queryByText(/ohne Möbelzuordnung/)).toBeNull();
    showAll();
    expect(locationToggle('Wand A – Reisschrank').getAttribute('aria-expanded')).toBe('false');
    expect(locationToggle('Sonstige').getAttribute('aria-expanded')).toBe('false');
    openLocation('Wand A – Reisschrank');
    openLocation('Sonstige');
    expect(product('Fictional rice')).toBeTruthy();
    expect(product('Fictional oats')).toBeTruthy();
  });
});

test('shows wall-qualified pantry headings, filters, and rename action without changing IDs or stored names', () => {
  const before = structuredClone(groups);
  const props = { stockView: 'stock', viewControl: null, locations: categories,
    stockGroups: groups, stockCount: stock.length, searchBox: () => null, isEditing: () => false,
    kitchenLayout: layout, renameLocation: vi.fn() };
  const { rerender } = render(<InventoryView {...props}/>);
  const heading = name => screen.getByRole('heading', { name, exact: true });
  expect(heading('Wand A – Reisschrank')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Schrank A', exact: true })).toBeNull();
  const filter = screen.getByLabelText('Lagerort filtern');
  expect(within(filter).getByRole('option', { name: 'Wand A – Reisschrank' }).value).toBe('location:cat:a');
  expect(within(filter).getByRole('option', { name: 'Sonstige' }).value).toBe('location:_other');
  const next = structuredClone(layout);
  next.walls[0].name = 'Puzzle wand';
  rerender(<InventoryView {...props} kitchenLayout={next}/>);
  expect(heading('Puzzle wand – Reisschrank')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Wand A – Reisschrank', exact: true })).toBeNull();
  next.walls[0].furniture[0].locationId = null;
  rerender(<InventoryView {...props} kitchenLayout={structuredClone(next)}/>);
  expect(heading('Schrank A')).toBeTruthy();
  expect(groups).toEqual(before);
  expect(props.renameLocation).not.toHaveBeenCalled();
});


test('mapped cabinet uses one focused inventory region and preserves the filters', () => {
  vi.stubGlobal('matchMedia', query => ({ matches: query === '(min-width: 768px)',
    addEventListener() {}, removeEventListener() {} }));
  const { consumeStock, saveStock, deleteStock } = openKitchen();
  const picker = within(kitchen()).getByRole('combobox', { name: 'Möbel auswählen' });
  const results = within(kitchen()).getByRole('region', { name: 'Produkte der Küche' });
  expect(within(kitchen()).queryByRole('region', { name: 'Schränke' })).toBeNull();
  expect(within(results).getByText(/Wähle ein Möbel im Küchenplan/)).toBeTruthy();
  expect(within(results).queryByRole('button', { name: 'Lagerort Wand A – Reisschrank' })).toBeNull();
  fireEvent.click(plan('Reisschrank'));
  expect(within(results).getByRole('heading', { name: 'Wand A – Reisschrank' })).toBeTruthy();
  expect(picker.value).toBe('f:a');
  expect(within(results).getByText('Fictional rice', { selector: 'b.sc-name' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional rice' })).toBeNull();
  const riceToggle=within(results).getByRole('button', {name:'Produkt ein- oder ausklappen: Fictional rice'});
  expect(riceToggle.querySelector('.kitchen-stock-count--closed > span').textContent).toBe('3');
  expect(riceToggle.querySelector('.kitchen-stock-count--opened > span').textContent).toBe('1');
  fireEvent.click(riceToggle);
  expect(riceToggle.querySelector('.kitchen-stock-counts')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Geschlossene Packung verbrauchen: Fictional rice' })).toHaveLength(1);
  expect(within(results).queryByText('Fictional pasta', { selector: 'b.sc-name' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Produktstatus'), { target: { value: 'opened' } });
  fireEvent.change(picker, { target: { value: 'f:b' } });
  expect(screen.getByLabelText('Produktstatus').value).toBe('opened');
  expect(within(results).queryByText('Fictional pasta', { selector: 'b.sc-name' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Produktstatus'), { target: { value: 'all' } });
  expect(within(results).getByText('Fictional pasta', { selector: 'b.sc-name' })).toBeTruthy();
  fireEvent.click(plan('Leerer Schrank'));
  expect(within(results).getByText('Noch keine Produkte.')).toBeTruthy();
  expect(consumeStock).not.toHaveBeenCalled();
  expect(saveStock).not.toHaveBeenCalled();
  expect(deleteStock).not.toHaveBeenCalled();
});


test('an empty wall provides useful guidance and all storage remains accessible', () => {
  const emptyWall = { ...layout, walls: [{ ...layout.walls[0], furniture: [] }] };
  const { consumeStock, saveStock, deleteStock } = openKitchen(emptyWall);
  const results = within(kitchen()).getByRole('region', { name: 'Produkte der Küche' });
  expect(within(kitchen()).queryByRole('combobox', { name: 'Möbel auswählen' })).toBeNull();
  expect(within(results).getByText(/Diese Wand hat keine Aufbewahrungsmöbel/)).toBeTruthy();
  showAll();
  openLocation('Schrank A');
  expect(product('Fictional rice')).toBeTruthy();
  expect(consumeStock).not.toHaveBeenCalled();
  expect(saveStock).not.toHaveBeenCalled();
  expect(deleteStock).not.toHaveBeenCalled();
});

test('cabinet with 27 products defaults to an alphabetical compact list with read-only counts; search never changes inventory or other furniture', () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ id: 'extra:' + (25 - i), name: 'Fixture product ' + (25 - i), location: 'Schrank A', closed: 1, opened: 0, unit: 'Packungen' }));
  const apple = { id: 'stock:apples', name: 'Äpfel', location: 'Schrank A', closed: 2, opened: 0, unit: 'Packungen' };
  const all = [stock[0], ...many, apple];
  const cabinetGroups = groups.map(group => group.cat.id === 'cat:a' ? { ...group, items: all } : group);
  const before = structuredClone(cabinetGroups);
  const consumeStock = vi.fn(), saveStock = vi.fn(), deleteStock = vi.fn();
  render(<InventoryView stockView="stock" viewControl={null} locations={categories} stockGroups={cabinetGroups}
    stockCount={29} searchBox={() => null} isEditing={() => false} kitchenLayout={layout}
    consumeStock={consumeStock} saveStock={saveStock} deleteStock={deleteStock}/>);
  fireEvent.click(screen.getByRole('button', { name: 'Meine Küche', exact: true }));
  fireEvent.click(plan('Reisschrank'));
  const results = within(kitchen()).getByRole('region', { name: 'Produkte der Küche' });
  const list = () => within(results).getAllByRole('button', { name: /^Produkt ein- oder ausklappen:/ });
  expect(list()).toHaveLength(27);
  expect(list()[0].querySelector('.sc-name').textContent).toBe('Äpfel');
  expect(list()[1].querySelector('.sc-name').textContent).toBe('Fictional rice');
  expect(list()[1].querySelector('.kitchen-stock-count--closed > span').textContent).toBe('3');
  expect(list()[1].querySelector('.kitchen-stock-count--opened > span').textContent).toBe('1');
  expect(list()[0].querySelector('.kitchen-stock-count--opened > span').textContent).toBe('0');
  expect(list()[1].getAttribute('aria-describedby')).toBe(list()[1].querySelector('.kitchen-stock-counts').id);
  expect(list()[2].querySelector('.sc-name').textContent).toBe('Fixture product 1');
  expect(list().every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(within(results).queryByRole('button', { name: 'Geschlossene Packung verbrauchen: Äpfel' })).toBeNull();
  const search = within(results).getByRole('searchbox', { name: 'In diesem Möbel suchen…' });
  fireEvent.change(search, { target: { value: 'APF' } });
  expect(list()).toHaveLength(1);
  expect(list()[0].querySelector('.sc-name').textContent).toBe('Äpfel');
  expect(plan('Reisschrank').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(list()[0]);
  expect(list()[0].querySelector('.kitchen-stock-counts')).toBeNull();
  expect(list()[0].hasAttribute('aria-describedby')).toBe(false);
  expect(within(results).getByRole('button', { name: 'Geschlossene Packung verbrauchen: Äpfel' })).toBeTruthy();
  fireEvent.click(list()[0]);
  expect(within(results).queryByRole('button', { name: 'Geschlossene Packung verbrauchen: Äpfel' })).toBeNull();
  fireEvent.change(search, { target: { value: 'not present' } });
  expect(within(results).queryAllByRole('button', { name: /^Produkt ein- oder ausklappen:/ })).toHaveLength(0);
  fireEvent.click(plan('Nudelschrank'));
  expect(within(results).getByRole('searchbox', { name: 'In diesem Möbel suchen…' }).value).toBe('');
  expect(list()).toHaveLength(1);
  expect(list()[0].querySelector('.sc-name').textContent).toBe('Fictional pasta');
  fireEvent.click(plan('Reisschrank'));
  expect(list()).toHaveLength(27);
  expect(list().every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(consumeStock).not.toHaveBeenCalled();
  expect(saveStock).not.toHaveBeenCalled();
  expect(deleteStock).not.toHaveBeenCalled();
  expect(cabinetGroups).toEqual(before);
});

test('folded selected cabinet shows exact existing counts for a long-name loose item, including zeros, without changing its unit or stock',()=>{
  const loose={id:'stock:loose',name:'Very long fictional loose item name without package metadata',location:'Schrank A',closed:0,opened:0,unit:'Stück'};
  const cabinetGroups=groups.map(group=>group.cat.id==='cat:a'?{...group,items:[stock[0],loose]}:group);
  const before=structuredClone(cabinetGroups),consumeStock=vi.fn(),saveStock=vi.fn(),deleteStock=vi.fn();
  render(<InventoryView stockView="stock" viewControl={null} locations={categories} stockGroups={cabinetGroups}
    stockCount={4} searchBox={()=>null} isEditing={()=>false} kitchenLayout={layout}
    consumeStock={consumeStock} saveStock={saveStock} deleteStock={deleteStock}/>);
  fireEvent.click(screen.getByRole('button',{name:'Meine Küche',exact:true}));
  fireEvent.click(plan('Reisschrank'));
  const toggle=screen.getByRole('button',{name:'Produkt ein- oder ausklappen: '+loose.name});
  expect(toggle.querySelector('.kitchen-stock-count--closed > span').textContent).toBe('0');
  expect(toggle.querySelector('.kitchen-stock-count--opened > span').textContent).toBe('0');
  toggle.focus();fireEvent.click(toggle);
  expect(document.activeElement).toBe(toggle);
  expect(toggle.querySelector('.kitchen-stock-counts')).toBeNull();
  expect(screen.getByText('Stück',{exact:true})).toBeTruthy();
  fireEvent.click(toggle);
  expect(toggle.querySelector('.kitchen-stock-counts')).toBeTruthy();
  expect(cabinetGroups).toEqual(before);
  expect(consumeStock).not.toHaveBeenCalled();expect(saveStock).not.toHaveBeenCalled();expect(deleteStock).not.toHaveBeenCalled();
});
