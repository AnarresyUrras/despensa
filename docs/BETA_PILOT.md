# Controlled beta pilot and feedback (#327)

**Preparation, not admission, recruitment or activation.** The following
pilot is proposed for owner approval after the readiness gates below. It
does not change Auth, create users, invite households, send mail, add
analytics, or authorize publication of the pending legal notices. The
existing admission hook is deliberately not activated by this work.
Application/UI baseline: main `363c2954204aace5cab2e60984082d992b8cd353`.
The small Settings help card introduced here is useful without a pilot and
contains a blank template, not an activated feedback collection service.

## Goal and scope

Learn whether people can actually create or join their household, register
one product or purchase, share the inventory or shopping list, and come
back voluntarily during an ordinary week. Learn where they need help,
especially during first setup, receipt review, and synchronization. This
is a usability pilot, not a financial or scientific evaluation of
recognition accuracy or savings.

- Begin with **5 consenting volunteer households**, not 5 accounts. Aim
  for a total of 10–20 households in waves of 5 only after each preceding
  wave is reviewed. Include single-person and shared households, users
  of the supported DE/ES/EN locales and different mobile browsers. Do not
  require installing the app or using a particular phone.
- Eligible: adults who voluntarily wish to try their own household workflows,
  understand the limits of a test release and agree to the approved private
  contact process. Every member decides whether to participate; a household
  owner's assent is not another person's consent. An access permission
  cannot substitute for consent to feedback.
- Admission, invitation delivery, pilot contact, privacy disclosures,
  participant information and retention must be reviewed and approved
  first. Participation and feedback are independently optional. Declining
  feedback or stopping participation must not break an existing account,
  delete household content, or affect another member's access.
- Do not use the admission email as an identity for feedback or metrics.
  Limit invitations to the agreed cohort and expiry in
  [BETA_ADMISSION.md](BETA_ADMISSION.md). A household invite is a separate
  permission and is sent only by the owner of that household. Never publish
  a join code, share accounts or distribute the admission roster.
- Keep ordinary support available even for a person who has not agreed to
  the pilot. Provide the agreed private support route to invitees before
  beginning; the privacy inbox is **not assumed to be the beta support
  inbox**. Account-data and privacy requests follow #320/#321, not a feedback
  survey. No public issues containing private data, and no unsolicited email,
  external telemetry or new paid tools.

## Participant guide (private invitation material; not sent)

Once the owner approves participation and the contact channel, use the
matching language below. It complements the existing optional onboarding
rather than replacing it. The current guide uses the actual menu and
existing guarded actions, described in
[onboarding design](design/ONBOARDING.md).

### Deutsch

