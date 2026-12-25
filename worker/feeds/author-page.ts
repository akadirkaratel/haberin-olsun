import { plain, type FeedItem } from "./parse.ts";

const MAX_POSTS = 20;
const MONTHS = ["ocak", "subat", "mart", "nisan", "mayis", "haziran", "temmuz", "agustos", "eylul", "ekim", "kasim", "aralik"];

/** Başlık ile adresteki hâlini karşılaştırmak için: yalnızca sade harf ve rakamlar kalır. */
const letters = (text: string) =>
  text.toLocaleLowerCase("tr").replaceAll("ı", "i").normalize("NFD").replace(/[^a-z0-9]/g, "");

/** Günün Türkiye saatiyle öğlesi; sayfalar saat vermez. */
function noon(year: string, month: string | number, day: string): number {
  return Date.parse(`${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}T12:00:00+03:00`);
}

/** 2026-12-25 (adreste), 25.12.2026, 25 Aralık 2026 ya da Aralık 25, 2026. */
function findDate(path: string, text: string): number | null {
  const iso = /\/(20\d\d)-(\d\d)-(\d\d)(?:\/|$)/.exec(path);
  if (iso) return noon(iso[1]!, iso[2]!, iso[3]!);
  const dotted = /\b(\d{1,2})[./](\d{1,2})[./](20\d\d)\b/.exec(text);
  if (dotted) return noon(dotted[3]!, dotted[2]!, dotted[1]!);
  const named = /(\d{1,2}) (\p{L}+) (20\d\d)/u.exec(text);
  const reversed = /(\p{L}+) (\d{1,2}),? (20\d\d)/u.exec(text);
  for (const [name, day, year] of [[named?.[2], named?.[1], named?.[3]], [reversed?.[1], reversed?.[2], reversed?.[3]]]) {
    const month = MONTHS.indexOf(letters(name ?? "")) + 1;
    if (month > 0) return noon(year!, month, day!);
  }
  return null;
}

/**
 * RSS'i olmayan yazar sayfasındaki yazılar: adresi sayfanın adresiyle başlayan, tarihi olan
 * ve metninde adresindeki başlığı taşıyan bağlantılar. Böyle bağlantı yoksa null.
 */
export function parseAuthorPage(html: string, page: URL, now = Date.now()): FeedItem[] | null {
  const base = `${page.pathname.replace(/\/+$/, "")}/`;
  if (base === "/") return null;
  const items = new Map<string, FeedItem>();
  const open = /<a\b[^>]*?\bhref="([^"#?]+)"[^>]*>/g;
  for (let match = open.exec(html); match && items.size < MAX_POSTS; match = open.exec(html)) {
    if (!match[1]!.includes(base) || !URL.canParse(match[1]!, page)) continue;
    const url = new URL(match[1]!, page);
    const end = html.indexOf("</a>", open.lastIndex);
    if (url.host !== page.host || !url.pathname.startsWith(base) || end < 0) continue;

    const slug = letters(url.pathname.replace(/\/+$/, "").split("/").at(-1)!);
    const parts = html.slice(open.lastIndex, end).replace(/<!--[\s\S]*?-->/g, "").split(/<[^>]*>/).map(plain).filter(Boolean);
    const title = parts.find((part) => letters(part).length >= 4 && slug.startsWith(letters(part)));
    const day = findDate(url.pathname, parts.join(" "));
    if (!title || day === null || Number.isNaN(day)) continue;

    const summary = parts.slice(parts.indexOf(title) + 1).find((part) => part.length >= 40) ?? "";
    const item = {
      key: url.href, url: url.href, title, image: null, publisher: null,
      summary: summary.length > 280 ? `${summary.slice(0, 279).trimEnd()}…` : summary,
      // Bugünün yazısı ilk görüldüğü saatle kaydedilir.
      publishedAt: now >= day - 720 * 60_000 && now < day + 720 * 60_000 ? now : day,
    };
    if (!items.get(url.href)?.summary) items.set(url.href, item);
  }
  return items.size > 0 ? [...items.values()] : null;
}
