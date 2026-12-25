-- Bir gazetecinin birden çok akışı olabilir (haberler, YouTube, yazılar); her satır bir akıştır.
CREATE TABLE journalists (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  -- haber: adının geçtiği haberler (Google Haberler). yazi: aynısı, yalnızca tek bir sitede.
  -- youtube, telegram: kanalı. rss: kendi akışı.
  kind TEXT NOT NULL,
  feed_url TEXT NOT NULL UNIQUE,
  last_checked_at INTEGER,
  last_success_at INTEGER,
  etag TEXT,
  last_modified TEXT,
  last_error TEXT
);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  journalist_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  image TEXT,
  publisher TEXT,
  published_at INTEGER NOT NULL,
  UNIQUE (journalist_id, key)
);
CREATE INDEX posts_published ON posts (published_at DESC, id DESC);
