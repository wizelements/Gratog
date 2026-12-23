-- Candidate migration. Apply only after checking the existing production
-- schema and migration registry; no seed data or publication is included.
-- Requires the existing markets table from the reviewed commerce schema.
CREATE TABLE IF NOT EXISTS menus (
  id TEXT PRIMARY KEY,
  market_id TEXT REFERENCES markets(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT, image_url TEXT NOT NULL,
  thumbnail_url TEXT, canva_url TEXT, print_url TEXT,
  week_start TEXT NOT NULL, week_end TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0,1)),
  archived INTEGER NOT NULL CHECK (archived IN (0,1)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS menus_active_week ON menus(active, week_start DESC);
CREATE TABLE IF NOT EXISTS menu_products (
  menu_id TEXT NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(menu_id, product_id)
);
CREATE TABLE IF NOT EXISTS menu_tags (
  menu_id TEXT NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  tag TEXT NOT NULL, PRIMARY KEY(menu_id, tag)
);
CREATE TABLE IF NOT EXISTS menu_operations (
  id TEXT PRIMARY KEY, menu_id TEXT NOT NULL REFERENCES menus(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL CHECK (operation IN ('create','update','activate','archive')),
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json TEXT NOT NULL CHECK (json_valid(after_json)), occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS menu_operations_menu_time ON menu_operations(menu_id,occurred_at);
