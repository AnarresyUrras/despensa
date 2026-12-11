import React from 'react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function BarcodeScanner({ onDetect, onClose }) {
  const videoRef = useRef(null);
  const [err, setErr] = useState('');
  const [manual, setManual] = useState('');

  const detectFromCamera = useEffectEvent(onDetect);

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
        setErr('Kamera nicht verfügbar: ' + (e.message || e));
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
          <b>Barcode scannen</b>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18}/>
          </button>
        </div>

        {err
          ? <p className="notice">{err}</p>
          : (
            <video
              ref={videoRef}
              muted
              playsInline
              style={{ width: '100%', borderRadius: 12, marginTop: 8, background: '#000' }}
            />
          )}

        <p className="muted" style={{ fontSize: 13 }}>
          Halte den Strichcode (EAN) ruhig vor die Kamera, oder gib die Nummer ein:
        </p>

        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={e => {
            e.preventDefault();
            if (manual.trim()) onDetect(manual.trim());
          }}
        >
          <input
            inputMode="numeric"
            placeholder="EAN, z. B. 4008400402222"
            value={manual}
            onChange={e => setManual(e.target.value)}
          />
          <button className="secondary">OK</button>
        </form>
      </div>
    </div>
  );
}
