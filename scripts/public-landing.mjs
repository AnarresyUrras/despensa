import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';
import { freezerGuidePath, freezerGuideCopy } from './public-freezer-guide.mjs';

export const publicPageGroups = [publicLandingPath, freezerGuidePath];

export const publicOrigin = 'https://www.squiroo.app';
const canonical = locale => publicOrigin + publicLandingPath(locale);
const socialImage = publicOrigin + '/welcome/social-preview.png';

export const landingCopy = {
  de: {
    ogLocale: "de_DE",
    languageNav: "Sprache wählen",
    skip: "Zum Inhalt",
    open: "App öffnen",
    imageAlt: "Squiroo-Logo mit Eichel auf cremefarbenem Hintergrund",
    title: "Vorratsmanager für Küche und Gefrierschrank | Squiroo",
    description: "Organisiere Lebensmittel, Gefriervorräte und Rezepte, teile deine Einkaufsliste und behalte die Ausgaben für Lebensmittel im Blick – mit Squiroo.",
    eyebrow: "Deine Küche. Euer gemeinsamer Vorrat.",
    headline: "Vorratsmanager für deine Küche und deinen Gefrierschrank.",
    intro: "Wissen, was noch da ist, statt doppelt zu kaufen. Mit Squiroo verwaltest du Lebensmittel, planst Mahlzeiten und teilst deine Einkaufsliste mit deinem Haushalt. Vom Küchenschrank bis zum nächsten Kassenbon.",
    featureHeading: "Alles für den Alltag in deiner Küche",
    featureIntro: "Squiroo verbindet deinen Vorrat mit dem, was du kochen und einkaufen möchtest.",
    features: [
      ["Vorräte und Lagerorte", "Erfasse Lebensmittel, Mengen, geöffnete Packungen und Haltbarkeitsdaten. Gestalte deinen Küchenplan und sieh beim Antippen eines Schranks, was darin liegt."],
      ["Gefrierschrank organisieren", "Bilde Fächer und Schubladen ab, finde eingefrorene Gerichte und Zutaten und behalte die vorhandenen Portionen im Blick."],
      ["Rezepte und Essensplan", "Speichere deine Rezepte, plane Mahlzeiten und nutze den Kochmodus. Verknüpfte Zutaten lassen sich mit dem vorhandenen Vorrat abgleichen."],
      ["Gemeinsam einkaufen", "Teile eine Einkaufsliste im verbundenen Haushalt und prüfe, welche Zutaten noch fehlen, bevor du losgehst."],
      ["Kassenbons und Preise", "Fotografiere einen Kassenbon, überprüfe die erkannten Positionen und buche den Einkauf. Vergleiche erfasste Preise je kg, Liter oder Stück, sofern die Mengendaten vorliegen."],
      ["Lebensmittelausgaben", "Sieh deine erfassten Ausgaben, plane dein Lebensmittelbudget und schätze Rezeptkosten pro Portion, soweit verknüpfte Preisdaten vorhanden sind."]
    ],
    exampleCaption: "Echte Squiroo-Oberfläche mit fiktiven Beispieldaten.",
    fullKitchenImage: "Küchenplan in voller Größe ansehen",
    fullShoppingImage: "Einkaufsliste in voller Größe ansehen",
    kitchenAlt: "Küchenplan in Squiroo mit ausgewähltem Vorratsschrank und den zugehörigen Lebensmittelkarten für Reis, Nudeln und Haferflocken.",
    shoppingAlt: "Mobile Squiroo-Einkaufsliste mit Lebensmitteln und Fortschrittsanzeige.",
    workflowHeading: "Vom Vorrat zur Einkaufsliste",
    workflowIntro: "Ein Blick in die App reicht, um den nächsten Einkauf vorzubereiten. So können vorhandene Lebensmittel genutzt werden, bevor neue in den Schrank wandern.",
    steps: [
      ["Küche einrichten", "Lege deine Lagerorte und Gefrierfächer an und erfasse Lebensmittel und Mengen."],
      ["Mahlzeiten planen", "Plane mit deinen Rezepten und überprüfe, welche Zutaten du bereits hast."],
      ["Einkauf festhalten", "Hake Einkäufe gemeinsam ab und erfasse Kassenbons und Preise nach deiner Kontrolle."]
    ],
    installHeading: "Direkt im Browser oder auf dem Startbildschirm",
    installIntro: "Squiroo ist eine Web-App. Öffne sie im Browser und füge sie auf Wunsch wie eine App zum Startbildschirm hinzu.",
    install: [
      ["Android", "Öffne die App in Chrome. Wähle im Browsermenü App installieren oder Zum Startbildschirm hinzufügen, sofern verfügbar."],
      ["iPhone und iPad", "Öffne die App in Safari, tippe auf Teilen und wähle Zum Home-Bildschirm."],
      ["Computer", "Nutze Squiroo in deinem Browser. Unterstützte Browser bieten zusätzlich eine Installationsoption in der Adressleiste oder im Menü an."]
    ],
    privacyHeading: "Dein Haushalt bleibt deiner",
    privacy: "Diese öffentliche Produktseite lädt keine Haushaltsdaten oder externen Skripte. Für gemeinsame Bestände und Einkaufslisten meldet ihr euch in der App an und verbindet eure Konten mit einem Haushalt. Kassenbons werden vor dem Speichern geprüft; die Erkennung kann Fehler enthalten.",
    closingHeading: "Bereit für einen besseren Überblick?",
    closing: "Öffne Squiroo und richte die Küche so ein, wie sie zu deinem Alltag passt.",
    footer: "Produktinformationen · Persönliche Haushaltsdaten gehören nicht auf diese öffentliche Seite."
  },
  es: {
    ogLocale: "es_ES",
    languageNav: "Elegir idioma",
    skip: "Saltar al contenido",
    open: "Abrir la app",
    imageAlt: "Logotipo de Squiroo con una bellota sobre un fondo crema",
    title: "App de despensa y congelador | Squiroo",
    description: "Organiza tu despensa y congelador, planifica recetas, comparte la lista de la compra y controla los gastos de alimentación con Squiroo.",
    eyebrow: "Tu cocina. Las existencias de tu hogar.",
    headline: "Organiza tu despensa y congelador en una sola app.",
    intro: "Saber qué tienes antes de volver a comprar. Con Squiroo gestionas tus alimentos, planificas comidas y compartes la lista de la compra con tu hogar. Desde el armario de la cocina hasta el próximo ticket.",
    featureHeading: "Todo lo que necesitas para organizar tu cocina",
    featureIntro: "Squiroo conecta lo que ya tienes con lo que quieres cocinar y comprar.",
    features: [
      ["Despensa y ubicaciones", "Registra alimentos, cantidades, envases abiertos y fechas de caducidad. Diseña el plano de tu cocina y toca un armario para ver qué guardas en él."],
      ["Organiza el congelador", "Representa los cajones y compartimentos, encuentra platos e ingredientes congelados y controla las porciones que tienes."],
      ["Recetas y menú semanal", "Guarda tus recetas, planifica las comidas y utiliza el modo cocinar. Comprueba los ingredientes vinculados a los alimentos de la despensa."],
      ["Lista de la compra compartida", "Comparte la lista con los miembros de tu hogar y comprueba qué ingredientes faltan antes de salir a comprar."],
      ["Tickets y precios", "Fotografía un ticket, revisa las líneas reconocidas y registra la compra. Compara los precios anotados por kg, litro o unidad cuando hay datos de cantidad."],
      ["Gastos de alimentación", "Consulta los gastos que has registrado, planifica tu presupuesto de alimentación y estima el coste por porción cuando las recetas tienen datos de precios vinculados."]
    ],
    exampleCaption: "Captura real de Squiroo con datos ficticios de ejemplo.",
    fullKitchenImage: "Ver el plano de cocina a tamaño completo",
    fullShoppingImage: "Ver la lista de la compra a tamaño completo",
    kitchenAlt: "Plano de la cocina en Squiroo con un armario de despensa seleccionado y las tarjetas de arroz, pasta y avena que contiene.",
    shoppingAlt: "Lista de la compra móvil de Squiroo con alimentos y una barra de progreso.",
    workflowHeading: "De la despensa a la lista de la compra",
    workflowIntro: "Prepara la próxima compra consultando primero lo que hay en casa. Así puedes aprovechar los alimentos disponibles antes de reponerlos.",
    steps: [
      ["Configura tu cocina", "Crea tus ubicaciones y compartimentos del congelador; apunta los alimentos y cantidades."],
      ["Planifica las comidas", "Elige tus recetas y comprueba qué ingredientes ya tienes."],
      ["Registra la compra", "Marca lo que compráis y registra tickets y precios después de revisarlos."]
    ],
    installHeading: "En el navegador o en tu pantalla de inicio",
    installIntro: "Squiroo es una aplicación web. Puedes abrirla desde el navegador y, si quieres, añadirla a la pantalla de inicio como una app.",
    install: [
      ["Android", "Abre la app en Chrome. En el menú del navegador, elige Instalar aplicación o Añadir a pantalla de inicio, si está disponible."],
      ["iPhone y iPad", "Abre la app en Safari, pulsa Compartir y selecciona Añadir a pantalla de inicio."],
      ["Ordenador", "Utiliza Squiroo en el navegador. Los navegadores compatibles también ofrecen una opción de instalación en la barra de direcciones o el menú."]
    ],
    privacyHeading: "Tu hogar sigue siendo tuyo",
    privacy: "Esta página pública no carga los datos de tu hogar ni scripts externos. Para compartir existencias y listas, iniciad sesión en la app y vinculad vuestras cuentas a un hogar. Los tickets se revisan antes de guardarlos: el reconocimiento puede contener errores.",
    closingHeading: "¿Empezamos a organizar tu cocina?",
    closing: "Abre Squiroo y configura tu cocina a tu manera.",
    footer: "Información del producto · Los datos personales de tu hogar no forman parte de esta página pública."
  },
  en: {
    ogLocale: "en_GB",
    languageNav: "Choose language",
    skip: "Skip to content",
    open: "Open the app",
    imageAlt: "Squiroo logo with an acorn on a cream background",
    title: "Pantry inventory and freezer app | Squiroo",
    description: "Organise your pantry and freezer, plan recipes, share a shopping list and keep track of grocery spending with Squiroo.",
    eyebrow: "Your kitchen. Your shared household.",
    headline: "Your pantry inventory and freezer, in one app.",
    intro: "Know what you have before buying it again. With Squiroo you can manage food, plan meals and share a shopping list with your household. From the kitchen cupboard to the next grocery receipt.",
    featureHeading: "Everything for an organised kitchen",
    featureIntro: "Squiroo connects the food you already have with what you want to cook and buy.",
    features: [
      ["Pantry and storage locations", "Record food, quantities, opened packages and expiry dates. Create your kitchen layout and select a cupboard to see what’s stored inside."],
      ["Organise your freezer", "Map drawers and compartments, find frozen meals and ingredients and keep track of available portions."],
      ["Recipes and meal planning", "Save recipes, plan meals and use cooking mode. Check linked ingredients against the food you already have."],
      ["Shared shopping list", "Share a shopping list with the people in your household and check which ingredients are missing before you shop."],
      ["Receipts and prices", "Photograph a grocery receipt, review recognised lines and record the purchase. Compare recorded prices per kg, litre or item when quantity data is available."],
      ["Grocery spending", "Review recorded spending, plan your grocery budget and estimate recipe costs per portion when linked price data is available."]
    ],
    exampleCaption: "Real Squiroo interface with fictional example data.",
    fullKitchenImage: "View the full-size kitchen example",
    fullShoppingImage: "View the full-size shopping example",
    kitchenAlt: "Squiroo kitchen layout with a selected pantry cupboard and food cards for rice, pasta and rolled oats on the right.",
    shoppingAlt: "Squiroo’s mobile shopping list with grocery items and a progress bar.",
    workflowHeading: "From pantry to shopping list",
    workflowIntro: "Prepare your next grocery trip by checking what is already at home. Make use of available food before replenishing it.",
    steps: [
      ["Set up your kitchen", "Create your storage locations and freezer compartments, then record food and quantities."],
      ["Plan meals", "Choose your recipes and check which ingredients you already have."],
      ["Record the shop", "Check off items together and record receipts and prices after reviewing them."]
    ],
    installHeading: "In your browser or on your home screen",
    installIntro: "Squiroo is a web app. Open it in your browser and, if you prefer, add it to your home screen like an app.",
    install: [
      ["Android", "Open the app in Chrome. In the browser menu, choose Install app or Add to Home screen, if available."],
      ["iPhone and iPad", "Open the app in Safari, tap Share and choose Add to Home Screen."],
      ["Computer", "Use Squiroo in your browser. Supported browsers also offer an installation option in the address bar or menu."]
    ],
    privacyHeading: "Your household stays yours",
    privacy: "This public product page does not load household records or external scripts. To share stock and shopping lists, sign in to the app and connect your accounts to a household. Review receipts before saving them: recognition can contain errors.",
    closingHeading: "Ready for a clearer kitchen?",
    closing: "Open Squiroo and set up your kitchen in a way that fits your daily routine.",
    footer: "Product information · Personal household data is not part of this public page."
  }
};

