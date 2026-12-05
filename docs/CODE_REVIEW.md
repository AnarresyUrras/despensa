# Code Review – Vorratsmanager

Stand: Version mit Essensplan, Wochenrezepten, Kategorien, Portionsgrößen und Ausgaben.
Alle Zahlen unten wurden gemessen (ESLint, Zeilenzählung, Testabdeckung) und die Fehler mit Tests nachgestellt.
Was **nicht** geprüft werden konnte, ist ausdrücklich gekennzeichnet.

## 1. Zusammenfassung

Die App ist funktional reich und das Datenmodell ist durchdacht (Zeilen-Synchronisierung, feste IDs gegen Duplikate,
Migration alter Daten, Normalisierung beim Laden). Das größte Risiko ist **nicht ein einzelner Bug**, sondern
dass alles in einer einzigen 3.700-Zeilen-Komponente steckt und die Synchronisierung bei schlechtem Netz Daten
verlieren kann. Die kritischsten Punkte:

| #  | Schwere | Thema                                                                  |
| -- | ------- | ---------------------------------------------------------------------- |
| A1 | Hoch    | Keine Wiederholung/Warteschlange bei Sync-Fehlern → Änderungen gehen verloren |
| A2 | Hoch    | Mitternachts-Abbuchung ist nicht atomar und hängt davon ab, dass jemand die App öffnet |
| A3 | Hoch    | Lokaler Cache wird beim Abmelden nicht gelöscht (Datenschutz)          |
| A4 | Hoch    | RLS-/Storage-/Einladungscode-Regeln nicht geprüft (Material fehlte)     |
| M1 | Mittel  | Monolith: `App.jsx` 4.825 Zeilen, `App()` 3.740 Zeilen, 64 `useState`   |
| M2 | Mittel  | Automatische Einkaufslisten-Einträge: Löschen wirkt nicht; erscheinen erst nach der ersten Aktion (**per Test bestätigt**) |
| M3 | Mittel  | „Letzter Schreiber gewinnt“ pro Eintrag → bei gleichzeitiger Bearbeitung geht ein Zähler-Schritt verloren |

## 2. Messwerte

| Messung                                   | Wert                                  |
| ----------------------------------------- | ------------------------------------- |
| Zeilen `src/App.jsx`                      | 4.825 (davon `function App` 3.740)    |
| `useState` / `useEffect` / `useMemo` / `useRef` | 64 / 9 / 11 / 6               |
| Inline-Styles (`style={{…}}`)             | 134 (vs. 196 `className`)             |
| `confirm()` / `prompt()`                  | 11 Stellen                            |
| `aria-*`-Attribute                        | 0                                     |
| ESLint (React-Hooks-Regeln)               | 0 Fehler, 11 Warnungen                |
| Bundle                                    | 314 KB Haupt-Chunk + 477 KB (zxing, lazy) |
| Testabdeckung (v8)                        | Statements 75 %, Branches 64 %, Funktionen 75 % |
| Tests                                     | 150 (148 normal + 2 „bekannte Fehler“) |

## 3. Was gut gelöst ist

* **Zeilenweise Synchronisierung** (`household_items`) mit Diff statt eines großen JSON → zwei Personen überschreiben
  sich nicht gegenseitig, solange sie verschiedene Einträge ändern.
* **Feste IDs** für abgeleitete Daten (`plan:<datum>`, `cook:<slot>`, `auto:<produkt>`, `rez:<name>`,
  `cat:<name>`) verhindern Duplikate, wenn zwei Geräte gleichzeitig dasselbe erzeugen.
* **Serielle Schreib-Queue** (`queueRef`) verhindert, dass ein älterer Wert einen neueren überholt.
* **`normalize()`** macht alte Daten kompatibel (Spanisch → Deutsch, fehlende Felder, `small ≤ portions`) und ist idempotent (getestet).
* **Eigene Realtime-Echos werden ignoriert** (`client`-Spalte), kein Flackern.
* **Reine Logik ist von der Oberfläche trennbar** (`computeNeeds`, `syncAutoShopping`, `groupLog`, `parseIngredients`) und jetzt unit-getestet.
* Datei-Validierung (Typ/Größe), Aufräumen hochgeladener Dateien bei Fehlern, signierte URLs mit Erneuerung, `zxing` per Lazy-Load.
* Lokaler Modus (ohne Supabase) macht die App testbar.

## 4. Befunde

### Hoch

