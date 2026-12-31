import {test,expect} from './local-fixtures.js';
import {requirePaddleAssets} from '../scripts/prepare-paddle-ocr-assets.mjs';
import {prepareFlyerForm,syntheticFlyer,syntheticFlyerPdf} from './fixtures/flyer.mjs';
const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const demo=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
async function open(page){
 await page.goto('/');await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();
 await expect.poll(async()=>await demo(page)!==null).toBe(true);
 const nav=page.getByRole('navigation',{name:'Hauptnavigation'});
 if(!await button(nav,'Angebote').isVisible())await button(nav,'Mehr').click();
 await button(nav,'Angebote').click();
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
 await button(panel,'Prospekt lesen').click();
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
