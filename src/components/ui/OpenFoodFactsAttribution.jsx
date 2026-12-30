// External product data source; this does not license private household data.
export function OpenFoodFactsAttribution({ t }) {
  return (
    <small className="muted">
      {t('inventory.scan.providerSource')}{' '}
      <a href="https://world.openfoodfacts.org/" target="_blank" rel="noopener noreferrer">Open Food Facts</a>
      {' · '}
      <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener noreferrer">ODbL 1.0</a>
      {'. '}{t('inventory.scan.providerVerify')}
    </small>
  );
}
