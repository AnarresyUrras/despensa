import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {expect,test,vi} from 'vitest';
import {OffersView} from '../../src/features/catalog/OffersView.jsx';
import {projectNormalizedOffers} from '../../src/features/catalog/normalizedOffers.js';
import {shopsOf,lastPrice,verdictFor} from '../../src/features/catalog/priceRules.js';
import {productPriceTimeline} from '../../src/domain/productPriceTimeline.js';
import {readLocalFlyers} from '../../src/services/flyers/flyerReader.js';
import {FlyerImportReview} from '../../src/features/catalog/FlyerImportReview.jsx';
import {defaultTranslator, i18n,createLocaleFormatters} from '../../src/i18n/index.js';
import {defaultFormatters} from '../../src/i18n/index.js';
vi.mock('../../src/services/flyers/flyerReader.js',()=>({readLocalFlyers:vi.fn()}));
const md={retailer:'Lidl',channel:'store',region:'12345',validFrom:'2027-01-05',validUntil:'2027-01-05',sourceUrl:null};
const candidate={...md,page:1,name:'Fixture milk',quantity:500,unit:'ml',priceCents:99,type:'promotion',condition:'unknown',conditionText:'',reasons:['review-required'],evidence:['Fixture milk','Je 500 ml','0,99'],priceBox:{x:.1,y:.3,width:.2,height:.1}};
const history=[{key:JSON.stringify(['purchase','p1','l1']),date:'2027-01-02',productId:'product',source:'purchase',unit:'l',comparableQuantity:.5,amountCents:200,unitCents:400,retailer:{label:'Fixture shop'}}];
const confirmed={storageVersion:2,householdId:'home',products:[{id:'product',name:'Fixture milk',packUnit:'ml'}],purchases:[{id:'p1',lines:[{id:'l1'}]}]};
const read=vi.fn(async()=>({metadata:md,pages:[{page:1,preview:'data:image/jpeg;base64,AA=='}],candidates:[candidate]}));
const t=(key,values)=>defaultTranslator.t(key,values),formats=defaultFormatters;
function fill(label,value,scope=screen){fireEvent.change(scope.getByLabelText(label,{exact:true}),{target:{value}});}
async function open(){
 fireEvent.click(screen.getByRole('button',{name:'Prospekte prüfen (Pilot)',exact:true}));
 fill('Gültige PLZ des Markts (oder DE für bundesweit)','12345');fill('Gültig ab',md.validFrom);fill('Gültig bis',md.validUntil);
 expect(screen.queryByLabelText(/Prospekt-URL/u)).toBeNull();
 fireEvent.change(screen.getByLabelText('Prospektdateien',{exact:true}),{target:{files:[new File(['fake'],'fixture.png',{type:'image/png'})]}});
 fireEvent.submit(screen.getByRole('button',{name:'Prospekt lesen',exact:true}).closest('form'));
 await screen.findByText(/Fixture milk.*0,99/u,{selector:'summary'});
 const details=screen.getByText(/Fixture milk.*0,99/u,{selector:'summary'}).closest('details');
 details.open=true;fireEvent(details,new Event("toggle"));return within(details);
}
test('checks channel before showing a saving; confirmed changes invalidate stale selected reference evidence',async()=>{
 const {rerender}=render(<FlyerImportReview confirmed={confirmed} timeline={history} today="2027-01-05" t={t} formats={formats} read={read}/>);
 const row=await open();
 expect(read).toHaveBeenCalledWith(expect.any(Array),expect.objectContaining({metadata:md}));
 fill('Preisbedingung','unconditional',row);
 fireEvent.click(row.getByRole('checkbox'));fireEvent.click(row.getByRole('button',{name:'Geprüftes Angebot vergleichen'}));
 await waitFor(()=>expect(row.getByRole('status').textContent).toContain('Kein bestätigter Vergleichspreis'));
 fireEvent.click(row.getByRole('checkbox',{name:/Fixture shop/u}));
 expect(row.getByRole('status').textContent).toContain('50,5% günstiger');
 rerender(<FlyerImportReview confirmed={confirmed} timeline={[{...history[0],amountCents:250,unitCents:500}]} today="2027-01-05" t={t} formats={formats} read={read}/>);
 expect(row.getByRole('checkbox',{name:/Fixture shop/u}).checked).toBe(false);
 expect(row.getByRole('status').textContent).toContain('Kein bestätigter Vergleichspreis');
 fireEvent.click(screen.getByRole('button',{name:'Prospektprüfung schließen'}));
 expect(screen.queryByText(/Fixture milk.*0,99/u)).toBeNull();
});

