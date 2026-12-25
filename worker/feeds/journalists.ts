import {
  addFollow, addJournalist, deleteOldPosts, findJournalist, insertPosts, nextJournalist, saveJournalistState, type Journalist, type JournalistKind,
} from "../db/journalists.ts";
import type { Env } from "../env.ts";
import { parseAuthorPage } from "./author-page.ts";
import { newsSearchUrl, parseBing } from "./bing.ts";
import type { FeedItem } from "./parse.ts";
import { isFeed, readFeed, request, type FeedResult, type FeedState } from "./read.ts";
import { parseTelegram } from "./telegram.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const KEEP_DAYS = 30;
const RECHECK_MINUTES = 15;

/** Kullanıcıya gösterilecek hata. */
export class FollowError extends Error {}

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

function read({ name, kind, feed_url: url }: Pick<Journalist, "name" | "kind" | "feed_url">, state?: FeedState): Promise<FeedResult> {
  if (kind === "haber") return readFeed(newsSearchUrl(name), state, parseBing);
  if (kind === "yazi") return readFeed(url, state, (html) => parseAuthorPage(html, new URL(url)));
  if (kind === "telegram") return readFeed(url, state, parseTelegram);
  return readFeed(url, state);
}

async function resolve(address: string): Promise<{ kind: JournalistKind; url: string }> {
  const text = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  if (!URL.canParse(text)) throw new FollowError("Adres geçersiz");
  const page = new URL(text);
  if (/^(www\.)?t(elegram)?\.me$/.test(page.hostname)) {
    const channel = /^\/(?:s\/)?(\w{4,})/.exec(page.pathname)?.[1];
    if (!channel) throw new FollowError("Telegram kanalının adresi geçersiz");
    return { kind: "telegram", url: `https://t.me/s/${channel}` };
  }
  if (/^(www\.|mobile\.)?(x|twitter)\.com$/.test(page.hostname)) {
    const handle = /^\/@?(\w{1,15})\/?$/.exec(page.pathname)?.[1];
    if (!handle) throw new FollowError("X profilinin adresi geçersiz");
    return { kind: "x", url: `https://x.com/${handle}` };
  }
  const kind = isYouTube(page) ? "youtube" : "rss";
  const channel = isYouTube(page) && /^\/channel\/(UC[\w-]{22})/.exec(page.pathname)?.[1];
  if (channel) return { kind, url: `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}` };

  // Çerez, Avrupa'dan açılan YouTube'un çerez onayı sayfasına yönlendirmesini önler.
  const response = await request(page.toString(), kind === "youtube" ? { cookie: "SOCS=CAI" } : {}).catch(() => null);
  if (!response?.ok) throw new FollowError(`Adres açılamadı${response ? ` (HTTP ${response.status})` : ""}`);
  const body = await response.text();
  if (isFeed(body)) return { kind, url: page.toString() };
  const final = new URL(response.url || page);
  const feed = discoverFeed(body, final);
  if (feed) return { kind, url: feed };
  if (kind === "youtube") throw new FollowError("Bu adreste bir YouTube kanalı bulunamadı");
  if (parseAuthorPage(body, final)) return { kind: "yazi", url: final.toString() };
  throw new FollowError("Bu sayfada izlenebilecek bir yazı listesi bulunamadı. Yazarın kendi sayfasının adresini dene ya da adresi boş bırak.");
}

async function store(env: Env, id: number, items: FeedItem[], now: number) {
  const oldest = now - KEEP_DAYS * DAY;
  const posts = items
    .filter((item) => (item.publishedAt ?? now) >= oldest)
    .map((item) => ({ ...item, publishedAt: Math.min(item.publishedAt ?? now, now) }));
  if (posts.length > 0) await insertPosts(env.DB, id, posts);
}

/** Gazeteci ekler ve haberlerini hemen okur. Adres verilmezse adının geçtiği haberler izlenir. */
export async function follow(env: Env, userId: number, name: string, address: string, now: number) {
  const { kind, url } = address ? await resolve(address) : { kind: "haber" as const, url: `haber:${name}` };
  const existing = await findJournalist(env.DB, url);
  if (existing !== null) {
    if (await addFollow(env.DB, userId, existing, name)) return;
    throw new FollowError("Bu gazeteci ya da adres zaten ekli");
  }
  let result: FeedResult | null = null;
  let failure: string | null = null;
  if (kind !== "x") try {
    result = await read({ name, kind, feed_url: url });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    // Bing ve YouTube akışları ara sıra yanıt vermez; adres doğru olduğundan sonra yeniden denenir.
    if (kind !== "haber" && kind !== "youtube") throw new FollowError(`Akış okunamadı (${failure})`);
  }
  const id = await addJournalist(env.DB, name, kind, url);
  await addFollow(env.DB, userId, id, name);
  if (result?.items) await store(env, id, result.items, now);
  await saveJournalistState(env.DB, id, now, result, failure);
}

/** Sırası gelen tek gazeteciyi okur. Ayrı zamanlanmış görevdir; böylece kendi 10 ms işlemci süresi olur. */
export async function runJournalists(env: Env, now: number) {
  const journalist = await nextJournalist(env.DB, now - RECHECK_MINUTES * MINUTE);
  if (!journalist) return;
  try {
    const result = await read(journalist, journalist);
    if (result.items) await store(env, journalist.id, result.items, now);
    await saveJournalistState(env.DB, journalist.id, now, result, null);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("gazeteci", journalist.id, message);
    await saveJournalistState(env.DB, journalist.id, now, null, message);
  }
  await deleteOldPosts(env.DB, now - KEEP_DAYS * DAY);
}
