import { useInventoryLocale } from './inventoryLocale.js';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ModalSurface } from '../../components/ui/ModalSurface.jsx';
import { IconButton } from '../../components/ui/Button.jsx';
import { OpenFoodFactsAttribution } from '../../components/ui/OpenFoodFactsAttribution.jsx';

export function BarcodeScanner({ onDetect, onClose }) {
  const { t } = useInventoryLocale();
  const videoRef = useRef(null);
  const titleId = useId();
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
    <ModalSurface labelledBy={titleId} onClose={onClose} style={{ '--modal-width': '420px' }}>
        <div className="modal-heading">
          <h2 id={titleId}>{t('inventory.scan.title')}</h2>
          <IconButton data-modal-initial-focus label={t('inventory.entry.close')} onClick={onClose}>
            <X size={18} aria-hidden="true"/>
          </IconButton>
        </div>

        <p className="muted" style={{ fontSize: 13 }}>
          {t('inventory.scan.providerNotice')}
        </p>
        <p><OpenFoodFactsAttribution t={t}/></p>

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
    </ModalSurface>
  );
}