test('one flyer and one promotions panel survive unrelated product changes and correction; failure/cancel retain the draft',async()=>{
 readLocalFlyers.mockImplementation(read);
 const product={id:'product',name:'Fixture milk',packUnit:'ml',packSize:1000,stockUnit:'packages'};
 const other={...product,id:'other-product',name:'Fixture oil'};
 const source={...confirmed,products:[product,other],categories:[],retailers:[],purchases:[{id:'p1',date:'2027-01-02',store:'Fixture shop',retailerId:null,currency:'EUR',totalCents:396,couponCents:0,lines:[{id:'l1',description:'Fixture milk',locationId:'fixture-location',productId:product.id,packSize:1000,packUnit:'ml',packageCount:4,amountCents:396,onOffer:null}]}]};
 const corrected=structuredClone(source);corrected.purchases[0].lines[0].packSize=500;
 const today='2027-01-05';const voided=new Set();
 let finish;
 const onSubmit=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
 const properties=data=>{
   const timeline=productPriceTimeline({data,pricing:new Map(),voided,today});
   return {initialSelectedId:product.id,catalogForm:{name:''},locations:[],catalogCount:2,catalogView:projectNormalizedOffers(data.products,new Map(),timeline),
     searchBox:()=>null,isEditing:()=>false,shopsOf,lastPrice,verdictFor,offerStock:()=>0,openHistory:{},offerPrice:{},normalizedData:data,
     flyerConfirmedData:data,priceHistory:timeline,priceHistoryDate:today,promotions:{connection:{ready:true},rows:[],products:data.products,today},packageCorrection:{data,voided,today,busy:false,onSubmit},t,formats};
 };
 const {rerender}=render(<OffersView {...properties(source)}/>);
 const singlePanel=()=>{
   expect(document.querySelectorAll('.flyer-review')).toHaveLength(1);
   expect(document.querySelectorAll('.active-promotions')).toHaveLength(1);
 };
 fireEvent.click(screen.getByRole('button',{name:'Aktuelle Angebote',exact:true}));
 singlePanel();
 const row=await open();fill('Preisbedingung','unconditional',row);fireEvent.click(row.getByRole('checkbox'));fireEvent.click(row.getByRole('button',{name:'Geprüftes Angebot vergleichen'}));
 const reference=()=>row.getByRole('checkbox',{name:/Fixture shop/u});
 fireEvent.click(reference());expect(reference().checked).toBe(true);
 // Switching unrelated product ordering or refreshing its inventory must neither
 // remount the open reader nor duplicate its adjacent active promotions panel.
 rerender(<OffersView {...properties({...source,products:[other,product]})}/>);
 singlePanel();expect(reference().checked).toBe(true);expect(row.getByLabelText('Produktbezeichnung',{exact:true}).value).toBe('Fixture milk');
 const tracking=()=>fireEvent.click(screen.getByRole('button',{name:'Preise verfolgen',exact:true}));
 const showPromotions=()=>fireEvent.click(screen.getByRole('button',{name:'Aktuelle Angebote',exact:true}));
 tracking();
 const detail=within(screen.getByRole('region',{name:'Details: Fixture milk'}));
 const begin=()=>{
   fireEvent.click(detail.getByRole('button',{name:'Packungsgrößen früherer Einkäufe korrigieren'}));
   return within(detail.getByRole('form',{name:'Packungsgrößen früherer Einkäufe korrigieren'}));
 };
 let form=begin();fireEvent.click(form.getByRole('button',{name:'Abbrechen'}));expect(onSubmit).not.toHaveBeenCalled();showPromotions();expect(reference().checked).toBe(true);tracking();
 const submit=form=>{
   fireEvent.click(form.getByRole('checkbox'));fill('Korrigierte Packungsgröße','500',form);
   fireEvent.click(form.getByRole('button',{name:'Ausgewählte Kaufzeilen korrigieren'}));
   showPromotions();singlePanel();expect(row.queryByRole('checkbox',{name:/Fixture shop/u})).toBeNull();
   expect(row.getByLabelText('Produktbezeichnung',{exact:true}).value).toBe('Fixture milk');
 };
 form=begin();submit(form);await act(async()=>finish(false));
 expect(reference().checked).toBe(false);tracking();expect(form.getByRole('alert')).toBeTruthy();
 fireEvent.click(form.getByRole('button',{name:'Abbrechen'}));
 showPromotions();fireEvent.click(reference());tracking();form=begin();submit(form);
 await act(async()=>finish(true));expect(row.queryByRole('checkbox',{name:/Fixture shop/u})).toBeNull();
 rerender(<OffersView {...properties(corrected)}/>);
 singlePanel();expect(reference().checked).toBe(false);expect(reference().parentElement.textContent).toMatch(/3,96.*\/ 2 l/u);
 fireEvent.click(reference());expect(row.getByRole('status').textContent).toContain('günstiger');
 expect(onSubmit).toHaveBeenCalledTimes(2);
});

