import { SPOON_KEYS } from '../../domain/recipeSpoonGrams.js';
import { useId, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { CATALOG_UNITS } from '../../constants/units.js';
import { preparedLitersForPack } from '../../domain/preparedYield.js';
import { alphabetical, alphabeticalLabels } from '../../utils/alphabetical.js';
import { observeNormalizedOffer } from './normalizedOffers.js';
import { sameObservedProductPrice } from './contextualProductPrice.js';
import { usualRetailerOptions } from './usualRetailer.js';
import './contextualProductPrice.css';

const draftFor=product=>{
  const raw=product.normalizedProduct,offer=product.offerSnapshot;
  return {name:raw.name,ean:raw.ean,categoryId:raw.categoryId??'',usage:raw.usage??'',stockUnit:raw.stockUnit??'',
    packSize:raw.packSize??'',unit:raw.packUnit==='pieces'?'Stk':raw.packUnit??'',defaultLocationId:raw.defaultLocationId??'',
    averageItemGrams:raw.averageItemGrams??'',preparedYieldLiters:preparedLitersForPack(raw)??'',
    ...(raw.recipeSpoonGrams ? {recipeSpoonGrams:{...raw.recipeSpoonGrams}} : {}),
    usualPrice:offer?.usualCents>0?(offer.usualCents/100).toFixed(2):'',usualRetailer:offer?.usualRetailer??'',
    targetPrice:offer?.targetCents>0?(offer.targetCents/100).toFixed(2):''};
};

export function FullProductEditor({product,initiallyOpen=false,categories=[],locations=[],retailers=[],disabled=false,onSave,onCancel,onEditPlacement,renderExtra,t,formats}){
  const panelId=useId();
  const [values,setValues]=useState(()=>initiallyOpen?draftFor(product):null);
  const [observed,setObserved]=useState(()=>initiallyOpen?observeNormalizedOffer(product):null);
  const [saving,setSaving]=useState(false);
  const [feedback,setFeedback]=useState(null);
  const busy=useRef(false);
  const stale=observed&&!sameObservedProductPrice(product,observed);
  function open(){setValues(draftFor(product));setObserved(observeNormalizedOffer(product));setFeedback(null);}
  function close(){setValues(null);setObserved(null);setFeedback(null);onCancel?.();}
  const change=key=>event=>{setValues(previous=>({...previous,[key]:event.target.value}));setFeedback(null);};
  const input=(key,label,props={})=><label>{t(label)}<input {...props} value={values[key]} onChange={change(key)}/></label>;
  const select=(key,label,options)=><label>{t(label)}<select aria-label={t(label)} value={values[key]} onChange={change(key)}>
    <option value="">–</option>{options.map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>;
  async function save(event){
    event.preventDefault();
    if(!observed||stale||disabled||busy.current)return;
    busy.current=true;setSaving(true);setFeedback(null);
    try {
      const result=await onSave({observed,draft:values});
      if(result===true)close();
      else if(!result?.cancelled)setFeedback(result?.validationError?result:{validationError:t('catalog.contextual.saveFailed')});
    } catch {setFeedback({validationError:t('catalog.contextual.saveFailed')});}
    finally{busy.current=false;setSaving(false);}
  }
  return <div className="recipe-cost-contextual">
    {!initiallyOpen&&<Button variant="outline" aria-expanded={Boolean(observed)} aria-controls={panelId}
      aria-label={t('catalog.contextual.actionNamed',{action:t('catalog.full.open'),name:product.name})}
      disabled={disabled||saving} onClick={observed?close:open}>{t('catalog.full.open')}</Button>}
    {observed&&<form id={panelId} onSubmit={save} aria-label={t('catalog.full.open')}>
      <fieldset disabled={disabled||saving||Boolean(stale)}>
        <legend>{product.name}</legend>
        {input('name','catalog.field.name',{required:true,maxLength:300})}
        {input('ean','catalog.full.barcode',{inputMode:'numeric',maxLength:80})}
        {select('categoryId','catalog.full.category',alphabetical(categories,formats.locale).map(row=>[row.id,row.name]))}
        {select('usage','catalog.full.usage',['ingredient','readyMeal','other'].map(value=>[value,t('catalog.full.usage.'+value)]))}
        {select('stockUnit','catalog.full.stockUnit',['packages','cans','jars','bags','pieces','cartons'].map(value=>[value,t('inventory.unit.'+value)]))}
        {input('packSize','catalog.field.packSize',{type:'number',min:'0.001',step:'any'})}
        {select('unit','catalog.field.unit',CATALOG_UNITS.map(unit=>[unit,unit]))}
        <small>{t('catalog.contextual.packageHint')}</small>
        {select('defaultLocationId','catalog.field.location',alphabetical(locations,formats.locale,row=>row.displayName??row.name).map(row=>[row.id,row.displayName??row.name]))}
        {input('usualPrice','catalog.field.usualPrice',{type:'number',min:'0.01',step:'0.01'})}
        {select('usualRetailer','catalog.field.usualRetailer',alphabeticalLabels(usualRetailerOptions(retailers,product.offerSnapshot?.usualRetailer),formats.locale).map(shop=>[shop,shop]))}
        {input('targetPrice','catalog.field.targetPrice',{type:'number',min:'0.01',step:'0.01'})}
        <small>{t('catalog.form.metadataWithoutPrice')}</small>
        {input('averageItemGrams','catalog.field.averageItemGrams',{type:'number',min:'0.001',step:'any'})}
        <small>{t('catalog.form.averageItemGramsHint')}</small>
        {values.unit==='g'&&Number(values.packSize)>0&&<>
          {input('preparedYieldLiters','catalog.field.preparedYieldLiters',{type:'number',min:'0.001',step:'any'})}
          <small>{t('catalog.form.preparedYieldHint')}</small>
        </>}
        {values.unit==='g'&&<details>
          <summary>{t('catalog.spoon.title')}</summary>
          <small>{t('catalog.contextual.spoonHint')}</small>
          {SPOON_KEYS.map(key=><label key={key}>{t('catalog.contextual.spoonWeight',{unit:t('catalog.spoon.'+key)})}
            <input type="number" min="0.001" step="any" value={values.recipeSpoonGrams?.[key]??''}
              onChange={event=>{const value=event.target.value;setValues(previous=>({...previous,recipeSpoonGrams:{...previous.recipeSpoonGrams,[key]:value}}));setFeedback(null);}}/>
          </label>)}
        </details>}
        <Button type="submit" pending={saving}>{t('common.actions.save')}</Button>
        {renderExtra?.({pending:saving})}
      </fieldset>
      <Button variant="ghost" disabled={saving} onClick={close}>{t('common.actions.cancel')}</Button>
      {stale&&<small role="alert">{t('catalog.contextual.changed')}</small>}
      {feedback&&<div role="alert"><small>{feedback.validationError}</small>
        {onEditPlacement&&feedback.blockingStocks?.map(stock=><Button key={stock.id} variant="outline" onClick={()=>onEditPlacement(stock)}>
          {t('catalog.full.editOpenStock',{name:locations.find(row=>row.id===stock.locationId)?.displayName??locations.find(row=>row.id===stock.locationId)?.name??stock.locationId})}
        </Button>)}
      </div>}
    </form>}
  </div>;
}
