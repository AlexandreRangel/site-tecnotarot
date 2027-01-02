-- MYS-172 (02/01/2027, Alexandre): the separate parts of the public Android number.
-- Android shown = max(google_play, floor from Google Ads) + rustore. Google Ads is never summed with Google Play.
-- google_play: Google Play only, written by the Worker tecnotarot-store-stats; only goes up.
-- rustore: RuStore first opens, copied once per BRT day by tecnotarot-downloads; only goes up.
-- public_download_totals.android (Google Play + RuStore combined) is unchanged and is NOT used for the sum.
CREATE TABLE IF NOT EXISTS public_android_parts (
  source TEXT PRIMARY KEY CHECK (source IN ('google_play', 'rustore')),
  downloads INTEGER NOT NULL CHECK (downloads >= 0),
  checked_day_brt TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
