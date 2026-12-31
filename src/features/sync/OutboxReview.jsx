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
import { useAppLocale } from '../../i18n/appLocale.js';

const stateKeys = {
  pending: 'pending', processing: 'processing', retry_wait: 'retryWait',
  auth_required: 'authRequired', conflict: 'conflict', failed: 'failed',
  confirmed: 'confirmed'
};

export function OutboxReview({
  read,
  readQuarantined,
  retry,
  discard,
  version,
  disabled,
  t: translator
}) {
  const { t } = useAppLocale(translator);
  const [records, setRecords] = useState([]);
  const [quarantined, setQuarantined] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [readRevision, setReadRevision] = useState(0);

  const readLatest = useEffectEvent(() => Promise.all([read(), readQuarantined?.() ?? 0]));

  useEffect(() => {
    let active = true;

    async function inspect() {
      try {
        const [result, count] = await readLatest();

        if (!active) return;

        setRecords(result);
        setQuarantined(count);
        setUnavailable(false);
      } catch {
        if (active) setUnavailable(true);
      }
    }

    void inspect();

    return () => {
      active = false;
    };
  }, [version, readRevision]);

  if (unavailable) {
    return (
      <div className="notice">
        <p role="alert">{t('sync.review.unavailable')}</p>
        <button type="button" className="secondary" disabled={disabled} onClick={() => setReadRevision(value => value + 1)}>{t('sync.review.readAgain')}</button>
      </div>
    );
  }

  const quarantineNotice = quarantined > 0 ? <p role="status">{t('sync.review.quarantined', { count: quarantined })}</p> : null;
  if (!records.length) return quarantineNotice ? <section className="notice" aria-label={t('sync.review.heading')}>{quarantineNotice}</section> : null;

  const head = records[0];
  const stateKey = status => `sync.review.state.${stateKeys[status] ?? 'failed'}`;

  const canRetry = Boolean(
    manualRetryEvent(head) ||
    ['pending', 'processing', 'confirmed'].includes(
      head.status
    )
  );

  function discardReviewed() {
    const message = t('sync.review.confirmDiscard', { count: records.length });

    if (window.confirm(message)) {
      void discard(reviewSignature(records));
    }
  }

  return (
    <section className="notice" aria-label={t('sync.review.heading')}>
      {quarantineNotice}
      <p role="status">
        <strong>
          {t('sync.pendingOperations', { count: records.length })}
        </strong>
      </p>

      <p role={['conflict', 'failed', 'auth_required'].includes(head.status) ? 'alert' : 'status'}>
        {t(stateKey(head.status))}
      </p>

      <details>
        <summary>{t('sync.review.inspect')}</summary>

        {records.map((record, index) => (
          <details key={record.operationId}>
            <summary>
              {index + 1}. {record.payload.rpc}
              {' - '}
              {t(stateKey(record.status))}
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
          {t('sync.review.retry')}
        </button>
      )}

      {head.status === 'conflict' && (
        <p>{t('sync.review.conflict')}</p>
      )}

      {head.status === 'failed' && canDiscardRejectedQueue(records) && (
        <p>{t('sync.review.rejectedPurchase')}</p>
      )}

      {canDiscardRejectedQueue(records) && (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={discardReviewed}
        >
          {t(head.status === 'conflict' ? 'sync.review.discardConflict' : 'sync.review.discardRejected')}
        </button>
      )}
    </section>
  );
}