**A1 – Sync-Fehler gehen verloren (`syncDiff`, `loadCloud`)**
Schlägt ein Schreibvorgang fehl (kein Netz im Supermarkt!), wird nur eine Meldung angezeigt. Der lokale Zustand weicht
dann stillschweigend von der Datenbank ab, und beim nächsten Laden überschreibt `loadCloud` den lokalen Stand mit dem
Cloud-Stand → die Änderungen sind weg.
*Empfehlung:* persistente Outbox (localStorage/IndexedDB) mit Wiederholung und Anzeige „n Änderungen nicht synchronisiert“;
beim Laden erst die Outbox senden, dann die Cloud-Daten übernehmen.

**A2 – Mitternachts-Abbuchung (`processPlans`)**
(1) Der Plan-Eintrag wird atomar „reserviert“ (`done=true`, nur ein Gerät gewinnt) – aber die Portionen werden erst
danach lokal abgezogen und in einer *zweiten* Anfrage gespeichert. Schließt jemand die App dazwischen, ist der Tag als
erledigt markiert, **ohne dass abgebucht wurde**. (2) Die Abbuchung passiert nur, wenn jemand die App öffnet.
(3) Der Filter `.eq('data->>done','false')` konnte hier nicht gegen eine echte Datenbank geprüft werden.
*Empfehlung:* eine Postgres-Funktion (RPC) oder `pg_cron`/Edge Function, die Plan-Eintrag und Portionen **in einer
Transaktion** verbucht; dann hängt es weder vom Gerät noch von der Uhrzeit des Handys ab.

**A3 – Lokaler Cache nach Abmelden (`logout`)**
`logout()` löscht weder `localStorage['vorratsmanager-v1']` noch den Speicherzustand. Meldet sich auf demselben Gerät
ein anderes Konto an, sieht es bis zum Laden der Cloud-Daten (bzw. dauerhaft, wenn es keinen Haushalt hat) die Daten des
vorherigen Haushalts.
*Empfehlung:* beim Abmelden und bei Wechsel der Nutzer-ID den Cache löschen; Schlüssel pro Nutzer (`vorratsmanager-v1:<userId>`).

**A4 – Nicht geprüft: Datenbankregeln**
Für diese Review lagen `create_household`/`join_household`, die Regeln der Tabellen `households`/`household_members`
und die Storage-Policies nicht vor. Zu prüfen: Einladungscode ausreichend lang/zufällig und gegen Raten abgesichert;
`join_household` verrät nicht, ob ein Code existiert; Bucket `household-files` ist **privat**, Pfade mit Haushalts-ID werden
per Policy erzwungen, erlaubte MIME-Typen (`application/pdf`, Bilder) und Größenlimit gesetzt.
Die Policy für `household_items` (nur Mitglieder) ist korrekt formuliert, aber ebenfalls nicht gegen echte Nutzer getestet.

### Mittel

**M1 – Monolith**
Eine Komponente mit 64 State-Variablen rendert bei **jedem Tastendruck** komplett neu (Suchfeld, Formulare). Das ist bei
den heutigen Datenmengen unproblematisch, macht aber Reviews, Tests und Weiterentwicklung mühsam.
*Vorschlag für die Struktur (schrittweise, durch die Tests abgesichert):*

```
src/
  lib/            model.js (normalize, KINDS, Konstanten) · logic.js (needs, shopping, groupLog, parse) · format.js (Datum, Geld)
  hooks/          useHouseholdSync.js · usePlans.js · useAuth.js
  components/     tabs/ (Home, Stock, Freezer, Offers, Shopping, Spending) · modals/ (PlanPicker, CookPicker, Scanner) · ui/ (EditForm, Badge, Modal)
  styles/         app.css (statt 134 Inline-Styles)
```
Reihenfolge: zuerst `lib/` auslagern (reine Funktionen, die Tests laufen sofort weiter), dann die Hooks, zuletzt die Tabs.
Der Export `__internals` am Ende von `App.jsx` verschwindet dabei.

**M2 – Automatische Einkaufslisten-Einträge (per Test nachgestellt, `known-issues.test.jsx`)**
(a) `syncAutoShopping` läuft nur in `update()`. Beim Laden (und nach Remote-Änderungen) wird nicht neu berechnet →
ein Produkt unter dem Mindestbestand erscheint erst nach der ersten Aktion auf der Liste.
(b) Der Löschen-Button erscheint auch bei automatischen Einträgen, wirkt aber nicht: der Eintrag wird im selben Moment neu erzeugt.
*Empfehlung:* nach `loadCloud`/`applyRemote` neu berechnen; bei Auto-Einträgen den Button ausblenden oder ein
`dismissed`-Flag setzen („für diese Woche ignorieren“).

