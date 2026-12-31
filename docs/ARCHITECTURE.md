# Software Architecture

## Synchronization feedback (#106)

The header derives its label from the active household's confirmed cloud state,
connectivity and outbox outcome. An offline outbox outcome remains visible even
when the browser reports an online connection. Storage contract and format
failures are errors, never a successful sync indication. The read-only cloud
notice is an alert and retains its explicit reload action. The existing
outbox review owns retry and discard actions for queued writes. This feedback
uses the active application locale and announces failures as alerts. It does
not create a household notification record.

For a dated current-state summary, deployed/test boundaries and rollout flags, see the [project baseline](PROJECT_BASELINE.md). The numbered implementation notes and target designs below retain their original historical context.

## 1. Overview

Vorratsmanager is a collaborative household management application designed to simplify inventory management, freezer organization, recipe management, batch cooking, meal planning and shopping.

The application provides a shared environment in which household members can manage and synchronize their data across multiple devices.

### Architecture goals

- Maintainability
- Data integrity
- Security and privacy
- Testability
- Reliability
- Offline resilience
- Separation of concerns
- Incremental extensibility

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React |
| Programming language | JavaScript |
| Build tool | Vite |
| Backend platform | Supabase |
| Database | PostgreSQL |
| Authentication | Supabase Auth |
| Authorization | PostgreSQL Row-Level Security |
| Realtime synchronization | Supabase Realtime |
| File storage | Supabase Storage |
| Local persistence | Browser Local Storage |
| PWA | Service Worker |
| Icons | Lucide React |
| Barcode scanning | ZXing |
| Unit and integration testing | Vitest and React Testing Library |
| Static analysis | ESLint |
| CI/CD | GitHub Actions |
| Version control | Git and GitHub |

## 3. Current Architecture

The application currently follows a client-centric architecture supported by Supabase backend services.

```mermaid
flowchart TD
    U[Household Member] --> UI[React Application]
    UI --> APP[Application State and Business Logic]
    APP --> LOCAL[Local Storage]
    APP --> CLIENT[Supabase Client]
    CLIENT --> AUTH[Supabase Authentication]
    CLIENT --> DB[PostgreSQL Database]
    CLIENT --> RT[Supabase Realtime]
    CLIENT --> STORAGE[Supabase Storage]
    DB --> RLS[Row-Level Security]
    RT --> APP
    UI --> SW[Service Worker]
    SW --> CACHE[Browser Cache]
```

### 3.1 Frontend

The frontend is implemented using React and Vite.

`src/App.jsx` composes the household session, navigation and feature views. UI and workflows live primarily in `src/features/`; reusable domain logic and persistence/transport code live in `src/domain/` and `src/services/`. App composition is still large, but new features should extend those modules rather than moving logic back into the root.

The application includes functionality for:

- Household management
- Pantry inventory
- Freezer inventory
- Recipe management
- Meal planning
- Shopping lists
- Price tracking
- Expense tracking
- Barcode scanning
- Recipe file attachments

### 3.2 Backend

Supabase provides the backend infrastructure.

The frontend communicates with Supabase for:

- User authentication
- Household membership management
- Database persistence
- Realtime synchronization
- Recipe file storage

There is no standalone application server. Optional restock email has a separately deployed Supabase Edge Function; see [EMAIL-01](../supabase/EMAIL-01.md).

### 3.3 Database

The database uses PostgreSQL.

The current data model includes the following core tables:

| Table | Responsibility |
|---|---|
| `households` | Household information |
| `household_members` | User membership and household roles |
| `household_data` | Legacy household data persistence |
| `household_items` | Individual household records, with domain JSON by kind |
| `household_storage_contracts` | Per-household storage version and maintenance gate |
| `inventory_operations` | Idempotent inventory workflow receipts |

The application currently stores several domain entities as JSONB records in `household_items`.

Version 1 remains the production compatibility contract at this baseline. Normalized v2 definitions, migration tools and selected writers exist in the repository; their presence does not imply activation or parity. See [normalized storage](normalized-storage-runtime.md).

### 3.4 Authentication and Authorization

Supabase Auth manages user authentication and sessions.

Household membership determines access to shared household information.

Database access is restricted through Row-Level Security policies.

Storage authorization and database policies must be validated through dedicated security integration tests.

### 3.5 Synchronization

The cloud runtime loads paginated household records and follows scoped Realtime updates. Confirmed snapshots and local/demo data use separate browser cache keys. Cached data is not authoritative, and account/household changes invalidate the old read and write scope.

The legacy coordinator supports online mutations; critical inventory, meal, purchase and shopping operations use guarded, transactional RPCs and operation receipts where implemented. A durable IndexedDB outbox and replay/conflict handling are implemented behind `VITE_OUTBOX_ENABLED` with compatibility checks. A flag, RPC or test existing in Git is not proof every household uses it or every operation is offline-capable. See the [outbox ADR](adr/0001-persistent-synchronization-outbox.md) and [conflict-resolution guide](OUTBOX_CONFLICT_RESOLUTION.md).

### 3.6 File Storage

Supabase Storage is used to store recipe-related attachments, including:

- Recipe images
- PDF recipe documents

Signed URLs are used to access stored files.

File lifecycle management, authorization and error recovery require dedicated validation.

### 3.7 Progressive Web Application

The web manifest and icons use the Squiroo identity. The service worker applies same-origin network-first caching, not a database write queue. Cross-origin Supabase requests are outside that cache. Local browser state, service-worker caching, and durable cloud write replay are separate layers and must not be conflated.

## 4. Current Architectural Limitations

- Version 2 is staged. Selected normalized workflows exist, but unimplemented write paths and production cutover must be treated separately.
- A supported cached view or queued operation does not guarantee offline support for arbitrary edits, destructive actions, or a storage contract that cannot be confirmed.
- The isolated cloud suite exercises real multiuser inventory flows, but does not prove complete RLS, Storage authorization or every concurrency case.
- SQL migration order, fresh installation and recovery require separately reviewed verification; the application CI pipeline does not apply or validate production SQL.
- German is the current primary UI. Localized text, date/number formatting and persisted household data remain distinct workstreams in [the roadmap](design/REDESIGN_ROADMAP.md).

## 5. Target Architecture

The target architecture follows a modular, feature-oriented approach with explicit separation between presentation, business logic, application services and infrastructure.

```mermaid
flowchart TD
    UI[Presentation Layer] --> FEATURES[Feature Modules]
    FEATURES --> DOMAIN[Domain Layer]
    FEATURES --> SERVICES[Application Services]
    SERVICES --> SYNC[Synchronization Service]
    SERVICES --> AUTH[Authentication Service]
    SERVICES --> FILES[Storage Service]
    SYNC --> OUTBOX[Persistent Outbox]
    SYNC --> SUPABASE[Supabase Client]
    AUTH --> SUPABASE
    FILES --> SUPABASE
    SUPABASE --> RPC[Atomic PostgreSQL Operations]
    RPC --> DB[PostgreSQL Database]
    SUPABASE --> RT[Realtime]
    SUPABASE --> STORAGE[File Storage]
```

### 5.1 Proposed Project Structure

```text
src/
├── app/
├── components/
│   ├── ui/
│   └── dialogs/
├── features/
│   ├── auth/
│   ├── dashboard/
│   ├── inventory/
│   ├── freezer/
│   ├── recipes/
│   ├── meal-planning/
│   ├── shopping/
│   ├── pricing/
│   └── budgeting/
├── domain/
│   ├── inventory/
│   ├── recipes/
│   ├── planning/
│   └── pricing/
├── hooks/
├── services/
│   ├── supabase/
│   ├── sync/
│   ├── storage/
│   └── barcode/
├── schemas/
├── utils/
└── styles/

supabase/
├── migrations/
└── tests/

tests/
├── unit/
├── integration/
└── e2e/

docs/
└── adr/
```

This structure represents a proposed target architecture rather than the current repository layout.

### 5.2 Presentation Layer

Responsibilities:

- Rendering user interfaces
- Handling user interactions
- Displaying application state
- Providing accessible components
- Displaying validation and synchronization feedback

Presentation components should not directly implement complex business rules.

### 5.3 Domain Layer

Responsibilities:

- Inventory calculations
- Portion management
- Recipe ingredient calculations
- Shopping requirement calculations
- Price normalization
- Meal planning rules
- Domain validation

Domain logic should be independent of React, browser storage and Supabase wherever possible.

Pure functions should be preferred for deterministic business calculations.

### 5.4 Application Services

Responsibilities:

