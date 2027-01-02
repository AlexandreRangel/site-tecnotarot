# Tecno Tarot Website i18n (32 Languages)

- `languages.json`: Master list of all 32 app languages (code, nativeName, flag, dir, status).
- `en.json`: Approved English source of truth.
- `pt-BR.json`: Complete Portuguese (Brazil) translation.
- Regional variants, same codes and rules as the app: `pt-BR` (`/pt-br/`, every `pt-*` except Portugal), `pt-PT` (`/pt-pt/`), `es` (`/es/`, general Spanish, every `es-*` except Spain) and `es-ES` (`/es-es/`). Each one is its own text; `scripts/audit-i18n-seo.mjs` rejects copies and words of the sibling variant.
- `<locale>.json`: Remaining 30 locales (currently clean skeletons; the site automatically falls back to `en.json` for UI chrome while already showing **all 78 card titles and opening teasers in all 32 languages** from `data/showcase-titles.json` (the 3 showcase card titles per locale; readings are served one card at a time by the draw Worker)).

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

## Aptoide privacy section (active)

Since 29/12/2026, all 32 languages publish the Aptoide privacy section from `i18n/legal/<lang>.json`, under `aptoide_section`, at the anchor `#aptoide-privacy`. The English and Portuguese pages have separate HTML sources, so `i18n/legal/en.json` and `i18n/legal/pt-BR.json` are used only for this section.

`APTOIDE_PRIVACY_ENABLED = true` in `scripts/build-legal-pages.mjs` enables all 32 languages together. It also replaces the conflicting introductory, data-collection, purchase and metadata text. After editing the translations, run `node scripts/build-legal-pages.mjs`. The per-language `enabled` field remains `false` because the central switch controls activation; setting a language's field to `true` would also enable that language on its own. To deactivate, change the central switch to `false` and rebuild.

This affects only the privacy policies. The iOS button on the home pages remains App Store, and the Aptoide note in its popup remains disabled (`_disabled_ios_aptoide`).

AppCoinsSDK v5.0.1 starts when the Aptoide version opens and can send installation and session data even without a purchase. The published text describes this behavior.

Test: `node --test tests/aptoide-privacy.test.mjs`.

## History popup of the Pamela Colman Smith deck

Each `<locale>.json` has a `pamelaHistory` block: `link` (link below the deck text), `title`, `p1` to `p5`, `sourcesTitle` and `source1` to `source3`. The Portuguese text is the approved original. Run `node scripts/build-i18n-pages.mjs` after editing, because the popup is pre-rendered in the home page of each language.

The deck is also known as `Rider–Waite–Smith` (MYS-160): this exact form, with en dashes (U+2013), appears in the classic deck tagline (`data/decks.json`) and in `p1`; every other form stays forbidden. Always write her full name, Pamela Colman Smith (or the full transliteration used in that language), including in the music button labels. `scripts/audit-i18n-seo.mjs` checks both.

In `ar.json` and `he.json`, `source2` uses invisible direction marks (U+2068/U+2069) around names in Latin letters: keep them.

Hyphenation: the JSON texts have no soft hyphens. The build inserts them (U+00AD) in the five paragraphs from `scripts/history-hyphenation.json` (TeX patterns, reviewed; names are left whole), because browsers do not have a hyphenation dictionary for every language. `js/i18n.js` keeps the pre-rendered text when it is the same as the JSON. After changing a paragraph, add the new words of 6 or more letters to that file: the test lists the missing ones. Japanese, Chinese, Korean, Thai, Arabic, Hebrew, Hindi and Vietnamese have no hyphenation; their settings are in `css/style.css`, `.history-body p:lang()`.

Test: `node --test tests/pamela-history.test.mjs`.
