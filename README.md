# Squiroo (Vorratsmanager)

A collaborative household management application for inventory, freezer organization, recipes, meal planning, shopping lists and expense tracking.

## Technology Stack

- React
- Vite
- Supabase
- Lucide React
- ZXing
- Vitest
- GitHub Actions

## Requirements

- Node.js 24.x
- npm with lockfile support; the current tested version is recorded in the [dependency inventory](docs/DEPENDENCIES.md).
- A Supabase project for optional cloud synchronization

## Getting Started

```bash
git clone https://github.com/AnarresyUrras/despensa.git
cd despensa
npm ci
npm run dev
```

Open the local URL displayed in the terminal.

## Local Mode

Without Supabase configuration, the application runs in local mode.

- Data is stored in the browser.
- A fresh installation starts with fictional demonstration data.
- Existing local data is preserved.
- Demonstration data can be restored explicitly through the reset option.
- No cloud synchronization is performed.

## Cloud Mode

Use a separate, initialized Supabase project when developing cloud features. Review the [database setup and migration guide](supabase/README.md) and [environment boundaries](docs/PROJECT_BASELINE.md) before connecting. The production database is not a test target.

Create a local `.env` file containing:

```env
VITE_SUPABASE_URL=your-project-url
VITE_SUPABASE_ANON_KEY=your-public-key
```

Use only the public client key here and restart the development server after changing configuration. Optional rollout settings are documented in the [project baseline](docs/PROJECT_BASELINE.md). They are not required for local/demo mode.

Users can create a household or join an existing household using an invitation code.

New households start with empty inventories and default storage categories. Existing household data is preserved.

## Features

- Household inventory management
- Freezer management
- Recipe management
- Meal planning and batch cooking
- Shared shopping lists
- Barcode scanning and receipt review with optional local OCR
- Physical freezer compartments for meals and measured pantry stock
- Price tracking
- Expense tracking
- Recipe image and PDF attachments
- Cloud synchronization and opt-in restock email

## Data Privacy

Demonstration and automated test fixtures must contain only fictional household data.

Demonstration data is maintained separately in `data/demo-data.json` and is never used to initialize new cloud households.

Never commit private household data, personal documents, production database exports or confidential credentials.

Only public Supabase client credentials may be used in the frontend. Never expose the `service_role` key.

## Development Commands

| Command | Description |
|---|---|
| `npm ci` | Install dependencies |
| `npm run dev` | Start the development server |
| `npm test` | Run automated tests |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Generate test coverage |
| `npm run lint` and `npm run test:lint` | Run ESLint and its contract checks |
| `node scripts/check-module-boundaries.mjs` | Inspect feature-module boundaries |
| `npm run test:e2e` | Run the isolated local-mode Playwright suite |
| `npm run build` | Create the production build |
| `npm run preview` | Preview the production build |

## Documentation

- [Current project and environment baseline](docs/PROJECT_BASELINE.md)
- [Public landing page and SEO deployment](docs/SEO-01.md)
- [Public frontend health, usage and incident response](docs/PRODUCTION_HEALTH.md)
- [Redesign and release roadmap](docs/design/REDESIGN_ROADMAP.md)
- [Dependency inventory](docs/DEPENDENCIES.md)
- [Third-party data and notices review](docs/THIRD_PARTY_DATA_AND_NOTICES.md)
- [Testing and CI](docs/TESTING.md)
- [Contribution Guidelines](docs/CONTRIBUTING.md)
- [Software Architecture](docs/ARCHITECTURE.md)
- [Definition of Done](docs/DEFINITION_OF_DONE.md)
- [Pull Request Automation](docs/PR_AUTOMATION.md)

## Contributing

All changes must follow the project contribution guidelines and be introduced through pull requests.

Automated tests must use fictional data and must never access or modify production household data.
