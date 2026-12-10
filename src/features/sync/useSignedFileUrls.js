import { useEffect, useEffectEvent, useState } from 'react';
import { BUCKET } from './fileStorage.js';

export function useSignedFileUrls({
  supabase,
  freezerMeals,
  household,
  cloudReady,
  captureScope,
  isCurrentScope
}) {
  const [fileUrls, setFileUrls] = useState({});
  const [fileTick, setFileTick] = useState(0);

  const readRequestContext = useEffectEvent(() => ({
    scope: captureScope(),
    isCurrentScope,
    fileUrls
  }));

  // Request signed URLs only for the verified active household.
  useEffect(() => {
    if (!supabase || !household || !cloudReady) return;
    const { scope, isCurrentScope, fileUrls } = readRequestContext();
    if (!isCurrentScope(scope) || household.id !== scope.hid) return;
    const missing = [...new Set(freezerMeals
      .flatMap(m => [m.photoPath, m.pdfPath])
      .filter(p => p && p.startsWith(scope.hid + '/') && !fileUrls[p]))];
    if (!missing.length) return;
    let active = true;
    (async () => {
      try {
        const { data: res, error } = await supabase.storage.from(BUCKET).createSignedUrls(missing, 3600);
        if (error || !active || !isCurrentScope(scope)) return;
        setFileUrls(prev => ({ ...prev, ...Object.fromEntries((res || []).filter(r => r.signedUrl && missing.includes(r.path)).map(r => [r.path, r.signedUrl])) }));
      } catch {
        // Missing previews must not affect inventory data.
      }
    })();
    return () => { active = false; };
  }, [supabase, freezerMeals, household, cloudReady, fileTick]);

  // Signed URLs expire after one hour; refresh every 50 minutes.
  useEffect(() => {
    const t = setInterval(() => {
      setFileUrls({});
      setFileTick(x => x + 1);
    }, 50 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  return { fileUrls, setFileUrls };
}
