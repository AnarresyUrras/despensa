# Bundled fonts

Squiroo self-hosts the same typefaces it previously requested from Google Fonts.
The app stylesheet declares the same normal weight ranges (DM Sans 400–700,
Manrope 500–800), keeps `font-display: swap` and uses the Latin and Latin-Extended
subsets for the released German, Spanish and English UI and extended Latin
names. Other scripts use the normal browser fallback; no runtime Google Fonts
request or remote fallback is used. These are the unmodified upstream WOFF2
subsets, and the original variable font binaries support wider weight axes than
the CSS exposes. No font generation, third-party SDK or build-time download is
needed.

## Attribution and license

- DM Sans — Copyright 2014 The DM Sans Project Authors
  ([project](https://github.com/googlefonts/dm-fonts)); SIL Open Font License 1.1.
  Bundled full [OFL text](dm-sans-OFL.txt), retrieved from the
  [upstream pinned license](https://github.com/google/fonts/blob/c26e50af610a8300ad53a2b4955828e329a52d39/ofl/dmsans/OFL.txt).
  Font version 4.004, Google Fonts asset version v17.
- Manrope — Copyright 2018 The Manrope Project Authors per the upstream OFL
  text; the font metadata names the same authors and 2019 copyright
  ([project](https://github.com/googlefonts/manrope)); SIL Open Font License 1.1.
  Bundled full [OFL text](manrope-OFL.txt), retrieved from the
  [upstream pinned license](https://github.com/google/fonts/blob/16c2976c68c3137c09c69c8e9d3deada699d157e/ofl/manrope/OFL.txt).
  Font version 4.505, Google Fonts asset version v23.

The OFL licenses apply to the bundled fonts, not the application as a whole.
Keep the copyright and license texts with the redistributed fonts. The upstream
license text is unchanged except for line-ending and trailing-whitespace
normalization.

## Asset provenance and integrity

Retrieved from the official [Google Fonts CSS API](https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..700&family=Manrope:wght@500..800&display=swap)
using a modern Chromium user agent on 2026-12-30. These URLs are provenance
references only, not runtime dependencies.

| Local file | Official binary URL | SHA-256 |
| --- | --- | --- |
| dm-sans-latin.woff2 | [v17 latin](https://fonts.gstatic.com/s/dmsans/v17/rP2Yp2ywxg089UriI5-g4vlH9VoD8Cmcqbu0-K4.woff2) | `9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543` |
| dm-sans-latin-ext.woff2 | [v17 latin-ext](https://fonts.gstatic.com/s/dmsans/v17/rP2Yp2ywxg089UriI5-g4vlH9VoD8Cmcqbu6-K6h9Q.woff2) | `a5d38fe99f930275684999b462c7123faa063d9e44e73b4b241723d884aa0f49` |
| manrope-latin.woff2 | [v23 latin](https://fonts.gstatic.com/s/manrope/v23/xn7gYHE41ni1AdIRggexSg.woff2) | `8c2def024c1bf31aacf3624ae3c4d701269b4ec3dc765c04830839f0d36b2d9e` |
| manrope-latin-ext.woff2 | [v23 latin-ext](https://fonts.gstatic.com/s/manrope/v23/xn7gYHE41ni1AdIRggmxSuXd.woff2) | `2f7335119075b2079f1d882530bbc18728461612bf90743203d73a74a48f4d9b` |

Binary total: 94,852 bytes; normal UI primarily downloads only the Latin subset
of each family (61,464 bytes) as required. The Latin-Extended subset is loaded
only for the corresponding characters. Version, author, weight axes and glyph
coverage were verified from embedded metadata before bundling.

To update, review the upstream release/license, compare glyph coverage and
weights, update the local binaries and CSS subset ranges together, record the
source URLs and SHA-256 values here and update the regression tests. Run local
font, localized browser layout and accessibility tests against the updated
assets. Do not introduce remote URLs as CSS fallbacks. The public welcome pages
continue using their own system-font styling.
