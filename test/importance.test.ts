import { describe, expect, test } from "vitest";
import { StoryIndex, tokenize } from "../worker/importance/cluster.ts";
import { criticalMatch, decide, isQuiet, startOfDayInIstanbul } from "../worker/importance/rules.ts";
import { DEFAULT_SETTINGS, mergeSettings } from "../worker/settings.ts";

function same(a: string, b: string, lang: "tr" | "en"): boolean {
  const index = new StoryIndex();
  index.add(1, tokenize(b, lang));
  return index.find(tokenize(a, lang)) === 1;
}

describe("aynı olayı eşleştirme", () => {
  test.each([
    ["tr", "Merkez Bankası faiz kararını açıkladı", "Merkez Bankası politika faizini yüzde 30'a indirdi"],
    ["tr", "Balıkesir'de fabrikada patlama: 5 ölü", "Balıkesir'deki fabrika patlamasında 5 kişi öldü"],
    ["en", "Egypt building collapse kills 12 in Assiut", "At least 12 killed as building collapses in Egypt's Assiut"],
  ] as const)("%s: %s", (lang, a, b) => expect(same(a, b, lang)).toBe(true));

  test.each([
    ["tr", "Cumhurbaşkanı Erdoğan: Türkiye Yüzyılı KAAN ile yükselecek", "Cumhurbaşkanı Erdoğan, Guterres ile telefonda görüştü"],
    ["tr", "İstanbul'da trafik kazası: 2 yaralı", "Ankara'da trafik kazası: 3 yaralı"],
    ["en", "Trump says new tariffs will start in January", "Trump meets Israeli leader in Florida"],
  ] as const)("ayrı kalır, %s: %s", (lang, a, b) => expect(same(a, b, lang)).toBe(false));
});

describe("kritik kelimeler", () => {
  const match = (title: string, lang: "tr" | "en" = "tr") => criticalMatch(title, lang, DEFAULT_SETTINGS);
  test("büyük deprem", () => {
    expect(match("Marmara Denizi'nde 5,8 büyüklüğünde deprem")).toBe("deprem");
    expect(match("DEPREM: Van'da 6.1 büyüklüğünde sarsıntı")).toBe("deprem");
    expect(match("Magnitude 7 earthquake strikes Japan", "en")).toBe("earthquake");
    expect(match("7.2-magnitude earthquake hits Chile", "en")).toBe("earthquake");
  });
  test("küçük deprem ve deprem konulu haber", () => {
    expect(match("Muğla'da 3,9 büyüklüğünde deprem")).toBeNull();
    expect(match("Deprem konutlarında 200 bininci anahtar teslimi")).toBeNull();
    expect(match("2004 tsunamisinde ölenler anıldı")).toBeNull();
  });
  test("diğerleri", () => {
    expect(match("Japonya'da tsunami uyarısı yapıldı")).toBe("tsunami uyarısı");
    expect(match("İki ülke arasında savaş ilanı")).toBe("savaş ilan");
  });
});

describe("bildirim kararı", () => {
  const live = mergeSettings({ mode: "live" });
  const noon = Date.parse("2026-12-25T09:00:00Z");
  const night = Date.parse("2026-12-25T21:30:00Z"); // İstanbul 00.30
  const story = { lang: "tr", sourceCount: 3, keyword: null } as const;

  test("kaynak sayısı", () => {
    expect(decide({ ...story, sourceCount: 2 }, live, noon, 0)).toBeNull();
    expect(decide({ ...story, lang: "en", sourceCount: 2 }, live, noon, 0)?.state).toBe("pending");
    expect(decide(story, live, noon, 0)?.state).toBe("pending");
  });
  test("deneme modu, gece ve günlük sınır", () => {
    expect(decide(story, DEFAULT_SETTINGS, noon, 0)?.state).toBe("observed");
    expect(decide(story, live, night, 0)?.state).toBe("quiet");
    expect(decide(story, live, noon, 8)?.state).toBe("limit");
  });
  test("kritik haber gece ve sınırı aşar", () => {
    expect(decide({ ...story, sourceCount: 1, keyword: "deprem" }, live, night, 8)).toMatchObject({ state: "pending", critical: true });
  });
  test("saatler İstanbul'a göre", () => {
    expect(isQuiet(Date.parse("2026-12-25T03:59:00Z"), live)).toBe(true);
    expect(isQuiet(Date.parse("2026-12-25T04:00:00Z"), live)).toBe(false);
    expect(startOfDayInIstanbul(night)).toBe(Date.parse("2026-12-25T21:00:00Z"));
  });
});

test("geçersiz ayarlar eldekini korur", () => {
  const merged = mergeSettings({ mode: "x", dailyLimit: null, quietStart: "25:00", minSourcesTr: 0, criticalKeywords: [" sel ", "", 5] });
  expect(merged).toEqual({ ...DEFAULT_SETTINGS, criticalKeywords: ["sel"] });
});
