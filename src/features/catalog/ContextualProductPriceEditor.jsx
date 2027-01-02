import { preparedLitersForPack } from '../../domain/preparedYield.js';
import { alphabeticalLabels } from '../../utils/alphabetical.js';
import { useId, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { CATALOG_UNITS } from '../../constants/units.js';
import { observeNormalizedOffer } from './normalizedOffers.js';
import { sameObservedProductPrice } from './contextualProductPrice.js';
import { usualRetailerOptions } from './usualRetailer.js';
import './contextualProductPrice.css';

const initialValues=(product,spoonKey)=>({
  packSize:product.normalizedProduct.packSize??'',
  unit:product.normalizedProduct.packUnit==='pieces'?'Stk':product.normalizedProduct.packUnit??'',
  averageItemGrams:product.normalizedProduct.averageItemGrams??'',
  preparedYieldLiters:preparedLitersForPack(product.normalizedProduct)??'',
  spoonGrams:product.normalizedProduct.recipeSpoonGrams?.[spoonKey]??'',
  usualPrice:product.offerSnapshot?.usualCents>0?(product.offerSnapshot.usualCents/100).toFixed(2):'',
  usualRetailer:product.offerSnapshot?.usualRetailer??''
});

export function ContextualProductPriceEditor({product,fields={pack:true,weight:true,price:true},retailers=[],disabled=false,onSave,t,formats,countUnit}){
  const panelId=useId();
  const [observed,setObserved]=useState(null);
  const [values,setValues]=useState(null);
  const [original,setOriginal]=useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const busy=useRef(false);
  const stale=observed && !sameObservedProductPrice(product,observed);
  if(!product?.normalizedProduct || !onSave)return null;
  const allowedUnits=fields.units??CATALOG_UNITS;
  const weightOnly=fields.weight&&!fields.pack&&!fields.price&&!fields.spoonWeight;
  const yieldOnly=fields.yield&&!fields.pack&&!fields.price&&!fields.weight&&!fields.spoonWeight;
  const spoonOnly=fields.spoonWeight&&!fields.pack&&!fields.price&&!fields.weight&&!fields.yield;
  const spoonLabel=fields.spoonWeight?t('catalog.spoon.'+fields.spoonWeight):'';
  const action=t(fields.resolveMismatch?'catalog.contextual.resolveMismatch':yieldOnly?'catalog.contextual.enterYield':spoonOnly?'catalog.contextual.enterSpoonWeight':weightOnly&&countUnit?'catalog.contextual.enterCountWeight':weightOnly?'catalog.contextual.enterWeight':
    fields.price&&!fields.pack&&!fields.weight&&!fields.spoonWeight?'catalog.contextual.enterPrice':'catalog.contextual.edit',{unit:spoonOnly?spoonLabel:countUnit});
  const showWeight=fields.weight && (fields.pack ? values?.unit==='g' : product.normalizedProduct.packUnit==='g' || !fields.restrictWeightToGrams);
  const showYield=fields.yield && (fields.pack ? values?.unit==='g' : product.normalizedProduct.packUnit==='g') && Number(values?.packSize)>0;
  const showSpoon=fields.spoonWeight && (fields.pack ? values?.unit==='g' : product.normalizedProduct.packUnit==='g');
  function open(){
    setObserved(observeNormalizedOffer(product));
    const draft=initialValues(product,fields.spoonWeight);
    setOriginal(draft);setValues(draft);setError('');
  }
  function close(){setObserved(null);setValues(null);setOriginal(null);setError('');}
  const change=key=>event=>{setValues(previous=>({...previous,[key]:event.target.value}));setError('');};
  const dirty=key=>String(values?.[key]??'')!==String(original?.[key]??'');
  async function save(){
    if(!observed||stale||disabled||busy.current)return;
    const changes={};
    if(fields.pack&&(dirty('packSize')||dirty('unit'))){changes.packSize=values.packSize;changes.unit=values.unit;}
    if(showWeight&&dirty('averageItemGrams'))changes.averageItemGrams=values.averageItemGrams;
    if(showYield&&dirty('preparedYieldLiters'))changes.preparedYieldLiters=values.preparedYieldLiters;
    if(showSpoon&&dirty('spoonGrams'))changes.recipeSpoonGrams={...observed.expectedProduct.recipeSpoonGrams,[fields.spoonWeight]:values.spoonGrams};
    if(fields.price&&dirty('usualPrice'))changes.usualPrice=values.usualPrice;
    if(fields.price&&dirty('usualRetailer'))changes.usualRetailer=values.usualRetailer;
    if(!Object.keys(changes).length){close();return;}
    busy.current=true;setSaving(true);setError('');
    try{
      const result=await onSave({observed,changes});
      if(result===true)close();
      else if(!result?.cancelled)setError(result?.validationError??t('catalog.contextual.saveFailed'));
    }catch{setError(t('catalog.contextual.saveFailed'));}
    finally{busy.current=false;setSaving(false);}
  }
  return <div className="recipe-cost-contextual">
    <Button variant="outline" aria-expanded={Boolean(observed)} aria-controls={panelId}
      aria-label={t('catalog.contextual.actionNamed',{action,name:product.name})} disabled={disabled||saving}
      onClick={observed?close:open}>{action}</Button>
    {observed && <fieldset id={panelId} disabled={disabled||saving||Boolean(stale)}>
      <legend>{product.name}</legend>
      {product.packSizeKnown && <small>{t('catalog.contextual.currentPack',{size:formats.formatNumber(product.normalizedProduct.packSize),unit:product.unit})}</small>}
      {product.usualPrice>0 && <small>{t('catalog.detail.usualShort',{price:formats.formatEur(product.usualPrice)})}</small>}
      {fields.pack && <>
        <label>{t('catalog.field.packSize')}<input type="number" min="0.001" step="any" value={values.packSize} onChange={change('packSize')}/></label>
        <label>{t('catalog.field.unit')}<select aria-label={t('catalog.field.unit')} value={values.unit} onChange={change('unit')}><option value="">–</option>
          {[...new Set([...(values.unit?[values.unit]:[]),...allowedUnits])].map(unit=><option key={unit} value={unit}>{unit}</option>)}
        </select></label>
        <small>{t('catalog.contextual.packageHint')}</small>
      </>}
      {showWeight && <>
        <label>{countUnit?t('catalog.contextual.averageCountWeight',{unit:countUnit}):t('catalog.field.averageItemGrams')}<input type="number" min="0.001" step="any" value={values.averageItemGrams} onChange={change('averageItemGrams')}/></label>
        <small>{t('catalog.form.averageItemGramsHint')}</small>
        {countUnit && <small>{t('catalog.contextual.averageCountHint',{unit:countUnit})}</small>}
      </>}
      {showSpoon && <>
        <label>{t('catalog.contextual.spoonWeight',{unit:spoonLabel})}<input type="number" min="0.001" step="any" value={values.spoonGrams} onChange={change('spoonGrams')}/></label>
        <small>{t('catalog.contextual.spoonHint')}</small>
      </>}
      {showYield && <>
        <label>{t('catalog.field.preparedYieldLiters')}<input type="number" min="0.001" step="any" value={values.preparedYieldLiters} onChange={change('preparedYieldLiters')}/></label>
        <small>{t('catalog.form.preparedYieldHint')}</small>
      </>}
      {fields.price && <>
        <label>{t('catalog.field.usualPrice')}<input type="number" min="0.01" step="0.01" value={values.usualPrice} onChange={change('usualPrice')}/></label>
        <label>{t('catalog.field.usualRetailer')}<select value={values.usualRetailer} onChange={change('usualRetailer')}>
          <option value="">{t('catalog.form.unspecifiedRetailer')}</option>
          {alphabeticalLabels(usualRetailerOptions(retailers,product.offerSnapshot?.usualRetailer), formats.locale).map(shop=><option key={shop} value={shop}>{shop}</option>)}
        </select></label>
      </>}
      <Button pending={saving} onClick={save}>{t('common.actions.save')}</Button>
    </fieldset>}
    {observed && <Button variant="ghost" disabled={saving} onClick={close}>{t('common.actions.cancel')}</Button>}
    {stale && <small role="alert">{t('catalog.contextual.changed')}</small>}
    {error && <small role="alert">{error}</small>}
  </div>;
}
