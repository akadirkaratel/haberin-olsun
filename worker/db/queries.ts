import type { Database, Statement } from "../env.ts";
import type { FeedItem } from "../feeds/parse.ts";
import type { Lang, Source } from "../feeds/sources.ts";
import type { Decision } from "../importance/rules.ts";
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from "../settings.ts";

export interface SourceState {
  id: string;
  last_checked_at: number | null;
  last_success_at: number | null;
  etag: string | null;
  last_modified: string | null;
  failures: number;
  last_error: string | null;
}

export async function getSetting(db: Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: Database, key: string, value: string): Promise<void> {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}

export async function loadSettings(db: Database): Promise<Settings> {
  const stored = await getSetting(db, "app");
  return stored ? mergeSettings(JSON.parse(stored)) : DEFAULT_SETTINGS;
}

/** Turun başında gereken her şeyi tek çağrıda okur. */
export async function loadRound(db: Database): Promise<{ settings: Settings; states: Map<string, SourceState> }> {
  const [stored, states] = await db.batch<unknown>([
    db.prepare("SELECT value FROM settings WHERE key = 'app'"),
    db.prepare("SELECT * FROM sources"),
  ]);
  const app = (stored!.results as { value: string }[])[0];
  return {
    settings: app ? mergeSettings(JSON.parse(app.value)) : DEFAULT_SETTINGS,
    states: new Map((states!.results as SourceState[]).map((row) => [row.id, row])),
  };
}

export async function sourceStates(db: Database): Promise<Map<string, SourceState>> {
  const { results } = await db.prepare("SELECT * FROM sources").all<SourceState>();
  return new Map(results.map((row) => [row.id, row]));
}

export function markSuccess(db: Database, id: string, time: number, etag: string | null, modified: string | null): Statement {
  return db
    .prepare(
      `INSERT INTO sources (id, last_checked_at, last_success_at, etag, last_modified) VALUES (?1, ?2, ?2, ?3, ?4)
       ON CONFLICT (id) DO UPDATE SET last_checked_at = ?2, last_success_at = ?2, etag = ?3, last_modified = ?4,
         failures = 0, last_error = NULL`,
    )
    .bind(id, time, etag, modified);
}

export function markFailure(db: Database, id: string, time: number, error: string): Statement {
  return db
    .prepare(
      `INSERT INTO sources (id, last_checked_at, failures, last_error) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (id) DO UPDATE SET last_checked_at = ?2, failures = failures + 1, last_error = ?3`,
    )
    .bind(id, time, error.slice(0, 200));
}

/** Her kaynak için zaten kayıtlı olan haber adresleri. */
export async function knownKeys(db: Database, feeds: { sourceId: string; keys: string[] }[]): Promise<Set<string>[]> {
  if (feeds.length === 0) return [];
  const query = db.prepare("SELECT key FROM articles WHERE source_id = ? AND key IN (SELECT value FROM json_each(?))");
  const rows = await db.batch<{ key: string }>(feeds.map((f) => query.bind(f.sourceId, JSON.stringify(f.keys))));
  return rows.map(({ results }) => new Set(results.map((row) => row.key)));
}

export async function recentTokens(db: Database, lang: Lang, since: number) {
  const { results } = await db
    .prepare(
      `SELECT cluster_id, tokens FROM articles WHERE published_at >= ? AND lang = ?
       ORDER BY published_at DESC LIMIT 300`,
    )
    .bind(since, lang)
    .all<{ cluster_id: number; tokens: string }>();
  return results.map((row) => ({ clusterId: row.cluster_id, tokens: row.tokens.split(" ") }));
}

export async function createClusters(db: Database, source: Source, items: FeedItem[], time: number): Promise<number[]> {
  if (items.length === 0) return [];
  const insert = db.prepare(
    "INSERT INTO clusters (lang, title, url, source_id, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
  );
  const rows = await db.batch<{ id: number }>(
    items.map((item) => insert.bind(source.lang, item.title, item.url, source.id, time)),
  );
  return rows.map(({ results }) => results[0]!.id);
}

export interface NewArticle {
  item: FeedItem;
  publishedAt: number;
  tokens: string[];
  clusterId: number;
}

export async function insertArticles(db: Database, source: Source, articles: NewArticle[]) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO articles
       (source_id, key, url, title, summary, image, lang, tokens, published_at, cluster_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  await db.batch(
    articles.map(({ item, publishedAt, tokens, clusterId }) =>
      insert.bind(source.id, item.key, item.url, item.title, item.summary, item.image, source.lang,
        tokens.join(" "), publishedAt, clusterId),
    ),
  );
}