const languageNames = { de: 'Deutsch', es: 'Español', en: 'English' };
const iconMarkup = [
  '<path d="M4 3h16v18H4zM4 9h16M4 15h16M9 6h6M9 12h6M9 18h6"/>',
  '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M8 4l4 4 4-4M8 20l4-4 4 4"/>',
  '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18M8 16l2 2 5-5"/>',
  '<path d="M4 8h16l-2 13H6L4 8ZM9 8l3-5 3 5M9 13l2 2 4-3"/>',
  '<path d="M5 3l2 2 2-2 3 2 3-2 2 2 2-2v18l-2-2-2 2-3-2-3 2-2-2-2 2V3zM8 9h8M8 13h8M8 17h4"/>',
  '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M7 16h3M14 16h3M12 5V3"/>'
];

const escapeHtml = value => String(value).replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function renderPublicLanding(locale) {
  const copy = landingCopy[locale];
  if (!copy) throw new RangeError('Unsupported public locale');
  const h = escapeHtml;
  const alternates = PUBLIC_LANDING_LOCALES.map(language =>
    `  <link rel="alternate" hreflang="${language}" href="${canonical(language)}"/>`).join('\n');
  const ogAlternates = PUBLIC_LANDING_LOCALES.filter(language => language !== locale).map(language =>
    `  <meta property="og:locale:alternate" content="${landingCopy[language].ogLocale}"/>`).join('\n');
  const languages = PUBLIC_LANDING_LOCALES.map(language =>
    `        <a href="${publicLandingPath(language)}" lang="${language}" hreflang="${language}"${locale === language ? ' aria-current="page"' : ''}>${languageNames[language]}</a>`).join('\n');
  const features = copy.features.map(([title, description], index) => `        <article class="feature">
          <span class="feature-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${iconMarkup[index]}</svg></span>
          <h3>${h(title)}</h3>
          <p>${h(description)}</p>${index === 1 ? `
          <a class="guide-link" href="${freezerGuidePath(locale)}">${h(freezerGuideCopy[locale].link)}</a>` : ''}
        </article>`).join('\n');
  const steps = copy.steps.map(([title, description]) => `        <li><div><h3>${h(title)}</h3><p>${h(description)}</p></div></li>`).join('\n');
  const install = copy.install.map(([title, description]) => `        <div class="install-card"><h3>${h(title)}</h3><p>${h(description)}</p></div>`).join('\n');
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Squiroo',
    url: canonical(locale),
    description: copy.description,
    inLanguage: locale,
    applicationCategory: 'LifestyleApplication',
    image: socialImage,
    featureList: copy.features.map(([title]) => title)
  };
  return `<!doctype html>
<!-- Generated by scripts/generate-public-landing.mjs; update scripts/public-landing.mjs. -->
<html lang="${locale}">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta name="theme-color" content="#103E2C"/>
  <title>${h(copy.title)}</title>
  <meta name="description" content="${h(copy.description)}"/>
  <meta name="robots" content="index,follow"/>
  <link rel="canonical" href="${canonical(locale)}"/>
${alternates}
  <link rel="alternate" hreflang="x-default" href="${canonical('de')}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:site_name" content="Squiroo"/>
  <meta property="og:title" content="${h(copy.title)}"/>
  <meta property="og:description" content="${h(copy.description)}"/>
  <meta property="og:url" content="${canonical(locale)}"/>
  <meta property="og:locale" content="${copy.ogLocale}"/>
${ogAlternates}
  <meta property="og:image" content="${socialImage}"/>
  <meta property="og:image:width" content="1200"/>
  <meta property="og:image:height" content="630"/>
  <meta property="og:image:type" content="image/png"/>
  <meta property="og:image:alt" content="${h(copy.imageAlt)}"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:title" content="${h(copy.title)}"/>
  <meta name="twitter:description" content="${h(copy.description)}"/>
  <meta name="twitter:image" content="${socialImage}"/>
  <meta name="twitter:image:alt" content="${h(copy.imageAlt)}"/>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg"/>
  <link rel="stylesheet" href="/welcome/landing.css"/>
  <script type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, '\\u003c')}</script>
</head>
<body>
  <a class="skip" href="#content">${h(copy.skip)}</a>
  <header class="wrapper header">
    <img class="brand" src="/brand/squiroo-logo.svg" alt="Squiroo" width="690" height="187"/>
    <nav class="languages" aria-label="${h(copy.languageNav)}">
${languages}
    </nav>
  </header>
  <main id="content" class="wrapper" tabindex="-1">
    <section class="hero">
      <div>
        <p class="eyebrow">${h(copy.eyebrow)}</p>
        <h1>${h(copy.headline)}</h1>
        <p class="intro">${h(copy.intro)}</p>
        <a class="cta" href="/">${h(copy.open)} <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M14 6l6 6-6 6"/></svg></a>
      </div>
      <figure class="hero-art">
        <img src="/welcome/example-kitchen-${locale}.jpg" alt="${h(copy.kitchenAlt)}" width="1440" height="880" fetchpriority="high"/>
        <figcaption>${h(copy.exampleCaption)} <a class="example-link" href="/welcome/example-kitchen-${locale}.jpg">${h(copy.fullKitchenImage)}</a></figcaption>
      </figure>
    </section>
    <section class="features" aria-labelledby="feature-heading">
      <h2 id="feature-heading">${h(copy.featureHeading)}</h2>
      <p class="section-intro">${h(copy.featureIntro)}</p>
      <div class="feature-grid">
${features}
      </div>
    </section>
    <section class="workflow" aria-labelledby="workflow-heading">
      <div>
        <h2 id="workflow-heading">${h(copy.workflowHeading)}</h2>
        <p class="section-intro">${h(copy.workflowIntro)}</p>
        <ol class="steps" role="list">
${steps}
        </ol>
      </div>
      <figure class="phone-example">
        <img src="/welcome/example-shopping-${locale}.jpg" alt="${h(copy.shoppingAlt)}" width="390" height="900" loading="lazy" decoding="async"/>
        <figcaption>${h(copy.exampleCaption)} <a class="example-link" href="/welcome/example-shopping-${locale}.jpg">${h(copy.fullShoppingImage)}</a></figcaption>
      </figure>
    </section>
    <section class="installation" aria-labelledby="installation-heading">
      <h2 id="installation-heading">${h(copy.installHeading)}</h2>
      <p class="section-intro">${h(copy.installIntro)}</p>
      <div class="install-grid">
${install}
      </div>
    </section>
    <section class="privacy" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading">${h(copy.privacyHeading)}</h2>
      <p>${h(copy.privacy)}</p>
    </section>
    <section class="closing">
      <div>
        <h2>${h(copy.closingHeading)}</h2>
        <p>${h(copy.closing)}</p>
      </div>
      <a class="cta" href="/">${h(copy.open)} <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16M14 6l6 6-6 6"/></svg></a>
    </section>
  </main>
  <footer class="wrapper footer"><p>Squiroo · ${h(copy.footer)}</p></footer>
</body>
</html>
`;
}

export function renderPublicSitemap() {
  const pages = publicPageGroups.flatMap(path => PUBLIC_LANDING_LOCALES.map(locale => `  <url>
    <loc>${publicOrigin + path(locale)}</loc>
${PUBLIC_LANDING_LOCALES.map(language => `    <xhtml:link rel="alternate" hreflang="${language}" href="${publicOrigin + path(language)}"/>`).join('\n')}
    <xhtml:link rel="alternate" hreflang="x-default" href="${publicOrigin + path('de')}"/>
  </url>`)).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages}
</urlset>
`;
}
