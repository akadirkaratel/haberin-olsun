import {
  createClusters, deleteOlderThan, finishRound, insertArticles, knownKeys, loadRound, markFailure, markSuccess,
  MAX_ATTEMPTS, recentTokens, refreshClusters, saveDecision, sentSince, setState,
  type Candidate, type NewArticle, type PendingNotice, type SourceState, type UserRules,
} from "../db/queries.ts";
import type { Env, Statement } from "../env.ts";
import { StoryIndex, tokenize } from "../importance/cluster.ts";
import { criticalMatch, decide, startOfDayInIstanbul } from "../importance/rules.ts";
import { sendNotice } from "../push/send.ts";
import { noticeTitle } from "../translate.ts";
import { parseEntry, scanFeed, type FeedEntry, type FeedItem } from "./parse.ts";
import { SOURCES, sourcesForMinute, type Source } from "./sources.ts";

/*
 * Ücretsiz planda her tur en çok 10 ms işlemci süresi kullanabilir; ağ beklemesi sayılmaz.
 * Bu yüzden veritabanı çağrıları birleştirilir ve kayıtlı haberler ayrıştırılmaz.
 */

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const KEEP_DAYS = 30;

interface Feed {
  source: Source;
  /** 304 yanıtında boş. */
  entries: FeedEntry[];
  etag: string | null;
  modified: string | null;
}