- Coordinating business operations
- Managing authentication sessions
- Loading household data
- Managing file operations
- Coordinating synchronization
- Handling application-level errors

### 5.5 Infrastructure Layer

Responsibilities:

- Supabase communication
- PostgreSQL operations
- IndexedDB persistence
- Local storage access
- Realtime subscriptions
- File storage
- External service integration

Infrastructure-specific implementation details should not leak into domain logic.

## 6. Target Synchronization Architecture

A persistent outbox will be introduced to improve offline resilience and data integrity.

```mermaid
sequenceDiagram
    participant U as User
    participant A as Application
    participant O as Persistent Outbox
    participant S as Sync Worker
    participant D as Supabase

    U->>A: Modify inventory
    A->>O: Persist operation
    O-->>A: Operation stored
    A-->>U: Update local interface
    S->>O: Retrieve pending operation
    S->>D: Execute atomic operation
    alt Successful synchronization
        D-->>S: Confirm operation
        S->>O: Mark as synchronized
        S-->>A: Reconcile confirmed state
    else Temporary failure
        S->>O: Preserve operation for retry
    else Permanent failure
        S->>O: Mark operation as failed
        S-->>A: Display synchronization error
    end
```

### Synchronization requirements

- Persistent operation storage
- Unique operation identifiers
- Idempotent server-side execution
- Atomic inventory mutations
- Retry mechanisms
- Explicit conflict resolution
- User and household isolation
- Visible synchronization status
- Recovery after application restart

## 7. Target Domain Model

The future domain model should distinguish between:

- Households
- Household members
- Products
- Inventory batches
- Recipes
- Recipe ingredients
- Cooked meal batches
- Inventory movements
- Meal plans
- Shopping requirements
- Purchases
- Purchase items
- Price observations
- Household expenses

Recipes should be independent of cooked meal batches.

Individual inventory batches should support separate quantities, preparation dates and expiration dates.

The final database schema will be defined through dedicated architectural decisions and version-controlled migrations.

## 8. Security Architecture

### Security principles

- Deny access by default.
- Enforce authorization on the server.
- Apply the principle of least privilege.
- Validate untrusted input.
- Isolate household data.
- Keep confidential credentials outside version control.
- Use fictional data in demonstrations and tests.
- Avoid exposing sensitive information in logs.

### Required security controls

- Supabase Row-Level Security
- Household membership validation
- Private file storage
- Secure signed URL generation
- User-specific local cache isolation
- Automated secret scanning
- Dependency vulnerability monitoring
- Authorization integration tests

Security controls must be verified before they are considered effective.

## 9. Testing Strategy

- Vitest covers isolated domain/service code and jsdom/React interactions.
- Playwright runs independent local-mode desktop and mobile Chromium tests with an outbound network guard.
- A separate Playwright workflow uses fictional, authenticated households in the isolated hosted test project.
- Versioned SQL regression scripts require a disposable database with suitable prerequisites. They are separate from routine application CI and never use production data.

See [Testing](TESTING.md) for executable commands and limits.

## 10. Continuous Integration

The mandatory `CI` workflow runs on PRs and pushes to `main` or `master`. It includes PR automation fixtures, lockfile installation, ESLint, lint contracts, module boundaries, Vitest, OCR asset checks, build, the cloud-environment guard and desktop/mobile Chromium E2E. ESLint is blocking, not advisory.

`Cloud E2E` runs separately on the default branch after a push and on an authorized manual dispatch; it is not a required PR check. The PR description workflow uses trusted default-branch code to update CI evidence. Verify the actual tested PR head and obtain authorization before merging. See [Testing](TESTING.md) and [Contribution Guidelines](CONTRIBUTING.md).

## 11. Architecture Decision Records

Significant architectural decisions should be documented using Architecture Decision Records (ADRs).

ADRs are stored in:

`docs/adr/`

Each ADR should describe:

- Context
- Decision
- Considered alternatives
- Consequences
- Status

Proposed decisions include:

- Persistent offline synchronization
- Atomic inventory operations
- Database migration strategy
- Feature-oriented frontend architecture
- Recipe and cooked batch separation
- Inventory batch data model

## 12. Architecture Evolution

Architecture improvements will be introduced incrementally through GitHub issues and pull requests.

The application must remain functional throughout the migration process.

Large refactorings should be divided into independently testable changes.

Existing household data must be preserved during database and application migrations.

This document should be updated whenever significant architectural changes are introduced.

## 13. ARCH-02: Incremental frontend modularization

### Starting point and module boundaries

