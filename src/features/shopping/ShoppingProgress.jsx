import { ShoppingCart } from 'lucide-react';

// Counts projected list entries, not quantities or confirmed inventory purchases.
export function ShoppingProgress({ totalCount, doneCount }) {
  const openCount = totalCount - doneCount;
  const summary = `${doneCount} von ${totalCount} erledigt`;

  return (
    <section className="shopping-progress" aria-label="Einkaufsübersicht">
      <div className="shopping-progress-heading">
        <h2><ShoppingCart size={20} aria-hidden="true"/> Einkaufsfortschritt</h2>
        <strong className="shopping-progress-count" aria-hidden="true">{doneCount}/{totalCount}</strong>
      </div>
      {totalCount > 0 && (
        <progress className="shopping-progress-bar" aria-label="Einkaufsfortschritt"
          aria-valuetext={summary} max={totalCount} value={doneCount}/>
      )}
      <div className="shopping-progress-summary" role="status">
        <span className="shopping-progress-detail">{summary}</span>
        <strong>{totalCount === 0 ? 'Noch keine Produkte auf der Liste.' :
          openCount === 0 ? 'Alle Produkte erledigt.' : `${openCount} noch offen`}</strong>
      </div>
    </section>
  );
}
