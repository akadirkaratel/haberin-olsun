import type { Article } from "../lib/api.ts";
import { Crescent } from "./Crescent.tsx";
import { ago } from "../lib/time.ts";

type Card = Pick<Article, "url" | "title" | "summary" | "image" | "published_at"> & { source_count?: number; translated?: number };

export function ArticleCard({ article, source }: { article: Card; source: string }) {
  return (
    <li className="carpet-divider">
      <a href={article.url} target="_blank" rel="noopener noreferrer" className="flex gap-4 px-4 py-4 active:bg-raised">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted">
            <span className="font-semibold text-ink">{source}</span>, {ago(article.published_at)}
            {article.translated === 1 && ", İngilizceden çeviri"}
            {(article.source_count ?? 1) > 1 && 
              <span className="ml-2 inline-flex items-center gap-1 align-bottom font-semibold text-accent">
                <Crescent className="size-3" />{article.source_count} kaynakta
              </span>
            }
          </p>
          <h2 className="mt-1 text-[1.05rem] leading-snug font-semibold text-pretty">{article.title}</h2>
          {article.summary && <p className="mt-1 line-clamp-2 text-sm text-muted">{article.summary}</p>}
        </div>
        {article.image && (
          <img
            src={article.image}
            alt=""
            loading="lazy"
            onError={(event) => event.currentTarget.remove()}
            className="size-20 shrink-0 rounded-lg bg-raised object-cover"
          />
        )}
      </a>
    </li>
  );
}
