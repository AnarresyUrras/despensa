import { useInventoryLocale } from './inventoryLocale.js';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function BarcodeScanner({ onDetect, onClose }) {
  const { t } = useInventoryLocale();
  const videoRef = useRef(null);
  const [err, setErr] = useState('');
  const [manual, setManual] = useState('');

  const detectFromCamera = useEffectEvent(onDetect);
  const cameraFailure = useEffectEvent(error => setErr(t('inventory.scan.cameraUnavailable', { reason: String(error.message || error) })));

  useEffect(() => {
    let controls = null;
    let stopped = false;

    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = new BrowserMultiFormatReader();
        const c = await reader.decodeFromConstraints(
          { video: { facingMode: 'environment' } },
          videoRef.current,
          result => {
            if (result && !stopped) {
              stopped = true;
              controls?.stop();
              detectFromCamera(result.getText());
            }
          }
        );
        controls = c;
        if (stopped) c.stop();
      } catch (e) {
        if (!stopped) cameraFailure(e);
      }
    })();

    return () => {
      stopped = true;
      controls?.stop();
    };
  }, []);

  return (
    <div
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)',
        zIndex: 1000, display: 'flex', alignItems: 'center',
        justifyContent: 'center', padding: 16
      }}
    >
      <div
        className="card"
        style={{ background: '#fff', maxWidth: 420, width: '100%', padding: 16 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <b>{t('inventory.scan.title')}</b>
          <button type="button" className="icon-btn" aria-label={t('inventory.entry.close')} onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {err
          ? <p className="notice" role="alert">{err}</p>
          : (
            <video
              ref={videoRef}
              muted
              playsInline
              style={{ width: '100%', borderRadius: 12, marginTop: 8, background: '#000' }}
            />
          )}

        <p className="muted" style={{ fontSize: 13 }}>
          {t('inventory.scan.instructions')}
        </p>

        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={e => {
            e.preventDefault();
            if (manual.trim()) onDetect(manual.trim());
          }}
        >
          <input
            inputMode="numeric" aria-label={t('inventory.scan.eanInput')}
            placeholder={t('inventory.scan.example')}
            value={manual}
            onChange={e => setManual(e.target.value)}
          />
          <button className="secondary">{t('inventory.scan.accept')}</button>
        </form>
      </div>
    </div>
  );
}
