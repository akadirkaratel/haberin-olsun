import type { Context, Next } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getSetting, setSetting } from "./db/queries.ts";
import type { Env } from "./env.ts";
import { privateKey } from "./push/key.ts";

const COOKIE = "oturum";
const YEAR = 365 * 24 * 60 * 60;
const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;

const encoder = new TextEncoder();

async function hmac(env: Env, text: string): Promise<Uint8Array> {
  // Parola değişince eski oturumlar da geçersiz olsun diye anahtara dahildir.
  const secret = encoder.encode(`${await privateKey(env.DB)}\n${env.APP_PASSWORD}`);
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ (b[i] ?? 0);
  return diff === 0;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function createSession(env: Env, now: number): Promise<string> {
  const expires = String(now + YEAR * 1000);
  return `${expires}.${hex(await hmac(env, `oturum:${expires}`))}`;
}

export async function validSession(env: Env, token: string | undefined, now: number): Promise<boolean> {
  const [expires, signature] = (token ?? "").split(".");
  if (!env.APP_PASSWORD || !expires || !signature || !(Number(expires) > now)) return false;
  return equal(encoder.encode(signature), encoder.encode(hex(await hmac(env, `oturum:${expires}`))));
}

type AppContext = Context<{ Bindings: Env }>;

export async function requireSession(c: AppContext, next: Next) {
  if (!(await validSession(c.env, getCookie(c, COOKIE), Date.now()))) return c.json({ error: "Giriş gerekli" }, 401);
  await next();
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
  if (!equal(await hmac(c.env, `parola:${password}`), await hmac(c.env, `parola:${c.env.APP_PASSWORD}`))) {
    await setSetting(c.env.DB, "login", JSON.stringify({ count: failures.count + 1, since: failures.since }));
    return c.json({ error: "Parola yanlış" }, 401);
  }
  setCookie(c, COOKIE, await createSession(c.env, now), {
    httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: YEAR,
  });
  return c.json({ ok: true });
}

export function logout(c: AppContext) {
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
}
