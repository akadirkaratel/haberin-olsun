import { plain, type FeedItem } from "./parse.ts";

const MAX_TITLE = 140;
const MAX_SUMMARY = 280;

function cut(text: string, max: number): [string, string] {
  if (text.length <= max) return [text, ""];
  const space = text.lastIndexOf(" ", max - 1);
  const end = space > max / 2 ? space : max - 1;
  return [`${text.slice(0, end)}…`, text.slice(end).trim()];
}

/** Telegram'ın herkese açık kanallar için sunduğu web önizlemesini (t.me/s/kanal) okur. Önizleme yoksa null. */
export function parseTelegram(html: string): FeedItem[] | null {
  const blocks = html.split('data-post="').slice(1);
  if (blocks.length === 0) return null;
  const items: FeedItem[] = [];
  for (const block of blocks) {
    const url = `https://t.me/${block.slice(0, block.indexOf('"'))}`;
    const start = block.indexOf('js-message_text"');
    if (start < 0) continue; // Yazısız görsel ya da video
    const raw = block.slice(block.indexOf(">", start) + 1, block.indexOf("</div>", start));
    const lines = raw.split(/<br\s*\/?>/).map(plain).filter(Boolean);
    if (lines.length === 0) continue;
    // Gönderinin başlığı yoktur; ilk satırı başlık olur.
    const [title, rest] = cut(lines[0]!, MAX_TITLE);
    const [summary] = cut([rest, ...lines.slice(1)].filter(Boolean).join(" "), MAX_SUMMARY);
    const image = /(?:photo_wrap|video_thumb)[^>]*?background-image:url\('(https:[^']+)'/.exec(block)?.[1] ?? null;
    const date = Date.parse(/<time datetime="([^"]+)"/.exec(block)?.[1] ?? "");
    items.push({ key: url, url, title, summary, image, publisher: null, publishedAt: Number.isNaN(date) ? null : date });
  }
  return items;
}
