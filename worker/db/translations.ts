import type { Database } from "../env.ts";

export interface Untranslated {
  id: number;
  title: string;
  summary: string;
}

export interface Translation {
  id: number;
  title: string;
  summary: string;
}

/** Çevrilmeyi bekleyen en yeni haberler. Koşul, articles_untranslated dizinindekiyle aynı kalmalı. */
export async function untranslated(db: Database, limit: number): Promise<Untranslated[]> {
  const { results } = await db
    .prepare(
      `SELECT id, title, summary FROM articles
       WHERE lang <> 'tr' AND title_tr IS NULL AND translate_failures < 5 ORDER BY published_at DESC, id DESC LIMIT ?`,
    )
    .bind(limit)
    .all<Untranslated>();
  return results;
}

/** Olayı başlatan haber ve varsa çevirisi. */
export async function clusterArticle(db: Database, sourceId: string, url: string) {
  return db
    .prepare("SELECT id, title, summary, title_tr FROM articles WHERE source_id = ? AND key = ?")
    .bind(sourceId, url)
    .first<Untranslated & { title_tr: string | null }>();
}

export async function saveTranslations(db: Database, done: Translation[], failed: number[]) {
  const save = db.prepare("UPDATE articles SET title_tr = ?, summary_tr = ? WHERE id = ?");
  const fail = db.prepare("UPDATE articles SET translate_failures = translate_failures + 1 WHERE id = ?");
  await db.batch([
    ...done.map(({ id, title, summary }) => save.bind(title, summary, id)),
    ...failed.map((id) => fail.bind(id)),
  ]);
}
