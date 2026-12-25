import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArticleCard } from "../components/ArticleCard.tsx";
import { EmptyState, PageHeader } from "../components/Carpet.tsx";
import { Crescent } from "../components/Crescent.tsx";
import { api, type Journalist, type Post } from "../lib/api.ts";
import { ago } from "../lib/time.ts";

const KIND: Record<Journalist["kind"], string> = { x: "X profili", haber: "Adının geçtiği haberler", yazi: "Yazıları", youtube: "YouTube", telegram: "Telegram", rss: "Yazıları" };
const INPUT = "rounded-full border border-line bg-raised px-5 py-3 text-base";

const XLogo = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-4">
    <path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z" />
  </svg>
);

interface Page {
  posts: Post[];
  next: string | null;
}

type List = { journalists: Journalist[] };

/** Hazır liste bağlantısı: #gazeteciler/ekle/ ardından her satırda "Ad | adres". */
function listFromHash(): { name: string; address: string }[] {
  const [, action, encoded] = location.hash.split("/");
  if (action !== "ekle" || !encoded) return [];
  try {
    return decodeURIComponent(encoded).split("\n").map((line) => {
      const [name = "", address = ""] = line.split("|");
      return { name: name.trim(), address: address.trim() };
    }).filter((entry) => entry.name);
  } catch {
    return [];
  }
}

function ReadyList({ onChange }: { onChange: (next: Journalist[]) => void }) {
  const [entries, setEntries] = useState(listFromHash);
  const [progress, setProgress] = useState(-1);
  const [errors, setErrors] = useState<string[]>([]);

  async function addAll() {
    const failed: string[] = [];
    for (const [i, entry] of entries.entries()) {
      setProgress(i + 1);
      try {
        onChange((await api<List>("/journalists", "POST", entry)).journalists);
      } catch (cause) {
        failed.push(`${entry.name} (${entry.address || "haberler"}): ${(cause as Error).message}`);
      }
    }
    setErrors(failed);
    setEntries([]);
    history.replaceState(null, "", "#gazeteciler");
  }

  if (entries.length === 0) {
    return errors.length > 0 && (
      <ul role="alert" className="grid gap-1 px-4 py-3 text-sm text-accent">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
    );
  }
  return (
    <section className="carpet-divider">
      <div className="grid gap-4 px-4 py-5">
        <h2 className="text-lg font-semibold">Bu gazeteciler eklensin mi?</h2>
        <ul className="grid gap-2 text-sm">
          {entries.map(({ name, address }) => (
            <li key={`${name}|${address}`}>
              <span className="font-semibold">{name}</span>
              <span className="block break-all text-muted">{address || KIND.haber}</span>
            </li>
          ))}
        </ul>
        <button onClick={() => void addAll()} disabled={progress >= 0} className="crescent-button">
          {progress < 0 ? "Hepsini ekle" : `Ekleniyor ${progress}/${entries.length}`}
        </button>
      </div>
    </section>
  );
}

