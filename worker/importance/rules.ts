import type { Lang } from "../feeds/sources.ts";
import type { Settings } from "../settings.ts";
import { normalize } from "./cluster.ts";

const QUAKE = /\b(deprem|earthquake|quake)/;

/** Başlıktaki deprem büyüklüğü; yoksa null. */
export function magnitude(normalized: string): number | null {
  const match =
    /\b(\d(?:[.,]\d)?) (?:buyuklu|siddetin|magnitude)/.exec(normalized) ??
    /\bmagnitude (?:of )?(\d(?:[.,]\d)?)/.exec(normalized) ??
    /\b(\d[.,]\d)\b/.exec(normalized);
  return match ? Number(match[1]!.replace(",", ".")) : null;
}

/** Tek kaynağın yettiği kritik haberler. Eşleşen kelimeyi döndürür. */
export function criticalMatch(title: string, lang: Lang, settings: Settings): string | null {
  const text = normalize(title, lang);
  for (const keyword of settings.criticalKeywords) {
    const key = normalize(keyword, "tr");
    if (!key) continue;
    if (QUAKE.test(key)) {
      // "Deprem konutları" gibi başlıklar elensin diye büyüklük aranır.
      const size = ` ${text}`.includes(` ${key}`) ? magnitude(text) : null;
      if (size !== null && size >= settings.minMagnitude) return keyword;
    } else if (` ${text}`.includes(` ${key}`)) {
      return keyword;
    }
  }
  return null;
}

const istanbul = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function minutesInIstanbul(time: number): number {
  const [hour, minute] = istanbul.format(time).split(":").map(Number);
  return hour! * 60 + minute!;
}

export function startOfDayInIstanbul(time: number): number {
  return Math.floor(time / 60_000) * 60_000 - minutesInIstanbul(time) * 60_000;
}

function toMinutes(clock: string): number {
  const [hour, minute] = clock.split(":").map(Number);
  return hour! * 60 + minute!;
}

export function isQuiet(time: number, settings: Settings): boolean {
  if (!settings.quietEnabled) return false;
  const now = minutesInIstanbul(time);
  const start = toMinutes(settings.quietStart);
  const end = toMinutes(settings.quietEnd);
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

export type State = "pending" | "observed" | "quiet" | "limit";

export interface Decision {
  state: State;
  reason: string;
  critical: boolean;
}

export interface Story {
  lang: Lang;
  sourceCount: number;
  keyword: string | null;
}

/** Önemsizse null; önemliyse ne yapılacağı. */
export function decide(story: Story, settings: Settings, time: number, sentToday: number): Decision | null {
  const needed = story.lang === "tr" ? settings.minSourcesTr : settings.minSourcesEn;
  const critical = story.keyword !== null;
  if (!critical && story.sourceCount < needed) return null;

  const reason = critical ? `Kritik kelime: ${story.keyword}` : `${story.sourceCount} kaynak`;
  let state: State = "pending";
  if (settings.mode === "observe") state = "observed";
  else if (!critical && isQuiet(time, settings)) state = "quiet";
  else if (!critical && sentToday >= settings.dailyLimit) state = "limit";
  return { state, reason, critical };
}
