-- Email + password login, and the credit (信誉分) system.

-- Password accounts use google_sub = 'pw:<id>' as a placeholder (the column is NOT NULL UNIQUE).
ALTER TABLE users ADD COLUMN password_hash TEXT;
CREATE INDEX idx_users_email ON users(lower(email));

-- Credit: starts at 3, one point back every interval after a deduction (see src/credit.js).
ALTER TABLE users ADD COLUMN credit INTEGER NOT NULL DEFAULT 3;
ALTER TABLE users ADD COLUMN credit_at TEXT;        -- recovery anchor; NULL when credit is full
ALTER TABLE users ADD COLUMN ban_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN banned_until TEXT;     -- browse-only until this time
ALTER TABLE users ADD COLUMN blacklisted_at TEXT;   -- permanent browse-only

-- When a ride was confirmed; only confirmed rides can be reported.
ALTER TABLE requests ADD COLUMN accepted_at TEXT;
UPDATE requests SET accepted_at = updated_at WHERE status = 'accepted';

-- A no-show / last-minute cancellation report between the two sides of a confirmed ride.
-- No foreign keys: reports outlive deleted posts/requests (the trip is snapshotted).
CREATE TABLE reports (
  id              TEXT PRIMARY KEY,
  request_id      TEXT NOT NULL,
  post_id         TEXT NOT NULL,
  reporter_id     TEXT NOT NULL,
  reported_id     TEXT NOT NULL,
  reason          TEXT NOT NULL,
  evidence        TEXT NOT NULL,                  -- JSON array of R2 keys
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'appealed')),
  effect          TEXT NOT NULL,                  -- none | deduct | ban | blacklist
  appeal_deadline TEXT NOT NULL,
  appeal_reason   TEXT,
  appeal_evidence TEXT,                           -- JSON array of R2 keys
  appealed_at     TEXT,
  trip            TEXT,                           -- JSON snapshot of the post
  created_at      TEXT NOT NULL,
  UNIQUE (request_id, reporter_id)
);
CREATE INDEX idx_reports_reported ON reports(reported_id, created_at);
CREATE INDEX idx_reports_reporter ON reports(reporter_id, created_at);
