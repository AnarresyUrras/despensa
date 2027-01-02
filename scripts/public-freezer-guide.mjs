import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';

export const freezerGuidePath = locale => '/welcome/freezer-' + locale + '.html';
const names = { de:'Deutsch', es:'Español', en:'English' };
const h = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const freezerGuideCopy = {
  de: {
    title:'Gefrierschrank organisieren: Fächer und Portionen | Squiroo',
    description:'Organisiere deinen Gefrierschrank nach Fächern und behalte eingefrorene Gerichte und Portionen im Blick. Eine praktische Anleitung mit Squiroo.',
    headline:'Gefrierschrank organisieren, ohne jede Schublade zu öffnen.',
    intro:'Wo liegt die Linsensuppe, und reichen die eingefrorenen Portionen für morgen? Ein Gefrierplan hilft dir, genau das zu prüfen, bevor du den Schrank öffnest.',
    link:'Anleitung: Gefrierschrank organisieren',
    back:'Alle Squiroo-Funktionen', alt:'Beispiel eines Gefrierplans in Squiroo mit benannten Fächern und eingefrorener Linsensuppe, Gemüsecurry und Tomatensauce.',
    full:'Gefrierplan in voller Größe ansehen',
    workflow:'So richtest du deinen Gefrierplan ein',
    steps:[
      ['Schubladen benennen','Öffne Gefrierschrank und dann Lagerorte. Lege einen Gefrierschrank an und passe die Ebenen, Zeilen und Spalten an deinen tatsächlichen Schrank an. Verwende kurze Namen, die auf deinen Etiketten stehen, z. B. Suppen oder Brot.'],
      ['Eingefrorenes erfassen','Wechsle zu Bestand und erfasse ein Gericht mit Datum, Anzahl der Portionen und Fach. Zutaten wie gefrorene Erbsen gehören als Zutaten in den Bestand, nicht als fertige Mahlzeiten.'],
      ['Portionen finden und umziehen','Im Gefrierplan siehst du die Gerichte pro Fach. Tippe auf ein Gericht. Wenn du Platz brauchst, kannst du ausgewählte Portionen innerhalb des Plans verschieben. Wenn du Essen entnimmst, passe die Anzahl an.'],
      ['Für die Woche planen','Wähle passende Gerichte im Essensplan. Prüfe vorher, wie viele Portionen noch verfügbar sind, damit die Planung zum tatsächlichen Bestand passt.']
    ],
    exampleTitle:'Ein kleines Beispiel',example:'Vier Portionen Linsensuppe und zwei Portionen Tomatensauce liegen im Suppenfach; drei Portionen Curry im Hauptgerichtefach. Wenn du zwei Suppenportionen isst, bleibt der Rest im selben Fach. Du musst nicht für jede Portion einen neuen Eintrag anlegen.',
    limit:'Squiroo verwaltet deine eingetragenen Mengen und Daten. Es kann nicht feststellen, ob Lebensmittel noch sicher zu essen sind. Prüfe die Verpackungsangaben und die Bedingungen der Lagerung selbst.',
    closing:'Du kannst klein anfangen: ein Gefrierschrank, ein Fach und das nächste eingefrorene Gericht.'
  },
  es: {
    title:'Organiza tu congelador por cajones y raciones | Squiroo',
    description:'Organiza el congelador por cajones y controla los platos congelados y las raciones disponibles con esta guía práctica de Squiroo.',
    headline:'Organiza el congelador sin abrir todos los cajones.',
    intro:'¿Dónde está la sopa de lentejas y quedan raciones suficientes para mañana? Un plano del congelador te ayuda a comprobarlo antes de abrirlo.',
    link:'Guía: cómo organizar el congelador',
    back:'Todas las funciones de Squiroo',alt:'Ejemplo de plano del congelador de Squiroo con compartimentos etiquetados y sopa de lentejas, curry de verduras y salsa de tomate.',
    full:'Ver el plano del congelador a tamaño completo',
    workflow:'Cómo configurar el plano del congelador',
    steps:[
      ['Pon nombre a los cajones','En Congelador, abre Ubicaciones. Crea un congelador y ajusta los niveles, filas y columnas a su distribución real. Utiliza nombres breves que coincidan con tus etiquetas, como Sopas o Pan.'],
      ['Registra lo que tienes congelado','En Existencias, registra un plato con fecha, número de raciones y compartimento. Los guisantes congelados, por ejemplo, son ingredientes, no platos preparados.'],
      ['Encuentra y mueve raciones','En el plano, localiza el plato en su compartimento y pulsa sobre él. Si necesitas hacer sitio, puedes mover las raciones seleccionadas. Al sacar comida, ajusta la cantidad que queda.'],
      ['Planifica la semana','Elige platos adecuados en el menú semanal. Comprueba cuántas raciones tienes antes de planificar para que el menú refleje tus existencias reales.']
    ],
    exampleTitle:'Un ejemplo pequeño',example:'Tienes cuatro raciones de sopa de lentejas y dos de salsa de tomate en el compartimento de sopas, y tres de curry en el de platos principales. Si coméis dos raciones de sopa, el resto sigue en el mismo sitio. No necesitas crear una ficha nueva para cada ración.',
    limit:'Squiroo organiza las cantidades y fechas que registras. No puede determinar si un alimento se conserva en buenas condiciones para comerlo. Comprueba las indicaciones del envase y las condiciones de conservación.',
    closing:'Empieza con algo pequeño: un congelador, un cajón y el próximo plato que congeles.'
  },
  en: {
    title:'Organise your freezer by drawers and portions | Squiroo',
    description:'Organise your freezer by compartment and keep track of frozen meals and portions with this practical Squiroo guide.',
    headline:'Organise your freezer without opening every drawer.',
    intro:'Where is the lentil soup, and are there enough portions for tomorrow? A freezer map helps you check before you open a drawer.',
    link:'Guide: organise your freezer',
    back:'All Squiroo features',alt:'Example Squiroo freezer map with named compartments containing lentil soup, vegetable curry and tomato sauce.',
    full:'View the full-size freezer map',
    workflow:'Setting up your freezer map',
    steps:[
      ['Name your drawers','Open Freezer, then Locations. Add a freezer and customise its levels, rows and columns to match the real appliance. Use short names that match your labels, such as Soups or Bread.'],
      ['Record what you freeze','In Stock, record a meal with its date, portion count and compartment. Frozen peas, for example, should be tracked as an ingredient rather than a prepared meal.'],
      ['Find and move portions','Find the meal in its compartment on the map and select it. If you need space, move the selected portions within the plan. When you take food out, adjust the quantity that remains.'],
      ['Plan the week','Choose suitable meals in the meal plan. Check the portions available before planning, so your menu reflects what is actually in stock.']
    ],
    exampleTitle:'A small example',example:'Four portions of lentil soup and two of tomato sauce sit in the soup compartment, with three portions of curry in the main-meal compartment. If you eat two soup portions, the remainder stays in the same compartment. There is no need to create a new record for every portion.',
    limit:'Squiroo tracks the quantities and dates you enter. It cannot determine whether a food is safe to eat. Check the packaging instructions and storage conditions yourself.',
    closing:'Start small: one freezer, one compartment and the next meal you freeze.'
  }
};
export function renderFreezerGuide(locale, publicOrigin, landingCopy){
  const copy=freezerGuideCopy[locale], common=landingCopy[locale];
  if(!copy||!common)throw new RangeError('Unsupported public locale');
  const canonical=lang=>publicOrigin+freezerGuidePath(lang);
  const links=PUBLIC_LANDING_LOCALES.map(lang=>`  <link rel="alternate" hreflang="${lang}" href="${canonical(lang)}"/>`).join('\n');
  const nav=PUBLIC_LANDING_LOCALES.map(lang=>`<a href="${freezerGuidePath(lang)}" lang="${lang}" hreflang="${lang}"${lang===locale?' aria-current="page"':''}>${names[lang]}</a>`).join('');
  const steps=copy.steps.map(([title,text])=>`<li><div><h3>${h(title)}</h3><p>${h(text)}</p></div></li>`).join('\n');
  const image='/welcome/example-freezer-'+locale+'.jpg';
  return `<!doctype html>
<!-- Generated by scripts/generate-public-landing.mjs; update scripts/public-freezer-guide.mjs. -->
<html lang="${locale}">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta name="theme-color" content="#103E2C"/>
  <title>${h(copy.title)}</title>
  <meta name="description" content="${h(copy.description)}"/>
  <meta name="robots" content="index,follow"/>
  <link rel="canonical" href="${canonical(locale)}"/>
${links}
  <link rel="alternate" hreflang="x-default" href="${canonical('de')}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:site_name" content="Squiroo"/>
  <meta property="og:title" content="${h(copy.title)}"/>
  <meta property="og:description" content="${h(copy.description)}"/>
  <meta property="og:url" content="${canonical(locale)}"/>
  <meta property="og:locale" content="${common.ogLocale}"/>
  <meta property="og:image" content="${publicOrigin+image}"/>
  <meta property="og:image:alt" content="${h(copy.alt)}"/>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg"/>
  <link rel="stylesheet" href="/welcome/landing.css"/>
</head>
<body>
  <a class="skip" href="#content">${h(common.skip)}</a>
  <header class="wrapper header">
    <a href="${publicLandingPath(locale)}"><img class="brand" src="/brand/squiroo-logo.svg" alt="Squiroo" width="690" height="187"/></a>
    <nav class="languages" aria-label="${h(common.languageNav)}">${nav}</nav>
  </header>
  <main id="content" class="wrapper" tabindex="-1">
    <a class="guide-back" href="${publicLandingPath(locale)}">${h(copy.back)}</a>
    <section class="hero guide-hero">
      <div><h1>${h(copy.headline)}</h1><p class="intro">${h(copy.intro)}</p><a class="cta" href="/">${h(common.open)}</a></div>
      <figure class="hero-art"><img src="${image}" alt="${h(copy.alt)}" width="1440" height="880" fetchpriority="high"/><figcaption>${h(common.exampleCaption)} <a class="example-link" href="${image}">${h(copy.full)}</a></figcaption></figure>
    </section>
    <section class="features guide-steps" aria-labelledby="workflow-heading">
      <h2 id="workflow-heading">${h(copy.workflow)}</h2>
      <ol class="steps" role="list">${steps}</ol>
    </section>
    <section class="privacy" aria-labelledby="example-heading">
      <h2 id="example-heading">${h(copy.exampleTitle)}</h2><p>${h(copy.example)}</p><p class="guide-limit">${h(copy.limit)}</p>
    </section>
    <section class="closing"><div><h2>${h(copy.closing)}</h2></div><a class="cta" href="/">${h(common.open)}</a></section>
  </main>
  <footer class="wrapper footer"><p>Squiroo · ${h(common.footer)}</p></footer>
</body>
</html>
`;
}
