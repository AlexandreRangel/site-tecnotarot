# Tecno Tarot Website i18n (30 Languages)

- `languages.json`: Master list of all 30 app languages (code, nativeName, flag, dir, status).
- `en.json`: Approved English source of truth.
- `pt-BR.json`: Complete Portuguese (Brazil) translation.
- `<locale>.json`: Remaining 28 locales (currently clean skeletons; the site automatically falls back to `en.json` for UI chrome while already showing **all 78 card titles and opening teasers in all 30 languages** from `data/showcase-titles.json` (the 3 showcase card titles per locale; readings are served one card at a time by the draw Worker)).

## Running the 28-language translation pipeline on Alexandre's Mac

Once `i18n/en.json` is final, run on the Mac (keeps Blackwell free):

```bash
cd site-tecnotarot
node scripts/translate-site.mjs
```

Or test a subset first:

```bash
node scripts/translate-site.mjs es fr de ja
```

Pass 1 uses Claude Code CLI (`TRANSLATE_MODEL=opus` or Fable) and Pass 2 runs an independent review pass (`REVIEW_MODEL=sonnet`).

## Stored Aptoide privacy section (disabled)

All 30 languages store an unpublished Aptoide privacy section in `i18n/legal/<lang>.json`, under `aptoide_section_disabled`, with `enabled: false`. English and Portuguese, whose published legal pages have separate HTML sources, use `i18n/legal/en.json` and `i18n/legal/pt-BR.json` only for this stored section. While disabled, `node scripts/build-legal-pages.mjs` does not write any of this content to the generated pages.

To activate all 30 languages, change `const APTOIDE_PRIVACY_ENABLED = false;` to `true` in `scripts/build-legal-pages.mjs` and run `node scripts/build-legal-pages.mjs`. This also replaces the conflicting introductory, data-collection, purchase and metadata text. To deactivate, change the flag back to `false` and rebuild. A single language can also be enabled with `"enabled": true` in its own stored block.

Before activating, note that AppCoinsSDK v5.0.1 starts when the Aptoide version opens and can send installation and session data even without a purchase. The stored text describes this behavior.

Test: `node --test tests/aptoide-privacy.test.mjs`.
