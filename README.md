# Vorratsmanager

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
- npm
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

Configure the required Supabase database schema and environment variables before enabling cloud functionality.

Create a local `.env` file containing:

```env
VITE_SUPABASE_URL=your-project-url
VITE_SUPABASE_ANON_KEY=your-public-key
```

Restart the development server after changing the configuration.

Users can create a household or join an existing household using an invitation code.

New households start with empty inventories and default storage categories. Existing household data is preserved.

## Features

- Household inventory management
- Freezer management
- Recipe management
- Meal planning and batch cooking
- Shared shopping lists
- Barcode scanning
- Price tracking
- Expense tracking
- Recipe image and PDF attachments
- Cloud synchronization

## Data Privacy

The repository contains only fictional demonstration data.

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
| `npm run lint` | Run static analysis |
| `npm run build` | Create the production build |
| `npm run preview` | Preview the production build |

## Documentation

- [Contribution Guidelines](docs/CONTRIBUTING.md)
- [Software Architecture](docs/ARCHITECTURE.md)
- [Definition of Done](docs/DEFINITION_OF_DONE.md)
- [Pull Request Automation](docs/PR_AUTOMATION.md)

## Contributing

All changes must follow the project contribution guidelines and be introduced through pull requests.

Automated tests must use fictional data and must never access or modify production household data.