At the start of ARCH-02 (#48), App.jsx contained approximately 5,408 lines. Responsibilities included shared configuration and utilities, data model normalization and record mapping, reusable React components, application state and session lifecycle, cloud synchronization, file handling, domain workflows, derived state and feature rendering. Existing local cache, inventory, meal planning and inventory workflow services are retained.

The first extraction introduces declarative configuration in `src/constants/` and focused, React-independent helpers in `src/utils/`:

| Module | Responsibility |
| --- | --- |
| constants/locations.js | Storage location names and meal locations |
| constants/units.js | Inventory and catalog unit choices |
| constants/shops.js | Shop names, order and colors |
| constants/mealPlanning.js | Meal categories and planning defaults |
| utils/dates.js | Local calendar arithmetic and German date formatting |
| utils/numbers.js | Existing nonnegative numeric coercion |
| utils/prices.js | Existing price parsing, EUR formatting and unit-price formatting |
| utils/expiry.js | Existing age and expiry classification and messages |
| utils/shops.js | Shop ordering and color selection |

Dependency direction: App and future feature modules may import utilities and constants; utilities may import other lower-level utilities or constants. Constants must not import App, React, features, services, or infrastructure. Utilities must not depend on React, Supabase, browser storage, or App. The existing public data shapes, German labels, local date semantics and numeric behavior are preserved. Time-dependent functions intentionally continue reading the local clock; tests freeze it where appropriate. No new persistence, UI or server behavior is introduced.

Form schemas, data normalization and mapping, ingredient parsing, shopping calculations, activity grouping, React components and session/synchronization workflows remain in App.jsx unless already owned by an existing service. Their extraction belongs to the subsequent ARCH-01 subtasks. Age/expiry and shop helpers preserve existing behavior and can be moved into feature-owned domain modules later if appropriate. Retaining App's existing test compatibility exports avoids unrelated changes; extracted utility tests import modules directly.

### Baseline validation

Verified baseline from CI for commit b585653 (run 48565050105):

| Check | Baseline |
| --- | --- |
| Existing automated tests | 20 test files passed; 252 passed, 2 expected failures (254 total) |
| ESLint | 0 errors, 12 existing warnings |
| Production build | Passed (406 ms, 2,496 modules) |
| Build warnings | Main chunk above 500 kB; two lucide-react module-level directive warnings |
| Dependency installation / Node version | CI: npm ci passed; Node.js v24.22.3 |

The baseline includes existing warnings; this issue does not address bundle splitting or dependency warnings. Final validation results are recorded below.

### Final validation

| Check | Result |
| --- | --- |
| Test files | 21 passed |
| Automated tests | 262 passed, 2 expected failures (264 total) |
| New tests | 10 |
| ESLint | 0 errors, 12 existing warnings |
| Production build | Passed (812 ms, 2,505 modules) |
| Build warnings | 3 existing warnings |
| App.jsx | Approximately 5,408 to 5,301 lines |
| New modules | 9 |
| Circular dependencies introduced | None |

All extracted implementations preserve their original behavior.
Baseline results were verified against GitHub Actions run 48565050105.
Final validation was executed in the local development environment.

## 14. ARCH-03: Reusable React components

The six existing components are extracted without changing their props, state, callbacks, UI text or behavior. Shared components live in components; feature-specific components remain with their feature.

| Module | Responsibility |
| --- | --- |
| components/ui/EditForm.jsx | Generic edit form |
| components/LogList.jsx | Activity and movement log rendering |
| features/inventory/BarcodeScanner.jsx | Barcode scanning, manual entry and camera lifecycle |
| features/recipes/IngredientsEditor.jsx | Controlled recipe ingredient editor |
| features/meal-planning/CookPicker.jsx | Recipe selection and creation |
| features/meal-planning/PlanPicker.jsx | Meal selection and portion planning |
| components/ui/presentation.js | Shared age colors and badge styles |
| features/recipes/ingredientParsing.js | Existing ingredient parser |
| utils/names.js | Existing name normalization |

Dependencies flow from App to components/features, from CookPicker to IngredientsEditor, and from components/features to lower-level helpers. No extracted module imports App. State and callbacks remain owned by their original components and callers. Existing App test compatibility exports are retained. The existing camera effect dependency warning is intentionally not fixed as part of this behavior-preserving refactoring. The scanner tests use mocked ZXing controls; no real camera or network is required.

### Validation baseline

Baseline from ARCH-02 PR #57 CI (run 48567767286): 21 test files, 262 passed and 2 expected failures (264 total); 0 lint errors and 12 existing warnings; production build passed. Local pre-extraction tests were reported passing.

### Final validation

| Check | Result |
| --- | --- |
| Test files | 22 passed |
| Automated tests | 278 passed, 2 expected failures (280 total) |
| New component tests | 16 |
| Characterization tests before extraction | 16 passed |
| Characterization tests after extraction | 16 passed |
| ESLint | 0 errors, 12 existing warnings |
| Production build | Passed (2.56 s) |
| App.jsx before extraction | 5,301 lines |
| App.jsx after extraction | 4,678 lines |
| Extracted components | 6 |
| Extracted supporting modules | 3 |
| New circular dependencies | None identified |

During characterization, two scanner tests initially failed because the
beforeEach hook returned the mock function. The test setup was corrected
without modifying application behavior.

Final validation was executed in the local development environment.
No new lint warnings or unexpected test failures were introduced.

## 15. ARCH-04: Feature-owned views

### Phase 1: Shopping and spending

ShoppingView and SpendingView render the existing shopping and spending tabs. App retains navigation, controlled form state, derived values and mutation coordination. Both views receive explicit feature inputs and callbacks, including feature-specific deletion callbacks rather than the generic update function. The existing conditional mounting and shared disabled fieldset are retained. No persistence or data contracts are changed.

Baseline: commit b943ddf; 22 test files, 278 passed and 2 expected failures (280 total); 0 lint errors and 12 existing warnings; production build passed in ARCH-03 CI.

Existing shopping and spending integration suites are retained. Three characterization tests cover cross-tab draft preservation, cancellation of unsaved shopping edits and preservation of the selected spending month. All three characterization tests passed in the final validation.

### Phase 2: Catalog and offers

OffersView owns the catalog and price history presentation, using explicit feature inputs and callbacks. App retains controlled forms, search, price drafts, history expansion, catalog mutations, purchase workflows and scanner coordination. Catalog deletion still requires confirmation and is performed through the existing App update path. Existing offer calculations and price history behavior are retained. The existing offers integration suite is supplemented with two characterization tests for navigation and deletion confirmation. The characterization tests passed in the final validation.

### Phase 3: Inventory and activity

InventoryView owns pantry forms, category and product cards, and inventory/history switching. It receives feature-specific values and callbacks; App retains the controlled form state, search and view state, scanner coordination and all inventory/category mutations. ActivityView owns the shared activity heading, search control and LogList composition; it is initially used by inventory and will also be used by freezer in the next phase. Existing stock field definitions and atomic inventory workflows remain in App. The existing stock and atomic inventory integration suites are supplemented by two navigation characterization tests covering history isolation, filtering, search reset and preservation of unsaved form values. The characterization tests passed in the final validation.

### Phase 4: Freezer and recipes

FreezerView owns preparation forms, portion filters and compact freezer cards. Its recipe shortcut passes the meal ID to App, which opens the original detail in RecipesView. RecipeEditor owns the controlled attachment replacement/removal controls and ingredient editor used in meal editing. ActivityView is shared with inventory for movement history. App retains form and attachment state, file lifecycle, navigation, inventory workflow orchestration, and all mutations. The original recook and delete handlers are moved out of the JSX into named App callbacks without changing their operations, confirmation, or cloud/local paths. The view imports existing formatting and presentation helpers and does not import App or persistence services. Two navigation characterization tests supplement the existing freezer, recipe, cloud and atomic inventory integration tests. The characterization tests passed in the final validation.

### Phase 5: Dashboard, meal planning and cooking

DashboardView owns the summary, expiry warnings, open shopping preview and composition of MealPlanView and CookingView. MealPlanView owns the existing day cards; CookingView owns the weekly recipe cards and ingredient availability presentation. App retains plan and cooking mutations, inventory resolution, modal state, cross-feature navigation, derived state and persistence. The recipe-edit navigation callback preserves the original filter resets and opens the existing editor. The original picker components remain coordinated by App. No view imports App or a persistence service. Two additional navigation characterization tests exercise dashboard summaries after stock changes and the open shopping preview. Existing planning, recipes, atomic operations, cloud and feature integration tests remain applicable.

### ARCH-04 final validation

Baseline at b943ddf: 22 test files, 278 passed and 2 expected failures (280 total); local tests confirmed before extraction. Previous PR CI recorded 0 lint errors and 12 warnings, with a successful build. ### Final results

| Check | Result |
| --- | --- |
| Test files | 27 passed |
| Automated tests | 289 passed, 2 expected failures (291 total) |
| New characterization tests | 11 |
| ESLint | 0 errors, 12 pre-existing warnings |
| Production build | Passed |
| Build warnings | 3 pre-existing warnings |
| Feature views extracted | 6 main views |
| New feature components | 10 |
| App.jsx before extraction | 4678 lines |
| App.jsx after extraction | 2928 lines |
| App.jsx reduction | 37.4% |

Three unused imports introduced during the extraction were removed before
final validation. No new lint warnings or unexpected test failures remain.

Application state, persistence, file lifecycle and atomic inventory
operations remain coordinated by App. Further state extraction is
intentionally deferred to the subsequent ARCH-01 subtasks.

## 16. ARCH-05: Authentication and household lifecycle

### Phase 1: Shared Supabase client and characterization

`services/supabaseClient.js` owns the existing client initialization. Both Vite environment variables must be present; otherwise the client remains null and the existing demo mode is used. App imports the shared instance without changing authentication, household selection, session invalidation, synchronization or cache behavior.

Three authentication integration tests characterize failed login, failed registration, and the precedence of a newer authentication event over a delayed initial session, including subscription cleanup. Four client configuration tests cover incomplete configuration and singleton initialization. All tests use fictional data and a mocked client.

Baseline: commit 2ec11c4; ARCH-04 CI recorded 27 test files, 289 passed and 2 expected failures (291 total), 0 lint errors and 12 pre-existing warnings, with a successful production build.

Phase 1 local validation: 29 test files, 296 passed and 2 expected failures (298 total), 0 lint errors and 12 pre-existing warnings; production build passed. One existing SEC-01 household setup test failed intermittently while waiting for synchronization. Isolated and repeated full-suite runs subsequently passed without code changes; root cause remains unconfirmed.

### Phase 2: Authentication and session management

`features/auth/useAuthSession.js` owns authentication form state, session state, identity and epoch references, the session guard, authentication commands and the lifetime subscription. Effect Events keep the reset and cleanup callbacks current without restarting the subscription. App still coordinates private-state invalidation, household data cleanup, shared busy/message state and logout; the existing reference identities and invalidation sequence are preserved. The hook remains mounted before membership and synchronization effects. Two additional characterization tests cover delayed login results after an identity change and same-user token refresh.

### Phase 3: Household lifecycle

`features/household/useHousehold.js` owns verified household membership, household setup drafts, the membership request counter, and create/join commands. The membership effect retains its user-ID and session-version trigger, cleanup guard, and request ordering. The original shared identity and epoch references remain the authority for stale request rejection. App supplies the cloud loader and the existing mutation/file/logout guard; App still owns private-state invalidation, synchronization, cache ownership, and shared status. Three characterization tests exercise normalized invitations, failed joins with retry, and stale creation responses after sign-out.

### Phase 4: Logout coordination

`features/auth/useLogout.js` owns the logout command and its pending token. App supplies the shared session and operation references, a draft predicate, and private-state reset callbacks. The original queue-draining loop, file/cooking guard, draft confirmation, sign-out result validation and token-specific cleanup are preserved. Three characterization tests exercise failed logout and retry, cancelled logout with an unsaved draft, and stale logout completion after a session change. No schema, RLS or permission changes are included.

### ARCH-05 final validation

| Check | Baseline | Final |
| --- | --- | --- |
| Test files | 27 | 29 |
| Passed tests | 289 | 304 |
| Expected failures | 2 | 2 |
| New automated tests | 0 | 15 |
| ESLint errors | 0 | 0 |
| ESLint warnings | 12 | 10 |
| Production build | Passed | Passed |
| App.jsx lines | 2928 | 2769 |

App.jsx was reduced by 5.4% during ARCH-05.

Two existing hook dependency warnings were eliminated.
No new lint warnings were introduced.

Existing SEC-01 and DB-03 integration tests exhibited intermittent
synchronization failures during local validation. Their asynchronous
setup was stabilized using React act and explicit readiness checks.
Existing assertions were preserved, and no timeouts were increased.
The original cause of the intermittent failures remains unconfirmed.

The final implementation preserves session invalidation, household
request ordering, scoped cache ownership, subscription cleanup,
pending operation handling and logout confirmation.

Static review identified no blocking issues. Cloud synchronization,
storage lifecycle and domain state extraction remain in scope
for subsequent ARCH-01 subtasks.

## 17. ARCH-06: Synchronization, persistence and file storage

### Phase 1: Cache and persistence

`features/sync/usePersistence.js` owns data initialization,
the latest committed data reference, cache ownership reference,
cache warning state and commit behavior.

The existing `services/localCache.js` remains responsible for
cache keys, serialization, validation and browser storage access.

Demo commits still require successful local persistence before
publishing state. Confirmed cloud data remains available even
when browser storage fails. Unverified cloud snapshots are not
persisted under an authenticated cache key.

App retains household verification, cache key assignment,
session invalidation, Realtime subscriptions, write coordination
and atomic inventory operations.

Two characterization tests cover failed demo commits with retry
and recovery from an initial cache write failure.

Baseline: ARCH-05, commit 1e715136; 29 test files,
304 passed, 2 expected failures, 0 lint errors and 10 warnings.



### Phase 2: Cloud loading and Realtime

`features/sync/useCloudSync.js` owns cloud loading,
subscription references, cancellation, readiness state,
load epochs, scope validation and remote event application.

The existing loading algorithm, pagination, initialization,
migration, revision checks and confirmed cache publication
remain unchanged.

Authentication references and persistence are supplied by
the existing hooks. App continues to coordinate session resets,
household UI resets, atomic operations and pending writes.

The shared client identifier is preserved to prevent processing
the application's own Realtime events.

Two characterization tests cover subscription continuity,
unmount cleanup, stale callbacks, own-event filtering and
foreign household event rejection.



### Phase 3: Write coordination

`features/sync/writeCoordinator.js` owns change calculation,
confirmed record merging, generic mutation execution, explicit
retry handling and atomic inventory operation coordination.

The coordinator receives the existing shared queue, mutation
lock, pending operation references, scope guards and persistence
callbacks. It does not allocate independent operation state.

Existing function bodies, server contracts, operation IDs,
acknowledgement ordering and conflict handling are preserved.
Meal plan orchestration remains in App and uses the same
confirmed record merge interface.

The explicit dependency interface provides a boundary for
future outbox integration without implementing an outbox.

Four focused tests cover failed local commits, partially
confirmed writes, conflicting retries and stale write responses.



### Phase 4: File storage and signed URL lifecycle

`features/sync/fileStorage.js` owns attachment validation,
upload coordination, file drafts and explicit retry preparation.

`features/sync/useSignedFileUrls.js` owns signed URL retrieval,
publication and periodic refresh. Request context is captured
using an Effect Event without adding URL state to the effect
triggers.

Existing household scope checks, upload paths, file size limits,
MIME types, bucket name and refresh interval are preserved.

File operation references remain shared with logout and write
coordination. Stale upload results cannot publish attachment
paths or release a newer operation.

Five focused tests cover invalid attachments, partial upload
failure, retry preservation, stale upload responses and
household-scoped signed URL retrieval.

Storage permissions and server contracts remain unchanged.

### ARCH-06 final validation

| Check | Baseline | Final |
| --- | --- | --- |
| Test files | 29 | 32 |
| Passed tests | 304 | 317 |
| Expected failures | 2 | 2 |
| Total tests | 306 | 319 |
| New automated tests | 0 | 13 |
| ESLint errors | 0 | 0 |
| ESLint warnings | 10 | 9 |
| Production build | Passed | Passed |
| App.jsx lines | 2769 | 2276 |

The final production build completed in 735 ms.
App.jsx was reduced by 17.8% during ARCH-06.

Five synchronization and persistence modules were extracted.
The existing cloud loading, write coordination and file
operation implementations were preserved.

Static review confirmed that shared references, scope checks,
subscription cleanup, cache ownership, write ordering and
atomic inventory operation contracts remain intact.

No new lint warnings or unexpected test failures were found.

The existing signed URL effect dependency warning was eliminated
using an Effect Event.

### Remaining limitations

Realtime disconnection after initial synchronization does not
immediately invalidate cloud readiness. Pending retries remain
in memory until the persistent outbox is implemented.

These existing limitations are outside the scope of this
behavior-preserving refactoring.

Validation uses fictional data and mocked Supabase clients.
It does not constitute live verification of deployed database
or Storage policies.

No database schema, RLS policies, Storage permissions,
production data or server contracts were modified.

## 18. ARCH-07: Domain logic and application state

### Baseline

- Base commit: `66f8ceaec10414460fdbcdc75e2dba7ffb9ab5d4`
- App.jsx: 2276 lines.
- Test files: 32.
- Passed tests: 317.
- Expected failures: 2.
- ESLint: 0 errors, 9 warnings.
- Production build: passed.

### Phase 1: Household data model

`src/domain/householdData.js` owns data normalization,
legacy value migration, default categories, empty and
demonstration snapshots, entity kind mappings and
household record conversion.

The module is independent of React and Supabase.

Record serialization receives the client identity explicitly.
App retains the existing shared Realtime client identifier
and passes it to the serializer, cloud synchronization
and write coordination.

No persisted entity kinds, record formats, identifiers
or migration rules have been changed.

Ten existing normalization tests now import the domain module
directly. Five additional tests cover record round trips,
unknown record kinds, explicit client identity, independent
snapshots and source data preservation.

Compatibility exports remain temporarily available for
remaining App-level tests.



### Phase 2: Inventory, shopping and ingredient rules

`features/inventory/stockRules.js` owns default stock
creation and ingredient-to-stock resolution.

`features/shopping/shoppingRequirements.js` owns recipe
requirement aggregation and automatic shopping list
recalculation.

`features/recipes/ingredientRules.js` owns ingredient
normalization and local inventory consumption rules.

These modules do not import React, App or Supabase.
The existing movement logger is supplied explicitly to
the ingredient consumption function.

Shopping recalculation and ingredient consumption retain
their existing draft mutation semantics. Callers remain
responsible for persistence, synchronization and operation
boundaries.

Cloud inventory and cooking workflows continue to use
the existing atomic server operations. No additional
client-side inventory deductions have been introduced.

Seven characterization tests cover requirement aggregation,
manual and automatic entry separation, known completed-entry
behavior, stock defaults, identifier precedence, consumption
ordering and insufficient stock.

The existing shopping consistency defect (#10) remains
outside the scope of ARCH-07. Its behavior and expected-failure
tests are preserved deliberately.



### Phase 3: Catalog, pricing and purchases

`features/catalog/priceRules.js` owns offer classification,
price observation lookup, shop discovery, matching stock
aggregation and price history mutations.

`features/spending/purchaseRules.js` owns pack-size price
conversion and local purchase registration.

`features/spending/spendingSelectors.js` owns monthly
purchase selection, spending totals, savings, shop totals
and six-month spending history.

The existing price thresholds, rounding rules, history
limit and record mutation semantics remain unchanged.

Local purchase registration receives the movement logger
explicitly. Cloud purchases continue to use the established
atomic inventory workflow without additional local deductions
or stock increments.

Ten characterization tests cover price thresholds, shop
lookup, stock aggregation, history retention and deletion,
pack-size conversion, purchase registration, stock creation,
monthly calculations and empty spending periods.

No new pricing, purchasing or synchronization behavior
has been introduced.



### Phase 4: Meal planning, portions and activity

`features/activity/movementRules.js` owns movement recording
and daily activity grouping.

Local history aggregation and per-scope retention remain
unchanged. Cloud history remains append-only, and atomic
operation entries are excluded from local aggregation.

`features/meal-planning/planRules.js` owns reservation
calculations, daily plan assignment, automatic plan suggestions,
local plan completion and cooking slot management.

`features/freezer/portionRules.js` owns local medium and small
portion mutations.

The extracted mutation functions receive the movement logger
explicitly where required. App retains responsibility for
confirmed persistence, dialogs, UI messages, operation guards
and cloud workflow orchestration.

Cloud meal completion and inventory adjustment contracts are
unchanged. Local plan completion remains idempotent and uses
medium portions before small portions.

Ten additional characterization tests cover history aggregation,
retention, reservations, plan replacement, availability-aware
suggestions, local completion, shortages, cooking identities
and portion size handling.

The remaining logic unit tests now import domain functions
directly instead of depending on App.jsx.



### Phase 5: State ownership and derived values

`domain/householdSelectors.js` owns filtering, sorting,
inventory grouping, dashboard totals and planning selectors.

`features/household/useHouseholdSelectors.js` coordinates
existing memoization and composes domain selectors with
shopping, movement and spending calculations.

Confirmed household data remains owned by usePersistence.
Editable drafts and navigation state remain in App until
their lifecycle can be reviewed during final composition.

Derived values are calculated from the existing snapshot.
No independent state, persistence effects or duplicated
sources of truth have been introduced.

Search memoization depends explicitly on the normalized
query. Existing calculation rules, ordering and non-search
memoization dependencies remain unchanged.

Six focused tests cover search, meal sorting, category
fallbacks, dashboard totals, expiry boundaries and planning
indexes.

The automatic shopping list behavior documented in #10
remains unchanged.



### Phase 6: Direct module testing

Remaining household initialization tests now import the
household data model directly.

The independent date test helper was separated from the
React integration test utilities.

App compatibility exports and obsolete imports were removed.
Tracked and new JavaScript and TypeScript source files were
checked for remaining compatibility export consumers.

Domain rules can be tested independently of App composition.
Existing integration tests continue to exercise application
behavior through the public UI.

No additional domain behavior or server contract changes
were introduced during this cleanup.

### ARCH-07 final validation

| Check | Baseline | Final |
| --- | --- | --- |
| Test files | 32 | 36 |
| Passed tests | 317 | 355 |
| Expected failures | 2 | 2 |
| Total tests | 319 | 357 |
| New automated tests | 0 | 38 |
| ESLint errors | 0 | 0 |
| ESLint warnings | 9 | 3 |
| Production build | Passed | Passed |
| App.jsx lines | 2276 | 1702 |
| App compatibility exports | Present | Removed |

The final production build completed in 937 ms,
transforming 2545 modules.

App.jsx was reduced by 574 lines (25.2%) during ARCH-07.
Twelve new production modules were introduced.

### State ownership and dependency boundaries

Confirmed household data remains owned by usePersistence.
Derived values are calculated from the confirmed snapshot
through independent selectors and useHouseholdSelectors.

Domain rules do not depend on React, App or Supabase.
The selector hook composes those rules without introducing
additional state or synchronization effects.

Draft mutation semantics and existing operation boundaries
are preserved. Movement logging and client identity are
provided explicitly where required.

Cloud inventory, purchase, cooking and meal completion
workflows retain their existing atomic server contracts.

### Review findings

Static review found no blocking regressions in the changes.

No circular dependencies were identified between the new
modules. Existing tests were preserved, and compatibility
exports were removed in favor of direct module imports.

All 355 regular tests passed. The two existing expected
failures remain unchanged.

Five search memoization warnings and one unused import
warning were eliminated.

### Remaining limitations

Three existing React Hook dependency warnings remain:
two related to processPlans in App and one related to
onDetect in BarcodeScanner.

These warnings will be reviewed during ARCH-08.

The known automatic shopping consistency issue (#10)
remains outside the scope of ARCH-07.

Validation uses fictional test data and simulated Supabase
clients. Deployed database and Storage policies were not
tested against production.

No database schema, RLS policy, Storage permission,
production data or server contract changes were introduced.

## 19. ARCH-08: Final application composition

### Baseline

- Base commit: `29a8a7311f96006cbd8f949461359b8d04f7b5c6`
- App.jsx: 1702 lines.
- Test files: 36.
- Passed tests: 355.
- Expected failures: 2.
- ESLint: 0 errors, 3 warnings.
- Production build: passed.

### Phase 1: Application shell and shared UI

`components/layout/AppShell.jsx` owns application header,
navigation, status notices and footer presentation.

`components/layout/AppStyles.jsx` owns the previously
embedded application styles. The style element remains
in its original render position to preserve cascade order.

`components/ui/ViewControls.jsx` owns the shared search
control and inventory/history view switch.

`features/auth/AuthView.jsx` and
`features/household/HouseholdSetup.jsx` own authentication
and household setup presentation respectively.

These components receive controlled values and callbacks.
They do not access Supabase or introduce independent
authentication, household or navigation state.

Existing visibility conditions, operation guards, German
labels, navigation resets and form submission behavior
are preserved.

Six presentation tests cover authentication, household setup,
local and cloud status, navigation blocking, synchronization
notices and shared search controls.

Phase validation: 6 focused tests passed in the final suite.

### Phase 2: Inventory and barcode actions

`services/openFoodFacts.js` owns the external product
lookup and its existing response mapping and error handling.

`features/inventory/barcodeActions.js` owns barcode
interpretation, manual entry fallback and scanned stock
registration.

`features/inventory/inventoryActions.js` owns stock creation,
editing, consumption, deletion and category management.

Action factories receive explicit state, setters, operation
callbacks and scope guards. They do not introduce independent
React state or additional persistence mechanisms.

The existing session checks before and after external
lookups are preserved.

Cloud inventory operations continue to use the established
atomic inventory workflows. Local draft mutations, movement
logging, retry signatures and success callbacks are unchanged.

Six focused tests cover external response mapping and network
failure, known barcode recognition, stale lookup rejection,
atomic scanned stock adjustment, local stock creation and
category protection.

Shared form state and editing coordination remain in App
until the state ownership phase.

Phase validation: 6 focused tests passed in the final suite.

### Phase 3: Freezer and recipe actions

`features/recipes/recipeActions.js` owns cooked meal creation,
recipe template creation and recipe editing workflows.

`features/freezer/freezerActions.js` owns portion adjustments,
recooking, meal deletion and portion input prompts.

Both controllers receive their existing dependencies explicitly.
File uploads, attachment draft retention and scope validation
remain owned by the existing file storage service.

Cloud inventory mutations continue to use the established
atomic inventory workflows. Local draft mutations and movement
logging preserve their existing behavior.

The shared missing-ingredient callback remains available to
recipe creation, recooking and cooking completion.

Six focused tests cover confirmed cloud meal creation,
attachment upload failure, stale file actions, empty recipe
templates, atomic portion adjustments and recooking cancellation.

No Storage permissions, persisted data formats or server
contracts have been changed.

Phase validation: 6 focused tests passed in the final suite.

### Phase 4: Catalog, shopping and spending actions

`features/catalog/catalogActions.js` owns catalog creation,
editing, deletion, price observations and stock registration.

`features/shopping/shoppingActions.js` owns shopping list
mutations, completion handling and missing ingredient offers.

`features/spending/purchaseActions.js` owns catalog purchase
registration, independent expenses and expense deletion.

The controllers reuse the existing domain rules and write
coordination mechanisms without introducing independent state.

Inline JSX mutation handlers were replaced with named
feature-owned actions.

Shopping actions are initialized before recipe actions
because recipe workflows depend on the missing ingredient
callback.

Atomic cloud purchase, shopping completion and catalog stock
workflows preserve their existing contracts. Local draft
mutations and movement logging are unchanged.

Seven focused tests cover atomic stock registration, confirmed
price input resets, desired shopping completion state, local
stock adjustments, missing ingredients, atomic purchases and
independent expense management.

The existing automatic shopping consistency issue (#10)
remains outside the scope of ARCH-08.

Phase validation: 7 focused tests passed in the final suite.

### Phase 5: Meal planning and cooking lifecycle

`features/meal-planning/planActions.js` owns daily plan
assignment, reservation calculations and automatic meal
suggestions.

`features/meal-planning/planProcessor.js` owns completion
of overdue plans, pending operation retries, confirmed
row reconciliation and historical plan cleanup.

`features/meal-planning/cookingActions.js` owns weekly
cooking slot assignment, removal and cooking completion.

Existing atomic workflow contracts, operation identifiers,
scope checks, concurrency guards and reconciliation
attempts remain unchanged.

Planning actions are initialized after the derived household
selectors. Cooking actions receive the existing missing
ingredient callback.

The existing React scheduling effects remain in App until
the dependency review phase.

Seven focused tests cover daily plan identity, reserved
portions, automatic suggestions, atomic cooking completion,
local completion idempotency, operation guards, ambiguous
cloud completion retries and stale session results.

No independent state, additional persistence mechanism
or server contract changes were introduced.

Phase validation: 7 focused tests passed in the final suite.

### Phase 6: UI state ownership and composition

Feature-specific UI state is now owned by dedicated hooks:

- `useNavigationUi`: navigation, search and scanner target.
- `useInventoryUi`: stock forms, categories and scanned products.
- `useFreezerUi`: meal forms, filters, attachments and previews.
- `useCatalogUi`: catalog drafts, prices and price history.
- `useShoppingUi`: shopping input.
- `useSpendingUi`: expense form and selected month.
- `usePlanningUi`: meal pickers and current date.
- `useEditing`: shared editing lifecycle and original snapshots.

The hooks are mounted unconditionally at the application
composition level, preserving drafts when feature views
unmount during navigation.

All 36 original UI state declarations and 35 reset
operations are represented by their respective owners.
The current date remains independent of household resets.

Household and session transitions invoke explicit UI reset
callbacks. Infrastructure resets, pending operation guards,
cache isolation and write coordination remain unchanged.

Photo preview creation and URL cleanup remain tied to the
selected photo through the original effect.

Feature-owned edit field definitions were extracted into
inventory, catalog and shopping formFields modules.

Confirmed household data remains owned by usePersistence.
No global state library, Context provider or duplicate
confirmed data snapshot was introduced.

Six characterization tests cover navigation continuity,
inventory resets, freezer attachment resets, independent
commerce drafts, planning reset behavior and editing snapshots.

Phase validation: 6 focused tests passed in the final suite.

### Phase 7: Dependency review and lint cleanup

`features/meal-planning/usePlanScheduler.js` owns the
existing 30-second timer, visibility listener and
cloud-readiness/day-change processing triggers.

React Effect Events provide the latest plan processor
without restarting the scheduling effect.

The scheduling effect explicitly declares its stable
state setter dependency.

BarcodeScanner uses an Effect Event for camera detection
callbacks. Camera initialization, manual entry and
cleanup behavior remain unchanged.

Four focused tests cover current callback access,
interval continuity, readiness and date transitions,
visibility listener cleanup and camera detection continuity.

`scripts/check-module-boundaries.mjs` provides an
independent production module dependency audit using
the existing ESLint parser.

The audit checks relative import resolution, static
module cycles, unexpected dependencies on App.jsx
and non-static dynamic imports. It also reports
the largest production JavaScript modules.

No additional dependencies were installed.
No ESLint rules were disabled or suppressed.

Strict lint validation requires zero errors and zero
warnings.

Phase validation: 4 focused tests passed in the final suite.

### Phase 8: Final validation and architecture review

Local validation was completed on 2026-12-11 using
Node.js 24.23.0 and npm 11.21.3.

Baseline commit:
29a8a7311f96006cbd8f949461359b8d04f7b5c6

#### Measured results

| Metric | ARCH-08 baseline | Final |
| --- | ---: | ---: |
| App.jsx lines | 1702 | 829 |
| Test files | 36 | 43 |
| Passed tests | 355 | 397 |
| Expected failures | 2 | 2 |
| Total tests | 357 | 399 |
| ESLint errors | 0 | 0 |
| ESLint warnings | 3 | 0 |

All 42 new ARCH-08 characterization tests passed.

The complete regression suite passed with 397 successful
tests and two existing expected failures related to #10.

The final regression suite took 26.50 seconds.
The production build transformed 2573 modules and
completed in 896 ms.

npm ci completed successfully and reported zero
vulnerabilities at the time of validation.

Strict lint validation and git diff --check succeeded.

#### Module dependency audit

Run from the repository root:

    node scripts/check-module-boundaries.mjs

Observed results:

- Production JavaScript/JSX modules: 84.
- Internal module dependencies: 181.
- Unresolved relative imports: 0.
- Detected circular dependencies: 0.
- Unexpected App consumers: 0.
- Non-static dynamic imports: 0.

The audit checks relative JavaScript module imports,
exports and literal dynamic imports. It does not prove
the absence of all runtime or architectural coupling.

The parser is resolved through the installed ESLint
dependency tree. Compatibility must be checked when
upgrading ESLint.

#### Largest production modules

| Module | Lines |
| --- | ---: |
| src/App.jsx | 829 |
| src/features/freezer/FreezerView.jsx | 506 |
| src/features/catalog/OffersView.jsx | 372 |
| src/features/inventory/InventoryView.jsx | 371 |
| src/features/sync/writeCoordinator.js | 298 |
| src/features/sync/useCloudSync.js | 227 |
| src/features/recipes/recipeActions.js | 219 |

No newly extracted production module exceeds 219 lines.
The existing feature views remain larger because they
contain their feature-specific presentation.

App.jsx retains explicit composition, navigation,
shared operation guards, session transition coordination
and dependency injection into action controllers.

Further extraction should be driven by cohesive
responsibilities rather than arbitrary line limits.

### ARCH-01 cumulative results

| Stage | App.jsx lines |
| --- | ---: |
| ARCH-02 baseline | 5408 |
| ARCH-02 final | 5301 |
| ARCH-03 final | 4678 |
| ARCH-04 final | 2928 |
| ARCH-05 final | 2769 |
| ARCH-06 final | 2276 |
| ARCH-07 final | 1702 |
| ARCH-08 final | 829 |

App.jsx was reduced by 873 lines during ARCH-08,
representing a reduction of 51.29 percent.

The cumulative reduction from the ARCH-02 baseline
is 4579 lines, or 84.67 percent.

The automated test suite grew from 252 passing tests
and two expected failures to 397 passing tests and
two expected failures: 145 additional passing tests.

ESLint warnings decreased from 12 to zero.

### Final module ownership and dependency direction

- App composes feature views, UI hooks, action controllers
  and shared infrastructure.
- Shared components receive controlled values and callbacks.
- Feature UI hooks own transient inputs, selections,
  filters and attachment drafts.
- Action controllers receive explicit operation callbacks
  and relevant state rather than importing App.
- Domain rules perform calculations and draft mutations
  independently of React.
- Shared services and infrastructure own external access,
  persistence, synchronization and atomic workflow contracts.
- Utilities and constants provide lower-level dependencies.
- Confirmed household data has one owner: usePersistence.

Feature modules must not import App.jsx.

Cross-feature workflows should use explicit shared
coordination callbacks or appropriate domain services.

Do not introduce a second confirmed data store or
independent Supabase client in a feature.

### Remaining limitations and release verification

- The two expected failures related to #10 remain unchanged.
- Persistent retry storage remains outside ARCH-01 (#7).
- Automated cloud integration tests use mocked services
  and do not establish live RLS or Storage authorization.
- All 25 functional smoke checks passed in the isolated
  despensa-tests Supabase environment on 2026-12-11,
  as confirmed by the developer.
- Validation covered two independent browser sessions,
  shared household membership, inventory, barcode entry,
  freezer portions, recipe attachments, catalog prices,
  purchases, shopping, meal planning, cooking, Realtime
  synchronization and session continuity.
- ESLint 9.39.5 produces an installation deprecation
  warning. Migration to a supported release is separate
  dependency maintenance.
- The main production JavaScript bundle is 582.47 kB
  minified and 167.49 kB compressed with gzip.
  Existing chunk-size and lucide-react directive warnings
  remain. Bundle optimization is outside ARCH-08.
- Final PR-head CI and deployment validation remain
  required before merging.

No database migrations, dependency upgrades, server
contract changes or production data modifications
were introduced by ARCH-08.

## 20. ESLint toolchain migration (#63)

### Background

ESLint 9.39.5 generated a deprecation warning during
dependency installation. The existing React plugin
did not declare compatibility with ESLint 10.

The migration replaces the unsupported toolchain
without changing application functionality or
database contracts.

### Development dependencies

| Package | Version |
| --- | --- |
| eslint | 10.16.0 |
| @eslint/js | 10.0.1 |
| @eslint-react/eslint-plugin | 5.30.8 |
| eslint-plugin-react-hooks | 7.1.1 |
| espree | 11.2.0 |
| typescript | 5.9.3 |

The old eslint-plugin-react package was removed.
TypeScript is required only by the lint toolchain.
Espree is now a direct development dependency;
the architecture audit no longer resolves a
transitive dependency through ESLint.

### JSX compilation

Vite and Vitest explicitly use the automatic JSX
runtime. Default React imports used only by the
previous JSX runtime have been removed.

### Lint policy and compatibility

ESLint 10 handles JSX reference tracking natively.
The React Hooks plugin continues to enforce hook
placement and exhaustive effect dependencies.

The new React plugin provides explicit checks for
list keys, component display names, DOM properties,
unsafe external links, deprecated lifecycle methods
and other applicable React rules.

Local compatibility rules in scripts/eslint/
react-compat.mjs check duplicate JSX attributes,
string refs, selected legacy React APIs and class
render methods without a return statement.

Ordinary class components are prohibited; React
error boundaries remain supported.

### Limitations

The new rule set is not an exact reproduction of
the historical eslint-plugin-react implementation.
Local rules target the ES module patterns used by
this project. They do not exhaustively resolve
CommonJS imports, indirect aliases, dynamic property
names or legacy ES5 component definitions.

The render-return rule checks for a return statement
belonging to the render method. It does not prove
that every execution path returns a renderable value.

The lint contract tests characterize the supported
patterns and expected diagnostic severity.

### Continuous integration

Lint, lint contract tests and the module boundary
audit are mandatory CI checks. The lint command
enforces zero warnings and zero errors.

Dependabot groups ESLint, React lint plugins, Espree
and TypeScript into one toolchain update group.
The previous ESLint major-version block is removed.
Dependency upgrades must still pass all validation.

### Validation baseline

- Base commit: a6738625b141.
- Application tests: 397 passed, 2 expected failures.
- Test files: 43.
- ESLint: zero errors and zero warnings.
- Module audit: 84 modules, 181 internal dependencies.
- Production build: passed.

### Final local validation

Validated on 2026-12-11.

| Check | Result |
| --- | --- |
| Clean npm ci with strict peer dependencies | Passed |
| ESLint version | 10.16.0 |
| npm audit findings during installation | 0 |
| ESLint errors | 0 |
| ESLint warnings | 0 |
| Application test files | 43 |
| Application tests passed | 397 |
| Existing expected failures (#10) | 2 |
| Lint contract tests passed | 45 |
| Total passing tests | 442 |
| Production modules | 84 |
| Internal dependencies | 181 |
| Circular dependencies | 0 |
| Unresolved relative imports | 0 |
| Unexpected App consumers | 0 |
| Non-static dynamic imports | 0 |
| Production build | Passed (3.58 seconds) |
| Git diff check | Passed |

Production dependency declarations and production
lockfile entries remain unchanged.

Unrelated direct development dependencies retain
their previous declarations and resolved versions.

The legacy React lint plugin is absent from the
lockfile. All resolved ESLint packages use 10.16.0.

Review confirmed that changes to the 33 existing
application and test source files are restricted
to removing unused default React imports.

The production build retains the baseline asset
names and reported sizes.

The existing Vite chunk-size and lucide-react
directive warnings remain outside this issue.

Final PR-head CI and deployment validation remain
required before merging #63.

## BUG-01 (#10): Shopping list consistency

### Requirement calculation

Automatic shopping requirements are derived from the current
inventory and planned cooking recipes:

`max(0, planned recipe requirements + minimum stock - available stock)`

Available stock includes opened and closed inventory units.
Explicit stock identifiers take precedence over normalized
ingredient names. Untracked ingredients are grouped by their
normalized names.

Linked recipe quantities use the inventory item's current
counting unit. No mass, volume or package-size conversion is
performed.

Cloud requirements are projected from confirmed household
data during initialization, local mutations and Realtime
updates. They are not written back as generated shopping rows.
The local demonstration mode retains a compatibility adapter.

### Shopping decisions

- Manual entries remain independent of calculated requirements.
- Automatic requirements use deterministic identifiers:
  `auto:<stockId>` and `rez:<normalizedName>`.
- Explicit checks use `check:<requirementId>` and a fresh
  decision token.
- Temporary dismissals use `dismiss:<requirementId>`.
- Dismissals expire after 24 hours and may be restored earlier.
- The shopping clock refreshes the projection on expiration
  and when the application becomes visible.
- Expiration does not require an automatic cloud write.

A check does not register a purchase or change inventory.

Checks remain valid while the requirement exists, the checked
quantity covers the current requirement and the unit matches.

The database invalidates obsolete automatic decisions.
Invalidated decisions remain stored as tombstones and cannot
become active merely because the requirement returns to an
earlier state.

A new explicit check can replace an invalidated decision.
An old decision token cannot replace its own retained
invalidation record.

### Purchase registration

The confirm_shopping_purchase RPC registers linked automatic
purchases independently of generated shopping rows.

The transaction validates household membership, the operation
identifier, expected stock quantities and the inventory unit.

Inventory, purchase completion and movement history are
updated atomically. Repeated requests using the same operation
identifier and payload return the original receipt.

Completed purchases use independent bought:<operationId>
identifiers. The remaining requirement is derived from the
confirmed inventory.

Legacy completed stock entries are projected as historical
purchases without rewriting their original cloud identifiers.
Legacy free-ingredient completions represent checks rather
than confirmed inventory purchases. Insufficient completions
are invalidated and the full current requirement is reopened.

### Concurrent operations

Relevant household writes are serialized using the household
row lock shared with DB-03 inventory workflows.

Deferred reconciliation evaluates automatic decisions against
the final transactional state. Invalidations update existing
decision records only.

NOWAIT prevents conflicting lock acquisition from becoming
a row-lock/household-lock deadlock. A rejected operation must
be handled through the existing synchronization error and
retry flow.

The client continues to distinguish confirmed server state
from calculated UI state.

### Validation

- Baseline: 365dcfd428358c6cbfebb7293a4682f35e015034.
- Baseline application tests: 397 passed, 2 expected failures.
- Baseline lint contract tests: 45 passed.
- Shopping SQL regression groups: 10 purchase groups and
  12 decision invalidation groups passed in the test project,
  as reported by the developer.
- The developer confirmed the two-session purchase contention
  test in the dedicated test project.
- No production migration is authorized or recorded here.

### Known limitations

The persistent synchronization outbox remains part of DB-02
(#7). Pending operations and retry identifiers are retained
in memory only.

The new purchase RPC validates the expected inventory
snapshot and explicit purchase quantity; it does not
recompute the complete recipe requirement on the server.

The stock snapshot is not a monotonic revision number.
An exact change-and-return sequence may therefore evade
snapshot-based stale purchase detection.

Decision tokens prevent reuse of the retained invalidated
token, but are not a permanent history of all prior tokens.
They do not provide a complete durable conflict-resolution
protocol for deleted decisions or delayed offline operations.

SQL regression tests simulate membership and authorization.
They do not replace dedicated end-to-end API policy tests.

Existing derived legacy records may remain stored.
No destructive data cleanup is part of BUG-01.

Database migration and frontend deployment must be
coordinated. Older clients must not continue using the old
shopping purchase behavior after deployment.


### Final local validation

| Check | Result |
| --- | --- |
| Application test files | 44 |
| Application tests passed | 444 |
| Lint contract tests passed | 45 |
| Clean npm ci | Passed |
| Strict ESLint | Passed |
| Module boundary audit | Passed |
| Production build | Passed |

Final PR-head CI and deployment verification remain required.

## FREEZER-01 (#71): Configurable freezer storage and portion transfers

### Storage model

`household_items` stores each freezer configuration as a `freezer_layout`
record. `freezerLayouts` is the corresponding household data collection.
Each layout has a stable ID, name, grid dimensions, and stable compartment
IDs with zero-based level, row and column coordinates. Each dimension is
limited to 1–10, with at most 100 compartments per freezer. Renaming a
freezer or compartment does not change its ID. A household may designate
at most one preferred freezer; the preference is optional.

A meal retains its existing `meal` record, ID, preparation date, recipe,
attachments, total `portions` and `small` count. The `location` and `box`
fields identify its primary location. A structured `box` references a stable
compartment ID; legacy free-text locations remain unassigned until explicitly
mapped. Only meals with multiple occupied locations have a `portionLocations`
array, containing `{ location, box, medium, small }` entries. Entries are
unique, nonempty, and their M/S totals must match the meal totals. When one
location remains, the array is removed and the remaining address becomes the
primary location. No independent cooking batches or duplicate recipes are
introduced.

### Frontend and inventory operations

The freezer navigation is Bestand, Lagerorte, Bewegungen. Lagerorte groups
meals by physical compartment, displays photo/portion tiles, supports search
across levels and defaults to an occupied level when available. Grid editing
and the transfer form use buttons rather than dimension or location dropdowns.
A transfer selects an existing source, destination and M/S quantities, and
preserves the meal's total and metadata. Whole-meal and partial transfers
share the same rules; moving into an existing location merges its counts.
The occupied-freezer deletion notice is displayed at the corresponding control.

`mealLocationRules.js` owns canonical distribution, transfers, deductions and
quantity corrections. `freezerLayoutRules.js` owns layout identity, grouping,
search and occupancy. Existing local inventory and meal planning operations
reuse the distribution rules. New portions go to the primary location.
Automatic deductions prioritize the preferred freezer, then other locations;
within a priority group M precedes S unless an explicit size is selected.
The meal plan continues to reference the original meal ID and total portions.

### Shared persistence and integrity

Layout records use the existing household persistence and outbox contract.
The `transfer_meal_portions` workflow checks membership, expected source
snapshot and destination, updates the meal atomically and reuses the
operation ledger for idempotent retry. Existing quantity, cooking, meal
planning and edit workflows reconcile the same canonical distribution.
The server validates occupied compartments, household-scoped references,
layout geometry and the final preferred-freezer count. Household locking and
conflict rejection protect concurrent updates. Direct API insert/update of
split meal records is rejected; inventory workflows must be used instead.
A rejected or stale operation must not be retried as an absolute overwrite.

### Validation and limitations

The owner reported completion of the application checks, manual acceptance
checks, SQL regression scripts and the two-session freezer and portion
concurrency scenarios in the dedicated test environment. Exact final test
counts and PR-head CI results must be recorded from the final run; no final
CI result or production migration is asserted here. See
[Supabase migration notes](../supabase/README.md#freezer-01-71-configurable-storage-and-portion-transfers).

Freezer layout is a rectangular grid, not a capacity model. Transfers track
physical distribution of the same cooked meal, not independent cooking dates
or batches. Clients must be upgraded together with the database changes;
older clients do not understand split meals. Production deployment requires
explicit authorization, verified backups and a coordinated frontend rollout.

## FREEZER-02 (#91): Optional compartments

Freezer layouts support sparse grids. Only active compartments
are persisted, while grid dimensions define the full geometry.
Removing a compartment preserves all remaining coordinates and IDs.
Reactivating a position creates a new compartment ID.

Unassigned meals can be dragged onto existing compartments using
pointer events. Drops open the existing portion transfer form.
Inventory changes require explicit confirmation.
The click-based workflow remains available.

Existing persistence, outbox, household isolation and atomic
transfer contracts remain unchanged.

## BUG-149 (#149): Cooking sessions and freezer destination

### Session and completion

Cooking Mode uses one session for the ingredient quantities and recipe steps.
Planned servings are retained when changing panels or leaving and reopening
the same recipe during the active application session. App holds the temporary
serving selection by recipe identity and original recipe revision, scoped to
the active user/household (or local demo session). This is not a durable draft
across a full browser reload. Explicit cancellation, successful cooking
completion and household/session reset clear the relevant temporary state.
Changing the planned servings does not edit the saved recipe.

The last step offers Gekocht, using the same in-app completion dialog as the
weekly cooking card and Neu gekocht on an empty freezer recipe. The actual
cooked yield defaults to planned servings for structured recipes; M/S freezer
counts are independent of the recipe yield. Cancelling either dialog before
confirmation does not consume stock or create portions. On a failed write,
the existing confirmed-state and retry workflow remains authoritative.
Desktop ingredient and instruction panels share their available height;
long steps scroll within the instruction card.

Cooking can be recorded when ingredients are not represented in inventory.
Only safely resolved, available quantities are deducted under the existing
recipe matching and conversion rules; structured recipes require whole closed
packages. The completion report identifies quantities not deducted and does
not offer to create new shopping entries for ingredients already used.
Planned shopping requirements and explicit purchase registration remain
separate workflows.

### Recipe-specific stock selection (#158)

The ingredient picker searches pantry and freezer stock, including named
compartments. Selecting a source does not reserve stock. The picker keeps
amounts in memory until confirmation and checks the original ingredient list
against the current recipe before saving.

A single full match uses the existing recipe link. For a split, each chosen
source becomes a structured ingredient line with its assigned quantity in
grams, milliliters or pieces. Any remainder becomes a separate unlinked line
subject to normal recipe matching. This preserves the total requirement and
lets users change individual links. Each split allocation must correspond to
whole closed packages. A single compatible link can still describe a partial
package for manual review at cooking time.

The local editor, guarded v1 meal edit and v2 recipe mutation save only the
ingredient list. Cooking completion rechecks stock and applies the existing
deduction rules. No inventory migration is needed for these lines.

### Freezer destination and preferences

When M/S portions are to be frozen and layouts exist, the completion workflow
requires explicit selection of an existing compartment. The destination
dialog supports switching freezers and levels; inactive grid positions cannot
be selected. No compartment is preselected. Zero frozen portions bypass
destination selection for a planned cooking completion. Households without
configured layouts retain their legacy primary address workflow.

Each household may independently designate one initial-freezing freezer
(`initialFreezing`) and one preferred freezer for automatic consumption
(`preferred`). The destination dialog defaults to an available initial-freezing
freezer, then an available preferred freezer, then the first available layout.
The initial-freezing preference does not change automatic deduction priority.
If the selected compartment is deleted before confirmation, the operation
must be rejected. Existing transfer operations move frozen portions later
without creating independent batches or duplicate recipes.

### Atomic persistence

App coordinates dialog scope and confirmation; feature actions and the
existing inventory coordinator own the mutations. In local mode,
`mealLocationRules.js` merges new counts into the selected stable compartment.
In cloud mode, the versioned cooking destination/compartment RPCs validate
household membership and the selected layout and compartment IDs, and
atomically deduct safely matched ingredients, add freezer portions, record
movements and complete the weekly slot when applicable. The operation ledger
preserves idempotent retry; receipt validation checks the actual yield and
destination identifiers. Existing legacy RPC contracts remain compatible.

The initial-freezing flag is optional on historical layout records. A deferred
server constraint enforces a single enabled initial-freezing preference per
household independently of the existing consumption preference. No data
migration or backfill is required for existing preferences.

See [deployment and SQL validation instructions](../supabase/README.md#bug-149-149-cooking-destination-and-compartment-selection).

### Frozen pantry stock

A measured ingredient entered in Vorrat can use a box from the TK map. It
remains a single stock row (including package size, quantity, and optional
stable compartment ID), not a meal or a second inventory entry. In v1,
`Gefrierschrank` is the storage location; the compartment ID is the physical
assignment. The freezer map and Bestand view, pantry and recipe picker read projections
of the same entry. Existing portion-based freezer entries are not converted or guessed
from their names. Reassignment and clearing use the existing guarded stock
edit; an assigned box cannot be removed before its stock is reassigned or
removed. The database validates ownership and compartment existence under
the household lock. Install the stock freezer compartment migration before
deploying this UI. It needs no production inventory backfill.

### Normalized catalog package corrections (#337)

Product metadata and manually configured prices remain independent. Existing
products without a pricing sidecar may be edited with both price fields blank;
new catalog products still require a positive usual price. An estimated usual
price derived from purchases is displayed in the detail view, not copied into
the manual price input. Existing pricing records cannot be deleted by omitting
the price fields.

A package correction changes the product master, hence the capacity of every
current stock placement. The editor asks for explicit confirmation for existing
stock and sends the exact reviewed stock rows. The normalized catalog RPC keeps
its membership, storage-contract, household-lock, compare-and-set and replay
checks, verifies that reviewed stock still matches, and refuses overflow or
changes to the physical unit of a measured open remainder. It also refuses a
new package capacity smaller than an existing measured remainder. It does not
write stock, purchase, or movement rows. Recorded purchase and observation
package sizes, units and costs are historical snapshots; a corrected master
does not retroactively fill in missing or incompatible historical quantities.
A positive recorded purchase in another physical unit remains visible in Offers
with its historical quantity and amount per package, explicitly labelled as
non-comparable. It does not become a current unit-price, a usual price, a
target price, or a recommendation; only compatible evidence contributes to
those calculations.

### Explicit historical package correction (#341)

Correcting the current catalog size remains independent of correcting earlier purchase
lines. The V2 Offers product detail opens a review of confirmed, non-voided purchase
lines. It previews paid amount and old/new unit price, selects nothing by default,
and requires explicit confirmation of cross-dimension changes. The durable normalized
workflow compares complete original purchase snapshots under the standard household
lock, records the original evidence in the protected operation ledger, changes only
selected `packSize`/`packUnit` fields, and returns exact affected purchase IDs. Paid
amounts, package counts, historical reference/savings snapshots and all stock and
movements remain unchanged. Live price derivatives consume the reconciled confirmed
purchase ledger. A saved shopping recommendation whose cited observation no longer
matches is still removable but no longer displays its old estimate as a quote.
Install the additive migration `20270218_historical_package_correction.sql` before
deploying the frontend, only after the usual explicit production authorization and
verified backup. No historical records are rewritten by installation.
