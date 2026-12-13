# Despensa design system

Status: approved visual direction and v0.3 concept (13 December 2026); implementation specification, not a description of production UI. Primary issue #95. See [audit](UX_AUDIT.md), [navigation](NAVIGATION.md), [components](COMPONENT_LIBRARY.md), [accessibility](ACCESSIBILITY.md) and [roadmap](REDESIGN_ROADMAP.md).

## Product intent

Natural & Organic meets Clean & Smart: calm warm surfaces, forest green actions, gentle section accents, real recipe imagery when authorized. Make a shared household's everyday tasks obvious, fast and recoverable. Mobile first; desktop is a task-oriented workspace, not a magnified phone. Keep German UI copy concise. Never change stock, cooking, shopping, price, receipt or sync semantics just to simplify presentation.

## Semantic tokens (light theme)

| Token role | Value |
| --- | --- |
| brand / primary foreground on light | #244E3D |
| primary on-color | #FFFFFF |
| selected / secondary surface | #DCEBDD |
| canvas | #F8F9F5 |
| surface | #FFFFFF |
| text | #203D2E |
| muted text | #617064 |
| decorative divider | #DCE4DA |
| control boundary (revised for contrast) | #7A897D |
| hover surface | #EAF1E7 |
| focus | #315C46 |
| success text / surface | #315C46 / #E4EFE4 |
| warning text / surface | #805817 / #FFF0D9 |
| danger text / surface | #A33C36 / #F8E3E0 |
| info text / surface | #365F75 / #E0EBF0 |

Section accents are supportive, not status indicators. Text/surface pairs: pantry #315C46/#E3EDDF; freezer #365F75/#E0EBF0; shopping #806235/#F1E9D7; offers #735983/#EAE3F0; expenses #425C83/#E3E9F3; cooking #875940/#F0E3DB. Retailer colors remain distinct from semantic alerts and must include textual labels. Dark mode is deferred; use role-based custom properties rather than feature-specific hex values.

## Typography and spacing

Manrope for headings (700–800), DM Sans for text (400–700), system-ui fallback. Existing fonts are retained; independently evaluate offline availability and privacy before changing delivery. Body 15–16 CSS px, supporting text 13–14 px, headings 28–32 px, desktop hero optionally up to 38 px. Use readable line height (~1.5 body, ~1.15 headings) and tabular numeric alignment for quantities and money. Spacing scale 4, 8, 12, 16, 20, 24, 32, 40, 48 CSS px. Button radius 8–10 px, card radius 12–16 px, hero up to 22 px. Prefer subtle boundaries and shadows; avoid nested card clutter. Common touch controls at least 44 px (48 where space permits).

## Implementation strategy

1. Inspect existing shared UI components, app shell and styles. Keep feature ownership as required by CONTRIBUTING.md; place genuinely reusable primitives under `src/components/ui/` and shared CSS in the existing style structure or `src/styles/` after review. Do not duplicate existing components or introduce a parallel framework.
2. Add semantic CSS custom properties with compatibility mappings; migrate global CSS, component styles and inline styles incrementally. Avoid global selector leakage and unrelated visual churn.
3. Implement responsive shell and reusable primitives first (UX-02), then migrate feature screens one at a time. Preserve existing domain services, authorization, outbox, atomic writes, focus and editing guards.
4. Keep a development-only playground if implemented later; exclude it from production routing and bundles. Standalone HTML in `docs/design/prototypes/` is not application code and must not be copied wholesale into React. Do not add a package dependency for these concepts.
5. Document exceptions, contrast checks, functional regressions and responsive screenshots in each PR. Verify relevant workflows with fictional data, not production household data.

## Prototype references

[Component playground](prototypes/design-playground.html) and [application prototype v0.3](prototypes/despensa-prototype.html). Repository copies use fictional fixtures, generic illustrated meal thumbnails and no personal household information; these are privacy-safe derivatives of the approved concepts. They do not connect to Supabase or implement OCR, atomic writes, real expiry, full recipe management or sync. They are visual references, not acceptance evidence for production functionality.
