import {
  addFollow, addJournalist, deleteOldPosts, findJournalist, insertPosts, nextJournalist, saveJournalistState, type Journalist, type JournalistKind,
} from "../db/journalists.ts";
import type { Env } from "../env.ts";
import type { FeedItem } from "./parse.ts";
import { isFeed, readFeed, request, type FeedResult, type FeedState } from "./read.ts";
import { parseTelegram } from "./telegram.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const KEEP_DAYS = 30;
const RECHECK_MINUTES = 15;

/** Kullanıcıya gösterilecek hata. */
export class FollowError extends Error {}

/** Adının geçtiği son bir haftanın haberleri; site verilirse yalnızca oradakiler. */
export function newsFeedUrl(name: string, site?: string): string {
  const query = new URLSearchParams({
    q: `"${name.replaceAll('"', "")}"${site ? ` site:${site}` : ""} when:7d`, hl: "tr", gl: "TR", ceid: "TR:tr",
  });
  return `https://news.google.com/rss/search?${query}`;
}

const isYouTube = (url: URL) => /^(www\.|m\.)?youtube\.com$/.test(url.hostname);
const withoutSlash = (path: string) => path.replace(/\/+$/, "");

/** Sayfanın kendi akışını bulur. Yazar sayfasındaki tüm siteye ait akış, yanlış haber getireceği için kabul edilmez. */
export function discoverFeed(html: string, page: URL): string | null {
  for (const [link] of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/type=["']application\/(rss|atom)\+xml/i.test(link)) continue;
    const href = /href=["']([^"']+)/i.exec(link)?.[1]?.replaceAll("&amp;", "&");
    if (!href || !URL.canParse(href, page)) continue;
    const feed = new URL(href, page);
    if (isYouTube(page) ? isYouTube(feed) : feed.host === page.host &&
      `${feed.pathname}/`.startsWith(`${withoutSlash(page.pathname)}/`) && !feed.pathname.includes("/comments")) {
      return feed.toString();
    }
  }
  return null;
}

const read = (kind: JournalistKind, url: string, state?: FeedState) =>
  kind === "telegram" ? readFeed(url, state, parseTelegram) : readFeed(url, state);

async function resolve(name: string, address: string): Promise<{ kind: JournalistKind; url: string }> {
  const text = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  if (!URL.canParse(text)) throw new FollowError("Adres geçersiz");
  const page = new URL(text);
  if (/^(www\.)?t(elegram)?\.me$/.test(page.hostname)) {
    const channel = /^\/(?:s\/)?(\w{4,})/.exec(page.pathname)?.[1];
    if (!channel) throw new FollowError("Telegram kanalının adresi geçersiz");
    return { kind: "telegram", url: `https://t.me/s/${channel}` };
  }
  const kind = isYouTube(page) ? "youtube" : "rss";
  const channel = isYouTube(page) && /^\/channel\/(UC[\w-]{22})/.exec(page.pathname)?.[1];
  if (channel) return { kind, url: `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}` };

  // Çerez, Avrupa'dan açılan YouTube'un çerez onayı sayfasına yönlendirmesini önler.
  const response = await request(page.toString(), kind === "youtube" ? { cookie: "SOCS=CAI" } : {}).catch(() => null);
  if (!response?.ok) throw new FollowError(`Adres açılamadı${response ? ` (HTTP ${response.status})` : ""}`);
  const body = await response.text();
  if (isFeed(body)) return { kind, url: page.toString() };
  const feed = discoverFeed(body, new URL(response.url || page));
  if (feed) return { kind, url: feed };
  if (kind === "youtube") throw new FollowError("Bu adreste bir YouTube kanalı bulunamadı");
  // Kendi akışı olmayan sitelerdeki yazıları Google Haberler'den bulunur.
  return { kind: "yazi", url: newsFeedUrl(name, page.hostname.replace(/^www\./, "")) };
}

async function store(env: Env, journalist: Pick<Journalist, "id" | "kind">, items: FeedItem[], now: number) {
  const oldest = now - KEEP_DAYS * DAY;
  const posts = items
    .filter((item) => (item.publishedAt ?? now) >= oldest)
    .map((item) => {
      const publishedAt = Math.min(item.publishedAt ?? now, now);
      if (journalist.kind !== "haber" && journalist.kind !== "yazi") return { ...item, publishedAt };
      // Google Haberler başlığın sonuna yayının adını ekler, özete de başlığı yeniden yazar.
      const suffix = ` - ${item.publisher}`;
      const title = item.publisher && item.title.endsWith(suffix) ? item.title.slice(0, -suffix.length) : item.title;
      return { ...item, title, summary: "", publishedAt };
    });
  if (posts.length > 0) await insertPosts(env.DB, journalist.id, posts);
}

/** Gazeteci ekler ve haberlerini hemen okur. Adres verilmezse adının geçtiği haberler izlenir. */
export async function follow(env: Env, userId: number, name: string, address: string, now: number) {
  const { kind, url } = address ? await resolve(name, address) : { kind: "haber" as const, url: newsFeedUrl(name) };
  const existing = await findJournalist(env.DB, url);
  if (existing !== null) {
    if (await addFollow(env.DB, userId, existing, name)) return;
    throw new FollowError("Bu gazeteci ya da adres zaten ekli");
  }
  let result: FeedResult | null = null;
  let failure: string | null = null;
  try {
    result = await read(kind, url);
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    // Google ve YouTube akışları ara sıra yanıt vermez; adres doğru olduğundan sonra yeniden denenir.
    if (kind === "rss" || kind === "telegram") throw new FollowError(`Akış okunamadı (${failure})`);
  }
  const id = await addJournalist(env.DB, name, kind, url);
  await addFollow(env.DB, userId, id, name);
  if (result?.items) await store(env, { id, kind }, result.items, now);
  await saveJournalistState(env.DB, id, now, result, failure);
}

/** Sırası gelen tek gazeteciyi okur. Ayrı zamanlanmış görevdir; böylece kendi 10 ms işlemci süresi olur. */
export async function runJournalists(env: Env, now: number) {
  const journalist = await nextJournalist(env.DB, now - RECHECK_MINUTES * MINUTE);
  if (!journalist) return;
  try {
    const result = await read(journalist.kind, journalist.feed_url, journalist);
    if (result.items) await store(env, journalist, result.items, now);
    await saveJournalistState(env.DB, journalist.id, now, result, null);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("gazeteci", journalist.id, message);
    await saveJournalistState(env.DB, journalist.id, now, null, message);
  }
  await deleteOldPosts(env.DB, now - KEEP_DAYS * DAY);
}
