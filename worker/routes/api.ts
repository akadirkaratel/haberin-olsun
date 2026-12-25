import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { login, logout, requireSession } from "../auth.ts";
import {
  deleteSubscription, listArticles, listImportant, loadSettings, saveSubscription, setSetting, sourceStates,
} from "../db/queries.ts";
import type { Env } from "../env.ts";
import { SOURCES } from "../feeds/sources.ts";
import { privateKey } from "../push/key.ts";
import { publicKey, sendNotice } from "../push/send.ts";
import { mergeSettings } from "../settings.ts";

const PAGE = 30;

export const api = new Hono<{ Bindings: Env }>().basePath("/api");

api.onError((error, c) => {
  if ("getResponse" in error) return error.getResponse();
  console.error(error);
  return c.json({ error: "Beklenmeyen bir hata oluştu" }, 500);
});
api.use(csrf());
api.post("/login", login);
api.use(requireSession);
api.post("/logout", logout);

api.get("/articles", async (c) => {
  const { section, source, before } = c.req.query();
  const ids = SOURCES.filter((s) => (!section || s.section === section) && (!source || s.id === source)).map((s) => s.id);
  const [time, id] = (before ?? "").split("_").map(Number);
  const cursor = before && Number.isFinite(time) && Number.isFinite(id) ? { time: time!, id: id! } : null;
  const articles = await listArticles(c.env.DB, ids, cursor, PAGE);
  const last = articles.at(-1);
  return c.json({ articles, next: articles.length === PAGE && last ? `${last.published_at}_${last.id}` : null });
});

api.get("/important", async (c) => c.json({ stories: await listImportant(c.env.DB, 100) }));

api.get("/sources", async (c) => {
  const states = await sourceStates(c.env.DB);
  return c.json({
    sources: SOURCES.map(({ id, name, section }) => {
      const state = states.get(id);
      return { id, name, section, lastSuccessAt: state?.last_success_at ?? null, error: state?.last_error ?? null };
    }),
  });
});

api.get("/settings", async (c) => c.json(await loadSettings(c.env.DB)));

api.put("/settings", async (c) => {
  const settings = mergeSettings(await c.req.json().catch(() => null), await loadSettings(c.env.DB));
  await setSetting(c.env.DB, "app", JSON.stringify(settings));
  return c.json(settings);
});

api.get("/push/key", async (c) => c.json({ key: publicKey(await privateKey(c.env.DB)) }));

api.post("/push/subscribe", async (c) => {
  const body = await c.req
    .json<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }>()
    .catch(() => null);
  const { endpoint, keys } = body ?? {};
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) return c.json({ error: "Geçersiz abonelik" }, 400);
  if (typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return c.json({ error: "Geçersiz abonelik" }, 400);
  await saveSubscription(
    c.env.DB,
    { endpoint, p256dh: keys.p256dh, auth: keys.auth, origin: new URL(c.req.url).origin },
    Date.now(),
  );
  return c.json({ ok: true });
});

api.post("/push/unsubscribe", async (c) => {
  const body = await c.req.json<{ endpoint?: unknown }>().catch(() => null);
  if (typeof body?.endpoint === "string") await deleteSubscription(c.env.DB, body.endpoint);
  return c.json({ ok: true });
});

api.post("/push/test", async (c) => {
  const result = await sendNotice(c.env, {
    title: "Haberin Olsun",
    body: "Deneme bildirimi. Bildirimler çalışıyor.",
    url: new URL("/", c.req.url).toString(),
    tag: "deneme",
    urgent: true,
  });
  return c.json(result, result.delivered > 0 ? 200 : 502);
});

api.notFound((c) => c.json({ error: "Bulunamadı" }, 404));
