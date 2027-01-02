import { fireEvent,render,screen,waitFor,within } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { FullProductEditor } from '../../src/features/catalog/FullProductEditor.jsx';
import { projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
import { defaultTranslator,defaultFormatters } from '../../src/i18n/index.js';

const raw={id:'product-5c0d317a-bef2-4c7b-80f7-2e6efb959229',name:'Kochsahne',ean:'1234',stockUnit:'packages',categoryId:null,
  defaultLocationId:null,packSize:200,packUnit:'g',usage:'ingredient'};
const [product]=projectNormalizedOffers([raw]);
const location={id:'loc-fixture',name:'Fixture cabinet'};
const props={product,t:defaultTranslator.t,formats:defaultFormatters,locations:[location],categories:[{id:'cat-fixture',name:'Fixture category'}]};

test('shows editable identity, classification, quantity, unit, prices, retailer and preferred location together',async()=>{
  const save=vi.fn().mockResolvedValue(true),cancel=vi.fn();
  render(<FullProductEditor {...props} initiallyOpen onSave={save} onCancel={cancel}/>);
  const editor=screen.getByRole('form',{name:'Produkt bearbeiten'});
  expect(within(editor).getByLabelText('Barcode (EAN)').value).toBe('1234');
  fireEvent.change(within(editor).getByLabelText('Name',{exact:true}),{target:{value:'Cream'}});
  fireEvent.change(within(editor).getByRole('combobox',{name:'Einheit',exact:true}),{target:{value:'ml'}});
  fireEvent.change(within(editor).getByLabelText('Kategorie',{exact:true}),{target:{value:'cat-fixture'}});
  fireEvent.change(within(editor).getByLabelText('Bestandseinheit'),{target:{value:'cartons'}});
  fireEvent.change(within(editor).getByLabelText('Üblicher Lagerort'),{target:{value:location.id}});
  fireEvent.change(within(editor).getByLabelText('Üblicher Preis (€)'),{target:{value:'1.49'}});
  fireEvent.change(within(editor).getByLabelText('Supermarkt des üblichen Preises'),{target:{value:'Rewe'}});
  fireEvent.change(within(editor).getByLabelText('Zielpreis (€)'),{target:{value:'1.20'}});
  fireEvent.click(within(editor).getByRole('button',{name:'Speichern'}));
  await waitFor(()=>expect(cancel).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith({observed:{expectedProduct:raw,expectedOffer:null},draft:expect.objectContaining({
    name:'Cream',ean:'1234',unit:'ml',packSize:200,categoryId:'cat-fixture',stockUnit:'cartons',defaultLocationId:location.id,
    usualPrice:'1.49',targetPrice:'1.20',usualRetailer:'Rewe',usage:'ingredient'
  })});
});

test('direct correction button for an incompatible measured stock row; no implicit save or fallback',async()=>{
  const stock={id:'stock-fixture',productId:raw.id,locationId:location.id,openedRemaining:80};
  const save=vi.fn().mockResolvedValue({validationError:'Restmenge nicht kompatibel',blockingStocks:[stock]});
  const editPlacement=vi.fn();
  render(<FullProductEditor {...props} initiallyOpen onSave={save} onEditPlacement={editPlacement}/>);
  fireEvent.change(screen.getByLabelText('Einheit',{exact:true}),{target:{value:'ml'}});
  fireEvent.click(screen.getByRole('button',{name:'Speichern'}));
  await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Restmenge nicht kompatibel'));
  fireEvent.click(screen.getByRole('button',{name:'Geöffneten Bestand bearbeiten: Fixture cabinet'}));
  expect(editPlacement).toHaveBeenCalledWith(stock);
  expect(save).toHaveBeenCalledOnce();
});


test('product editor keeps spoon conversions independent and editable under a compact disclosure',async()=>{
  const original={...raw,recipeSpoonGrams:{el:5,elHeaped:8}};
  const [projected]=projectNormalizedOffers([original]);
  const save=vi.fn().mockResolvedValue(true);
  render(<FullProductEditor {...props} product={projected} initiallyOpen onSave={save}/>);
  fireEvent.click(screen.getByText('Löffelgewichte für Rezeptkosten'));
  expect(screen.getByLabelText('Gewicht für 1 EL, gestrichen (g)').value).toBe('5');
  fireEvent.change(screen.getByLabelText('Gewicht für 1 EL, gehäuft (g)'),{target:{value:'9'}});
  fireEvent.click(screen.getByRole('button',{name:'Speichern'}));
  await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.objectContaining({draft:expect.objectContaining({recipeSpoonGrams:{el:5,elHeaped:'9'}})})));
  expect(original.recipeSpoonGrams).toEqual({el:5,elHeaped:8});
});
