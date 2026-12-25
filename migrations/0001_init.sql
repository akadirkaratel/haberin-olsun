CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  last_checked_at INTEGER,
  last_success_at INTEGER,
  etag TEXT,
  last_modified TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE clusters (
  id INTEGER PRIMARY KEY,
  lang TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  -- NULL: önemli bulunmadı. observed, quiet, limit: önemli ama gönderilmedi.
  -- pending: gönderilecek. sent: gönderildi. failed: gönderilemedi.
  state TEXT,
  reason TEXT,
  critical INTEGER NOT NULL DEFAULT 0,
  decided_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX clusters_decided ON clusters (decided_at) WHERE decided_at IS NOT NULL;

CREATE TABLE articles (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  key TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  image TEXT,
  lang TEXT NOT NULL,
  tokens TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  cluster_id INTEGER NOT NULL,
  UNIQUE (source_id, key)
);
CREATE INDEX articles_published ON articles (published_at DESC, id DESC);
CREATE INDEX articles_cluster ON articles (cluster_id);

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  origin TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
