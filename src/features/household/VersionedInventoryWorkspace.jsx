import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { VersionedInventoryView } from './VersionedInventoryView.jsx';
import { createVersionedWriteCoordinator } from '../sync/versionedWriteCoordinator.js';
import { createOutboxScope } from '../../services/outbox/operationContract.js';
import { createOutboxRuntime } from '../../services/outbox/outboxRuntime.js';
import { openOutboxRepository } from '../../services/outbox/outboxRepository.js';
import { publishOutboxChange, subscribeOutboxChanges } from '../../services/outbox/outboxNotifications.js';
import { prepareRecipeAttachmentCommand } from './recipeAttachmentCommand.js';
import { useSignedFileUrls } from '../sync/useSignedFileUrls.js';
import { buildVersionedInventoryCommand } from './versionedInventoryCommands.js';
import { berlinCalendarDay, createAutomaticPlanRunner } from './automaticPlanCompletion.js';
import { DomainQueueReview } from './DomainQueueReview.jsx';

// The read-only preview remains the default until the complete v2 release is approved.
export function VersionedInventoryWorkspace({ snapshot, now, loading, onReload,
  enabled, client, projectUrl, publicKey, userId, householdId, tab, spendMonth, setSpendMonth,
  captureScope, getVersionedRevision, getVersionedSnapshot, commitVersionedSnapshot }) {
  const [clock, setClock] = useState(() => Date.now());
  const viewNow = Math.max(clock, now ?? 0);
  const viewDay = berlinCalendarDay(viewNow);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const timer = setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);
  const [queue, setQueue] = useState(null);
  const [archived, setArchived] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef(false);
  const running = useRef(false);
  const automaticPlanRunner = useRef(null);
  const supported = enabled && typeof globalThis.navigator?.locks?.request === 'function' && !!globalThis.indexedDB;

  const recipes = useMemo(() => snapshot?.rows.filter(row => row.kind === 'recipe').map(row => row.data) ?? [], [snapshot]);
  const household = useMemo(() => ({ id: householdId }), [householdId]);
  const { fileUrls } = useSignedFileUrls({ supabase: client, freezerMeals: recipes, household, cloudReady: !!snapshot && !loading,
    captureScope, isCurrentScope: scope => scope.userId === userId && scope.hid === householdId && getVersionedRevision(scope) !== null });

  function owner() {
    return createOutboxScope(projectUrl, userId, householdId);
  }
  async function inspect() {
    const scope = owner();
    const repo = await openOutboxRepository();
    try {
      const records = await repo.list(scope);
      if (active.current) {
        setQueue(records.filter(record => record.status !== 'completed'));
        setArchived(records.filter(record => record.domainResolution?.status === 'archived'));
      }
    } finally { repo.close(); }
  }
  const inspectLatest = useEffectEvent(() => {
    if (!running.current) void inspect().catch(() => {
      if (active.current) { setQueue(null); setMessage('Lokale Warteschlange konnte nicht gelesen werden.'); }
    });
  });
  useEffect(() => {
    active.current = true;
    if (!supported) return () => { active.current = false; };
    inspectLatest();
    const unsubscribe = subscribeOutboxChanges(createOutboxScope(projectUrl, userId, householdId), () => inspectLatest());
    return () => { active.current = false; unsubscribe(); };
  }, [supported, projectUrl, userId, householdId]);

  async function execute(command, review = null) {
    if (!supported || running.current || !active.current || globalThis.navigator?.onLine === false) return false;
    running.current = true;
    setBusy(true);
    setMessage('');
    let repo;
    try {
      const captured = captureScope();
      const scope = owner();
      const isCurrent = () => active.current && captured.userId === userId && captured.hid === householdId &&
        getVersionedRevision(captured) !== null;
      if (!isCurrent()) throw new Error('Bestand nicht verfügbar');
      const prepared = command ? await prepareRecipeAttachmentCommand({ command, householdId, isCurrent }) : null;
      if (!isCurrent()) throw new Error('Bestand nicht verfügbar');
      const operation = prepared ? buildVersionedInventoryCommand(householdId, snapshot, prepared.command) : null;
      repo = await openOutboxRepository();
      const runtime = createOutboxRuntime({ repository: repo, scope, publicKey, authClient: client,
        isCurrent, getConfirmedRows: () => null, getConfirmedView: () => null,
        getRealtimeRevision: () => getVersionedRevision(captured), commitConfirmedRows: () => false,
        commitVersionedSnapshot: value => isCurrent() && commitVersionedSnapshot(captured, value) });
      const coordinator = createVersionedWriteCoordinator({ repository: repo, runtime, scope, isCurrent,
        getSnapshot: getVersionedSnapshot, getRevision: () => getVersionedRevision(captured),
        locks: globalThis.navigator.locks, notify: kind => publishOutboxChange(scope, kind) });
      const result = review ? await coordinator.resolveReview(review.reviewed, review.action) :
        command ? await coordinator.submit(operation, snapshot, prepared.attachments) : await coordinator.resume();
      if (active.current) {
        const notice = review && result.outcome === 'completed' ? 'Lokale Eingabe archiviert. Kein erneuter Servervorgang.' :
          review && result.outcome === 'domain_confirmed' ? 'Serverbestätigung gefunden. Bitte Warteschlange synchronisieren.' :
          result.outcome === 'idle' ? 'Synchronisiert.' : 'Lokaler Vorgang bleibt gespeichert. Bitte Warteschlange prüfen.';
        setMessage(notice);
      }
      return true;
    } catch {
      if (active.current) setMessage('Vorgang nicht abgeschlossen. Bitte Bestand und lokale Warteschlange prüfen.');
      return false;
    } finally {
      repo?.close();
      if (active.current) {
        try { await inspect(); } catch { if (active.current) setQueue(null); }
      }
      running.current = false;
      if (active.current) setBusy(false);
    }
  }
  const completeDuePlan = useEffectEvent(() => {
    if (!supported || busy || loading || !active.current || running.current || !snapshot || queue?.length !== 0 || globalThis.navigator?.onLine === false) return;
    const captured = captureScope();
    if (captured.userId !== userId || captured.hid !== householdId || getVersionedRevision(captured) === null) return;
    automaticPlanRunner.current ??= createAutomaticPlanRunner();
    void automaticPlanRunner.current({ enabled: true, online: true, queue, snapshot,
      scopeKey: JSON.stringify([projectUrl, userId, householdId]) }, execute).catch(() => {
      if (active.current) setMessage('Überfälliger Essensplan konnte nicht geprüft werden. Bitte Bestand prüfen.');
    });
  });
  useEffect(() => {
    if (!supported) return;
    completeDuePlan();
    const tick = () => completeDuePlan();
    const timer = setInterval(tick, 60_000);
    window.addEventListener('online', tick);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', tick);
      window.removeEventListener('focus', tick);
    };
  }, [supported, busy, loading, queue, snapshot, projectUrl, userId, householdId]);

  const editable = supported && queue?.length === 0 && !busy && !loading && !!snapshot;
  return (
    <>
      {supported && <section className="card" aria-label="Lokale Warteschlange V2">
        {message && <p role="status">{message}</p>}
        <p>{queue === null ? 'Warteschlange wird geprüft.' : `${queue.length} ausstehende Vorgänge`}</p>
        {queue?.map(record => <details key={record.operationId}>
          <summary>{record.payload.rpc} · {record.status}</summary>
          {record.status === 'domain_review' && <p>Vorgang muss geprüft werden. Keine automatische Wiederholung.</p>}
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(record.payload.request, null, 2)}</pre>
        </details>)}
        <DomainQueueReview head={queue?.[0]} archived={archived} disabled={busy || loading || !snapshot || queue === null}
          onResolve={(reviewed, action) => execute(null, { reviewed, action })}/>
        <button type="button" className="secondary" disabled={busy || loading || !snapshot || queue === null || queue[0]?.status === 'domain_review'}
          onClick={() => void execute(null)}>Warteschlange synchronisieren</button>
      </section>}
      <VersionedInventoryView snapshot={snapshot} day={viewDay} now={viewNow} tab={tab} spendMonth={spendMonth} setSpendMonth={setSpendMonth} loading={loading || busy} onReload={onReload}
        onCommand={supported ? execute : undefined} editable={editable} fileUrls={fileUrls}/>
    </>
  );
}
