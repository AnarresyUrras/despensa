import {test,expect} from './local-fixtures.js';
import {requirePaddleAssets} from '../scripts/prepare-paddle-ocr-assets.mjs';
import {prepareFlyerForm,syntheticFlyer,syntheticFlyerPdf,confirmFlyerLayout} from './fixtures/flyer.mjs';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const demo=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
async function open(page){
 await page.goto('/');await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();
 await expect.poll(async()=>await demo(page)!==null).toBe(true);
 const nav=page.getByRole('navigation',{name:'Hauptnavigation'});
 if(!await button(nav,'Angebote').isVisible())await button(nav,'Mehr').click();
 await button(nav,'Angebote').click();
 await button(page,'Aktuelle Angebote').click();
 const panel=page.getByRole('region',{name:'Prospekte prüfen (Pilot)',exact:true});
 await button(panel,'Prospekte prüfen (Pilot)').click();
 return panel;
}
for(const pdf of [false,true])test('locally reads and reviews '+(pdf?'explicit page 102 of a long PDF':'a synthetic image')+' without writes',async({page,request})=>{
 test.setTimeout(150000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available).toBe(true);
 test.skip(!available,'Verified OCR model unavailable in this build');
 const panel=await open(page),before=await demo(page);
 await prepareFlyerForm(panel,pdf?syntheticFlyerPdf():await syntheticFlyer(page));
 if(pdf){
   await button(panel,'Prospekt lesen').click();await expect(panel.getByRole('alert')).toContainText('PDF hat mehr als 80 Seiten');
   await panel.getByLabel('PDF-Seitenauswahl (max. 80 Seiten pro Durchgang)',{exact:true}).fill('102');
 }
 await button(panel,'Prospekt lesen').click();await confirmFlyerLayout(panel);
 await expect(panel.locator('.flyer-candidate')).not.toHaveCount(0,{timeout:110000});
 const row=panel.locator('.flyer-candidate').first();
 await row.locator('summary').click();
 await expect(row.getByRole('img')).toHaveAttribute('alt',pdf?'Originalseite 102 mit markiertem Preis':'Originalseite 1 mit markiertem Preis');
 await expect(row.getByLabel('Packungspreis (€)',{exact:true})).toHaveValue('0.99');
 await row.getByLabel('Produktbezeichnung',{exact:true}).fill('Fixture milk');
 await row.getByLabel('Packungsmenge',{exact:true}).fill('500');
 await row.getByLabel('Einheit',{exact:true}).selectOption('ml');
 await row.getByLabel('Preisbedingung',{exact:true}).selectOption('unconditional');
 await row.getByRole('checkbox').check();
 await button(row,'Geprüftes Angebot vergleichen').click();
 await expect(row).toContainText('Vergleichspreis: 1,98');
 await expect(row.getByRole('status')).toContainText('Kein bestätigter Haushalts-Preisverlauf');
 await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 expect(await demo(page)).toEqual(before);
 await button(panel,'Prospektprüfung schließen').click();
 expect(await demo(page)).toEqual(before);
});

test('keeps a completed PDF page and its edited review when a later page fails, then retries only the remainder',async({page,request})=>{
 test.setTimeout(150000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available).toBe(true);
 test.skip(!available,'Verified OCR model unavailable in this build');
 await page.addInitScript(()=>{
   const original=window.createImageBitmap.bind(window);let pdfCanvasCalls=0;
   window.createImageBitmap=(source,...args)=>{
     if(source instanceof HTMLCanvasElement&&Math.max(source.width,source.height)>=2000&&++pdfCanvasCalls===2)return Promise.reject(new Error('Synthetic second-page bitmap failure'));
     return original(source,...args);
   };
 });
 const panel=await open(page),before=await demo(page);
 await prepareFlyerForm(panel,syntheticFlyerPdf(2,{allPages:true}));
 await panel.getByLabel('PDF-Seitenauswahl (max. 80 Seiten pro Durchgang)',{exact:true}).fill('1-2');
 await button(panel,'Prospekt lesen').click();await confirmFlyerLayout(panel);
 await expect(panel.getByRole('alert')).toContainText('Seite 2: Texterkennung', {timeout:110000});
 await expect(panel.getByText(/Teilergebnis:/u)).toBeVisible();
 const first=panel.locator('.flyer-candidate').first();await first.locator('summary').click();
 await expect(first.getByRole('img')).toHaveAttribute('alt','Originalseite 1 mit markiertem Preis');
 await first.getByLabel('Produktbezeichnung',{exact:true}).fill('Edited fixture milk');
 await button(panel,'Übrige PDF-Seiten erneut lesen').click();
 await expect(panel.getByRole('alert')).toHaveCount(0,{timeout:110000});
 await expect(panel.getByText(/mögliche Preisangaben auf 2 Seiten/u)).toBeVisible();
 await expect(first.getByLabel('Produktbezeichnung',{exact:true})).toHaveValue('Edited fixture milk');
 const second=panel.locator('.flyer-candidate').filter({has:page.locator('summary').filter({hasText:'Seite 2'})}).first();
 await second.locator('summary').click();await expect(second.getByRole('img')).toHaveAttribute('alt','Originalseite 2 mit markiertem Preis');
 expect(await demo(page)).toEqual(before);
});

