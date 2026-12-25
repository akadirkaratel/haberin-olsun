import { useCallback, useEffect, useRef, useState } from "react";
import { ArticleCard } from "../components/ArticleCard.tsx";
import { Crescent } from "../components/Crescent.tsx";
import { api, type Article, type SourceInfo } from "../lib/api.ts";

const SECTIONS = [
  { id: "", label: "Tümü" },
  { id: "turkiye", label: "Türkiye" },
  { id: "dunya", label: "Dünya" },
];

const STALE_MS = 6 * 60 * 60_000;

interface Page {
  articles: Article[];
  next: string | null;
}

export function Feed({ sources }: { sources: SourceInfo[] }) {
  const [section, setSection] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (before?: string) => {
    const request = ++latest.current;
    const query = new URLSearchParams();
    if (section) query.set("section", section);
    if (source) query.set("source", source);
    if (before) query.set("before", before);
    setBusy(true);
    try {
      const result = await api<Page>(`/articles?${query}`);
      if (request !== latest.current) return; // Bu sırada filtre değişmiş.
      setPage((old) => (before && old ? { ...result, articles: [...old.articles, ...result.articles] } : result));
      setError("");
    } catch (cause) {
      if (request === latest.current) setError((cause as Error).message);
    } finally {
      if (request === latest.current) setBusy(false);
    }
  }, [section, source]);

  useEffect(() => {
    setPage(null);
    void load();
    // Uygulamaya geri dönülünce tazele.
    const visible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [load]);

  const names = new Map(sources.map((s) => [s.id, s.name]));
  const broken = sources.filter((s) => s.lastSuccessAt !== null && Date.now() - s.lastSuccessAt > STALE_MS);

  return (
    <main>
      <header className="sticky top-0 z-10 border-b border-line bg-page px-4 pt-4">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-xl font-bold tracking-tight">Haberin Olsun</h1>
          <button onClick={() => void load()} disabled={busy} className="flex items-center gap-1.5 py-2 text-sm font-medium text-muted">
            <Crescent className={`size-4 ${busy ? "motion-safe:animate-spin" : ""}`} />
            {busy ? "Yükleniyor" : "Yenile"}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-4">
            {SECTIONS.map(({ id, label }) => (
              <button
                key={id}
                aria-pressed={section === id}
                onClick={() => { setSection(id); setSource(""); }}
                className={`flex items-center gap-1.5 py-3 text-sm font-medium ${section === id ? "" : "text-muted"}`}
              >
                <Crescent className={`size-3.5 ${section === id ? "text-accent" : "opacity-35"}`} />
                {label}
              </button>
            ))}
          </div>
          <select
            aria-label="Kaynak"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            className="max-w-32 bg-page py-3 text-right text-sm text-muted"
          >
            <option value="">Tüm kaynaklar</option>
            {sources.filter((s) => !section || s.section === section).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      </header>

      {error && <p role="alert" className="px-4 py-3 text-sm text-accent">{error}</p>}
      {broken.length > 0 && (
        <p className="bg-raised px-4 py-3 text-sm text-muted">
          {broken.map((s) => s.name).join(", ")} 6 saatten uzun süredir okunamıyor.
        </p>
      )}
      {page?.articles.length === 0 && (
        <p className="px-4 py-16 text-center text-muted">Henüz haber yok. Kaynaklar birkaç dakikada bir okunur.</p>
      )}
      <ul>
        {page?.articles.map((article) => (
          <ArticleCard key={article.id} article={article} source={names.get(article.source_id) ?? article.source_id} />
        ))}
      </ul>
      {page?.next && (
        <button onClick={() => void load(page.next!)} disabled={busy} className="flex w-full items-center justify-center gap-2 py-5 text-sm font-medium text-muted">
          <Crescent className={`size-4 ${busy ? "motion-safe:animate-spin" : ""}`} />
          Daha eski haberler
        </button>
      )}
    </main>
  );
}
