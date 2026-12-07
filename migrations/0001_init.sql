-- CarpoolBuddy initial schema

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  google_sub    TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  google_name   TEXT,
  avatar_url    TEXT,
  display_name  TEXT NOT NULL,
  phone         TEXT,
  wechat_id     TEXT,
  wechat_qr_key TEXT,
  bio           TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- One vehicle per user. Having a row here means the user can post as a driver.
CREATE TABLE vehicles (
  user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  make_model TEXT NOT NULL,
  color      TEXT,
  seats      INTEGER NOT NULL,
  plate      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- kind = 'driver': driver offers seats; kind = 'rider': rider looks for a car.
CREATE TABLE posts (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('driver', 'rider')),
  origin      TEXT NOT NULL,
  destination TEXT NOT NULL,
  depart_at   TEXT NOT NULL,
  seats       INTEGER NOT NULL,
  price       TEXT,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_posts_list ON posts(status, depart_at);
CREATE INDEX idx_posts_user ON posts(user_id, depart_at);

-- A rider asking to join a driver post, or a driver offering a ride on a rider post.
CREATE TABLE requests (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seats      INTEGER NOT NULL DEFAULT 1,
  message    TEXT,
  status     TEXT NOT NULL DEFAULT 'pending'
             CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (post_id, user_id)
);
CREATE INDEX idx_requests_user ON requests(user_id);
