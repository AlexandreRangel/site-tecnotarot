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
