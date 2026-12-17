# Squiroo brand identity

Approved reference: typography comparison, option 04. The approved v3 symbol and reconstructed wordmark use manually defined Bézier paths, not original font outlines.

## Palette

- Forest green: `#103E2C`
- Cream: `#FAF1DF`
- Sage: `#A4B88C`

Colors are approximated from the reference. Use the dark wordmark on light surfaces and the cream wordmark on dark surfaces. Preserve aspect ratio. Use the standalone symbol for small icons. Sage is decorative, not a default text color.

## PWA

Use the 192 and 512 pixel icons with purpose `any`, and the corresponding maskable icons with purpose `maskable`. Maskable artwork is centered within a solid forest-green canvas. The manifest retains its existing effective ID, scope, start URL and service-worker registration. Do not rename internal storage keys or cache identifiers as part of branding.

## Validation requirements

Verify visual fidelity, contrast in actual UI, installation, service worker, responsive layout, and repository tests before release.

## Release checklist

- Inspect the header and authentication screens at desktop and mobile widths, including keyboard focus and accessible names.
- Inspect the manifest and maskable safe zone in browser developer tools.
- Install the app from a production build and verify its name, icon, launch URL and standalone display.
- Verify service-worker registration and existing offline behavior; repeat after deployment.
- Run the repository validation commands and record actual results in the pull request.
