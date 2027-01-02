import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
const ci = readFileSync('.github/workflows/ci.yml', 'utf8')

describe('release-only automatic deployment policy', () => {
  it('uses the documented catch-all denial with only production and release exceptions', () => {
    expect(config.git.deploymentEnabled).toEqual({ '**': false, main: true, 'release/**': true })
  })
  it('retains the full CI for work, feature, fix, PR and release pushes', () => {
    expect(ci).toContain('  pull_request:')
    expect(ci).toContain("branches: [main, master, 'work/**', 'feature/**', 'fix/**', 'release/**']")
    expect(ci).toContain('npm run test:e2e')
    expect(ci).toContain('node scripts/v2-ephemeral-ci.mjs')
  })
})
