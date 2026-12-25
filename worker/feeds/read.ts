import { parseFeed, type FeedItem } from "./parse.ts";

export interface FeedState {
  etag: string | null;
  last_modified: string | null;
}

export interface FeedResult extends FeedState {
  /** null: son okumadan beri değişmemiş. */
  items: FeedItem[] | null;
}

export async function request(url: string, headers: HeadersInit = {}): Promise<Response> {
  const all = new Headers(headers);
  all.set("user-agent", "Mozilla/5.0 (compatible; HaberinOlsun/1.0; kisisel RSS okuyucu)");
  return fetch(url, { headers: all, signal: AbortSignal.timeout(10_000) });
}

export const isFeed = (text: string) => /<(rss|feed|rdf:RDF)[\s>]/.test(text.slice(0, 3000));

const parseXml = (text: string) => (isFeed(text) ? parseFeed(text) : null);

/** Akışı okur; değişmediyse sunucu gövdeyi hiç göndermez. */
export async function readFeed(url: string, state?: FeedState, parse: (text: string) => FeedItem[] | null = parseXml): Promise<FeedResult> {
  const headers = new Headers({ accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" });
  if (state?.etag) headers.set("if-none-match", state.etag);
  if (state?.last_modified) headers.set("if-modified-since", state.last_modified);

  const response = await request(url, headers);
  if (response.status === 304) {
    return { items: null, etag: state?.etag ?? null, last_modified: state?.last_modified ?? null };
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const items = parse(await response.text());
  if (!items) throw new Error("Yanıt bir haber akışı değil");
  return {
    items,
    etag: response.headers.get("etag"),
    last_modified: response.headers.get("last-modified"),
  };
}
