-- MYS-133: press kit downloads per language and format, one aggregated row per BRT day, slug and format.
-- No IP, hash, user agent or event data.
CREATE TABLE IF NOT EXISTS presskit_downloads (
  day_brt TEXT NOT NULL,
  slug TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'zip')),
  downloads INTEGER NOT NULL CHECK (downloads > 0),
  PRIMARY KEY (day_brt, slug, format)
);
