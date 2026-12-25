-- Birden çok kişi. 1 numara uygulamanın sahibidir; parolası veritabanında değil, APP_PASSWORD sırrındadır.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  password_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
INSERT INTO users (id, name, created_at) VALUES (1, '', 0);

-- Aynı akışı izleyen kişiler için akış bir kez okunur; ad ve izleme kişiye özeldir.
CREATE TABLE follows (
  user_id INTEGER NOT NULL,
  journalist_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (user_id, journalist_id)
) WITHOUT ROWID;
CREATE INDEX follows_journalist ON follows (journalist_id);
INSERT INTO follows (user_id, journalist_id, name) SELECT 1, id, name FROM journalists;

ALTER TABLE push_subscriptions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;

INSERT OR IGNORE INTO settings (key, value) SELECT 'app:1', value FROM settings WHERE key = 'app';

-- Bir olayın önemli bulunup bulunmadığı ve bildirimi, her kişinin kendi kurallarına göredir.
-- state: observed, quiet, limit: önemli ama gönderilmedi. pending: gönderilecek. sent: gönderildi. failed: gönderilemedi.
-- clusters tablosundaki aynı adlı sütunlar artık kullanılmaz; eski sürüme dönülebilsin diye silinmedi.
CREATE TABLE decisions (
  user_id INTEGER NOT NULL,
  cluster_id INTEGER NOT NULL,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  critical INTEGER NOT NULL,
  decided_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, cluster_id)
) WITHOUT ROWID;
CREATE INDEX decisions_decided ON decisions (user_id, decided_at);
CREATE INDEX decisions_pending ON decisions (state) WHERE state = 'pending';
INSERT INTO decisions (user_id, cluster_id, state, reason, critical, decided_at, attempts)
  SELECT 1, id, state, COALESCE(reason, ''), critical, decided_at, attempts FROM clusters
  WHERE decided_at IS NOT NULL AND state IS NOT NULL;
