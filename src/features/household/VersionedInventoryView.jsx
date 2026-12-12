import { MasterDataEditor } from './MasterDataEditor.jsx';
import { StockBatchControls, CookedBatchControls, CookingControl, PlanControls, PurchaseControl } from './versionedInventoryControls.jsx';
import { VersionedOffers, VersionedMovements, VersionedSpending } from './VersionedHistoryViews.jsx';
import { buildVersionedInventoryPreview } from './versionedInventoryPreview.js';

const dateLabel = value => value || 'Unbekannt';
const portions = value => `${value.medium} M · ${value.small} S`;
const safeRecipeLink = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;

export function VersionedInventoryView({ snapshot, day, now, onReload, loading, onCommand, editable = false, fileUrls = {}, tab = null, spendMonth, setSpendMonth }) {
  const show = section => tab === null || tab === section;
  let model = null;
  let invalid = false;
  if (snapshot) {
    try {
      model = buildVersionedInventoryPreview(snapshot, day, now);
    } catch {
      invalid = true;
    }
  }
  return (
    <section aria-label="Neues Bestandsmodell">
      <div className="page-title">
        <div>
          <p className="eyebrow">BESTAND · V2</p>
          <h1>Vorrat und Rezepte</h1>
          <p>{onCommand ? 'Änderungen werden über die lokale Warteschlange synchronisiert.' : 'Nur Lesen. Änderungen sind in dieser Vorschau noch gesperrt.'}</p>
        </div>
        <button type="button" className="secondary" disabled={loading} onClick={onReload}>Bestand neu laden</button>
      </div>
      {!model ? (
        <p role={invalid ? 'alert' : 'status'}>{invalid
          ? 'Bestand konnte nicht sicher ausgewertet werden.'
          : 'Bestand wird geprüft oder ist momentan nicht verfügbar.'}</p>
      ) : (
        <>
          {show('home') && <section className="card" aria-label="Übersicht">
            <h2>Übersicht</h2>
            <p>{model.products.length} Produkte · {model.recipes.length} Rezepte</p>
            <p>{model.totals.portions} Portionen · {model.totals.availablePortions} frei</p>
          </section>}
          {show('stock') && <section aria-label="Vorrat">
            <h2>Vorrat</h2>
            {onCommand && <MasterDataEditor kind="product" editable={editable} send={onCommand}/>}
            {!model.products.length && <p>Keine Produkte vorhanden.</p>}
            {model.products.map(({ product, batches, closed, opened, usable, expired }) => (
              <article className="card" key={product.id}>
                <h3>{product.name}</h3>
                {onCommand && <MasterDataEditor key={JSON.stringify(product)} kind="product" record={product} editable={editable} send={onCommand}/>}
                <p>{closed} geschlossen · {opened} geöffnet · {product.unit}</p>
                <p>{usable} nicht abgelaufen · {expired} abgelaufen</p>
                {onCommand && <><StockBatchControls product={product} editable={editable} send={onCommand}/><PurchaseControl product={product} editable={editable} send={onCommand}/></>}
                {!batches.length && <p>Kein Bestand.</p>}
                <ul>{batches.map(batch => (
                  <li key={batch.id}>
                    {batch.location || 'Unbekannter Lagerort'} · MHD {dateLabel(batch.expiry)} · {batch.closed} geschlossen · {batch.opened} geöffnet{batch.expired ? ' · MHD überschritten' : ''}
                    {onCommand && <StockBatchControls product={product} batch={batch} editable={editable} send={onCommand}/>}
                  </li>
                ))}</ul>
              </article>
            ))}
          </section>}
          {show('freezer') && <section aria-label="Gefrierschrank und Rezepte">
            <h2>Gefrierschrank und Rezepte</h2>
            {onCommand && <MasterDataEditor kind="recipe" products={model.products.map(entry => entry.product)} editable={editable} send={onCommand}/>}
            {!model.recipes.length && <p>Keine Rezepte vorhanden.</p>}
            {model.recipes.map(({ recipe, batches, physical, reserved, available }) => (
              <article className="card" key={recipe.id}>
                <h3>{recipe.name}</h3>
                {onCommand && <MasterDataEditor key={JSON.stringify(recipe)} kind="recipe" record={recipe} products={model.products.map(entry => entry.product)} editable={editable} send={onCommand}/>}
                <p>Bestand: {portions(physical)} · Reserviert: {portions(reserved)} · Frei: {portions(available)}</p>
                {onCommand && <CookedBatchControls recipe={recipe} editable={editable} send={onCommand} day={day}/>}
                {!batches.length && <p>Rezept ohne eingefrorene Portionen.</p>}
                <ul>{batches.map(batch => (
                  <li key={batch.id}>
                    Zubereitet: {dateLabel(batch.preparedOn)} · Eingefroren: {dateLabel(batch.frozenOn)} · {batch.location || 'Unbekannter Lagerort'}{batch.box ? ` · ${batch.box}` : ''} · {portions(batch)} · Frei: {portions(batch.available)}
                    {onCommand && <CookedBatchControls recipe={recipe} batch={batch} editable={editable} send={onCommand} day={day}/>}
                  </li>
                ))}</ul>
                <details>
                  <summary>Rezeptdetails</summary>
                  {recipe.recipeText && <p style={{ whiteSpace: 'pre-wrap' }}>{recipe.recipeText}</p>}
                  <ul>{(recipe.ingredients ?? []).map((ingredient, index) => (
                    <li key={index}>{ingredient.name || model.products.find(entry => entry.product.id === ingredient.productId)?.product.name || 'Zutat'} · {ingredient.qty} {ingredient.unit || ''}</li>
                  ))}</ul>
                  {safeRecipeLink(recipe.recipeUrl) && <p><a href={safeRecipeLink(recipe.recipeUrl)} target="_blank" rel="noreferrer">Rezeptlink öffnen</a></p>}
                  {recipe.photoPath && <p>{fileUrls[recipe.photoPath] ? <a href={fileUrls[recipe.photoPath]} target="_blank" rel="noreferrer">Rezeptfoto öffnen</a> : 'Rezeptfoto vorhanden.'}</p>}
                  {recipe.pdfPath && <p>{fileUrls[recipe.pdfPath] ? <a href={fileUrls[recipe.pdfPath]} target="_blank" rel="noreferrer">Rezept-PDF öffnen</a> : 'Rezept-PDF vorhanden.'}</p>}
                </details>
              </article>
            ))}
          </section>}
          {show('home') && <section className="card" aria-label="Essensplan">
            <h2>Essensplan</h2>
            {!model.plans.length && <p>Keine Einträge.</p>}
            <ul>{model.plans.map(plan => (
              <li key={plan.id}>{plan.date || 'Unbekannt'} · {model.recipes.find(entry => entry.recipe.id === plan.recipeId)?.recipe.name || plan.mealName || 'Rezept'} · {plan.portions} Portionen · {plan.done ? 'Erledigt' : 'Reserviert'}{onCommand && <PlanControls plan={plan} day={day} editable={editable} send={onCommand}/>}</li>
            ))}</ul>
          </section>}
          {show('home') && <section className="card" aria-label="Geplante Gerichte">
            <h2>Geplante Gerichte</h2>
            {!model.cooks.length && <p>Keine Gerichte geplant.</p>}
            <ul>{model.cooks.map(cook => (
              <li key={cook.id}>{model.recipes.find(entry => entry.recipe.id === cook.recipeId)?.recipe.name || cook.name || 'Rezept'}{onCommand && <CookingControl recipe={{ id: cook.recipeId }} cookId={cook.id} day={day} editable={editable} send={onCommand}/>}</li>
            ))}</ul>
          </section>}
          {show('shopping') && <section className="card" aria-label="Einkaufsliste">
            <h2>Einkaufsliste</h2>
            {!model.shopping.length && <p>Keine Einträge.</p>}
            <ul>{model.shopping.map(item => (
              <li key={item.id}>{item.name || 'Produkt'} · {item.qty} {item.unit || ''} · {item.done ? 'Erledigt' : item.checked ? 'Abgehakt' : 'Offen'}{onCommand && !item.done && item.auto && item.id === 'auto:' + item.productId && <PurchaseControl product={{ id: item.productId }} requirement={item} editable={editable} send={onCommand}/>}</li>
            ))}</ul>
          </section>}
          {tab === 'stock' && <VersionedMovements entries={model.movements.filter(entry => entry.scope === 'stock')}/>}
          {tab === 'freezer' && <VersionedMovements entries={model.movements.filter(entry => entry.scope === 'freezer')}/>}
          {tab === 'offers' && <VersionedOffers catalog={model.catalog}/>}
          {tab === 'spending' && <VersionedSpending purchases={model.purchases} month={spendMonth} setMonth={setSpendMonth}/>}
          {tab === null && <section className="card" aria-label="Ausgaben und Angebote">
            <h2>Ausgaben und Angebote</h2>
            <p>{model.purchases.length} gespeicherte Einkäufe · {model.catalog.length} Angebote</p>
          </section>}
        </>
      )}
    </section>
  );
}
