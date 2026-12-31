import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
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
