import type { Context, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getSetting, setSetting } from "./db/queries.ts";
import { OWNER, passwordHashOf, personByHash } from "./db/users.ts";
import type { Env } from "./env.ts";
import { privateKey } from "./push/key.ts";

const COOKIE = "oturum";
const YEAR = 365 * 24 * 60 * 60;
const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;

const encoder = new TextEncoder();

/** password: oturumlarda, parola değişince eski oturumlar geçersiz olsun diye anahtara dahildir. */
async function hmac(env: Env, password: string, text: string): Promise<Uint8Array> {
  const secret = encoder.encode(`${await privateKey(env.DB)}\n${password}`);
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ (b[i] ?? 0);
  return diff === 0;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";

/** Sahibin eklediği kişiye verilecek parola: karışan harfler (i, l, o, 0, 1) olmadan üç dörtlük. */
export function newPassword(): string {
  const chars = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => LETTERS[b % LETTERS.length]).join("");
  return chars.replace(/(.{4})(?=.)/g, "$1-");
}

/** Üretilen parolalar rastgele ve uzun olduğundan hızlı bir özet yeterlidir. Büyük harf, boşluk ve tire fark etmez. */
export async function hashPassword(env: Env, password: string): Promise<string> {
  return hex(await hmac(env, "", `kisi:${password.toLowerCase().replace(/[\s-]/g, "")}`));
}

/** Sahibin oturumu "bitiş.imza", diğer kişilerinki "bitiş.imza.kişi" biçimindedir. */
async function sign(env: Env, userId: number, expires: string): Promise<string | null> {
  if (userId === OWNER) return hex(await hmac(env, env.APP_PASSWORD, `oturum:${expires}`));
  const passwordHash = await passwordHashOf(env.DB, userId);
  return passwordHash && hex(await hmac(env, passwordHash, `oturum:${userId}:${expires}`));
}

async function createSession(env: Env, userId: number, now: number): Promise<string> {
  const expires = String(now + YEAR * 1000);
  return `${expires}.${await sign(env, userId, expires)}${userId === OWNER ? "" : `.${userId}`}`;
}

/** Oturumun sahibi; geçersizse null. */
async function sessionUser(env: Env, token: string | undefined, now: number): Promise<number | null> {
  const [expires, signature, person] = (token ?? "").split(".");
  if (!env.APP_PASSWORD || !expires || !signature || !(Number(expires) > now)) return null;
  const userId = person === undefined ? OWNER : Number(person);
  if (!Number.isSafeInteger(userId) || (person !== undefined && userId === OWNER)) return null;
  const expected = await sign(env, userId, expires);
  return expected && equal(encoder.encode(signature), encoder.encode(expected)) ? userId : null;
}

export type AppEnv = { Bindings: Env; Variables: { userId: number } };
type AppContext = Context<AppEnv>;

export async function requireSession(c: AppContext, next: Next) {
  const userId = await sessionUser(c.env, getCookie(c, COOKIE), Date.now());
  if (userId === null) return c.json({ error: "Giriş gerekli" }, 401);
  c.set("userId", userId);
  await next();
}

export async function requireOwner(c: AppContext, next: Next) {
  if (c.get("userId") !== OWNER) return c.json({ error: "Bunu yalnızca uygulamanın sahibi yapabilir" }, 403);
  await next();
}

async function userForPassword(env: Env, password: string): Promise<number | null> {
  const check = (text: string) => hmac(env, env.APP_PASSWORD, `parola:${text}`);
  if (equal(await check(password), await check(env.APP_PASSWORD))) return OWNER;
  return personByHash(env.DB, await hashPassword(env, password));
}

export async function login(c: AppContext) {
  if (!c.env.APP_PASSWORD) {
    return c.json({ error: "Cloudflare'de APP_PASSWORD sırrı tanımlı değil" }, 500);
  }
  const now = Date.now();
  const stored = JSON.parse((await getSetting(c.env.DB, "login")) ?? "null") as { count: number; since: number } | null;
  const failures = stored && now - stored.since < LOCK_MS ? stored : { count: 0, since: now };
  if (failures.count >= MAX_FAILURES) return c.json({ error: "Çok fazla deneme. 15 dakika sonra yeniden dene." }, 429);

  const body = await c.req.json<{ password?: unknown }>().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";
  const userId = await userForPassword(c.env, password);
  if (userId === null) {
    await setSetting(c.env.DB, "login", JSON.stringify({ count: failures.count + 1, since: failures.since }));
    return c.json({ error: "Parola yanlış" }, 401);
  }
  setCookie(c, COOKIE, await createSession(c.env, userId, now), {
    httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: YEAR,
  });
  return c.json({ ok: true });
}

export function logout(c: AppContext) {
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
}
