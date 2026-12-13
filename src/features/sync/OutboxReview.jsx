import {
  useEffect,
  useEffectEvent,
  useState
} from 'react';

import {
  canDiscardRejectedQueue,
  reviewSignature,
  manualRetryEvent
} from '../../services/outbox/outboxReview.js';

const labels = {
  pending: 'Lokal gespeichert',
  processing: 'Wird synchronisiert',
  retry_wait: 'Wartet auf Wiederholung',
  auth_required: 'Anmeldung erforderlich',
  conflict: 'Synchronisierungskonflikt',
  failed: 'Synchronisierung fehlgeschlagen',
  confirmed: 'Serverbestätigung vorhanden'
};

export function OutboxReview({
  read,
  retry,
  discard,
  version,
  disabled
}) {
  const [records, setRecords] = useState([]);
  const [unavailable, setUnavailable] = useState(false);

  const readLatest = useEffectEvent(() => read());

  useEffect(() => {
    let active = true;

    async function inspect() {
      try {
        const result = await readLatest();

        if (!active) return;

        setRecords(result);
        setUnavailable(false);
      } catch {
        if (active) setUnavailable(true);
      }
    }

    void inspect();

    return () => {
      active = false;
    };
  }, [version]);

  if (unavailable) {
    return (
      <p className="notice" role="alert">
        Lokale Warteschlange konnte nicht gelesen werden.
      </p>
    );
  }

  if (!records.length) return null;

  const head = records[0];

  const canRetry = Boolean(
    manualRetryEvent(head) ||
    ['pending', 'processing', 'confirmed'].includes(
      head.status
    )
  );

  function discardReviewed() {
    const message =
      records.length +
      ' lokale(n) Vorgang/Vorgänge verwerfen? ' +
      'Diese Eingaben werden nicht synchronisiert. ' +
      'Bereits bestätigte Serverdaten bleiben unverändert.';

    if (window.confirm(message)) {
      void discard(reviewSignature(records));
    }
  }

  return (
    <section className="notice" aria-label="Synchronisierung">
      <p role="status">
        <strong>
          {records.length} ausstehende Vorgänge
        </strong>
      </p>

      <p>{labels[head.status] ?? head.status}</p>

      <details>
        <summary>Lokale Vorgänge prüfen</summary>

        {records.map((record, index) => (
          <details key={record.operationId}>
            <summary>
              {index + 1}. {record.payload.rpc}
              {' - '}
              {labels[record.status] ?? record.status}
            </summary>

            <pre style={{
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere'
            }}>
              {JSON.stringify(
                record.payload.request,
                null,
                2
              )}
            </pre>
          </details>
        ))}
      </details>

      {canRetry && (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => void retry()}
        >
          Jetzt synchronisieren
        </button>
      )}

      {head.status === 'conflict' && (
        <p>
          Der Cloud-Bestand hat sich geändert.
          Bitte lokale Eingaben prüfen und bei Bedarf
          nach dem Verwerfen erneut eingeben.
        </p>
      )}

      {head.status === 'failed' && canDiscardRejectedQueue(records) && (
        <p>Der Kassenbon wurde abgelehnt. Bitte den lokalen Vorgang verwerfen und die Angaben korrigieren.</p>
      )}

      {canDiscardRejectedQueue(records) && (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={discardReviewed}
        >
          {head.status === 'conflict' ? 'Konflikt und ausstehende Eingaben verwerfen' : 'Abgelehnten Vorgang verwerfen'}
        </button>
      )}
    </section>
  );
}