async function download(source: Source, state: SourceState | undefined): Promise<Feed> {
  const headers = new Headers({
    accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
    "user-agent": "Mozilla/5.0 (compatible; HaberinOlsun/1.0; kisisel RSS okuyucu)",
  });
  if (state?.etag) headers.set("if-none-match", state.etag);
  if (state?.last_modified) headers.set("if-modified-since", state.last_modified);

  const response = await fetch(source.url, { headers, signal: AbortSignal.timeout(10_000) });
  if (response.status === 304) {
    return { source, entries: [], etag: state?.etag ?? null, modified: state?.last_modified ?? null };
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const entries = scanFeed(await response.text());
  if (entries.length === 0) throw new Error("Akışta haber bulunamadı");
  return { source, entries, etag: response.headers.get("etag"), modified: response.headers.get("last-modified") };
}

function newItems(entries: FeedEntry[], known: Set<string>, now: number): FeedItem[] {
  const oldest = now - KEEP_DAYS * DAY;
  const items: FeedItem[] = [];
  for (const entry of entries) {
    if (known.has(entry.key)) continue;
    known.add(entry.key);
    const item = parseEntry(entry);
    if (item && (item.publishedAt ?? now) >= oldest) items.push(item);
  }
  return items;
}

async function store(env: Env, source: Source, items: FeedItem[], users: UserRules[], now: number) {
  // Olaylar ortaktır; en geniş pencereye göre eşleştirilir, kararlar kişinin kendi penceresine göre verilir.
  const since = now - Math.max(...users.map(({ settings }) => settings.windowMinutes)) * MINUTE;
  const drafts = items.map((item) => {
    const publishedAt = Math.min(item.publishedAt ?? now, now);
    return { item, publishedAt, tokens: tokenize(item.title, source.lang), recent: publishedAt >= since };
  });

  const index = new StoryIndex();
  if (drafts.some((draft) => draft.recent)) {
    for (const { clusterId, tokens } of await recentTokens(env.DB, source.lang, since)) index.add(clusterId, tokens);
  }

  // Yeni olaylar tek çağrıda açılsın diye önce geçici (negatif) numara alır.
  const founders: FeedItem[] = [];
  const matched = drafts.map(({ item, tokens, recent }) => {
    const clusterId = (recent ? index.find(tokens) : null) ?? -founders.push(item);
    if (recent) index.add(clusterId, tokens);
    return clusterId;
  });
  const created = await createClusters(env.DB, source, founders, now);
  const articles: NewArticle[] = drafts.map(({ item, publishedAt, tokens }, i) => {
    const id = matched[i]!;
    return { item, publishedAt, tokens, clusterId: id < 0 ? created[-id - 1]! : id };
  });
  await insertArticles(env.DB, source, articles);
  await judge(env, source, articles.filter((_, i) => drafts[i]!.recent), new Set(created), users, now, since);
}

async function judge(
  env: Env, source: Source, articles: NewArticle[], created: Set<number>, users: UserRules[], now: number, since: number,
) {
  const keywords = new Map<string, string | null>();
  const candidates: Candidate[] = [];
  for (const { userId, settings } of users) {
    const start = now - settings.windowMinutes * MINUTE;
    const mine = new Map<number, string | null>();
    for (const { item, clusterId, publishedAt } of articles) {
      if (publishedAt >= start) mine.set(clusterId, mine.get(clusterId) ?? criticalMatch(item.title, source.lang, settings));
    }
    // Az önce açılan olayda tek kaynak vardır; kritik değilse bakmaya gerek yok.
    const needed = source.lang === "tr" ? settings.minSourcesTr : settings.minSourcesEn;
    for (const [clusterId, keyword] of mine) {
      if (!keyword && needed !== 1 && created.has(clusterId)) continue;
      keywords.set(`${userId}:${clusterId}`, keyword);
      candidates.push({ userId, clusterId, since: start });
    }
  }

  const rules = new Map(users.map(({ userId, settings }) => [userId, settings]));
  for (const standing of await refreshClusters(env.DB, candidates, since)) {
    const { user_id: userId, cluster_id: clusterId, state, critical } = standing;
    const keyword = keywords.get(`${userId}:${clusterId}`) ?? null;
    // Karar bir kez verilir; yalnızca sonradan kritik olan haber yeniden değerlendirilir.
    if (state === "pending" || state === "sent") continue;
    if (state && (!keyword || critical)) continue;
    const story = { lang: standing.lang, sourceCount: standing.sources, keyword };
    const settings = rules.get(userId)!;
    if (!decide(story, settings, now, 0)) continue;
    const sentToday = await sentSince(env.DB, userId, startOfDayInIstanbul(now));
    await saveDecision(env.DB, userId, clusterId, decide(story, settings, now, sentToday)!, now);
  }
}

async function deliver(env: Env, pending: PendingNotice[]) {
  for (const notice of pending) {
    const { delivered } = await sendNotice(env, notice.user_id, {
      title: notice.critical ? "Kritik gelişme" : "Önemli gelişme",
      body: `${await noticeTitle(env, notice)}\n${notice.critical ? (SOURCES.find((s) => s.id === notice.source_id)?.name ?? "") : notice.reason}`,
      url: notice.url,
      tag: `olay-${notice.cluster_id}`,
      urgent: notice.critical === 1,
    });
    if (delivered > 0) await setState(env.DB, notice.user_id, notice.cluster_id, "sent");
    else if (notice.attempts >= MAX_ATTEMPTS) await setState(env.DB, notice.user_id, notice.cluster_id, "failed");
  }
}

/** Zamanlanmış görevin her dakikalık turu. */
export async function runMinute(env: Env, time: number) {
  const { users, states } = await loadRound(env.DB);
  const marks: Statement[] = [];
  const fail = (source: Source, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error("kaynak", source.id, message);
    marks.push(markFailure(env.DB, source.id, time, message));
  };

  const downloads = await Promise.all(
    sourcesForMinute(time).map((source) =>
      download(source, states.get(source.id)).catch((error: unknown) => fail(source, error)),
    ),
  );
  const feeds = downloads.filter((feed) => feed !== undefined);
  const changed = feeds.filter((feed) => feed.entries.length > 0);
  const known = await knownKeys(
    env.DB,
    changed.map(({ source, entries }) => ({ sourceId: source.id, keys: entries.map((entry) => entry.key) })),
  );

  // Kayıt sırayla: aynı olay iki kaynakta aynı anda çıkarsa ikincisi birincisini görebilsin.
  for (const feed of feeds) {
    try {
      const position = changed.indexOf(feed);
      const items = position < 0 ? [] : newItems(feed.entries, known[position]!, time);
      if (items.length > 0) await store(env, feed.source, items, users, time);
      // Kayıt başarılı olmadan etag saklanmaz; yoksa yarım kalan haberler bir daha okunmaz.
      marks.push(markSuccess(env.DB, feed.source.id, time, feed.etag, feed.modified));
    } catch (error) {
      fail(feed.source, error);
    }
  }

  await deliver(env, await finishRound(env.DB, marks));
  if (Math.floor(time / MINUTE) % 1440 === 0) await deleteOlderThan(env.DB, time - KEEP_DAYS * DAY);
}
