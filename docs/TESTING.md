# Tests

## Einmalige Einrichtung

Zuerst prüfen, welche Vite-Version das Projekt hat:

```powershell
npm ls vite
```

**Variante A – Vite 5 (oder älter als 6.4): Vite NICHT anfassen, Vitest 2 verwenden**
(die neueste Vitest-Version verlangt Vite ≥ 6.4 und bricht sonst mit `ERESOLVE` ab)

```powershell
npm install -D vitest@2 @vitest/coverage-v8@2 jsdom @testing-library/react eslint@9 @eslint/js@9 eslint-plugin-react eslint-plugin-react-hooks globals
```

**Variante B – Vite ≥ 6.4 (oder du willst Vite ohnehin aktualisieren)**

```powershell
npm install -D vite@latest vitest @vitest/coverage-v8 jsdom @testing-library/react eslint@9 @eslint/js@9 eslint-plugin-react eslint-plugin-react-hooks globals
```

(Falls ein `@vitejs/plugin-react` installiert ist, mit `npm install -D @vitejs/plugin-react@latest` aktualisieren.)

Danach, für beide Varianten:

```powershell
npm pkg set scripts.test="vitest run"
npm pkg set scripts.test:watch="vitest"
npm pkg set scripts.test:coverage="vitest run --coverage"
npm pkg set scripts.lint="eslint ."
Add-Content .gitignore "coverage"
```

`package.json` **und** `package-lock.json` mit einchecken (die CI nutzt `npm ci`).

## Befehle

| Befehl                  | Zweck                                             |
| ----------------------- | ------------------------------------------------- |
| `npm test`              | alle Tests einmal laufen lassen (wie in der CI)   |
| `npm run test:watch`    | Tests laufen bei jeder Änderung automatisch       |
| `npm run test:coverage` | Testabdeckung (Bericht in `coverage/index.html`)  |
| `npm run lint`          | ESLint (React-Hooks-Regeln)                       |

## Aufbau

```
tests/
  setup.js                 gemeinsame Einstellungen (localStorage leeren, Netzwerk sperren, Scanner-Mock)
  helpers.jsx              seed(), state(), renderApp(), goTab(), answerPrompts() ...
  unit/                    reine Logik ohne Oberfläche (schnell)
  integration/             die App im Browser-Simulator (jsdom), Bedienung wie ein Mensch
```

## Wichtige Regeln

* **Die Tests sprechen nie mit Supabase.** `vitest.config.mjs` leert `VITE_SUPABASE_URL` und
  `VITE_SUPABASE_ANON_KEY`; die App läuft in den Tests im „Lokalen Modus“. `tests/integration/local-mode.test.jsx`
  prüft das. Das Netzwerk (`fetch`) ist in `tests/setup.js` zusätzlich gesperrt.
* **Testdaten kommen aus `tests/helpers.jsx`**, nicht aus `data/initial-data.json`.
* `confirm()` antwortet in Tests standardmäßig mit „Ja“, `prompt()` mit „Abbrechen“ –
  mit `answerPrompts('4', '0')` lassen sich Antworten vorgeben.
* **Bekannte Fehler** stehen in `tests/integration/known-issues.test.jsx` (`test.fails`).

## Neuen Test schreiben

```jsx
import { test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click } from '../helpers.jsx';

test('Beispiel', () => {
  renderApp({ stock: [/* eigene Daten */] }, 'Vorrat');   // Daten + Tab
  click(screen.getByTitle('Geschlossene Packung verbrauchen'));
  expect(state().stock[0].closed).toBe(1);                // gespeicherten Zustand prüfen
});
```

## Ablauf vor jedem Merge

1. Branch pushen und einen Pull Request öffnen → GitHub Actions startet die Tests automatisch.
2. Erst mergen, wenn der Haken grün ist.
3. Empfohlen: In GitHub unter *Settings → Branches → Branch protection rule* für `main`
   „Require status checks to pass before merging“ aktivieren und `test` auswählen.

## Was die Tests NICHT abdecken

* Die echte Supabase-Anbindung (Anmeldung, Realtime, Storage, RLS-Regeln, Abbuchung um Mitternacht
  über mehrere Geräte). Dafür wäre eine Test-Supabase-Instanz nötig (siehe docs/CODE_REVIEW.md).
* Kamera-Scan und Foto-/PDF-Upload (nur die Logik drumherum).
* Das Aussehen (CSS) und echte Mobilgeräte.
