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

const parseSettings = (stored: string | null): Settings => (stored ? mergeSettings(JSON.parse(stored)) : DEFAULT_SETTINGS);

export async function loadSettings(db: Database, userId: number): Promise<Settings> {
  return parseSettings(await getSetting(db, `app:${userId}`));
}

export async function saveSettings(db: Database, userId: number, settings: Settings): Promise<void> {
  await setSetting(db, `app:${userId}`, JSON.stringify(settings));
}

export interface UserRules {
  userId: number;
  settings: Settings;
}

/** Turun başında gereken her şeyi tek çağrıda okur. */
export async function loadRound(db: Database): Promise<{ users: UserRules[]; states: Map<string, SourceState> }> {
  const [users, states] = await db.batch<unknown>([
    db.prepare("SELECT u.id, s.value FROM users u LEFT JOIN settings s ON s.key = 'app:' || u.id ORDER BY u.id"),
    db.prepare("SELECT * FROM sources"),
  ]);
  return {
    users: (users!.results as { id: number; value: string | null }[])
      .map(({ id, value }) => ({ userId: id, settings: parseSettings(value) })),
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

/** Bir kişinin kurallarına göre bakılacak olay. */
export interface Candidate {
  userId: number;
  clusterId: number;
  /** Kişinin penceresinin başlangıcı. */
  since: number;
}

export interface Standing {
  user_id: number;
  cluster_id: number;
  lang: Lang;
  /** Olayı kişinin penceresinde veren farklı kaynak sayısı. */
  sources: number;
  state: string | null;
  critical: number | null;
}

/** Olayların kaynak sayısını günceller; her aday için son durumu ve varsa önceki kararı döndürür. */
export async function refreshClusters(db: Database, candidates: Candidate[], since: number): Promise<Standing[]> {
  if (candidates.length === 0) return [];
  const count = "SELECT COUNT(DISTINCT source_id) FROM articles WHERE cluster_id =";
  const [, standings] = await db.batch<Standing>([
    db
      .prepare(
        `UPDATE clusters SET source_count = MAX(source_count, (${count} clusters.id AND published_at >= ?2))
         WHERE id IN (SELECT value FROM json_each(?1))`,
      )
      .bind(JSON.stringify([...new Set(candidates.map((c) => c.clusterId))]), since),
    db
      .prepare(
        `SELECT p.value ->> 'userId' AS user_id, c.id AS cluster_id, c.lang, d.state, d.critical,
           (${count} c.id AND published_at >= p.value ->> 'since') AS sources
         FROM json_each(?) p JOIN clusters c ON c.id = p.value ->> 'clusterId'
           LEFT JOIN decisions d ON d.cluster_id = c.id AND d.user_id = p.value ->> 'userId'`,
      )
      .bind(JSON.stringify(candidates)),
  ]);
  return standings!.results;
}

export async function sentSince(db: Database, userId: number, since: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM decisions
       WHERE user_id = ? AND decided_at >= ? AND critical = 0 AND state IN ('pending', 'sent')`,
    )
    .bind(userId, since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function saveDecision(db: Database, userId: number, clusterId: number, decision: Decision, time: number) {
  await db
    .prepare(
      `INSERT OR REPLACE INTO decisions (user_id, cluster_id, state, reason, critical, decided_at, attempts)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
    )
    .bind(userId, clusterId, decision.state, decision.reason, decision.critical ? 1 : 0, time)
    .run();
}

export const MAX_ATTEMPTS = 3;

export interface PendingNotice {
  user_id: number;
  cluster_id: number;
  reason: string;
  critical: number;
  attempts: number;
  lang: Lang;
  title: string;
  url: string;
  source_id: string;
}

/** Kaynak durumlarını yazar; aynı çağrıda bekleyen bildirimlerin deneme sayılarını artırıp onları alır. */
export async function finishRound(db: Database, marks: Statement[]): Promise<PendingNotice[]> {
  return (await db.batch<PendingNotice>([
    ...marks,
    db.prepare("UPDATE decisions SET attempts = attempts + 1 WHERE state = 'pending'"),
    db.prepare(
      `SELECT d.user_id, d.cluster_id, d.reason, d.critical, d.attempts, c.lang, c.title, c.url, c.source_id
       FROM decisions d JOIN clusters c ON c.id = d.cluster_id WHERE d.state = 'pending'`,
    ),
  ])).at(-1)!.results;
}

export async function setState(db: Database, userId: number, clusterId: number, state: string) {
  await db.prepare("UPDATE decisions SET state = ? WHERE user_id = ? AND cluster_id = ?").bind(state, userId, clusterId).run();
}

export async function deleteOlderThan(db: Database, time: number) {
  await db.batch([
    db.prepare("DELETE FROM articles WHERE published_at < ?").bind(time),
    db.prepare("DELETE FROM clusters WHERE created_at < ? AND id NOT IN (SELECT cluster_id FROM articles)").bind(time),
    db.prepare("DELETE FROM decisions WHERE decided_at < ? AND cluster_id NOT IN (SELECT id FROM clusters)").bind(time),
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
         COALESCE(a.summary_tr, a.summary) AS summary, a.title_tr IS NOT NULL AS translated, a.image, a.published_at, c.source_count
       FROM articles a JOIN clusters c ON c.id = a.cluster_id
       WHERE (a.published_at, a.id) < (?1, ?2) AND a.source_id IN (SELECT value FROM json_each(?3))
       ORDER BY a.published_at DESC, a.id DESC LIMIT ?4`,
    )
    .bind(before?.time ?? Number.MAX_SAFE_INTEGER, before?.id ?? 0, JSON.stringify(sourceIds), limit)
    .all<ArticleRow>();
  return results;
}

export async function listImportant(db: Database, userId: number, limit: number) {
  const { results } = await db
    .prepare(
      `SELECT c.id, COALESCE(a.title_tr, c.title) AS title, a.title_tr IS NOT NULL AS translated, c.url, c.source_id,
         c.source_count, d.state, d.reason, d.critical, d.decided_at
       FROM decisions d JOIN clusters c ON c.id = d.cluster_id LEFT JOIN articles a ON a.source_id = c.source_id AND a.key = c.url
       WHERE d.user_id = ? ORDER BY d.decided_at DESC LIMIT ?`,
    )
    .bind(userId, limit)
    .all();
  return results;
}

export interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  origin: string;
}

export async function subscriptions(db: Database, userId: number): Promise<Subscription[]> {
  return (await db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").bind(userId).all<Subscription>()).results;
}

export async function saveSubscription(db: Database, userId: number, sub: Subscription, time: number) {
  await db
    .prepare(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin, created_at, user_id) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin,
         user_id = excluded.user_id`,
    )
    .bind(sub.endpoint, sub.p256dh, sub.auth, sub.origin, time, userId)
    .run();
}

export async function deleteSubscription(db: Database, endpoint: string) {
  await db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
}
