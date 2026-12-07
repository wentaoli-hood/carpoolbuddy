-- City selection for users (home city) and posts (departure city).
-- Allowed values are enforced in src/api.js (CITIES).

ALTER TABLE users ADD COLUMN city TEXT;
ALTER TABLE posts ADD COLUMN city TEXT;

-- Posts created before cities existed default to Toronto.
UPDATE posts SET city = 'toronto' WHERE city IS NULL;

CREATE INDEX idx_posts_city ON posts(city, status, depart_at);
