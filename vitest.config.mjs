import { availableParallelism } from 'node:os';
import { configDefaults, defineConfig } from 'vitest/config';

// Only reviewed files enter the Node project. New or unclassified tests
// retain the original jsdom environment until explicitly reviewed.
const nodeTests = [
  'restock-email-worker',
  'cloudPagination',
  'commerce-actions',
  'commerce-rules',
  'cooking-session',
  'freezer-layout-cloud-recipe-edit',
  'freezer-layout-local-inventory',
  'freezer-layout-move',
  'freezer-layout-persistence',
  'freezer-layout-portion-locations',
  'freezer-layout-rules',
  'freezer-layout-transfer-contract',
  'freezer-optional-compartments',
  'household-initialization',
  'household-selectors',
  'i18n',
  'i18n-formatters',
  'ingredient-rules',
  'inventory-actions',
  'logic',
  'node-engine',
  'normalize',
  'normalized-household',
  'legacy-location-selection',
  'storage-location-characterization',
  'storage-location-model',
  'product-normalization',
  'purchase-planning',
  'reviewed-shopping-purchase',
  'reviewed-shopping-receipt',
  'storage-migration-preflight',
  'storage-migration-transform',
  'storage-contract',
  'outbox-admission',
  'outbox-attachments',
  'outbox-confirmed-rows',
  'outbox-executor',
  'outbox-lifecycle',
  'outbox-meal-plan',
  'outbox-mutation-preparation',
  'outbox-offline-snapshot',
  'outbox-operation-contract',
  'outbox-pending-projection',
  'outbox-repository',
  'outbox-retry-scheduling',
  'outbox-review',
  'outbox-runtime',
  'outbox-worker',
  'planning-actions',
  'planning-activity-rules',
  'receipt-camera',
  'receipt-draft-store',
  'receipt-gallery',
  'receipt-geometry',
  'receipt-geometry-preprocessing',
  'receipt-lidl-corrupted-ocr',
  'receipt-norma-parser',
  'receipt-norma-payment',
  'receipt-numeric-ocr',
  'receipt-ocr',
  'receipt-ocr-alternatives',
  'receipt-ocr-benchmark',
  'receipt-ocr-candidate-selection',
  'receipt-ocr-diagnostics',
  'receipt-ocr-enhancement',
  'receipt-ocr-fast',
  'receipt-ocr-image-session',
  'receipt-ocr-init',
  'receipt-ocr-long-receipt',
  'receipt-ocr-preprocess-fallback',
  'receipt-ocr-recovery',
  'receipt-ocr-regions',
  'receipt-ocr-repeatability',
  'receipt-ocr-segmentation',
  'receipt-outbox-recovery',
  'receipt-parser',
  'receipt-parser-fallback',
  'receipt-photo-quality',
  'receipt-product-matcher',
  'receipt-purchase',
  'receipt-quantity-conflict',
  'receipt-report-clipboard',
  'receipt-retailer-override',
  'receipt-review',
  'receipt-rewe-lidl-parser',
  'receipt-rewe-recovery',
  'receipt-spatial-ocr',
  'receipt-vat-reconciliation',
  'receipt-workflow',
  'recipe-cloud-persistence',
  'recipe-details',
  'recipe-ingredient-import',
  'recipe-import-save',
  'recipe-pdf-import',
  'recipe-pdf-text',
  'recipe-text-import',
  'recipe-freezer-actions',
  'shared-utilities',
  'shopping-decision-invalidation',
  'shopping-sync',
  'supabase-client',
  'ux02-design-tokens',
  'ux02-sync-status',
  'ux12-brand-assets',
  'write-coordinator',
].map(name => `tests/unit/${name}.test.js`);

// Both projects must use fictional data even if a local .env contains credentials.
const testEnv = {
  VITE_SUPABASE_URL: '',
  VITE_SUPABASE_ANON_KEY: '',
  VITE_OUTBOX_ENABLED: 'false',
  VITE_STORAGE_CONTRACT_GATE_ENABLED: 'false'
};

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    // Bound parallelism on smaller machines; CLI --maxWorkers can override it.
    pool: 'threads',
    maxWorkers: Math.min(8, availableParallelism()),
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: nodeTests,
          setupFiles: ['./tests/setup.node.js'],
          isolate: true,
          env: testEnv
        }
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['tests/**/*.test.{js,jsx}'],
          exclude: [...configDefaults.exclude, ...nodeTests],
          setupFiles: ['./tests/setup.js'],
          isolate: true,
          env: testEnv
        }
      }
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      reporter: ['text-summary', 'html']
    }
  }
});
