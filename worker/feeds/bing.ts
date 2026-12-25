import { parseEntry, plain, scanFeed, tag, type FeedItem } from "./parse.ts";
import { isFeed } from "./read.ts";

/** Adın geçtiği haberler, en yenisi önce. Bing bu akışı kişisel RSS okuyucular için sunar. */
export function newsSearchUrl(name: string): string {
  const query = new URLSearchParams({
    q: `"${name.replaceAll('"', "")}"`, format: "rss", setlang: "tr", cc: "TR", qft: 'sortbydate="1"',
  });
  return `https://www.bing.com/news/search?${query}`;
}

export function parseBing(xml: string): FeedItem[] | null {
  if (!isFeed(xml)) return null;
  return scanFeed(xml).flatMap((entry) => {
    // Bağlantı Bing'in yönlendirmesidir ve her aramada değişir; haberin adresi içindedir.
    const target = new URL(entry.key).searchParams.get("url") ?? entry.key;
    const item = /^https?:\/\//.test(target) ? parseEntry({ ...entry, key: target }) : null;
    if (!item) return [];
    const image = plain(tag(entry.block, "News:Image")).replace(/^http:/, "https:");
    return [{
      ...item,
      publisher: plain(tag(entry.block, "News:Source")) || null,
      image: image.startsWith("https://www.bing.com/") ? `${image}&w=240&h=240&c=14` : null,
    }];
  });
}
