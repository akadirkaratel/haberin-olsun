import type { Lang } from "../feeds/sources.ts";

/** Neredeyse her başlıkta geçen, olayı ayırt etmeyen kelimeler. */
const STOPWORDS: Record<Lang, string> = {
  tr: `son dakika haber haberi haberler aciklama acikladi aciklandi aciklamasi cumhurbaskani baskan baskani bakan bakani
    bakanligi genel turkiye turkiyenin yeni bir ile icin gibi kadar daha cok olan olarak oldu olacak olmak sonra once
    karsi gore uzerine hakkinda neden nasil kim nedir var yok ama veya hem her tum ilk iki uc bin milyon
    milyar yuzde dedi diyor etti edildi ediyor yapti yapildi geldi verdi veriyor bugun dun yarin canli video foto`,
  en: `the and for with from that this has have had was were are its his her their after before over into about says said
    say will would could what why how who when where new more than not but amid live updates update latest video
    president minister government world news first two three least been being out off`,
};

/** Ekleri kabaca atmak için kelimenin ilk harfleri yeter ("depremde", "depremin" -> "depre"). */
const STEM: Record<Lang, number> = { tr: 5, en: 6 };

export function normalize(text: string, lang: Lang): string {
  return text
    .toLocaleLowerCase(lang)
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/(\p{L})['’]\p{L}+/gu, "$1") // Ankara'da -> ankara
    .replace(/[^\p{L}\p{N}.,]+/gu, " ")
    .replace(/[.,](?!\d)|(?<!\d)[.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const stopSets = {
  tr: new Set(STOPWORDS.tr.split(/\s+/)),
  en: new Set(STOPWORDS.en.split(/\s+/)),
};

export function tokenize(title: string, lang: Lang): string[] {
  const tokens = new Set<string>();
  for (const word of normalize(title, lang).split(" ")) {
    if (word.length < 3 || stopSets[lang].has(word)) continue;
    tokens.add(word.slice(0, STEM[lang]));
  }
  return [...tokens];
}

/** İl adlarının kökleri. Başka anlamı olan Ordu ve Ağrı bilerek yok. */
const PLACES = new Set(
  `adana adiyaman afyonkarahisar aksaray amasya ankara antalya ardahan artvin aydin balikesir bartin batman bayburt
   bilecik bingol bitlis bolu burdur bursa canakkale cankiri corum denizli diyarbakir duzce edirne elazig erzincan
   erzurum eskisehir gaziantep giresun gumushane hakkari hatay igdir isparta istanbul izmir kahramanmaras karabuk
   karaman kars kastamonu kayseri kilis kirikkale kirklareli kirsehir kocaeli konya kutahya malatya manisa mardin
   mersin mugla mus nevsehir nigde osmaniye rize sakarya samsun sanliurfa siirt sinop sirnak sivas tekirdag tokat
   trabzon tunceli usak van yalova yozgat zonguldak`
    .split(/\s+/)
    .map((name) => name.slice(0, STEM.tr)),
);

const SAME_STORY = 0.5;
const MIN_SHARED = 3;

interface Entry {
  clusterId: number;
  size: number;
  places: string[];
}

/** Son haberlerin kelime dizini. Her çifti tek tek karşılaştırmak 10 ms işlemci sınırını zorlar. */
export class StoryIndex {
  private entries: Entry[] = [];
  private byToken = new Map<string, number[]>();
  /** İlk dört harfe göre kökler: "faiz" ile "faizini" (faizi) aynı sayılır. */
  private byPrefix = new Map<string, string[]>();

  add(clusterId: number, tokens: string[]): void {
    const position = this.entries.push({ clusterId, size: tokens.length, places: tokens.filter((t) => PLACES.has(t)) }) - 1;
    for (const token of tokens) {
      const list = this.byToken.get(token);
      if (list) {
        list.push(position);
        continue;
      }
      this.byToken.set(token, [position]);
      const prefix = token.slice(0, 4);
      const family = this.byPrefix.get(prefix);
      if (family) family.push(token);
      else this.byPrefix.set(prefix, [token]);
    }
  }

  /** En çok benzeyen haberin olayı; yeterince benzeyen yoksa null. */
  find(tokens: string[]): number | null {
    const shared = new Map<number, number>();
    for (const token of tokens) {
      const matches = new Set<number>();
      for (const other of this.byPrefix.get(token.slice(0, 4)) ?? []) {
        if (other !== token && other.length !== 4 && token.length !== 4) continue;
        for (const position of this.byToken.get(other)!) matches.add(position);
      }
      for (const position of matches) shared.set(position, (shared.get(position) ?? 0) + 1);
    }

    const places = tokens.filter((token) => PLACES.has(token));
    let best: number | null = null;
    let bestScore = 0;
    for (const [position, count] of shared) {
      const entry = this.entries[position]!;
      const score = count / Math.min(tokens.length, entry.size);
      if (count < MIN_SHARED || score < SAME_STORY || score <= bestScore) continue;
      // Farklı illerdeki benzer olaylar ("trafik kazası: 2 yaralı") birbirine karışmasın.
      if (places.length > 0 && entry.places.length > 0 && !places.some((p) => entry.places.includes(p))) continue;
      best = entry.clusterId;
      bestScore = score;
    }
    return best;
  }
}
