import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../src/constants/publicLanding.js';

export const publicOrigin = 'https://www.squiroo.app';
const canonical = locale => publicOrigin + publicLandingPath(locale);
const socialImage = publicOrigin + '/welcome/social-preview.png';

export const landingCopy = {
  de: {
    title: 'Squiroo – Vorrat, Gefrierschrank und Einkaufsliste organisieren',
    description: 'Behalte deinen Vorrat und Gefrierschrank im Blick, plane Mahlzeiten und teile Einkaufslisten mit deinem Haushalt. Verwende zuerst, was du schon hast.',
    ogLocale: 'de_DE', languageNav: 'Sprache wählen', skip: 'Zum Inhalt', open: 'App öffnen',
    eyebrow: 'Dein Haushalt, gut organisiert',
    headline: 'Wissen, was da ist. Besser planen.',
    intro: 'Squiroo verbindet Vorrat, Gefrierschrank, Rezepte und Einkaufsliste an einem Ort. So kannst du vorhandene Lebensmittel gezielt nutzen und Lebensmittelverschwendung vermeiden.',
    featureHeading: 'Vom Vorrat bis zum nächsten Einkauf',
    featureIntro: 'Behalte den Überblick, ohne mehrere Listen pflegen zu müssen.',
    features: [
      ['Vorrat im Blick', 'Erfasse Lebensmittel, Mengen, Lagerorte und Haltbarkeitsdaten. Sieh nach, was noch da ist, bevor du einkaufen gehst.'],
      ['Gefrierschrank organisieren', 'Finde eingefrorene Gerichte und Zutaten mit deinem Gefrierplan und behalte den Überblick über vorhandene Portionen.'],
      ['Mahlzeiten planen', 'Speichere Rezepte, plane Mahlzeiten und nutze den Kochmodus für deine nächsten Gerichte.'],
      ['Gemeinsam einkaufen', 'Teile eine Einkaufsliste mit deinem Haushalt und gleiche offene Einkäufe mit dem vorhandenen Vorrat ab.']
    ],
    closingHeading: 'Mehr Überblick für euren Alltag',
    closing: 'Verbindet eure Konten mit einem gemeinsamen Haushalt, damit der Bestand und die Einkaufsliste auf euren Geräten synchronisiert bleiben.',
    footer: 'Persönliche Haushaltsdaten sind nicht Teil dieser öffentlichen Produktseite. Öffne die App, um dich anzumelden.',
    imageAlt: 'Squiroo-Logo mit Eichel auf cremefarbenem Hintergrund'
  },
  es: {
    title: 'Squiroo – Organiza tu despensa, congelador y lista de la compra',
    description: 'Controla lo que tienes en la despensa y el congelador, planifica comidas y comparte la lista de la compra con tu hogar. Aprovecha lo que ya tienes.',
    ogLocale: 'es_ES', languageNav: 'Elegir idioma', skip: 'Saltar al contenido', open: 'Abrir la app',
    eyebrow: 'Tu hogar, bien organizado',
    headline: 'Saber qué tienes. Planificar mejor.',
    intro: 'Squiroo reúne tu despensa, congelador, recetas y lista de la compra en un solo lugar. Así podrás aprovechar los alimentos que ya tienes y evitar el desperdicio.',
    featureHeading: 'De la despensa a la próxima compra',
    featureIntro: 'Tenlo todo a mano sin tener que mantener varias listas.',
    features: [
      ['Tu despensa bajo control', 'Registra alimentos, cantidades, ubicaciones y fechas de caducidad. Comprueba qué te queda antes de ir a comprar.'],
      ['Organiza el congelador', 'Encuentra platos e ingredientes congelados en el plano del congelador y consulta las porciones que tienes.'],
      ['Planifica tus comidas', 'Guarda recetas, planifica comidas y utiliza el modo cocinar para preparar tus próximos platos.'],
      ['Haz la compra en equipo', 'Comparte la lista de la compra con tu hogar y consulta qué falta teniendo en cuenta los alimentos que ya tienes.']
    ],
    closingHeading: 'Más control en el día a día',
    closing: 'Vinculad vuestras cuentas a un hogar compartido para mantener sincronizados el inventario y la lista de la compra en vuestros dispositivos.',
    footer: 'Los datos personales de tu hogar no forman parte de esta página pública. Abre la app para iniciar sesión.',
    imageAlt: 'Logotipo de Squiroo con una bellota sobre un fondo crema'
  },
  en: {
    title: 'Squiroo – Organize your pantry, freezer and shopping list',
    description: 'Keep track of your pantry and freezer, plan meals and share shopping lists with your household. Use what you already have first.',
    ogLocale: 'en_GB', languageNav: 'Choose language', skip: 'Skip to content', open: 'Open the app',
    eyebrow: 'Your household, organized',
    headline: 'Know what you have. Plan better.',
    intro: 'Squiroo brings your pantry, freezer, recipes and shopping list together. Make use of the food you already have and avoid unnecessary food waste.',
    featureHeading: 'From the pantry to your next shop',
    featureIntro: 'Keep track of everything without maintaining several lists.',
    features: [
      ['Know your pantry', 'Record food, quantities, storage locations and expiry dates. See what you have left before heading to the shop.'],
      ['Organize your freezer', 'Find frozen meals and ingredients using your freezer layout and keep track of the portions you have.'],
      ['Plan your meals', 'Save recipes, plan meals and use cooking mode to prepare your next dishes.'],
      ['Shop together', 'Share a shopping list with your household and check what you need against the food you already have.']
    ],
    closingHeading: 'A clearer view of your everyday essentials',
    closing: 'Connect your accounts to a shared household to keep your inventory and shopping list synchronized across devices.',
    footer: 'Personal household data is not part of this public product page. Open the app to sign in.',
    imageAlt: 'Squiroo logo with an acorn on a cream background'
  }
};

const languageNames = { de: 'Deutsch', es: 'Español', en: 'English' };
const iconMarkup = [
  '<path d="M4 3h16v18H4zM4 9h16M4 15h16M9 6h6M9 12h6M9 18h6"/>',
  '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M8 4l4 4 4-4M8 20l4-4 4 4"/>',
  '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18M8 16l2 2 5-5"/>',
  '<path d="M4 8h16l-2 13H6L4 8ZM9 8l3-5 3 5M9 13l2 2 4-3"/>'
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
          <p>${h(description)}</p>
        </article>`).join('\n');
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
      <div class="hero-art" aria-hidden="true">
        <img src="/icons/icon-512.png" alt="" width="512" height="512"/>
      </div>
    </section>
    <section class="features" aria-labelledby="feature-heading">
      <h2 id="feature-heading">${h(copy.featureHeading)}</h2>
      <p class="section-intro">${h(copy.featureIntro)}</p>
      <div class="feature-grid">
${features}
      </div>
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
  const pages = PUBLIC_LANDING_LOCALES.map(locale => `  <url>
    <loc>${canonical(locale)}</loc>
${PUBLIC_LANDING_LOCALES.map(language => `    <xhtml:link rel="alternate" hreflang="${language}" href="${canonical(language)}"/>`).join('\n')}
    <xhtml:link rel="alternate" hreflang="x-default" href="${canonical('de')}"/>
  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages}
</urlset>
`;
}
