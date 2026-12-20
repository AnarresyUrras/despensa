// Last-resort UI text, kept outside the catalogs to avoid a second lookup.
export const unavailableTranslation = 'Text nicht verfügbar';

export const de = {
  common: {
    'actions.cancel': 'Abbrechen',
    'actions.save': 'Speichern',
    'actions.saving': 'Speichern…'
  },
  shell: {
    'header.tagline': 'Bestand und Sparen im Haushalt',
    'header.logout': 'Abmelden',
    'nav.landmark': 'Hauptnavigation',
    'nav.expand': 'Navigation ausklappen',
    'nav.collapse': 'Navigation einklappen',
    'nav.householdGroup': 'Haushalt',
    'nav.commerceGroup': 'Einkauf & Finanzen',
    'nav.more': 'Mehr',
    'nav.home': 'Übersicht',
    'nav.homeShort': 'Home',
    'nav.stock': 'Vorrat',
    'nav.freezer': 'Gefrierschrank',
    'nav.freezerShort': 'TK',
    'nav.shopping': 'Einkaufsliste',
    'nav.shoppingShort': 'Einkauf',
    'nav.offers': 'Angebote',
    'nav.spending': 'Ausgaben',
    'nav.settings': 'Einstellungen',
    'notice.cacheWarning': 'Lokale Speicherung fehlgeschlagen. Bitte Browser-Speicher prüfen.',
    'notice.offlineReady': 'Offline-Modus. Letzter bekannter Cloud-Bestand.',
    'notice.readOnly': 'Cloud-Daten noch nicht bestätigt. Nur-Lese-Ansicht.',
    'notice.reloadCloud': 'Cloud-Daten erneut laden',
    'notice.realtimeUnconfirmed': 'Cloud-Bestand nach Verbindungsunterbrechung noch nicht erneut bestätigt.',
    'notice.reconnectInstructions': 'Prüfe ausstehende Vorgänge und beende offene Eingaben. Melde dich anschließend ab und erneut an, um den Cloud-Bestand neu zu laden.',
    'notice.saving': 'Änderungen werden gespeichert…',
    'notice.adjustmentPending': 'Bestandsänderung noch nicht vollständig bestätigt.',
    'notice.retryAdjustment': 'Bestandsänderung erneut versuchen',
    'footer.household': 'Haushalt: {name}',
    'footer.accountConnected': 'Konto verbunden',
    'footer.localStorage': 'Änderungen werden in diesem Browser gespeichert',
    'footer.resetDemo': 'Ausgangsdaten wiederherstellen',
    'footer.confirmResetDemo': 'Ausgangsdaten wiederherstellen? Lokale Änderungen gehen verloren.'
  },
  shared: {
    'form.edit': 'Bearbeiten',
    'location.placeholder': 'Bitte auswählen',
    'search.accessibleName': 'Suchen',
    'inventory.stock': 'Bestand',
    'inventory.locations': 'Lagerorte',
    'inventory.movements': 'Bewegungen ({count})',
    'inventory.kitchen': 'Meine Küche',
    'log.bookings': { one: '{formattedCount} Buchung', other: '{formattedCount} Buchungen' },
    'log.portions': 'Portionen'
  },
  sync: {
    'status.ready': 'Synchronisiert',
    'status.storageError': 'Speicherfehler',
    'status.local': 'Lokaler Modus',
    'status.offlinePending': 'Offline · Änderungen ausstehend',
    'status.offline': 'Offline',
    'status.saving': 'Wird gespeichert…',
    'status.failed': 'Synchronisierung fehlgeschlagen',
    'status.pending': 'Änderungen ausstehend',
    'status.connecting': 'Verbinde…',
    'status.unconfirmed': 'Nicht synchronisiert',
    pendingOperations: {
      one: '{count} ausstehender Vorgang',
      other: '{count} ausstehende Vorgänge'
    }
  }
};
