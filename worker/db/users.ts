import type { Database } from "../env.ts";

/** Uygulamanın sahibi. Parolası APP_PASSWORD sırrıdır; kişi ekleyip çıkarabilen tek kişidir. */
export const OWNER = 1;

export interface Person {
  id: number;
  name: string;
  created_at: number;
}

/** Sahibin eklediği kişiler. */
export async function listPeople(db: Database): Promise<Person[]> {
  const { results } = await db
    .prepare("SELECT id, name, created_at FROM users WHERE id <> ? ORDER BY id")
    .bind(OWNER)
    .all<Person>();
  return results;
}

export async function addPerson(db: Database, name: string, passwordHash: string, time: number): Promise<number> {
  const row = await db
    .prepare("INSERT INTO users (name, password_hash, created_at) VALUES (?, ?, ?) RETURNING id")
    .bind(name, passwordHash, time)
    .first<{ id: number }>();
  return row!.id;
}

export async function passwordHashOf(db: Database, id: number): Promise<string | null> {
  const row = await db.prepare("SELECT password_hash FROM users WHERE id = ?").bind(id).first<{ password_hash: string | null }>();
  return row?.password_hash ?? null;
}

export async function personByHash(db: Database, passwordHash: string): Promise<number | null> {
  const row = await db.prepare("SELECT id FROM users WHERE password_hash = ?").bind(passwordHash).first<{ id: number }>();
  return row?.id ?? null;
}

/** Kişi yoksa false. */
export async function changePassword(db: Database, id: number, passwordHash: string): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE users SET password_hash = ? WHERE id = ? AND id <> ?")
    .bind(passwordHash, id, OWNER)
    .run();
  return meta.changes > 0;
}

/** Kişiyi bütün kayıtlarıyla siler; yalnızca onun izlediği gazeteciler de silinir. */
export async function removePerson(db: Database, id: number) {
  if (id === OWNER) return;
  await db.batch([
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    db.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM decisions WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM settings WHERE key = ?").bind(`app:${id}`),
    db.prepare("DELETE FROM follows WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM posts WHERE journalist_id NOT IN (SELECT journalist_id FROM follows)"),
    db.prepare("DELETE FROM journalists WHERE id NOT IN (SELECT journalist_id FROM follows)"),
  ]);
}
