function downloadAttachment(record, index) {
  const blob = record.attachmentBlobs?.[index];
  const metadata = record.payload.attachments?.[index];
  if (!(blob instanceof Blob) || !metadata) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = metadata.path.split('/').pop();
  try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function DomainQueueReview({ head, archived, disabled, onResolve }) {
  function resolve(action) {
    if (!head || disabled || head.status !== 'domain_review') return;
    if (action === 'archive' && !window.confirm(
      'Alten lokalen Vorgang archivieren? Er wird nicht erneut ausgeführt. ' +
      'Die ursprüngliche Eingabe und lokale Dateien bleiben in diesem Browser erhalten. ' +
      'Bitte den aktuellen Bestand prüfen, bevor Sie die Eingabe erneut erfassen.'
    )) return;
    void onResolve({ operationId: head.operationId, revision: head.revision }, action);
  }
  return <>
    {head?.status === 'domain_review' && <div>
      <p>Der alte Vorgang wird nicht automatisch wiederholt. Prüfen Sie die Serverbestätigung oder archivieren Sie die lokale Eingabe nach erneuter Serverprüfung.</p>
      <button type="button" className="secondary" disabled={disabled} onClick={() => resolve('recheck')}>Serverbestätigung prüfen</button>
      <button type="button" className="secondary" disabled={disabled} onClick={() => resolve('archive')}>Alten Vorgang archivieren</button>
    </div>}
    {archived.length > 0 && <details>
      <summary>Archivierte lokale Vorgänge ({archived.length})</summary>
      <p>Nur in diesem Browser gespeichert; keine ausgeführten Servervorgänge.</p>
      {archived.map(record => <details key={record.operationId}>
        <summary>{record.payload.rpc} · {record.operationId}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(record.payload.request, null, 2)}</pre>
        {record.payload.attachments?.map((file, index) => <button key={file.path} type="button" className="secondary" disabled={!record.attachmentBlobs?.[index]} onClick={() => downloadAttachment(record, index)}>{file.kind === 'pdf' ? 'PDF' : 'Foto'} speichern</button>)}
      </details>)}
    </details>}
  </>;
}
