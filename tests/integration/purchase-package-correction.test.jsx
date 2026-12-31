import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { OffersView } from '../../src/features/catalog/OffersView.jsx';
import { projectNormalizedOffers } from '../../src/features/catalog/normalizedOffers.js';
import { lastPrice, shopsOf, verdictFor } from '../../src/features/catalog/priceRules.js';
import { PurchasePackageCorrection } from '../../src/features/catalog/PurchasePackageCorrection.jsx';
import { defaultTranslator, defaultFormatters } from '../../src/i18n/index.js';
import { createPurchaseHeader } from '../../src/domain/purchaseHeader.js';
const product={id:'fixture',name:'Fixture drink',packSize:500,packUnit:'ml'};
const header=(id,size,amount)=>createPurchaseHeader({id,date:'2026-03-16',store:'Fixture shop',retailerId:null,totalCents:amount,
  lines:[{id:'row',description:id,productId:'fixture',locationId:'fixture-loc',packageCount:4,packSize:size,packUnit:'ml',amountCents:amount,onOffer:false}]});
const wrong=header('Wrong package fixture',1000,396),different=header('Other package fixture',750,600);
const data={storageVersion:2,products:[product],purchases:[wrong,different]};
function props(overrides={}) {return {product,data,voided:new Set(),today:'2026-03-17',busy:false,
  onSubmit:vi.fn(async()=>true),onCancel:vi.fn(),t:defaultTranslator.t,formats:defaultFormatters,...overrides};}
const selectWrong=()=>{
  const row=screen.getByRole('checkbox',{name:/Wrong package fixture/});
  fireEvent.click(row);
  return within(row.closest('section'));
};
test('no selection, cancellation and before/after unit price; submit exact selected snapshot',async()=>{
  const p=props();render(<PurchasePackageCorrection {...p}/>);
  const submit=screen.getByRole('button',{name:'Ausgewählte Kaufzeilen korrigieren'});
  expect(submit.disabled).toBe(true);
  expect(screen.getAllByRole('checkbox').every(input=>!input.checked)).toBe(true);
  const scope=selectWrong();expect(submit.disabled).toBe(true);
  fireEvent.change(scope.getByLabelText('Korrigierte Packungsgröße'),{target:{value:'500'}});
  expect(scope.getAllByText(/1,98/u)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'Abbrechen'}));
  expect(p.onCancel).toHaveBeenCalled();expect(p.onSubmit).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(()=>expect(p.onSubmit).toHaveBeenCalledWith({productId:'fixture',purchases:[
    {expected:wrong,changes:[{id:'row',packSize:500,packUnit:'ml'}]}]}));
});
test('cross-unit corrections need explicit acknowledgement and changed purchases cannot submit',()=>{
  const p=props();const {rerender}=render(<PurchasePackageCorrection {...p}/>);
  const scope=selectWrong();
  fireEvent.change(scope.getByLabelText('Korrigierte Einheit'),{target:{value:'g'}});
  const submit=screen.getByRole('button',{name:'Ausgewählte Kaufzeilen korrigieren'});
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox',{name:'Ich bestätige, dass die Maßeinheit falsch erfasst wurde.'}));
  expect(submit.disabled).toBe(false);
  rerender(<PurchasePackageCorrection {...p} data={{...data,purchases:[{...wrong,store:'Concurrent change'},different]}}/>);
  expect(submit.disabled).toBe(true);expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(submit);expect(p.onSubmit).not.toHaveBeenCalled();
});

