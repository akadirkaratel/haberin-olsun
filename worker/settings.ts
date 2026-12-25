export interface Settings {
  /** observe: bildirim göndermeden kaydeder. live: gönderir. */
  mode: "observe" | "live";
  minSourcesTr: number;
  minSourcesEn: number;
  windowMinutes: number;
  criticalKeywords: string[];
  minMagnitude: number;
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  dailyLimit: number;
}

export const DEFAULT_SETTINGS: Settings = {
  mode: "observe",
  minSourcesTr: 3,
  minSourcesEn: 2,
  windowMinutes: 60,
  criticalKeywords: [
    "deprem", "tsunami uyarısı", "savaş ilan", "nükleer saldırı", "sıkıyönetim ilan", "olağanüstü hal ilan",
    "earthquake", "tsunami warning", "declares war", "nuclear strike", "declares martial law",
  ],
  minMagnitude: 5,
  quietEnabled: true,
  quietStart: "23:00",
  quietEnd: "07:00",
  dailyLimit: 8,
};

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Gelen değerleri doğrular; geçersiz alanlarda eldeki değeri korur. */
export function mergeSettings(input: unknown, base: Settings = DEFAULT_SETTINGS): Settings {
  const from = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const number = (key: keyof Settings, min: number, max: number): number => {
    const n = from[key];
    return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max ? n : (base[key] as number);
  };
  const clock = (key: "quietStart" | "quietEnd") =>
    typeof from[key] === "string" && CLOCK.test(from[key]) ? from[key] : base[key];
  const words = from.criticalKeywords;

  return {
    mode: from.mode === "observe" || from.mode === "live" ? from.mode : base.mode,
    minSourcesTr: Math.round(number("minSourcesTr", 1, 10)),
    minSourcesEn: Math.round(number("minSourcesEn", 1, 10)),
    windowMinutes: Math.round(number("windowMinutes", 15, 360)),
    minMagnitude: number("minMagnitude", 1, 10),
    dailyLimit: Math.round(number("dailyLimit", 0, 100)),
    quietEnabled: typeof from.quietEnabled === "boolean" ? from.quietEnabled : base.quietEnabled,
    quietStart: clock("quietStart"),
    quietEnd: clock("quietEnd"),
    criticalKeywords: Array.isArray(words)
      ? [...new Set(words.filter((w): w is string => typeof w === "string").map((w) => w.trim().slice(0, 60)))]
          .filter((w) => w.length >= 3)
          .slice(0, 50)
      : base.criticalKeywords,
  };
}