for(const lang of ['de','es','en'])test(`manual flyer has no URL field in ${lang} and submits source-less local evidence`,async()=>{
 const translator=i18n.forLocale(lang),tr=translator.t;
 const reader=vi.fn(async()=>({metadata:md,pages:[],candidates:[]}));
 render(<FlyerImportReview confirmed={null} timeline={null} today={md.validFrom} t={tr} formats={createLocaleFormatters(translator.locale)} read={reader}/>);
 fireEvent.click(screen.getByRole('button',{name:tr('flyer.heading'),exact:true}));
 const panel=screen.getByRole('region',{name:tr('flyer.heading'),exact:true});
 expect(panel.querySelector('input[type="url"]')).toBeNull();
 fill(tr('flyer.region'),md.region);fill(tr('promotions.validFrom'),md.validFrom);fill(tr('promotions.validUntil'),md.validUntil);
 fireEvent.change(screen.getByLabelText(tr('flyer.files'),{exact:true}),{target:{files:[new File(['fixture'],'fixture.pdf',{type:'application/pdf'})]}});
 fireEvent.submit(screen.getByRole('button',{name:tr('flyer.read'),exact:true}).closest('form'));
 await waitFor(()=>expect(reader).toHaveBeenCalledWith(expect.any(Array),expect.objectContaining({metadata:md})));
});

