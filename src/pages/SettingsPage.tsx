import { useEffect, useState, type ReactNode } from "react";
import { PushToggle } from "../components/PushToggle.tsx";
import { api, type Settings, type SourceInfo } from "../lib/api.ts";
import { disablePush } from "../lib/push.ts";
import { ago } from "../lib/time.ts";

const INPUT = "rounded-lg border border-line bg-raised px-3 py-2 text-base";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-6">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      <div className="grid gap-4">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function SettingsPage({ sources }: { sources: SourceInfo[] }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [keywords, setKeywords] = useState("");
  const [message, setMessage] = useState("");

  function show(next: Settings) {
    setSettings(next);
    setKeywords(next.criticalKeywords.join("\n"));
  }

  useEffect(() => {
    api<Settings>("/settings").then(show, (cause: Error) => setMessage(cause.message));
  }, []);

  function change<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((old) => old && { ...old, [key]: value });
    setMessage("");
  }

  async function save() {
    try {
      show(await api<Settings>("/settings", "PUT", { ...settings, criticalKeywords: keywords.split("\n") }));
      setMessage("Ayarlar kaydedildi.");
    } catch (cause) {
      setMessage((cause as Error).message);
    }
  }

  async function signOut() {
    try {
      await disablePush();
      await api("/logout", "POST");
      for (const name of await caches.keys()) await caches.delete(name);
      location.reload();
    } catch (cause) {
      setMessage((cause as Error).message);
    }
  }

  const number = (key: "minSourcesTr" | "minSourcesEn" | "windowMinutes" | "minMagnitude" | "dailyLimit", min: number, max: number, step = 1) => (
    <input
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      value={settings![key]}
      onChange={(event) => change(key, event.target.valueAsNumber)}
      className={`${INPUT} w-24 text-right`}
    />
  );

  return (
    <main>
      <header className="border-b border-line px-4 py-4">
        <h1 className="text-xl font-bold tracking-tight">Ayarlar</h1>
      </header>

      <Group title="Bu telefon"><PushToggle /></Group>

      {settings && (
        <>
          <Group title="Bildirim kuralları">
            <Row label="Önemli haberleri bildir">
              <input
                type="checkbox"
                checked={settings.mode === "live"}
                onChange={(event) => change("mode", event.target.checked ? "live" : "observe")}
                className="size-6 accent-accent"
              />
            </Row>
            {settings.mode === "observe" && (
              <p className="text-sm text-muted">
                Şu an deneme modunda. Seçilen haberler Önemli sekmesinde birikir, bildirim gitmez.
              </p>
            )}
            <Row label="Türkçe haber için gereken kaynak sayısı">{number("minSourcesTr", 1, 10)}</Row>
            <Row label="İngilizce haber için gereken kaynak sayısı">{number("minSourcesEn", 1, 10)}</Row>
            <Row label="Kaç dakika içinde çıkmalı">{number("windowMinutes", 15, 360)}</Row>
            <Row label="Günlük en fazla bildirim (kritikler hariç)">{number("dailyLimit", 0, 100)}</Row>
          </Group>

          <Group title="Sessiz saatler">
            <Row label="Yalnızca kritik haberleri bildir">
              <input
                type="checkbox"
                checked={settings.quietEnabled}
                onChange={(event) => change("quietEnabled", event.target.checked)}
                className="size-6 accent-accent"
              />
            </Row>
            <Row label="Başlangıç">
              <input type="time" value={settings.quietStart} onChange={(e) => change("quietStart", e.target.value)} className={INPUT} />
            </Row>
            <Row label="Bitiş">
              <input type="time" value={settings.quietEnd} onChange={(e) => change("quietEnd", e.target.value)} className={INPUT} />
            </Row>
          </Group>

          <Group title="Kritik haberler">
            <label className="grid gap-2 text-sm">
              <span>Tek kaynağın yettiği kelimeler (her satıra bir tane)</span>
              <textarea rows={8} value={keywords} onChange={(e) => { setKeywords(e.target.value); setMessage(""); }} className={INPUT} />
            </label>
            <Row label="En düşük deprem büyüklüğü">{number("minMagnitude", 1, 10, 0.1)}</Row>
            <button onClick={save} className="rounded-lg bg-ink px-4 py-3 font-semibold text-page">Ayarları kaydet</button>
          </Group>
        </>
      )}
      <p role="status" className="px-4 pt-4 text-sm empty:hidden">{message}</p>

      <Group title="Kaynaklar">
        <ul className="grid gap-3 text-sm">
          {sources.map((source) => (
            <li key={source.id} className="flex justify-between gap-4">
              <span>{source.name}</span>
              <span className={source.error ? "text-accent" : "text-muted"}>
                {source.error ?? (source.lastSuccessAt ? ago(source.lastSuccessAt) : "Henüz okunmadı")}
              </span>
            </li>
          ))}
        </ul>
      </Group>

      <div className="px-4 py-6">
        <button onClick={signOut} className="w-full rounded-lg border border-line px-4 py-3 text-sm font-medium">Çıkış yap</button>
      </div>
    </main>
  );
}
