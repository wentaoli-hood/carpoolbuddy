-- Post category (currently only 'ski') and, for ski trips, the destination resort.
-- Allowed values live in src/catalog.js. resort is NULL when the user typed a custom destination.

ALTER TABLE posts ADD COLUMN category TEXT;
ALTER TABLE posts ADD COLUMN resort TEXT;

UPDATE posts SET category = 'ski' WHERE category IS NULL;
