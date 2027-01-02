import { test, expect } from '@playwright/test';

test('changes between price tracking and flyer review without losing data or drafts', async ({page,context,baseURL}) => {
  const origin=new URL(baseURL).origin, blocked=[];
  await context.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    blocked.push(new URL(route.request().url()).origin);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*',async socket=>{blocked.push(new URL(socket.url()).origin);await socket.close();});
  const read=()=>page.evaluate(()=>localStorage.getItem('vorratsmanager:v2:demo'));
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();
  const nav=page.getByRole('navigation',{name:'Hauptnavigation'});
  const offers=nav.getByRole('button',{name:'Angebote',exact:true});
  if(!await offers.isVisible())await nav.getByRole('button',{name:'Mehr',exact:true}).click();
  await offers.click();
  const before=await read();
  const tracking=page.getByRole('button',{name:'Preise verfolgen',exact:true});
  const promotions=page.getByRole('button',{name:'Aktuelle Angebote',exact:true});
  const catalog=page.getByRole('region',{name:'Produktkatalog',exact:true});
  await expect(tracking).toHaveAttribute('aria-pressed','true');
  await expect(catalog).toBeVisible();
  await expect(page.getByRole('region',{name:'Prospekte prüfen (Pilot)',exact:true})).toHaveCount(0);
  await promotions.click();
  await expect(promotions).toHaveAttribute('aria-pressed','true');
  await expect(catalog).toHaveCount(0);
  const flyer=page.getByRole('region',{name:'Prospekte prüfen (Pilot)',exact:true});
  await flyer.getByRole('button',{name:'Prospekte prüfen (Pilot)',exact:true}).click();
  await flyer.getByLabel('Gültige PLZ des Markts (oder DE für bundesweit)',{exact:true}).fill('12345');
  await tracking.click();
  await expect(catalog).toBeVisible();
  await expect(flyer).toHaveCount(0);
  await promotions.click();
  await expect(flyer.getByLabel('Gültige PLZ des Markts (oder DE für bundesweit)',{exact:true})).toHaveValue('12345');
  await expect.poll(read).toBe(before);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(()=>window.innerWidth));
  expect(blocked).toEqual([]);
});
