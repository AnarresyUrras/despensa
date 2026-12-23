import { test,expect,signIn,nav } from './fixture.mjs';
import { syntheticPhoto } from '../fixtures/paddle-receipt.mjs';
const button=(root,name)=>root.getByRole('button',{name,exact:true});
async function records(households,kind){const {data,error}=await households.a.client.from('household_items').select('data').eq('household_id',households.shared.id).eq('kind',kind);if(error)throw error;return data.map(row=>row.data);}
test('authenticated v2 default Paddle and explicit Tesseract preview preserves an edited receipt and cancels without stock or purchase writes',async({page,ownerHousehold:households,request})=>{
 test.setTimeout(180000);const manifest=await request.get('/paddle-ocr/manifest.json');expect(manifest.ok()&&(await manifest.json()).available,'Authenticated alternative reader requires verified local assets').toBe(true);
 await signIn(page,households.a);await nav(page,'Ausgaben');const purchases=await records(households,'purchase'),stock=await records(households,'stock');
 await button(page,'Kassenbon scannen').click();const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles(await syntheticPhoto(page));await button(capture,'Foto übernehmen').click();
 const review=page.getByRole('dialog',{name:'Kassenbon vorbereitet',exact:true});await expect(button(review,'Einkauf prüfen')).toBeEnabled({timeout:90000});await expect(review.getByText('Hauptleser: PaddleOCR')).toBeVisible();await button(review,'Einkauf prüfen').click();
 const form=review.locator('form').filter({has:button(page,'Einkauf speichern')});
 await form.getByLabel('Datum',{exact:true}).fill('2026-03-16');
 const firstLine=form.locator('fieldset.receipt-review-line').first();
 const details=firstLine.locator('details.receipt-line-fields');
 await expect(firstLine.locator('.receipt-line-summary')).toContainText(/BUDWEISER/i);
 await expect(details).toHaveJSProperty('open',false);
 await details.locator('summary').click();
 const original=firstLine.getByLabel('Beschreibung',{exact:true});
 await expect(original).toBeVisible();
 await original.fill('Fiktive Korrektur vor Alternativerkennung');
 await expect(firstLine.locator('.receipt-line-summary')).toContainText('Fiktive Korrektur vor Alternativerkennung');
 const alternate=button(review,'Tesseract ausprobieren');await expect(alternate).toBeEnabled();await alternate.click();const preview=review.getByRole('region',{name:'Vorschau des alternativen Lesers (Tesseract)'});await expect(preview).toBeVisible({timeout:90000});await expect(preview.getByRole('listitem')).toHaveCount(6);await expect(preview).toContainText('13,83');await expect(preview).toContainText('nicht erkannt');
 expect(await records(households,'purchase')).toEqual(purchases);expect(await records(households,'stock')).toEqual(stock);
 await button(preview,'Diese Lesung zur Prüfung verwenden').click();await expect(form.getByLabel('Datum',{exact:true})).toHaveValue('');await expect(form.locator('fieldset.receipt-review-line')).toHaveCount(6);
 await button(review,'Vorherige Lesung und Änderungen wiederherstellen').click();
 await expect(form.getByLabel('Datum',{exact:true})).toHaveValue('2026-03-16');
 await expect(firstLine.locator('.receipt-line-summary')).toContainText('Fiktive Korrektur vor Alternativerkennung');
 // The restored form is intentionally remounted and collapses the line details.
 await expect(details).toHaveJSProperty('open',false);
 await details.locator('summary').click();
 await expect(original).toBeVisible();
 await expect(original).toHaveValue('Fiktive Korrektur vor Alternativerkennung');
 await button(form,'Abbrechen').click();await button(review,'Foto verwerfen').click();await expect(review).toHaveCount(0);expect(await records(households,'purchase')).toEqual(purchases);expect(await records(households,'stock')).toEqual(stock);
});