// Exercise the actual Offers edit entry, not only the isolated review component.
function editorProps(overrides={}) {
  const projected = projectNormalizedOffers([product], new Map());
  return {catalogForm:{name:''}, locations:[], catalogCount:1, catalogView:projected, searchBox:()=>null,
    isEditing:()=>true, shopsOf,lastPrice,offerStock:()=>4,openHistory:{},verdictFor,offerPrice:{},
    startEdit:vi.fn(),cancelEdit:vi.fn(),saveCatalog:vi.fn(), normalizedData:{...data,householdId:'fixture-household'},
    packageCorrection:{data,voided:new Set(),today:'2026-03-17',busy:false,onSubmit:vi.fn(async()=>true)}, ...overrides};
}
test('editor has change-history next to save/cancel and preserves unsaved fields; review suggests saved size only',async()=>{
  const p=editorProps(); render(<OffersView {...p}/>);
  const change=screen.getByRole('button',{name:'Kaufhistorie ändern'});
  const editor=change.closest('form');
  expect(within(editor).getByRole('button',{name:'Speichern'})).toBeTruthy();
  fireEvent.change(within(editor).getByLabelText('Name'),{target:{value:'Unconfirmed draft name'}});
  fireEvent.change(within(editor).getByLabelText('Packungsgröße'),{target:{value:'620'}});
  fireEvent.click(change);
  let form=screen.getByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'});
  expect(screen.queryByRole('button',{name:'Speichern'})).toBeNull();
  expect(form.getAttribute('aria-label')).toBeTruthy();
  expect(within(form).getAllByRole('checkbox').every(input=>!input.checked)).toBe(true);
  const scope=selectWrong();
  expect(scope.getByLabelText('Korrigierte Packungsgröße').value).toBe('500');
  expect(scope.getByText(/1,98/u)).toBeTruthy();
  fireEvent.click(within(form).getByRole('button',{name:'Abbrechen'}));
  expect(p.packageCorrection.onSubmit).not.toHaveBeenCalled();
  expect(p.saveCatalog).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Name').value).toBe('Unconfirmed draft name');
  expect(screen.getByLabelText('Packungsgröße').value).toBe('620');
  fireEvent.click(screen.getByRole('button',{name:'Kaufhistorie ändern'}));
  form=screen.getByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'});
  expect(within(form).getAllByRole('checkbox').every(input=>!input.checked)).toBe(true);
  selectWrong();
  fireEvent.click(within(form).getByRole('button',{name:'Ausgewählte Kaufzeilen korrigieren'}));
  await waitFor(()=>expect(screen.queryByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'})).toBeNull());
  expect(p.packageCorrection.onSubmit).toHaveBeenCalledWith({productId:'fixture',purchases:[{expected:wrong,changes:[{id:'row',packSize:500,packUnit:'ml'}]}]});
  expect(p.saveCatalog).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Name').value).toBe('Unconfirmed draft name');
});
test('editor entry is unavailable without confirmed historical data and disabled during busy state',()=>{
  const p=editorProps(); const {rerender}=render(<OffersView {...p} packageCorrection={undefined}/>);
  expect(screen.queryByRole('button',{name:'Kaufhistorie ändern'})).toBeNull();
  rerender(<OffersView {...p} packageCorrection={{...p.packageCorrection,busy:true}}/>);
  expect(screen.getByRole('button',{name:'Kaufhistorie ändern'}).disabled).toBe(true);
});

test('editor restores its draft when confirmed history is temporarily unavailable',()=>{
  const p=editorProps();const {rerender}=render(<OffersView {...p}/>);
  fireEvent.change(screen.getByLabelText('Name'),{target:{value:'Fixture pending name'}});
  fireEvent.click(screen.getByRole('button',{name:'Kaufhistorie ändern'}));
  selectWrong();
  rerender(<OffersView {...p} packageCorrection={undefined}/>);
  expect(screen.queryByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'})).toBeNull();
  expect(screen.getByLabelText('Name').value).toBe('Fixture pending name');
  rerender(<OffersView {...p}/>);
  expect(screen.queryByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'})).toBeNull();
  expect(screen.getByLabelText('Name').value).toBe('Fixture pending name');
  expect(p.packageCorrection.onSubmit).not.toHaveBeenCalled();
});