**M3 – Gleichzeitige Änderungen am selben Eintrag**
Es wird der ganze Eintrag geschrieben. Entnehmen zwei Personen gleichzeitig eine Portion desselben Gerichts, verschwindet
ein Schritt. *Empfehlung:* Zähler per RPC atomar ändern (`portions = portions - 1`) oder Versionsnummer vergleichen.

**M4 – Service Worker (`public/sw.js`)**
Network-first ohne Vorab-Cache und ohne Version: Offline funktioniert nur nach einem früheren Besuch; neue Versionen
erscheinen ohne Hinweis. *Empfehlung:* `vite-plugin-pwa` (Workbox) mit Precache und „Neue Version verfügbar“-Hinweis.

**M5 – Keine Fehlergrenze, keine Datenvalidierung**
Ein Fehler beim Rendern (z. B. ein Remote-Eintrag ohne `date`) führt zu einer weißen Seite. `normalize()` prüft keine Typen.
*Empfehlung:* `ErrorBoundary` um die Tabs; Validierung beim Laden (z. B. zod) mit Fallback statt Absturz.

**M6 – Uhr des Geräts**
Tageswechsel und Mitternachts-Logik nutzen die lokale Uhr/Zeitzone des jeweiligen Geräts (`today()`).
Mit einer serverseitigen Abbuchung (A2) entfällt das Problem.

### Niedrig

* **L1 Toter Code:** `Package` wird importiert, aber nicht verwendet; Altfelder (`photo`, `bought8Weeks`, `notes` ohne Anzeige).
  `freezerLog` enthält auch das Vorrat-Protokoll (irreführender Name → `movements`).
* **L2 Hook-Abhängigkeiten:** 11 Warnungen (`react-hooks/exhaustive-deps`) – größtenteils bewusst (Refs/Hoisting),
  sollten aber dokumentiert oder durch stabile Funktionen (`useCallback`) ersetzt werden.
* **L3 Barrierefreiheit:** 0 `aria-*`; Icon-Buttons nur mit `title`; Dialoge ohne `role="dialog"`, ohne Fokusfalle und
  ohne Esc-Schließen; kleine Tippflächen (die −-Buttons auf den Vorratskarten sind deutlich kleiner als die empfohlenen 44 px); Kontrast der gelben Hinweisfelder prüfen.
* **L4 `prompt()`/`confirm()`:** 11 Stellen. Unschön auf dem Handy/PWA, nicht gestaltbar, schwer testbar → eigene Dialoge.
* **L5 Duplikate:** „Kochen“ gibt es dreimal (`addMeal`, „Neu gekocht“, `cookDone`); Modal-Styling mehrfach kopiert;
  Auswahllisten für Orte/Einheiten verstreut.
* **L6 Reihenfolge beim Löschen:** Beim Löschen eines Gerichts werden zuerst die Dateien im Storage gelöscht, dann der
  Datensatz. Schlägt Letzteres fehl (offline), bleibt ein Gericht mit totem Link.
* **L7 `crypto.randomUUID`** gibt es nur in sicheren Kontexten (HTTPS/localhost). Auf dem Handy über
  `http://192.168.x.x:5173` testen funktioniert **nicht** (auch Kamera nicht) → Vercel-Preview oder HTTPS-Tunnel nutzen.
* **L8 Netzwerk:** Anfrage an Open Food Facts ohne Timeout/`AbortController`.
* **L9 Manifest:** `"purpose": "any maskable"` in einem Eintrag erzeugt eine Lighthouse-Warnung → zwei getrennte Einträge.

## 5. Tests

* 150 Tests: 12 Dateien (`tests/unit` reine Logik, `tests/integration` Bedienung der App).
* Abdeckung: Statements 75 %, Branches 64 %. Gut abgedeckt: Normalisierung, Einkaufslogik, Plan/Abbuchung, Rezepte,
  Portionsgrößen, Vorrat/Kategorien, Preistabelle, Ausgaben. Schwach: Supabase-Pfade (`loadCloud`, `syncDiff`,
  Realtime, Upload), Kamera, Authentifizierung – im lokalen Modus nicht erreichbar.
* **Sicherheitsnetz:** Die Tests laufen nie gegen die echte Datenbank (Variablen werden geleert, Netzwerk gesperrt;
  `local-mode.test.jsx` schlägt Alarm, falls das je nicht mehr stimmt – bewusst ausprobiert).
