-- MYS-164 (02/01/2027, Alexandre): initial floors for the public download counts.
-- The public number of a platform is max(posted/automatic value, floor). Never a sum.
-- macos has no floor (its number comes from the D1 download_events count).
-- Change a floor without a deploy, e.g.:
--   UPDATE public_download_floors SET floor = 3, updated_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE platform = 'windows';
-- Set floor = 0 to switch a floor off.
CREATE TABLE IF NOT EXISTS public_download_floors (
  platform TEXT PRIMARY KEY CHECK (platform IN ('ios', 'android', 'windows')),
  floor INTEGER NOT NULL CHECK (floor >= 0),
  note TEXT,
  updated_at_utc TEXT NOT NULL
);
INSERT OR IGNORE INTO public_download_floors (platform, floor, note, updated_at_utc) VALUES
  ('android', 41, 'Google Ads last 7 days: 36 installs from app campaigns + 5 from search (reported by Google Play), MYS-164 02/01/2027', '2027-01-02T04:10:00.000Z'),
  ('windows', 1, 'Microsoft Store automatic reading in the Tarot Marketing panel: 1 (02/01/2027 00:58 BRT), MYS-164', '2027-01-02T04:10:00.000Z');
