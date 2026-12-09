// Keep the request UUID in memory until its outcome is known.
export function createInventoryAdjustment(householdId, itemId, quantity, delta) {
  return {
    request: {
      p_household_id: householdId,
      p_operation_id: crypto.randomUUID(),
      p_item_id: itemId,
      p_quantity: quantity,
      p_delta: delta
    },
    confirmed: false
  };
}

export function isRejectedAdjustment(error) {
  // These are explicit database/API rejections, not ambiguous transport failures.
  return ['22023', '42501', 'P0002', 'PGRST202'].includes(error?.code);
}

export async function confirmInventoryAdjustment(client, operation) {
  if (operation.confirmed) return;
  const { data, error } = await client.rpc('adjust_inventory_quantity', operation.request);
  if (error) throw error;
  const expectedKind = ['closed', 'opened'].includes(operation.request.p_quantity) ? 'stock' : 'meal';
  if (data?.kind !== expectedKind || data?.item?.id !== operation.request.p_item_id ||
      data?.movement?.id !== 'op:' + operation.request.p_operation_id ||
      typeof data.replayed !== 'boolean') {
    throw new Error('Ungültige Bestätigung der Bestandsänderung.');
  }
  operation.confirmed = true;
}

export async function readInventoryAdjustment(client, operation) {
  const { p_household_id, p_item_id, p_operation_id } = operation.request;
  const movementId = 'op:' + p_operation_id;
  const { data, error } = await client.from('household_items')
    .select('id,kind,data').eq('household_id', p_household_id)
    .in('id', [p_item_id, movementId]);
  if (error) throw error;
  const kind = ['closed', 'opened'].includes(operation.request.p_quantity) ? 'stock' : 'meal';
  const expected = new Map([[p_item_id, kind], [movementId, 'log']]);
  if (!Array.isArray(data) || data.some(row => expected.get(row.id) !== row.kind || row.data?.id !== row.id) ||
      new Set(data.map(row => row.id)).size !== data.length) {
    throw new Error('Ungültige Cloud-Antwort.');
  }
  return { rows: data, missing: [...expected].filter(([id]) => !data.some(row => row.id === id)) };
}