**Willkommen zum Squiroo-Test!** Du entscheidest selbst, welche Funktionen
du ausprobierst und ob du Feedback geben möchtest. Gehe auf
[squiroo.app](https://squiroo.app/) und melde dich mit deinem eigenen Konto
an; eine Registrierung erfordert ggf. die Freigabe und E-Mail-Bestätigung.
Der Test startet erst nach deiner ausdrücklichen Einladung.

1. **Haushalt:** Erstelle nur dann einen neuen Haushalt, wenn du noch keinen
   gemeinsamen hast. Sonst verwende den Einladungscode der Person, die
   dich in ihren Haushalt aufnehmen möchte. Teile den Code nur mit
   ausdrücklich eingeladenen Personen. Bestehende Lagerorte bleiben
   erhalten.
2. **Erste Schritte:** Auf der Übersicht oder unter **Einstellungen →
   Erste Schritte** kannst du die freiwillige Anleitung starten, ausblenden
   und später fortsetzen. Sie erstellt keine Vorräte.
3. **Vorrat:** Füge ein vorhandenes Produkt hinzu oder trage ein neues
   manuell ein; ein Barcode ist optional. Wähle den richtigen Lagerort
   und prüfe Packungsgröße und Menge vor dem Speichern.
4. **Einkauf:** Unter **Ausgaben → Kassenbon scannen** kannst du ein Foto
   prüfen lassen (für unterstützte Rechnungen auch PDF-Import). Prüfe jede
   Position, Mengen, Preise, Rabatte und Gesamtsumme. Ergänze fehlende
   Angaben oder erfasse den Einkauf manuell. Speichere denselben Einkauf
   nicht zweimal. Nicht alle Kassenbons werden vollständig erkannt.
5. **Gemeinsam nutzen:** In einem bereits gemeinsamen Haushalt kannst du
   eine normale Einkaufsliste oder Vorratsänderung gemeinsam prüfen.
   Warte auf die bestätigte Synchronisierung, bevor du auf einem zweiten
   Gerät nachsiehst. Bei ausstehender Synchronisierung nicht erneut
   erfassen, sondern die Meldung in der App prüfen.
6. **Optional:** Unter **Rezepte** kannst du den Kochmodus ausprobieren.
   Angezeigte Rezeptkosten und Preisvergleiche sind Schätzungen auf Basis
   vorhandener Angaben, keine zugesicherten Ersparnisse. Nutze die App
   in deinem normalen Alltag, wie es für dich passt.

**Hilfe:** Unter **Einstellungen → Hilfe und Feedback** findest du Tipps
und eine leere Vorlage. Fülle sie mit fiktiven Beispielen aus und nutze
freiwillig den bei der Einladung vereinbarten privaten Kontaktweg. Teile
keine Kassenbons, Produktlisten, Haushaltsnamen, persönlichen Daten,
Passwörter, Einladungscodes oder unbearbeiteten technischen Meldungen.
Die App sendet aus dieser Vorlage nichts. Du kannst jederzeit aufhören
oder Fragen über den vereinbarten Kontaktweg stellen.

### Español

**¡Te damos la bienvenida a la prueba de Squiroo!** Tú decides qué
funciones probar y si quieres enviar comentarios. Entra en
[squiroo.app](https://squiroo.app/) e inicia sesión con tu propia cuenta;
puede que el registro requiera autorización y confirmación de correo.
La prueba no comienza hasta que hayas recibido una invitación expresa.

1. **Hogar:** crea uno nuevo solo si aún no tienes un hogar compartido.
   Si ya existe, utiliza el código de invitación de la persona que te
   invita a su hogar. Compártelo solo con las personas invitadas. No
   necesitas configurar de nuevo las ubicaciones existentes.
2. **Primeros pasos:** en Resumen o en **Ajustes → Primeros pasos** puedes
   iniciar la guía opcional, ocultarla y retomarla más tarde. No crea
   existencias.
3. **Despensa:** añade existencias a un producto existente o registra uno
   nuevo a mano; el código de barras es opcional. Selecciona la ubicación
   correcta y revisa el tamaño del envase y la cantidad antes de guardar.
4. **Compra:** en **Gastos → Escanear ticket** puedes revisar una foto
   (también se admiten determinadas facturas en PDF). Revisa cada
   producto, las cantidades, los precios, los descuentos y el total.
   Completa lo que falte o registra la compra a mano. No guardes dos
   veces la misma compra. El lector no reconoce siempre todos los datos.
5. **Compartir:** si ya compartes un hogar, comprobad juntos una lista
   de la compra o un cambio normal en la despensa. Espera la confirmación
   de sincronización antes de comprobarlo en el segundo dispositivo.
   Si hay cambios pendientes, revisa el aviso: no vuelvas a registrarlos.
6. **Opcional:** en **Recetas** puedes probar el modo cocinar. Los costes
   de las recetas y las comparaciones de precios son estimaciones
   basadas en los datos disponibles, no ahorros garantizados. Utiliza
   la app durante tu semana normal, como prefieras.

**Ayuda:** en **Ajustes → Ayuda y comentarios** encontrarás consejos y una
plantilla vacía. Complétala con ejemplos ficticios y compártela solo si
quieres por el canal privado acordado en la invitación. No compartas
tickets, listas de productos, nombres del hogar, datos personales,
contraseñas, códigos de invitación ni mensajes técnicos sin revisar.
La app no envía nada desde esa plantilla. Puedes dejar de participar o
hacer preguntas por el canal acordado en cualquier momento.

### English

**Welcome to the Squiroo test!** You decide which features to try and
whether to give feedback. Visit [squiroo.app](https://squiroo.app/) and
sign in with your own account; registration may require admission and
email confirmation. The test only begins after you have explicitly
been invited.

1. **Household:** create a new household only if you do not already have
   a shared one. Otherwise, use the code from the person inviting you
   to their household. Share the code only with invited people. You do
   not need to recreate existing storage locations.
2. **Getting started:** in Overview or **Settings → Getting started**
   you can start, hide or resume the optional guide. It does not create
   stock.
3. **Pantry:** add stock to an existing product or enter a new product
   manually; a barcode is optional. Choose the correct location and
   check the package size and quantity before saving.
4. **Purchase:** in **Spending → Scan receipt**, you can review a photo
   (PDF import also works for supported invoices). Check each product,
   quantity, price, discount and total. Fill in missing details or
   record the purchase manually. Do not save the same purchase twice.
   Receipt recognition is not always complete.
5. **Sharing:** if you already share a household, check a normal shared
   shopping list or inventory change together. Wait for synchronization
   to be confirmed before checking the other device. If a change is
   pending, read the message in the app rather than entering it again.
6. **Optional:** in **Recipes** try cooking mode. Recipe costs and price
   comparisons are estimates based on available information, not
   guaranteed savings. Use the app during your ordinary week as you
   see fit.

**Help:** in **Settings → Help and feedback** you will find tips and a
blank template. Fill it in with fictional examples and share it only if
you wish through the private contact channel agreed at invitation.
Do not share receipts, product lists, household names, personal data,
passwords, invitation codes or unreviewed technical messages.
Nothing is sent from this template by the app. You can stop participating
or ask questions through the agreed contact channel at any time.

## Voluntary D3/D7 check-ins and evaluation

Do not add client tracking, query live household records for these
metrics, link feedback to Auth IDs, or infer engagement from login logs.
Ask one representative per consenting household, not each member. The
following compact questions are a **proposed manual check-in** after the
contact process is approved; no follow-up is sent by this change.

Each question accepts **yes / no / not tried / prefer not to say**
(with not applicable for shared use). Ask only about the participant's
experience, not their purchase amounts or product identities.

| Checkpoint | DE | ES | EN |
| --- | --- | --- | --- |
| D3 and D7: setup | Konntest du deinen Haushalt erstellen oder ihm beitreten? | ¿Has podido crear tu hogar o unirte a uno? | Could you create or join your household? |
| D3 and D7: first inventory | Konntest du ein Produkt erfassen oder vorhandenen Vorrat aktualisieren? | ¿Has podido registrar un producto o actualizar existencias? | Could you enter a product or update existing stock? |
| D7: purchase | Konntest du einen Einkauf erfassen und vor dem Speichern prüfen? | ¿Has podido registrar una compra y revisarla antes de guardar? | Could you record and review a purchase before saving? |
| D7: optional shared use | Konntet ihr eine Änderung auf beiden Geräten im selben Haushalt sehen? | ¿Habéis podido ver un cambio en ambos dispositivos del mismo hogar? | Could you see a change on both devices in the same household? |
| D7: repeat use | Hast du Squiroo an einem weiteren Tag freiwillig genutzt? | ¿Has vuelto a usar Squiroo voluntariamente otro día? | Did you voluntarily use Squiroo on another day? |
| D3 and D7: optional friction | Was war unklar oder hat dich aufgehalten? | ¿Qué te ha resultado confuso o te ha impedido continuar? | What was unclear or stopped you? |

Operator: aggregate only counts for each answer and checkpoint after
deduplicating voluntary replies for the wave. Use a short-lived internal
wave identifier (not an Auth ID, email hash or household ID), separate
from the minimal approved contact/consent roster. Do not create a
public/raw response dataset. Do not combine invitation, support and
metrics records to profile a person. Keep feedback cases separately
when necessary for an explicitly requested response; restrict access
and review for personal data before using any examples. Reproduce
issues with fictional inputs, never commit raw tickets, logs or mail.

Report each result as a count with denominator and missing data:

- (H) = all admitted, consenting households that reached the checkpoint.
- (R) = households that voluntarily replied at the checkpoint.
- For each question, report yes/no/not tried/prefer not to say and unknown
  (no response or blank); report yes/H alongside yes among answering
  households, never treat silence as success or failure.
- Shared use: give the number of voluntarily confirmed shared households
  eligible for the question, distinguish not applicable and unknown
  eligibility, and state yes/eligible alongside reply counts. Do not
  assume an account with one device is a single-person household.
- Example (fictional): at D7, 5 eligible homes, 4 replies; 3 reported repeat
  use, 1 said not tried and 1 is unknown. Show 3/5 and 3/4, not “75% retention”
  in isolation. This is self-report, not measured retention.

Proposed retention for owner/legal review: remove the temporary reply
tally as soon as the aggregate is checked (target within 14 days of
the wave ending); retain aggregate, non-attributable findings only for
product decisions. The contact/consent record and requested support
cases have separate, approved retention and deletion procedures.
Do not promise a retention period before #320 is approved; an access or
erasure request uses the verified workflow in
[ACCOUNT_DATA_RIGHTS_PLAN.md](ACCOUNT_DATA_RIGHTS_PLAN.md).

### Go/no-go per wave

Suggested thresholds (not final until owner agreement): review after D7
before inviting any new wave; no severe security/privacy/data-integrity
incident may be outstanding. In the first wave of 5, aim for at least 4
responding households, with 4 confirming successful setup/inventory and
at least 3 confirming repeat use; where possible at least 2 shared homes
confirm cross-device synchronization. These are decision signals, not
statistical claims. If the denominator is too small, the result is
unassessed, not a pass. Review unknown responses and fix reported
onboarding, OCR, synchronization or price confusion using synthetic
tests before expanding. A participant is never pressured to complete
a task just to meet a threshold.

Any possible cross-household exposure, unauthorized access, lost or
duplicated confirmed data, or undisclosed provider/cost risk: do not
accept new participants, prioritize incident investigation and
owner-approved mitigation. Do not delete accounts, discard pending
changes or automatically roll back data. No expansion without explicit
owner approval. Ordinary recognition failures in review are documented
as usability friction (not silent successful imports).

## Release checklist — hold recruitment until every gate is verified

- [ ] #320: approved accurate contact/privacy information and legal
  disclosures, including support channel and retention; separate
  privacy-rights requests from beta feedback. No personal address
  published implicitly.
- [ ] #321: approved and verified account access, export and closure
  workflow; do not describe the dormant profile-only export as full
  data export or deletion.
- [ ] #322: membership/session cutover and supported, actual authenticated
  cross-household isolation verified, including old and rejoined sessions,
  attachments and outstanding limitations. No activation by this issue.
- [ ] #323: actual isolated Auth admission results (not SQL-only), approved
  admission roster and expiry, explicit configuration approval and
  documented rollback. Verify it admits intended invites without blocking
  existing login/recovery. The infrastructure migration alone does not
  establish that registration is restricted.
- [ ] #324: encrypted backup and recovery rehearsal verified including
  Storage, documented omissions/RPO/RTO, no production rewrite during a
  test. #325: deployment/critical-path checks, capacity limits and incident
  response/recovery reviewed without private telemetry or new costs.
- [ ] #326: third-party lookup, licensing and attribution obligations
  and data handling reviewed; no repo licensing decision made by the pilot.
- [ ] Current release CI green, actual isolated authenticated V2 critical
  flows and fixture cleanup verified, and approved production deployment.
  Recheck after merging the latest functional block; do not extrapolate
  prior validation to the new commit. Run desktop and narrow mobile,
  including three locales and physical mobile if available. Use only
  synthetic fixtures and the authorized test project.
- [ ] Owner approves invitation copy, pilot volume, contact route,
  opt-in/withdrawal and retention process before recruitment. No outreach,
  production admission change, survey delivery or invite was performed here.

## Implementation boundary and tests

The help card is in the existing Settings destination, using the existing
DE/ES/EN application locale and a native disclosure (default closed). It
references the existing optional guide, adds a few troubleshooting tips
and exposes a blank static feedback template. No account or household
data, receipt/OCR payload, technical diagnostics, user-agent,
identification code, device information or browser history is read or
pre-filled. It has no client API, external link, persistent storage,
email composer, new support integration, or send action. A user can copy
the blank localized template explicitly or select it manually when the
Clipboard API is unavailable. The user decides separately whether and
where to share completed text. The static guide is not an enrollment
status, legal notice or promise of support response times.

`tests/integration/household-help.test.jsx` covers the current Settings
entry, locale, explicit template-only copy, missing/rejected clipboard,
manual copying and intact local data. `e2e/local-household-help.spec.js`
covers the real app's navigation, mobile/narrow and desktop accessibility,
all three locales and unchanged fictional data. Its clipboard is
instrumented inside the browser test to prevent worker interference; it
does not claim to verify a physical mobile OS clipboard. The existing
onboarding tests remain in place. No migrations, provider secrets or
production settings are introduced.
