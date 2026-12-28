CREATE TABLE IF NOT EXISTS download_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts_utc TEXT NOT NULL,
  day_brt TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform = 'macos'),
  version TEXT NOT NULL,
  file_key TEXT NOT NULL,
  country TEXT,
  region TEXT,
  city TEXT,
  locale TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referer_host TEXT,
  visitor_hash TEXT NOT NULL,
  is_unique_day INTEGER NOT NULL CHECK (is_unique_day IN (0, 1))
);

-- At most one "unique" event per visitor per BRT day.
CREATE UNIQUE INDEX IF NOT EXISTS ux_events_unique_day
  ON download_events (day_brt, platform, visitor_hash) WHERE is_unique_day = 1;
CREATE INDEX IF NOT EXISTS ix_events_visitor ON download_events (day_brt, platform, visitor_hash);
CREATE INDEX IF NOT EXISTS ix_events_platform_day ON download_events (platform, day_brt, is_unique_day);
CREATE INDEX IF NOT EXISTS ix_events_day_id ON download_events (day_brt, id);

CREATE TABLE IF NOT EXISTS public_download_totals (
  platform TEXT PRIMARY KEY CHECK (platform IN ('ios', 'android', 'macos', 'windows')),
  downloads INTEGER NOT NULL CHECK (downloads >= 0),
  source TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