test('partial PDF retains reviewed candidate and retries the exact remaining pages without losing edits',async()=>{
 const partial={metadata:md,pages:[{page:1,preview:'data:image/jpeg;base64,AA=='}],candidates:[candidate],incomplete:{code:'FLYER_TIMEOUT',stage:'ocr',page:2,remainingPages:[2,3]}};
 const reader=vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce({metadata:md,pages:[{page:2,preview:'data:image/jpeg;base64,AA=='},{page:3,preview:'data:image/jpeg;base64,AA=='}],candidates:[]});
 render(<FlyerImportReview confirmed={confirmed} timeline={history} today={md.validFrom} t={t} formats={formats} read={reader}/>);
 fireEvent.click(screen.getByRole('button',{name:'Prospekte prüfen (Pilot)',exact:true}));
 fill('Gültige PLZ des Markts (oder DE für bundesweit)','12345');fill('Gültig ab',md.validFrom);fill('Gültig bis',md.validUntil);
 fireEvent.change(screen.getByLabelText('Prospektdateien',{exact:true}),{target:{files:[new File(['fixture'],'fixture.pdf',{type:'application/pdf'})]}});
 fill('PDF-Seitenauswahl (max. 80 Seiten pro Durchgang)','1-3');
 fireEvent.submit(screen.getByRole('button',{name:'Prospekt lesen',exact:true}).closest('form'));
 await screen.findByText(/Teilergebnis:/u);expect(screen.getByRole('alert').textContent).toContain('Seite 2: Texterkennung – Zeitlimit erreicht. Nicht gelesen: 2, 3.');
 const row=within(screen.getByText(/Fixture milk.*0,99/u,{selector:'summary'}).closest('details'));
 fill('Produktbezeichnung','Edited fixture',row);
 fireEvent.click(screen.getByRole('button',{name:'Übrige PDF-Seiten erneut lesen',exact:true}));
 await waitFor(()=>expect(screen.queryByText(/Teilergebnis:/u)).toBeNull());
 expect(reader).toHaveBeenLastCalledWith(expect.any(Array),expect.objectContaining({pageNumbers:[2,3],candidateLimit:999}));
 expect(row.getByLabelText('Produktbezeichnung',{exact:true}).value).toBe('Edited fixture');
 expect(screen.getByText(/mögliche Preisangaben auf 3 Seiten/u)).toBeTruthy();
});

for(const lang of ['de','es','en'])test(`manual price role correction and local persistence in ${lang}`,async()=>{
 const translator=i18n.forLocale(lang),tr=translator.t;
 const key='squiroo:flyer-layout-profiles:v1';localStorage.removeItem(key);
 const sample={page:1,boxes:[
   {id:'discount',text:'0,20 €',amountCents:20,priceBox:{x:.13,y:.20,width:.15,height:.0267}},
   {id:'before',text:'1,69',amountCents:169,priceBox:{x:.165,y:.23,width:.05,height:.0147}},
   {id:'current',text:'1,49',amountCents:149,priceBox:{x:.142,y:.247,width:.095,height:.033},anchor:true}
 ]};
 const reader=vi.fn(async(files,{onLayout})=>{
   const profile=await onLayout({sample,preview:'data:image/jpeg;base64,AA=='});
   expect(profile?.kind).toBe('triplet');
   return {metadata:md,pages:[],candidates:[]};
 });
 render(<FlyerImportReview confirmed={null} timeline={null} today={md.validFrom} t={tr} formats={createLocaleFormatters(translator.locale)} read={reader}/>);
 fireEvent.click(screen.getByRole('button',{name:tr('flyer.heading'),exact:true}));
 fill(tr('flyer.region'),md.region);fill(tr('promotions.validFrom'),md.validFrom);fill(tr('promotions.validUntil'),md.validUntil);
 fireEvent.change(screen.getByLabelText(tr('flyer.files'),{exact:true}),{target:{files:[new File(['fixture'],'fixture.pdf',{type:'application/pdf'})]}});
 fireEvent.submit(screen.getByRole('button',{name:tr('flyer.read'),exact:true}).closest('form'));
 const prompt=within(await screen.findByRole('region',{name:tr('flyer.layout.heading')}));
 const confirm=prompt.getByRole('button',{name:tr('flyer.layout.confirm')});
 expect(confirm.disabled).toBe(true);
 fill(tr('flyer.layout.current'),'current',prompt);fill(tr('flyer.layout.previous'),'before',prompt);fill(tr('flyer.layout.discount'),'discount',prompt);
 expect(confirm.disabled).toBe(false);
 fireEvent.click(confirm);
 await waitFor(()=>expect(screen.queryByRole('region',{name:tr('flyer.layout.heading')})).toBeNull());
 expect(JSON.parse(localStorage.getItem(key))?.[0].kind).toBe('triplet');
 expect(localStorage.getItem(key)).not.toMatch(/amountCents|0,20|1,49|before|discountId/);
 localStorage.removeItem(key);
});
