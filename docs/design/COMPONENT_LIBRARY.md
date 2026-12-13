# Component library contract

The [playground](prototypes/design-playground.html) demonstrates visual patterns. Names below are conceptual; inspect and reuse existing React components before introducing new ones. Components receive view state and callbacks, not Supabase clients or domain decisions.

| Pattern | Required variants and behavior |
| --- | --- |
| Button / IconButton | Primary, secondary, outline, ghost, danger; default, hover, pressed, focus, disabled, pending. Use native buttons with explicit type, accessible names for icons, no duplicate submit. |
| Input / Select | Persistent label, optional hint, invalid and error message association, disabled/read-only, appropriate inputmode, retain entered values on error. |
| Card / ListRow | Consistent spacing, title and metadata, action area; clickable cards use real links/buttons without nested interactive controls. Long names wrap. |
| QuantitySelector | Clearly named increment/decrement; display value/unit and applicable open/closed state; disable invalid operations using actual domain constraints; pending guard. No independent business mutation. |
| StatusIndicator | Success, pending, offline, error with icon and text. Reflect actual synchronization, not network connectivity alone. Pending local changes and retry remain discoverable. |
| Alert / Toast | Inline actionable errors, persistent critical feedback, polite noncritical status announcements; warning not only color; never announce false success. |
| Dialog | Accessible name and description, initial focus, focus containment and return, Escape/cancel, explicit destructive confirmation. Retain unsaved input when appropriate. |
| ActionMenu | Clear trigger label, keyboard-accessible items and Escape/outside dismissal; avoid hiding the highest-frequency actions. |
| EmptyState / Skeleton | Distinguish no data, no search matches, loading and error; provide relevant next action, respect reduced motion. |
| Navigation / Tabs | Active state with accessible current/selected semantics; visible keyboard focus, logical tab order, no dead destinations. |
| Planner / RecipeCard | Date/portion labels, readable image aspect ratio, placeholder for missing photo; keep all existing plan/cook controls accessible. |
| Kitchen / Storage canvas | Selectable labeled furniture and list alternative, non-color search highlighting; geometry validation, keyboard/numeric edit alternatives; #96 owns persistence and mapping. |

## Interaction rules

Make common actions prominent; defer secondary actions into an accessible menu. Do not conflate package opening, consumption and deletion. Keep quantities and units unambiguous. Confirm destructive changes when necessary and preserve business safeguards. Real synchronization failures must not clear input or pretend success. Provide error recovery and avoid duplicate operations while pending. Use existing Lucide React icons, not a new icon package. Prefer native controls and CSS; add dependencies only after justification and review.