test('asks to confirm an unfamiliar sample, remembers compatible geometry locally, and lets the user forget it',async({page,request})=>{
 test.setTimeout(150000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available).toBe(true);
 test.skip(!available,'Verified OCR model unavailable in this build');
 const panel=await open(page),before=await demo(page);
 await prepareFlyerForm(panel,syntheticFlyerPdf(2,{allPages:true}));
 await panel.getByLabel('PDF-Seitenauswahl (max. 80 Seiten pro Durchgang)',{exact:true}).fill('1-2');
 await button(panel,'Prospekt lesen').click();
 const format=panel.getByRole('region',{name:'Prospektformat prüfen',exact:true});
 await expect(format.getByRole('heading')).toContainText('Seite 1',{timeout:110000});
 await expect(panel.locator('.flyer-candidate')).toHaveCount(0);
 await expect(format.getByRole('img')).toHaveAttribute('alt','Originalseite 1 mit markierten Preisrollen');
 await confirmFlyerLayout(panel);
 await expect(panel.getByText(/mögliche Preisangaben auf 2 Seiten/u)).toBeVisible({timeout:110000});
 await expect(panel.getByText(/1 Seiten mit kompatiblem Preisformat erkannt/u)).toBeVisible();
 const stored=await page.evaluate(()=>localStorage.getItem('squiroo:flyer-layout-profiles:v1'));
 expect(stored).toBeTruthy();expect(stored).not.toContain('Fixture');expect(stored).not.toContain('0,99');expect(stored).not.toContain('data:image');
 await button(panel,'Andere Dateien prüfen').click();await prepareFlyerForm(panel,syntheticFlyerPdf(1,{allPages:true}));
 await button(panel,'Prospekt lesen').click();
 await expect(panel.getByText(/mögliche Preisangaben auf 1 Seiten/u)).toBeVisible({timeout:110000});
 await expect(format).toHaveCount(0);
 await button(panel,'Andere Dateien prüfen').click();await prepareFlyerForm(panel,await syntheticFlyer(page,{triplet:true}));
 await button(panel,'Prospekt lesen').click();await expect(format.getByRole('heading')).toContainText('Seite 1',{timeout:110000});
 await button(format,'Später prüfen und weiterlesen').click();
 await expect(panel.getByText(/mögliche Preisangaben auf 1 Seiten/u)).toBeVisible({timeout:110000});
 await expect(panel.getByRole('region',{name:'Preisformate zur späteren Prüfung'})).toContainText('1');
 await button(panel,'Andere Dateien prüfen').click();await prepareFlyerForm(panel,syntheticFlyerPdf(3,{allPages:true,ambiguousPage:2}));
 await button(panel,'Prospekt lesen').click();
 await expect(panel.getByText(/mögliche Preisangaben auf 3 Seiten/u)).toBeVisible({timeout:110000});
 await expect(format).toHaveCount(0);
 await expect(panel.getByRole('region',{name:'Preisformate zur späteren Prüfung'})).toContainText('2');
 await button(panel,'Gespeicherte Formate vergessen').click();
 expect(await page.evaluate(()=>localStorage.getItem('squiroo:flyer-layout-profiles:v1'))).toBeNull();
 expect(await demo(page)).toEqual(before);
});
