-- #321: operator-only, parameterized, strictly read-only diagnostic.
-- Does not authorize or perform account closure. Never expose via API or UI.
-- Included by account_closure_preflight.sql and the isolated fixture.
PREPARE account_closure_preflight(uuid) AS
WITH verified_target AS (
  SELECT id FROM auth.users
  WHERE id = $1 AND is_anonymous IS FALSE
), related_households AS (
  -- Include the FK owner even if the corresponding membership is absent.
  SELECT h.id, h.created_by, target.id AS actor
  FROM verified_target target
  JOIN public.households h
    ON h.created_by = target.id OR EXISTS (
      SELECT 1 FROM public.household_members m
      WHERE m.household_id = h.id AND m.user_id = target.id
    )
), household_diagnostics AS (
  SELECT r.id,
    r.created_by = r.actor AS is_fk_owner,
    count(*) FILTER (WHERE m.user_id <> r.actor) AS other_members,
    count(*) FILTER (WHERE m.user_id = r.actor) AS own_memberships,
    -- A valid owner role must be unique and point to the FK owner.
    (count(*) FILTER (WHERE m.role = 'owner') = 1
      AND count(*) FILTER (WHERE m.role = 'owner' AND m.user_id = r.created_by) = 1) AS ownership_consistent
  FROM related_households r
  LEFT JOIN public.household_members m ON m.household_id = r.id
  GROUP BY r.id, r.created_by, r.actor
), household_counts AS (
  SELECT count(*) AS related,
    coalesce(sum(own_memberships), 0)::bigint AS memberships,
    count(*) FILTER (WHERE is_fk_owner AND other_members > 0) AS shared_owned,
    count(*) FILTER (WHERE is_fk_owner AND other_members = 0) AS owned_without_other_members,
    count(*) FILTER (WHERE NOT ownership_consistent) AS inconsistent
  FROM household_diagnostics
), auth_counts AS (
  SELECT count(*) AS session_rows
  FROM verified_target target JOIN auth.sessions s ON s.user_id = target.id
), storage_counts AS (
  -- Inspect the currently supported owner_id and legacy owner fields, across
  -- all buckets. Do not fetch paths, file contents or other object metadata.
  -- If either owner field names the target, require review; disagreement is
  -- also an independent warning, never evidence that deletion would be safe.
  SELECT count(*) AS owned_objects,
    count(*) FILTER (WHERE o.owner_id IS NOT NULL AND o.owner IS NOT NULL
      AND o.owner_id IS DISTINCT FROM o.owner::text) AS ownership_disagreements
  FROM verified_target target JOIN storage.objects o
    ON o.owner_id = target.id::text OR o.owner = target.id
)
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM verified_target) THEN
  jsonb_build_object('schemaVersion', 1, 'status', 'verified_account_unavailable',
    'closureAuthorized', false, 'counts', NULL,
    'requiredReview', jsonb_build_array('verify_account_again'))
ELSE jsonb_build_object('schemaVersion', 1, 'status', 'review_required',
  'closureAuthorized', false,
  'counts', jsonb_build_object(
    'relatedHouseholds', h.related, 'membershipRows', h.memberships,
    'sharedFkOwnedHouseholds', h.shared_owned,
    'fkOwnedHouseholdsWithoutOtherMembers', h.owned_without_other_members,
    'inconsistentOwnerHouseholds', h.inconsistent,
    'authSessionRows', a.session_rows,
    'ownedStorageMetadataRows', s.owned_objects,
    'storageOwnershipDisagreements', s.ownership_disagreements),
  'requiredReview',
    jsonb_build_array('membership_and_session_boundary_322',
      'personal_data_and_shared_retention_review', 'attachment_references_and_bytes_review',
      'backup_and_erasure_reconciliation_review', 'separate_verified_confirmation')
    || CASE WHEN h.shared_owned > 0 THEN jsonb_build_array('transfer_shared_ownership') ELSE '[]'::jsonb END
    || CASE WHEN h.owned_without_other_members > 0 THEN jsonb_build_array('explicit_sole_household_decision') ELSE '[]'::jsonb END
    || CASE WHEN h.inconsistent > 0 THEN jsonb_build_array('resolve_ownership_inconsistency') ELSE '[]'::jsonb END
    || CASE WHEN h.memberships > 0 THEN jsonb_build_array('account_for_all_memberships') ELSE '[]'::jsonb END
    || CASE WHEN a.session_rows > 0 THEN jsonb_build_array('revoke_sessions_and_verify_cutoff') ELSE '[]'::jsonb END
    || CASE WHEN s.owned_objects > 0 THEN jsonb_build_array('resolve_owned_storage_before_auth_delete') ELSE '[]'::jsonb END
    || CASE WHEN s.ownership_disagreements > 0 THEN jsonb_build_array('resolve_storage_ownership_disagreement') ELSE '[]'::jsonb END
) END AS closure_preflight_report
FROM household_counts h CROSS JOIN auth_counts a CROSS JOIN storage_counts s;