function Editor({ journalists, onChange }: { journalists: Journalist[]; onChange: (next: Journalist[]) => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError("");
    try {
      onChange((await api<List>(path, method, body)).journalists);
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (await send("/journalists", "POST", { name, address })) {
      setName("");
      setAddress("");
    }
  }

  return (
    <section className="carpet-divider">
      <form onSubmit={add} className="grid gap-3 px-4 pt-5 pb-5">
        <label htmlFor="journalist" className="text-sm font-medium">Gazetecinin adı ve soyadı</label>
        <input id="journalist" required minLength={3} maxLength={80} autoComplete="off" value={name}
          onChange={(event) => setName(event.target.value)} className={INPUT} />
        <label htmlFor="address" className="text-sm font-medium">YouTube, Telegram, X veya site adresi (isteğe bağlı)</label>
        <input id="address" inputMode="url" autoCapitalize="none" autoComplete="off" value={address}
          onChange={(event) => setAddress(event.target.value)} aria-describedby="address-help" className={INPUT} />
        <p id="address-help" className="text-sm text-muted">Boş bırakırsan adının geçtiği haberler gelir. X adresi, adının yanına profilini açan bir düğme ekler.</p>
        {error && <p role="alert" className="text-sm text-accent">{error}</p>}
        <button disabled={busy} className="crescent-button">{busy ? "Bekle" : "Gazeteci ekle"}</button>
      </form>
      {journalists.length > 0 && (
        <ul className="grid gap-1 px-4 pb-4">
          {journalists.map((journalist) => (
            <li key={journalist.id} className="flex items-center justify-between gap-4">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{journalist.name}</p>
                <p className={journalist.last_error ? "text-accent" : "text-muted"}>
                  {KIND[journalist.kind]}{journalist.kind !== "x" && (journalist.last_error
                    ? `, okunamadı: ${journalist.last_error}`
                    : `, ${journalist.last_success_at ? ago(journalist.last_success_at) : "henüz okunmadı"}`)}
                </p>
              </div>
              <button
                disabled={busy}
                aria-label={`${journalist.name}, ${KIND[journalist.kind]}: çıkar`}
                onClick={() => void send(`/journalists/${journalist.id}`, "DELETE")}
                className="shrink-0 py-3 text-sm font-medium text-accent"
              >
                Çıkar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Journalists() {
  const [journalists, setJournalists] = useState<Journalist[] | null>(null);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (before?: string) => {
    const request = ++latest.current;
    const query = new URLSearchParams();
    if (name) query.set("name", name);
    if (before) query.set("before", before);
    setBusy(true);
    try {
      const result = await api<Page>(`/posts?${query}`);
      if (request !== latest.current) return; // Bu sırada filtre değişmiş.
      setPage((old) => (before && old ? { ...result, posts: [...old.posts, ...result.posts] } : result));
      setError("");
    } catch (cause) {
      if (request === latest.current) setError((cause as Error).message);
    } finally {
      if (request === latest.current) setBusy(false);
    }
  }, [name]);

  useEffect(() => {
    api<List>("/journalists").then(
      (result) => setJournalists(result.journalists),
      (cause: Error) => setError(cause.message),
    );
  }, []);

  useEffect(() => {
    setPage(null);
    void load();
    const visible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [load]);

  function changed(next: Journalist[]) {
    setJournalists(next);
    if (name && !next.some((j) => j.name === name)) setName(""); // Filtre değişince liste kendiliğinden yenilenir.
    else void load();
  }

  const names = [...new Set(journalists?.map((j) => j.name))];
  const profiles = new Map(journalists?.flatMap((j) => (j.profile ? [[j.name, j.profile] as const] : [])));
  const none = journalists?.length === 0;

  return (
    <main>
      <PageHeader title="Gazeteciler">
        {journalists && !none && (
          <button onClick={() => setEditing(!editing)} aria-expanded={editing} className="flex items-center gap-1.5 py-2 text-sm font-medium">
            <Crescent className="size-4" />{editing ? "Bitti" : "Düzenle"}
          </button>
        )}
      </PageHeader>
      {journalists && <ReadyList onChange={changed} />}
      {journalists && (editing || none) && <Editor journalists={journalists} onChange={changed} />}
      {(names.length > 1 || profiles.size > 0) && (
        <div className="carpet-divider sticky top-0 z-10 bg-page">
          <div className="flex gap-4 overflow-x-auto px-4">
            {["", ...names].map((option) => (
              <div key={option} className="flex shrink-0 items-center">
                <button
                  aria-pressed={name === option}
                  onClick={() => setName(option)}
                  className={`flex shrink-0 items-center gap-1.5 py-3 text-sm font-medium ${name === option ? "" : "text-muted"}`}
                >
                  <Crescent className={`size-3.5 ${name === option ? "text-accent" : "opacity-35"}`} />
                  {option || "Tümü"}
                </button>
                {profiles.has(option) && (
                  <a href={profiles.get(option)} target="_blank" rel="noopener noreferrer" aria-label={`${option}: X profilini aç`}
                    className="grid size-11 place-items-center">
                    <XLogo />
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {error && <p role="alert" className="px-4 py-3 text-sm text-accent">{error}</p>}
      {none && <EmptyState>Takip ettiğin gazetecilerin haberleri burada görünecek.</EmptyState>}
      {!none && page?.posts.length === 0 && <EmptyState>Son günlerde yeni bir haber yok.</EmptyState>}
      <ul>
        {page?.posts.map((post) => (
          <ArticleCard
            key={post.id}
            article={post}
            source={`${post.name} · ${post.publisher && post.publisher !== post.name ? post.publisher : KIND[post.kind]}`}
          />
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
