import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {expect,test,vi} from 'vitest';
import {FlyerImportReview} from '../../src/features/catalog/FlyerImportReview.jsx';
import {defaultTranslator} from '../../src/i18n/index.js';
import {defaultFormatters} from '../../src/i18n/index.js';
const md={retailer:'Lidl',channel:'store',region:'12345',validFrom:'2027-01-05',validUntil:'2027-01-05',sourceUrl:'https://www.lidl.de/fictional'};
const candidate={...md,page:1,name:'Fixture milk',quantity:500,unit:'ml',priceCents:99,type:'promotion',condition:'unknown',conditionText:'',reasons:['review-required'],evidence:['Fixture milk','Je 500 ml','0,99'],priceBox:{x:.1,y:.3,width:.2,height:.1}};
const history=[{key:JSON.stringify(['purchase','p1','l1']),date:'2027-01-02',productId:'product',source:'purchase',unit:'l',comparableQuantity:.5,amountCents:200,unitCents:400,retailer:{label:'Fixture shop'}}];
const confirmed={storageVersion:2,householdId:'home',products:[{id:'product',name:'Fixture milk',packUnit:'ml'}],purchases:[{id:'p1',lines:[{id:'l1'}]}]};
const read=vi.fn(async()=>({metadata:md,pages:[{page:1,preview:'data:image/jpeg;base64,AA=='}],candidates:[candidate]}));
const t=(key,values)=>defaultTranslator.t(key,values),formats=defaultFormatters;
function fill(label,value,scope=screen){fireEvent.change(scope.getByLabelText(label,{exact:true}),{target:{value}});}
async function open(){
 fireEvent.click(screen.getByRole('button',{name:'Prospekte prüfen (Pilot)',exact:true}));
 fill('Gültige PLZ des Markts (oder DE für bundesweit)','12345');fill('Gültig ab',md.validFrom);fill('Gültig bis',md.validUntil);
 fill('Offizielle öffentliche Prospekt-URL (ohne Tracking)',md.sourceUrl);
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
