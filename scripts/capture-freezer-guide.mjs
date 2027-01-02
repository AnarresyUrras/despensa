// Reproducible captures from the credential-free local build only.
// No authenticated browser, remote requests, or actual household records.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
const origin='http://127.0.0.1:4187';
const demoKey='vorratsmanager:v2:demo';
const fixtures={
  de:{locale:'de-DE',mode:'Lokaler Modus',nav:'Hauptnavigation',freezer:'Gefrierschrank',locations:'Lagerorte',name:'Küchengefrierschrank',boxes:['Suppen','Hauptgerichte','Brot'],meals:['Linsensuppe','Gemüsecurry','Tomatensauce']},
  es:{locale:'es-ES',mode:'Modo local',nav:'Navegación principal',freezer:'Congelador',locations:'Ubicaciones',name:'Congelador de la cocina',boxes:['Sopas','Platos principales','Pan'],meals:['Sopa de lentejas','Curry de verduras','Salsa de tomate']},
  en:{locale:'en-GB',mode:'Local mode',nav:'Main navigation',freezer:'Freezer',locations:'Locations',name:'Kitchen freezer',boxes:['Soups','Main meals','Bread'],meals:['Lentil soup','Vegetable curry','Tomato sauce']}
};
const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_BINARY?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_BINARY}:{});
try {
  for(const [language,f] of Object.entries(fixtures)){
    const context=await browser.newContext({locale:f.locale,viewport:{width:1440,height:880},deviceScaleFactor:1,colorScheme:'light',serviceWorkers:'block'});
    const blocked=[];
    try{
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin)await route.continue();
        else if(url.hostname==='fonts.googleapis.com'&&route.request().resourceType()==='stylesheet')await route.fulfill({contentType:'text/css',body:'/* local fallback */'});
        else{blocked.push(url.origin);await route.abort();}
      });
      await context.routeWebSocket('**/*',async socket=>{blocked.push(new URL(socket.url()).origin);await socket.close();});
      const page=await context.newPage();
      await page.goto(origin);
      await page.getByText(f.mode,{exact:true}).waitFor();
      await page.waitForFunction(key=>Boolean(localStorage.getItem(key)),demoKey);
      await page.evaluate(({key,f})=>{
        const compartments=f.boxes.map((name,i)=>({id:'guide-box-'+i,name,level:0,row:0,column:i}));
        const layout={id:'guide-freezer',name:f.name,levels:1,rows:1,columns:3,preferred:true,compartments};
        const date=new Date().toISOString().slice(0,10);
        const freezerMeals=f.meals.map((name,i)=>({id:'guide-meal-'+i,name,date,location:f.name,box:compartments[i===2?0:i].id,portions:[4,3,2][i],small:0}));
        localStorage.setItem(key,JSON.stringify({stock:[],freezerMeals,freezerLayouts:[layout],freezerLog:[],catalog:[],shopping:[],plan:[],purchases:[],cooks:[],kitchenLayouts:[]}));
      },{key:demoKey,f});
      await page.reload();
      await page.getByText(f.mode,{exact:true}).waitFor();
      await page.getByRole('navigation',{name:f.nav}).getByRole('button',{name:f.freezer,exact:true}).click();
      await page.getByRole('button',{name:f.locations,exact:true}).click();
      for(const meal of f.meals)await page.getByRole('button',{name:new RegExp(meal)}).first().waitFor();
      await page.screenshot({path:fileURLToPath(new URL('../public/welcome/example-freezer-'+language+'.jpg',import.meta.url)),type:'jpeg',quality:84,animations:'disabled'});
      if(blocked.length)throw new Error('Unexpected nonlocal request');
    }finally{await context.close();}
  }
}finally{await browser.close();}
