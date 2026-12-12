import { euro, fmtUnitPrice } from '../../utils/prices.js';
import { fmtDate, fmtDateTime } from '../../utils/dates.js';
import { shopsOf, lastPrice, verdictFor } from '../catalog/priceRules.js';
import { SpendingView } from '../spending/SpendingView.jsx';
import { purchaseTotal, selectMonthPurchases, summarizeSpending } from '../spending/spendingSelectors.js';

// Read-only compatibility views. Do not infer a catalog-to-product identity
// from similar names or submit legacy mutations for v2 households.
export function VersionedOffers({ catalog }) {
  return <section aria-label="Angebote und Preise">
    <h2>Angebote und Preise</h2>
    <p className="muted">Preise und Verlauf sind verfügbar. Änderungen am Angebotskatalog sind noch gesperrt.</p>
    {!catalog.length && <p>Keine beobachteten Produkte.</p>}
    {catalog.map(product => <article className="card" key={product.id}>
      <h3>{product.name}</h3>
      <p>Üblich {euro(product.usualPrice)} · Bester Preis {euro(product.bestPrice)} · Ziel {euro(product.targetPrice)}</p>
      <p>{product.packSize} {product.unit}</p>
      <div style={{ overflowX: 'auto' }}><table className="price-table">
        <thead><tr><th>Supermarkt</th><th>Letzter Preis</th><th>Grundpreis</th><th>Stand</th></tr></thead>
        <tbody>{shopsOf(product).map(shop => {
          const last = lastPrice(product, shop);
          const size = last?.size || product.packSize || 1;
          return <tr key={shop}><td>{shop}</td><td>{last ? `${euro(last.price)} · ${verdictFor(product, last.price, size).label}` : '–'}</td>
            <td>{last ? fmtUnitPrice(last.price, size, product.unit) : '–'}</td><td>{last ? fmtDate(last.date) : '–'}</td></tr>;
        })}</tbody>
      </table></div>
      <details><summary>Preisverlauf ({product.priceHistory?.length ?? 0})</summary>
        <ul>{[...(product.priceHistory ?? [])].reverse().map((entry, index) => <li key={index}>{fmtDate(entry.date)} · {entry.shop} · {euro(entry.price)}</li>)}</ul>
      </details>
    </article>)}
  </section>;
}

const movementLabels = { in: 'Zugang', out: 'Entnahme', open: 'Geöffnet', move: 'Verschoben' };
export function VersionedMovements({ entries }) {
  return <section className="card" aria-label="Bewegungen">
    <h2>Bewegungen ({entries.length})</h2>
    {!entries.length && <p>Keine Bewegungen.</p>}
    <ul>{entries.map(entry => <li key={entry.id}>
      <b>{entry.name}</b> · {movementLabels[entry.type] ?? entry.type} · {entry.qty} {entry.unit || 'Portionen'}
      {entry.ts && <> · {fmtDateTime(entry.ts)}</>}{entry.location && <> · {entry.location}</>}
      {entry.note && <> · {entry.note}</>}{entry.by && <> · {entry.by}</>}
    </li>)}</ul>
  </section>;
}

export function VersionedSpending({ purchases, month, setMonth }) {
  const hasDate = purchase => typeof purchase.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(purchase.date);
  const dated = purchases.filter(hasDate);
  const undated = purchases.filter(purchase => !hasDate(purchase));
  const monthPurchases = selectMonthPurchases(dated, month);
  return <>
    <SpendingView spendMonth={month} setSpendMonth={setMonth} monthPurchases={monthPurchases}
      {...summarizeSpending(monthPurchases, dated, month)} readOnly/>
    {!!undated.length && <section className="card" aria-label="Einkäufe ohne Datum">
      <h2>Einkäufe ohne Datum</h2><p>Diese Einträge sind keinem Monat zugeordnet.</p>
      <ul>{undated.map(purchase => <li key={purchase.id}>{purchase.name} · {purchase.shop} · {euro(purchaseTotal(purchase))}</li>)}</ul>
    </section>}
  </>;
}
