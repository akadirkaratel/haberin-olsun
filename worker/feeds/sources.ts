export type Lang = "tr" | "en";
export type Section = "turkiye" | "dunya";

export interface Source {
  id: string;
  name: string;
  lang: Lang;
  section: Section;
  url: string;
}

/** Kaynak eklemek ya da çıkarmak için yalnızca bu listeyi değiştir. */
export const SOURCES: Source[] = [
  { id: "aa", name: "Anadolu Ajansı", lang: "tr", section: "turkiye", url: "https://www.aa.com.tr/tr/rss/default?cat=guncel" },
  { id: "trt", name: "TRT Haber", lang: "tr", section: "turkiye", url: "https://www.trthaber.com/sondakika.rss" },
  { id: "ntv", name: "NTV", lang: "tr", section: "turkiye", url: "https://www.ntv.com.tr/gundem.rss" },
  { id: "euronews", name: "Euronews Türkçe", lang: "tr", section: "dunya", url: "https://tr.euronews.com/rss" },
  { id: "bbc-tr", name: "BBC Türkçe", lang: "tr", section: "dunya", url: "https://feeds.bbci.co.uk/turkce/rss.xml" },
  { id: "aljazeera", name: "Al Jazeera", lang: "en", section: "dunya", url: "https://www.aljazeera.com/xml/rss/all.xml" },
  { id: "bbc", name: "BBC World", lang: "en", section: "dunya", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { id: "guardian", name: "The Guardian", lang: "en", section: "dunya", url: "https://www.theguardian.com/world/rss" },
];

export const SOURCES_PER_RUN = 2;

/** Her dakika sıradaki kaynakları seçer; tüm liste birkaç dakikada bir döner. */
export function sourcesForMinute(time: number, sources = SOURCES): Source[] {
  const slots = Math.ceil(sources.length / SOURCES_PER_RUN);
  const slot = Math.floor(time / 60_000) % slots;
  return sources.filter((_, i) => i % slots === slot);
}
