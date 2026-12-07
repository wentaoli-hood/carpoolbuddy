-- Audit trail of admin actions (deletions, forced logouts).
-- summary is a JSON snapshot of what was affected, so deleted data can be traced.

CREATE TABLE admin_logs (
  id          TEXT PRIMARY KEY,
  admin_id    TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  summary     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_admin_logs_created ON admin_logs(created_at);