export interface Cluster {
  id: number;
  lang: Lang;
  title: string;
  url: string;
  source_id: string;
  state: string | null;
  critical: number;
}

/** Olayları son pencerede veren farklı kaynak sayısını günceller ve olayları döndürür. */
export async function refreshClusters(db: Database, ids: number[], since: number) {
  if (ids.length === 0) return [];
  const update = db.prepare(
    `UPDATE clusters SET source_count = MAX(source_count,
       (SELECT COUNT(DISTINCT source_id) FROM articles WHERE cluster_id = ?1 AND published_at >= ?2))
     WHERE id = ?1 RETURNING *`,
  );
  const rows = await db.batch<Cluster & { source_count: number }>(ids.map((id) => update.bind(id, since)));
  return rows.flatMap(({ results }) => results);
}

export async function sentSince(db: Database, since: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM clusters WHERE decided_at >= ? AND critical = 0 AND state IN ('pending', 'sent')")
    .bind(since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function saveDecision(db: Database, id: number, decision: Decision, time: number) {
  await db
    .prepare("UPDATE clusters SET state = ?, reason = ?, critical = ?, decided_at = ?, attempts = 0 WHERE id = ?")
    .bind(decision.state, decision.reason, decision.critical ? 1 : 0, time, id)
    .run();
}

export const MAX_ATTEMPTS = 3;

export type PendingCluster = Cluster & { attempts: number; reason: string };

/** Kaynak durumlarını yazar; aynı çağrıda bekleyen bildirimleri alıp deneme sayılarını artırır. */
export async function finishRound(db: Database, marks: Statement[]): Promise<PendingCluster[]> {
  const claim = db.prepare(
    "UPDATE clusters SET attempts = attempts + 1 WHERE state = 'pending' AND decided_at IS NOT NULL RETURNING *",
  );
  return (await db.batch<PendingCluster>([...marks, claim])).at(-1)!.results;
}

export async function setState(db: Database, id: number, state: string) {
  await db.prepare("UPDATE clusters SET state = ? WHERE id = ?").bind(state, id).run();
}

export async function deleteOlderThan(db: Database, time: number) {
  await db.batch([
    db.prepare("DELETE FROM articles WHERE published_at < ?").bind(time),
    db.prepare("DELETE FROM clusters WHERE created_at < ? AND id NOT IN (SELECT cluster_id FROM articles)").bind(time),
  ]);
}

export interface ArticleRow {
  id: number;
  source_id: string;
  url: string;
  title: string;
  summary: string;
  translated: number;
  image: string | null;
  published_at: number;
  source_count: number;
  state: string | null;
}

export async function listArticles(
  db: Database,
  sourceIds: string[],
  before: { time: number; id: number } | null,
  limit: number,
) {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.source_id, a.url, COALESCE(a.title_tr, a.title) AS title,
         COALESCE(a.summary_tr, a.summary) AS summary, a.title_tr IS NOT NULL AS translated, a.image, a.published_at, c.source_count, c.state
       FROM articles a JOIN clusters c ON c.id = a.cluster_id
       WHERE (a.published_at, a.id) < (?1, ?2) AND a.source_id IN (SELECT value FROM json_each(?3))
       ORDER BY a.published_at DESC, a.id DESC LIMIT ?4`,
    )
    .bind(before?.time ?? Number.MAX_SAFE_INTEGER, before?.id ?? 0, JSON.stringify(sourceIds), limit)
    .all<ArticleRow>();
  return results;
}

export async function listImportant(db: Database, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT c.id, COALESCE(a.title_tr, c.title) AS title, a.title_tr IS NOT NULL AS translated, c.url, c.source_id,
         c.source_count, c.state, c.reason, c.critical, c.decided_at
       FROM clusters c LEFT JOIN articles a ON a.source_id = c.source_id AND a.key = c.url
       WHERE c.decided_at IS NOT NULL ORDER BY c.decided_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all();
  return results;
}

export interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  origin: string;
}

export async function subscriptions(db: Database): Promise<Subscription[]> {
  return (await db.prepare("SELECT * FROM push_subscriptions").all<Subscription>()).results;
}

export async function saveSubscription(db: Database, sub: Subscription, time: number) {
  await db
    .prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin`,
    )
    .bind(sub.endpoint, sub.p256dh, sub.auth, sub.origin, time)
    .run();
}

export async function deleteSubscription(db: Database, endpoint: string) {
  await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
}
