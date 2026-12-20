import { useSyncExternalStore } from 'react';
import { AlertCircle, Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { resolveSyncStatus } from './syncStatus.js';

function subscribeOnline(callback) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

const getOnline = () => navigator.onLine !== false;
const getServerOnline = () => true;

const icons = {
  success: Cloud,
  local: CloudOff,
  offline: CloudOff,
  pending: RefreshCw,
  connecting: RefreshCw,
  error: AlertCircle
};

export function SyncStatus({ t, ...props }) {
  const online = useSyncExternalStore(subscribeOnline, getOnline, getServerOnline);
  const { kind, label } = resolveSyncStatus({ ...props, online }, t);
  const Icon = icons[kind];
  return (
    <span className={`sync app-sync-status app-sync-status--${kind}`} aria-live="polite" aria-atomic="true" data-sync-state={kind}>
      <Icon size={15} aria-hidden="true"/>
      <span>{label}</span>
    </span>
  );
}
