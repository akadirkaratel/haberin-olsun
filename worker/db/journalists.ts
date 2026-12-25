import type { Database } from "../env.ts";
import type { FeedItem } from "../feeds/parse.ts";
import type { FeedState } from "../feeds/read.ts";

/** x: yalnızca profil düğmesi olarak görünür, akışı okunmaz. */
export type JournalistKind = "x" | "haber" | "yazi" | "youtube" | "telegram" | "rss";

export interface Journalist extends FeedState {
  id: number;
  name: string;
  kind: JournalistKind;
  feed_url: string;
  last_success_at: number | null;
  last_error: string | null;
}

export async function listJournalists(db: Database) {
  const { results } = await db
    .prepare(
      `SELECT id, name, kind, last_success_at, last_error, CASE kind WHEN 'x' THEN feed_url END AS profile
       FROM journalists ORDER BY id`,
    )
    .all<Pick<Journalist, "id" | "name" | "kind" | "last_success_at" | "last_error"> & { profile: string | null }>();
  return results.sort((a, b) => a.name.localeCompare(b.name, "tr")); // SQLite Türkçe harfleri sona atar.
}

/** Yeni kaydın numarası; aynı akış zaten varsa null. */
export async function addJournalist(db: Database, name: string, kind: JournalistKind, url: string): Promise<number | null> {
  const row = await db
    .prepare("INSERT INTO journalists (name, kind, feed_url) VALUES (?, ?, ?) ON CONFLICT (feed_url) DO NOTHING RETURNING id")
    .bind(name, kind, url)
    .first<{ id: number }>();
  return row?.id ?? null;
}

export async function removeJournalist(db: Database, id: number) {
  await db.batch([
    db.prepare("DELETE FROM posts WHERE journalist_id = ?").bind(id),
    db.prepare("DELETE FROM journalists WHERE id = ?").bind(id),
  ]);
}

/** En uzun süredir okunmayan gazeteci; hepsi yeni okunduysa null. */
export async function nextJournalist(db: Database, checkedBefore: number) {
  return db
    .prepare(
      `SELECT * FROM journalists WHERE kind <> 'x' AND (last_checked_at IS NULL OR last_checked_at <= ?)
       ORDER BY last_checked_at LIMIT 1`,
    )
    .bind(checkedBefore)
    .first<Journalist>();
}

/** state null ise okuma başarısızdır; eski etag korunur. */
export async function saveJournalistState(db: Database, id: number, time: number, state: FeedState | null, error: string | null) {
  await (state
    ? db
        .prepare(
          `UPDATE journalists SET last_checked_at = ?1, last_success_at = ?1, etag = ?2, last_modified = ?3, last_error = NULL
           WHERE id = ?4`,
        )
        .bind(time, state.etag, state.last_modified, id)
    : db.prepare("UPDATE journalists SET last_checked_at = ?, last_error = ? WHERE id = ?").bind(time, error?.slice(0, 200) ?? null, id)
  ).run();
}

export async function insertPosts(db: Database, journalistId: number, items: (FeedItem & { publishedAt: number })[]) {
  // Okuma sürerken silinen gazetecinin haberleri geri gelmesin diye kaydın varlığına bakılır.
  await db
    .prepare(
      `INSERT OR IGNORE INTO posts (journalist_id, key, url, title, summary, image, publisher, published_at)
       SELECT j.id, i.value ->> 'key', i.value ->> 'url', i.value ->> 'title', i.value ->> 'summary', i.value ->> 'image',
         i.value ->> 'publisher', i.value ->> 'publishedAt'
       FROM journalists j, json_each(?1) i WHERE j.id = ?2`,
    )
    .bind(JSON.stringify(items), journalistId)
    .run();
}

export async function deleteOldPosts(db: Database, time: number) {
  await db.prepare("DELETE FROM posts WHERE published_at < ?").bind(time).run();
}

export async function listPosts(db: Database, name: string, before: { time: number; id: number } | null, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.url, p.title, p.summary, p.image, p.publisher, p.published_at, j.name, j.kind
       FROM posts p JOIN journalists j ON j.id = p.journalist_id
       WHERE (p.published_at, p.id) < (?1, ?2) AND (?3 = '' OR j.name = ?3)
       ORDER BY p.published_at DESC, p.id DESC LIMIT ?4`,
    )
    .bind(before?.time ?? Number.MAX_SAFE_INTEGER, before?.id ?? 0, name, limit)
    .all<{ id: number; published_at: number }>();
  return results;
}
