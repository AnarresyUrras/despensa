// Initial application-owned messages. Existing views remain unchanged in #165.
// Last-resort UI text, kept outside the catalogs to avoid a second lookup.
export const unavailableTranslation = 'Text nicht verfügbar';

export const de = {
  common: {
    'actions.cancel': 'Abbrechen',
    'actions.save': 'Speichern',
    'actions.saving': 'Speichern…'
  },
  sync: {
    'status.ready': 'Synchronisiert',
    pendingOperations: {
      one: '{count} ausstehender Vorgang',
      other: '{count} ausstehende Vorgänge'
    }
  }
};
