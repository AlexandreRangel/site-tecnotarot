-- MYS-143: optional release instant per store, set by the admin without a new deploy.
-- NULL, or no column, means the instant fixed in worker.js (RELEASE_AT, or RUSTORE_RELEASE_AT for rustore).
ALTER TABLE store_release_state ADD COLUMN release_at_utc TEXT;
