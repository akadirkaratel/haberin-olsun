import { getSetting } from "../db/queries.ts";
import type { Database } from "../env.ts";

const NAME = "vapid";

/** Bildirimleri ve oturumları imzalayan gizli anahtar. İlk kullanımda üretilir, veritabanında kalır. */
export async function privateKey(db: Database): Promise<string> {
  const stored = await getSetting(db, NAME);
  if (stored) return stored;
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  // Aynı anda iki istek gelirse ilk yazılan geçerli olur.
  await db
    .prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)")
    .bind(NAME, JSON.stringify({ kty, crv, x, y, d }))
    .run();
  return (await getSetting(db, NAME))!;
}
