import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isNormalizedInventoryWorkflow } from '../../src/services/inventoryWorkflows.js';

const source = readFileSync(new URL('../../src/services/inventoryWorkflows.js', import.meta.url), 'utf8');
const sql = readFileSync(new URL('../../supabase/migrations/20270223_household_membership_mutation_boundary.sql', import.meta.url), 'utf8');
describe('membership workflow contract', () => {
  it('only dispatches exactly the normalized workflows through static typed calls', () => {
    const expected = [...new Set([...source.matchAll(/'([a-z_]+)'/g)].map(match => match[1]).filter(isNormalizedInventoryWorkflow))].sort();
    const routes = [...sql.matchAll(/WHEN '([a-z_]+)' THEN RETURN public\.([a-z_]+)\(p_household_id,p_operation_id,p_payload\);/g)];
    expect(routes.length).toBeGreaterThan(30);
    expect(routes.every(([, action, rpc]) => action === rpc)).toBe(true);
    expect(routes.map(([, action]) => action).sort()).toEqual(expected);
  });
  it('does not make the legacy workflow or ownership APIs available through the dispatcher', () => {
    expect(sql).not.toMatch(/THEN RETURN public\.(?:transfer_household_ownership|join_household|create_household|adjust_inventory_quantity)\(/);
    expect(sql).not.toMatch(/EXECUTE\s+(?:format\(|p_workflow)/i);
  });
});