* **Nächster Schritt für die Sync-Pfade:** Supabase lokal (`supabase start`, Docker) oder ein Test-Projekt, dazu
  Tests für `syncDiff` mit einem gemockten Client (Fehler → Outbox, Reihenfolge, Delete-Echo).
* **E2E (optional):** Playwright mit Mobil-Viewport gegen die Vercel-Preview: Anmelden → Produkt scannen (Mock) →
  Plan → Einkaufsliste.

## 6. Empfohlene Reihenfolge

1. **Schnelle Gewinne (1–2 Stunden):** M2 beheben (Tests werden rot → `.fails` entfernen), A3 (Cache beim Abmelden löschen),
   `ErrorBoundary`, toten Import entfernen, `aria-label` auf Icon-Buttons, Manifest-Einträge trennen.
2. **Stabilität (1–2 Tage):** A1 (Outbox + Anzeige), L6, `lib/`-Auslagerung (M1, Schritt 1).
3. **Server-Logik (1 Tag):** A2 als Postgres-Funktion/Cron; A4 Regeln prüfen; M3 für Zähler.
4. **Qualität:** Hooks/Tabs auslagern, `vite-plugin-pwa`, eigene Dialoge statt `prompt()`, Playwright.
5. Lint von „Warnung“ auf „Fehler“ stellen (`continue-on-error` in `.github/workflows/ci.yml` entfernen).

## 7. Funktionale Verbesserungsvorschläge

Nach Nutzen für euch sortiert:

1. **Rezepte in echten Mengen (g / ml / Stück).** Produkte bekommen eine Packungsgröße (kommt beim Scannen von Open Food Facts
   mit), Zutaten werden in Gramm angegeben („250 g Reis“). Die App rechnet auf Packungen um und erkennt, dass eine
   angebrochene 500-g-Packung reicht. Das macht Vergleich und Einkaufsliste deutlich genauer als „ganze Packungen“.
2. **Rezeptbibliothek getrennt vom Gefrierschrank** mit Favoriten, Tags und „zuletzt gekocht“; Vorschlag
   „Was kann ich mit dem Vorrat kochen?“ (Rezepte, deren Zutaten größtenteils da sind, MHD-nahe zuerst).
3. **Einkaufsmodus im Laden:** große Schrift, nach Supermarkt gruppiert (dort, wo das Produkt laut Preisverlauf am
   günstigsten ist), Abhaken mit einem Tipp, funktioniert offline (hängt mit A1 zusammen).
4. **Push-Benachrichtigungen:** MHD-Warnung, „Gericht > 6 Monate“, Erinnerung „Woche planen“. Braucht eine Edge Function
   + Web Push (iOS erst ab 16.4 und nur bei installierter App).
5. **Sicherung & Export:** JSON/Excel-Export und Wiederherstellen; monatlicher CSV-Export der Ausgaben.
6. **Plan mit Personen und Portionsgrößen:** pro Tag „1 M + 1 S“ statt „2 Portionen“, Abbuchung der richtigen Größe;
   Plan als Bild/Link teilen oder in den Kalender (.ics) exportieren.
7. **Budget:** Monatsziel mit Balken und Warnung, Ausgaben je Kategorie, kumulierte Ersparnis („seit Start“).
8. **Auswertungen:** Lebensmittelverschwendung (abgelaufene Produkte), meistgekochte Gerichte, Tage seit letzter
   Zubereitung, Auslastung des Gefrierschranks.
9. **Rezepte aus PDF/Foto lesen (KI):** Edge Function mit API-Schlüssel (nicht im Browser!), liest Zutaten und schlägt
   Zuordnungen zum Vorrat vor; Nutzer bestätigt. Sinnvoll erst nach Punkt 1.
10. **Kassenbon fotografieren:** erfasst Ausgabe, aktualisiert Preise je Produkt/Supermarkt und bucht den Vorrat –
    verbindet Ausgaben, Angebote und Vorrat.
11. **Empfohlene Lagerdauer** pro Kategorie (z. B. Suppe 3–6 Monate) mit Ampel und druckbaren Etiketten (QR-Code).
12. **Schneller Inventurmodus:** Scannen = −1 (Verbrauch) oder +1 (Einkauf); Chargen mit unterschiedlichem MHD pro Produkt.
13. **Haushalt:** Einladungslink mit Ablaufdatum, mehrere Haushalte, Rollen; „wer hat was gemacht“ (das Feld `by` gibt es schon).
