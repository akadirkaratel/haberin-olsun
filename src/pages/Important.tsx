import { useEffect, useState } from "react";
import { Crescent } from "../components/Crescent.tsx";
import { api, type SourceInfo, type Story } from "../lib/api.ts";
import { ago } from "../lib/time.ts";

const STATE: Record<Story["state"], string> = {
  observed: "Deneme modunda, gönderilmedi",
  quiet: "Sessiz saat, gönderilmedi",
  limit: "Günlük sınır doldu, gönderilmedi",
  pending: "Gönderiliyor",
  sent: "Bildirim gönderildi",
  failed: "Bildirim gönderilemedi",
};

export function Important({ sources }: { sources: SourceInfo[] }) {
  const [stories, setStories] = useState<Story[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ stories: Story[] }>("/important").then(
      (result) => setStories(result.stories),
      (cause: Error) => setError(cause.message),
    );
  }, []);

  const names = new Map(sources.map((s) => [s.id, s.name]));

  return (
    <main>
      <header className="border-b border-line px-4 py-4">
        <h1 className="text-xl font-bold tracking-tight">Önemli gelişmeler</h1>
      </header>
      {error && <p role="alert" className="px-4 py-3 text-sm text-accent">{error}</p>}
      {stories?.length === 0 && <p className="px-4 py-16 text-center text-muted">Henüz önemli bulunan bir haber yok.</p>}
      <ul>
        {stories?.map((story) => (
          <li key={story.id} className="border-b border-line">
            <a href={story.url} target="_blank" rel="noopener noreferrer" className="block px-4 py-4 active:bg-raised">
              <p className="text-xs text-muted">
                <span className="mr-2 inline-flex items-center gap-1 align-bottom font-semibold text-accent">
                  <Crescent className="size-3" />{story.reason}
                </span>
                {ago(story.decided_at)}
              </p>
              <h2 className="mt-1 text-[1.05rem] leading-snug font-semibold text-pretty">{story.title}</h2>
              <p className="mt-1 text-sm text-muted">
                {names.get(story.source_id) ?? story.source_id}. {STATE[story.state]}.
              </p>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
