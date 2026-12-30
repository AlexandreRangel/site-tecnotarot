-- MYS-140: release state of each store (android = Google Play, windows = Microsoft Store, rustore, ios, macos).
-- No row, or no table, means "pending". "held" is a manual hold and is never released automatically.
-- detail: JSON with the last automatic check. No visitor data.
CREATE TABLE IF NOT EXISTS store_release_state (
  store TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('pending', 'released', 'held')),
  source TEXT,
  changed_at_utc TEXT,
  detail TEXT
);
