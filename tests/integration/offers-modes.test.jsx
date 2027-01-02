import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { OffersView } from '../../src/features/catalog/OffersView.jsx';
import { promotionRows } from '../../src/features/catalog/activePromotions.js';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { lastPrice, shopsOf, verdictFor } from '../../src/features/catalog/priceRules.js';

const today = '2027-01-02';
const product = { id:'p1', name:'Fixture rice', unit:'g', packSize:500, usualPrice:3, targetPrice:2,
  priceHistory:[{shop:'Fixture market', date:'2026-12-20',price:1, size:500}],
  normalizedProduct:{packSize:500,packUnit:'g',stockUnit:'packages'} };
const offer = {id:'offer1',revision:1,productId:'p1',shop:'Current fixture shop',source:'Fictional source',date:today,
  validFrom:today,validUntil:today,amountCents:150,size:500,unit:'g',active:true};
function props(lang, extra={}) {
  const t=i18n.forLocale(lang).t;
  const callbacks={setCatalogForm:vi.fn(),addCatalog:vi.fn(),onScan:vi.fn(),cancelEdit:vi.fn(),startEdit:vi.fn(),saveCatalog:vi.fn(),
    buyProduct:vi.fn(),savePrice:vi.fn(),deleteCatalog:vi.fn(),deletePrice:vi.fn(),setOfferPrice:vi.fn(),onNormalizedPurchase:vi.fn()};
  const connection={ready:true,saving:false,save:vi.fn(),retry:vi.fn()};
  const promo={connection,onAdd:vi.fn(),today,products:[product],rows:promotionRows([offer], [product], [], [], today)};
  return {...callbacks,t,formats:createLocaleFormatters(lang),catalogForm:{name:''},catalogCount:1,
    catalogView:[product],locations:[],normalizedData:{householdId:'fictional',retailers:[],categories:[]},promotions:promo,
    priceHistory:[],priceHistoryDate:today,searchBox:()=>null,isEditing:()=>false,shopsOf,lastPrice,verdictFor,
    offerStock:()=>0,openHistory:{},offerPrice:{}, ...extra};
}
for(const lang of ['de','es','en'])test('separates recorded prices and promotions without resetting drafts or writing data ('+lang+')',()=>{
  const p=props(lang), t=p.t;
  render(<OffersView {...p}/>);
  const tracking=screen.getByRole('button',{name:t('catalog.mode.tracking')});
  const promotions=screen.getByRole('button',{name:t('catalog.mode.promotions')});
  expect(tracking.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('table',{name:t('catalog.comparison.label')})).toBeTruthy();
  expect(screen.queryByRole('region',{name:t('promotions.heading')})).toBeNull();
  fireEvent.click(promotions);
  expect(promotions.getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('table',{name:t('catalog.comparison.label')})).toBeNull();
  const panel=screen.getByRole('region',{name:t('promotions.heading')});
  const card=panel.querySelector('[data-notification-promotion="offer1"]');
  expect(card.textContent).toContain(offer.shop);
  expect(card.textContent).toContain(offer.source);
  expect(card.textContent).toContain(p.formats.formatDate(today));
  fireEvent.click(within(panel).getByRole('button',{name:t('promotions.create')}));
  const form=panel.querySelector('form');
  fireEvent.change(within(form).getByLabelText(t('promotions.retailer')),{target:{value:'Unfinished fixture'}});
  fireEvent.click(tracking);
  expect(screen.queryByRole('region',{name:t('promotions.heading')})).toBeNull();
  fireEvent.click(promotions);
  expect(within(form).getByLabelText(t('promotions.retailer')).value).toBe('Unfinished fixture');
  expect(panel.querySelector('form')).toBe(form);
  expect(p.promotions.connection.save).not.toHaveBeenCalled();
  expect(p.promotions.onAdd).not.toHaveBeenCalled();
  for(const name of ['setCatalogForm','addCatalog','onScan','cancelEdit','startEdit','saveCatalog','buyProduct','savePrice','deleteCatalog','deletePrice','setOfferPrice','onNormalizedPurchase'])expect(p[name]).not.toHaveBeenCalled();
});

test('a promotion notification opens the recorded promotions mode; a price notification opens tracking',()=>{
 const p=props('de',{initialSelectedId:product.id,initialPromotionId:offer.id});
 const {unmount}=render(<OffersView {...p}/>);
 expect(screen.getByRole('button',{name:p.t('catalog.mode.promotions')}).getAttribute('aria-pressed')).toBe('true');
 expect(screen.getByRole('region',{name:p.t('promotions.heading')}).querySelector('[data-notification-promotion="offer1"]')).toBeTruthy();
 unmount();
 render(<OffersView {...p} initialPromotionId={undefined}/>);
 expect(screen.getByRole('button',{name:p.t('catalog.mode.tracking')}).getAttribute('aria-pressed')).toBe('true');
 expect(screen.getByRole('region',{name:p.t('catalog.detail.label',{name:product.name})})).toBeTruthy();
});

test('local mode still allows flyer inspection and never implies a confirmed promotion feed',()=>{
 const p=props('de',{normalizedData:undefined,promotions:undefined});
 render(<OffersView {...p}/>);
 fireEvent.click(screen.getByRole('button',{name:p.t('catalog.mode.promotions')}));
 expect(screen.getByText(p.t('catalog.mode.localPromotions'))).toBeTruthy();
 expect(screen.getByRole('region',{name:p.t('flyer.heading')})).toBeTruthy();
 expect(screen.queryByRole('region',{name:p.t('promotions.heading')})).toBeNull();
});
