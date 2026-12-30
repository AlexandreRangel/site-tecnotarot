-- TA-333: RuStore first opens, one aggregated row per BRT day. No IP, hash, device or event data.
CREATE TABLE IF NOT EXISTS rustore_first_opens (
  day_brt TEXT PRIMARY KEY,
  opens INTEGER NOT NULL CHECK (opens > 0)
);
