/** Public product information is separate from the account/PWA entry at /. */
export const PUBLIC_LANDING_LOCALES = Object.freeze(['de', 'es', 'en']);

export function publicLandingPath(locale) {
  const language = typeof locale === 'string' ? locale.toLowerCase().split('-')[0] : '';
  return '/welcome/' + (PUBLIC_LANDING_LOCALES.includes(language) ? language : 'de') + '.html';
}
