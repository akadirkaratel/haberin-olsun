export interface FeedItem {
  key: string;
  url: string;
  title: string;
  summary: string;
  image: string | null;
  /** RSS <source>: haberi yayımlayan yer (haber toplayan akışlarda). */
  publisher: string | null;
  publishedAt: number | null;
}

const MAX_ITEMS = 30;
const MAX_SUMMARY = 280;

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", ndash: "–", mdash: "—",
  uuml: "ü", Uuml: "Ü", ouml: "ö", Ouml: "Ö", ccedil: "ç", Ccedil: "Ç",
};

function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, body: string) => {
    if (body[0] !== "#") return ENTITIES[body] ?? whole;
    const code = body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Etiketin ham içeriği. Tam XML ayrıştırması yerine arama yapar: işlemci süresi 10 ms ile sınırlı. */
export function tag(block: string, name: string): string {
  let from = 0;
  for (;;) {
    const start = block.indexOf(`<${name}`, from);
    if (start < 0) return "";
    const after = block[start + name.length + 1];
    const open = block.indexOf(">", start);
    if (open < 0) return "";
    if (after !== ">" && after !== " " && after !== "\n" && after !== "\t") {
      from = open;
      continue;
    }
    if (block[open - 1] === "/") return "";
    const end = block.indexOf(`</${name}>`, open);
    return end < 0 ? "" : block.slice(open + 1, end).trim();
  }
}

/** CDATA'yı açar; CDATA değilse XML kaçışlarını çözer. */
function value(raw: string): string {
  if (!raw.startsWith("<![CDATA[")) return decode(raw);
  const end = raw.indexOf("]]>");
  return raw.slice(9, end < 0 ? undefined : end);
}

export function plain(raw: string): string {
  const html = value(raw).slice(0, 4000);
  return decode(html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function attribute(block: string, pattern: RegExp): string {
  return decode(pattern.exec(block)?.[1] ?? "");
}

function httpUrl(text: string): URL | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** URL nesnesi pahalıdır; adreslerin çoğu zaten bu sade biçimdedir ve olduğu gibi kalır. */
const SIMPLE_URL = /^https:\/\/[a-z0-9.-]+\/(?!.*\/\.)[\w\-/.,~]*$/;

/** Bağlantıyı doğrular, izleme parametrelerini atar: aynı haber ikinci kez kaydedilmesin. */
function cleanUrl(text: string): string | null {
  const link = text.trim();
  if (SIMPLE_URL.test(link)) return link;
  const url = httpUrl(link);
  if (!url) return null;
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_|at_)/.test(name)) url.searchParams.delete(name);
  }
  return url.toString();
}

export interface FeedEntry {
  key: string;
  block: string;
  atom: boolean;
}

/**
 * Akıştaki haberlerin yalnızca adreslerini çıkarır. Haberlerin çoğu zaten kayıtlıdır;
 * gerisi yalnızca yeni olanlar için parseEntry ile okunur. RSS 2.0, RSS 1.0 (RDF) ve Atom.
 */
export function scanFeed(xml: string): FeedEntry[] {
  const atom = !xml.includes("<item") && xml.includes("<entry");
  const name = atom ? "entry" : "item";
  const open = new RegExp(`<${name}[\\s>]`, "g");
  const entries: FeedEntry[] = [];
  while (entries.length < MAX_ITEMS) {
    const match = open.exec(xml);
    if (!match) break;
    const end = xml.indexOf(`</${name}>`, match.index);
    if (end < 0) break;
    const block = xml.slice(match.index, end);
    const link = atom
      ? attribute(block, /<link\b(?=[^>]*rel="alternate")[^>]*href="([^"]+)"/) || attribute(block, /<link\b[^>]*href="([^"]+)"/)
      : value(tag(block, "link"));
    const key = cleanUrl(link);
    if (key) entries.push({ key, block, atom });
    open.lastIndex = end;
  }
  return entries;
}

export function parseEntry({ key, block, atom }: FeedEntry): FeedItem | null {
  const title = plain(tag(block, "title"));
  if (!title) return null;
  const summary = plain(tag(block, atom ? "summary" : "description"));
  const image =
    value(tag(block, "image")) ||
    value(tag(block, "imageUrl")) ||
    // YouTube'da media:content videonun kendisidir; küçük görsel önce gelir.
    attribute(block, /<media:thumbnail\b[^>]*?\burl="([^"]+)"/) ||
    attribute(block, /<(?:media:content|enclosure)\b[^>]*?\b(?:url|href)="([^"]+)"/);
  const date = Date.parse(value(tag(block, atom ? "published" : "pubDate")) || value(tag(block, "updated")));

  return {
    key,
    url: key,
    title,
    summary: summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY - 1).trimEnd()}…` : summary,
    image: httpUrl(image)?.protocol === "https:" ? image.trim() : null,
    publisher: atom ? null : plain(tag(block, "source")) || null,
    publishedAt: Number.isNaN(date) ? null : date,
  };
}

export function parseFeed(xml: string): FeedItem[] {
  return scanFeed(xml).map(parseEntry).filter((item) => item !== null);
}
