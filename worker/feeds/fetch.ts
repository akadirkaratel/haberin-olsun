import {
  claimPending, createCluster, deleteOlderThan, insertArticles, knownKeys, loadSettings, markFailure, markSuccess,
  MAX_ATTEMPTS, recentTokens, refreshCluster, saveDecision, sentSince, setState, sourceStates,
  type NewArticle, type SourceState,
} from "../db/queries.ts";
import type { Env } from "../env.ts";
import { StoryIndex, tokenize } from "../importance/cluster.ts";
import { criticalMatch, decide, startOfDayInIstanbul } from "../importance/rules.ts";
import { sendNotice } from "../push/send.ts";
import type { Settings } from "../settings.ts";
import { parseFeed } from "./parse.ts";
import { SOURCES, sourcesForMinute, type Source } from "./sources.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const KEEP_DAYS = 30;

async function collect(env: Env, source: Source, state: SourceState | undefined, settings: Settings, now: number) {
  const headers = new Headers({
    accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
    "user-agent": "Mozilla/5.0 (compatible; HaberinOlsun/1.0; kisisel RSS okuyucu)",
  });
  if (state?.etag) headers.set("if-none-match", state.etag);
  if (state?.last_modified) headers.set("if-modified-since", state.last_modified);

  const response = await fetch(source.url, { headers, signal: AbortSignal.timeout(10_000) });
  if (response.status === 304) {
    await markSuccess(env.DB, source.id, now, state?.etag ?? null, state?.last_modified ?? null);
    return;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const items = parseFeed(await response.text());
  if (items.length === 0) throw new Error("Akışta haber bulunamadı");

  const known = await knownKeys(env.DB, source.id, items.map((item) => item.key));
  const seen = new Set<string>();
  const oldest = now - KEEP_DAYS * DAY;
  const fresh = items.filter((item) => {
    if (known.has(item.key) || seen.has(item.key) || (item.publishedAt ?? now) < oldest) return false;
    seen.add(item.key);
    return true;
  });
  if (fresh.length > 0) await store(env, source, fresh, settings, now);
  // Kayıt başarılı olmadan etag saklanmaz; yoksa yarım kalan haberler bir daha okunmaz.
  await markSuccess(env.DB, source.id, now, response.headers.get("etag"), response.headers.get("last-modified"));
}

async function store(env: Env, source: Source, items: ReturnType<typeof parseFeed>, settings: Settings, now: number) {
  const since = now - settings.windowMinutes * MINUTE;
  const index = new StoryIndex();
  for (const { clusterId, tokens } of await recentTokens(env.DB, source.lang, since)) index.add(clusterId, tokens);
  const articles: NewArticle[] = [];
  const touched = new Map<number, string | null>();

  for (const item of items) {
    const publishedAt = Math.min(item.publishedAt ?? now, now);
    const tokens = tokenize(item.title, source.lang);
    const recent = publishedAt >= since;
    let clusterId = recent ? index.find(tokens) : null;
    clusterId ??= await createCluster(env.DB, source, item, now);
    articles.push({ item, publishedAt, tokens, clusterId });
    if (recent) {
      index.add(clusterId, tokens);
      touched.set(clusterId, touched.get(clusterId) ?? criticalMatch(item.title, source.lang, settings));
    }
  }
  await insertArticles(env.DB, source, articles);

  for (const [clusterId, keyword] of touched) {
    const cluster = await refreshCluster(env.DB, clusterId, since);
    // Karar bir kez verilir; yalnızca sonradan kritik olan haber yeniden değerlendirilir.
    if (!cluster || cluster.state === "pending" || cluster.state === "sent") continue;
    if (cluster.state && (!keyword || cluster.critical)) continue;
    const sentToday = await sentSince(env.DB, startOfDayInIstanbul(now));
    const decision = decide({ lang: cluster.lang, sourceCount: cluster.source_count, keyword }, settings, now, sentToday);
    if (decision) await saveDecision(env.DB, clusterId, decision, now);
  }
}

async function deliver(env: Env) {
  const names = new Map(SOURCES.map((source) => [source.id, source.name]));
  for (const cluster of await claimPending(env.DB)) {
    const { delivered } = await sendNotice(env, {
      title: cluster.critical ? "Kritik gelişme" : "Önemli gelişme",
      body: `${cluster.title}\n${cluster.critical ? (names.get(cluster.source_id) ?? "") : cluster.reason}`,
      url: cluster.url,
      tag: `olay-${cluster.id}`,
      urgent: cluster.critical === 1,
    });
    if (delivered > 0) await setState(env.DB, cluster.id, "sent");
    else if (cluster.attempts >= MAX_ATTEMPTS) await setState(env.DB, cluster.id, "failed");
  }
}

/** Zamanlanmış görevin her dakikalık turu. */
export async function runMinute(env: Env, time: number) {
  const settings = await loadSettings(env.DB);
  const states = await sourceStates(env.DB);
  // Sırayla: aynı olay iki kaynakta aynı anda çıkarsa ikincisi birincisini görebilsin.
  for (const source of sourcesForMinute(time)) {
    try {
      await collect(env, source, states.get(source.id), settings, time);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("kaynak", source.id, message);
      await markFailure(env.DB, source.id, time, message);
    }
  }
  await deliver(env);
  if (Math.floor(time / MINUTE) % 1440 === 0) await deleteOlderThan(env.DB, time - KEEP_DAYS * DAY);
}
