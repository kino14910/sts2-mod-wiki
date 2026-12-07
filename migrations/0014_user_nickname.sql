-- Nicknames are optional at registration; accounts without one display their username.
ALTER TABLE users ADD COLUMN nickname TEXT;
UPDATE users SET nickname = username WHERE nickname IS NULL;
