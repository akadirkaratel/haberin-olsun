import { useEffect, useState } from "react";
import { Crescent } from "./components/Crescent.tsx";
import { api, ApiError, type SourceInfo } from "./lib/api.ts";
import { renewPush } from "./lib/push.ts";
import { Feed } from "./pages/Feed.tsx";
import { Important } from "./pages/Important.tsx";
import { Journalists } from "./pages/Journalists.tsx";
import { Login } from "./pages/Login.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";

const TABS = [
  { id: "akis", label: "Akış" },
  { id: "gazeteciler", label: "Gazeteciler" },
  { id: "onemli", label: "Önemli" },
  { id: "ayarlar", label: "Ayarlar" },
] as const;

type Tab = (typeof TABS)[number]["id"];

function tabFromHash(): Tab {
  return TABS.find((tab) => `#${tab.id}` === location.hash.split("/")[0])?.id ?? "akis";
}

export function App() {
  const [session, setSession] = useState<"loading" | "in" | "out" | "error">("loading");
  const [sources, setSources] = useState<SourceInfo[]>([]);
  const [tab, setTab] = useState(tabFromHash);

  async function start() {
    try {
      setSources((await api<{ sources: SourceInfo[] }>("/sources")).sources);
      setSession("in");
      renewPush().catch(console.error);
    } catch (error) {
      setSession(error instanceof ApiError && error.status === 401 ? "out" : "error");
    }
  }

  useEffect(() => {
    const ended = () => setSession("out");
    const moved = () => setTab(tabFromHash());
    window.addEventListener("oturum-bitti", ended);
    window.addEventListener("hashchange", moved);
    // Açık uygulamada bildirime dokunuldu (public/sw.js).
    const notified = (event: MessageEvent) => {
      if (event.data !== "onemli") return;
      if (tabFromHash() === "onemli") location.reload(); // Liste yenilensin.
      else location.hash = "onemli";
    };
    navigator.serviceWorker?.addEventListener("message", notified);
    void start();
    return () => {
      navigator.serviceWorker?.removeEventListener("message", notified);
      window.removeEventListener("oturum-bitti", ended);
      window.removeEventListener("hashchange", moved);
    };
  }, []);

  if (session === "loading") return null;
  if (session === "out") return <Login onLogin={start} />;
  if (session === "error") {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 p-6 text-center">
        <p>Uygulama açılamadı. Bağlantını kontrol et.</p>
        <button className="crescent-button" onClick={start}>Yeniden dene</button>
      </main>
    );
  }

  return (
    <div className="mx-auto max-w-2xl pb-[calc(5.25rem+env(safe-area-inset-bottom))]">
      {tab === "akis" && <Feed sources={sources} />}
      {tab === "gazeteciler" && <Journalists />}
      {tab === "onemli" && <Important sources={sources} />}
      {tab === "ayarlar" && <SettingsPage sources={sources} />}
      <nav className="fixed inset-x-0 bottom-0 z-10 bg-page pb-[env(safe-area-inset-bottom)]">
        <div className="carpet-border-thin" />
        <div className="mx-auto flex max-w-2xl">
          {TABS.map(({ id, label }) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={tab === id ? "page" : undefined}
              className={`grid flex-1 justify-items-center gap-1 pt-2 pb-3 text-sm font-medium ${tab === id ? "text-accent" : "text-muted"}`}
            >
              <Crescent className={`size-5 ${tab === id ? "" : "opacity-35"}`} />
              {label}
            </a>
          ))}
        </div>
      </nav>
    </div>
  );
}
