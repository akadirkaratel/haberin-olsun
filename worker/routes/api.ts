import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { login, logout, requireSession } from "../auth.ts";
import { listJournalists, listPosts, removeJournalist } from "../db/journalists.ts";
import {
  deleteSubscription, listArticles, listImportant, loadSettings, saveSubscription, setSetting, sourceStates,
} from "../db/queries.ts";
import type { Env } from "../env.ts";
import { follow, FollowError } from "../feeds/journalists.ts";
import { SOURCES } from "../feeds/sources.ts";
import { privateKey } from "../push/key.ts";
import { publicKey, sendNotice } from "../push/send.ts";
import { mergeSettings } from "../settings.ts";

const PAGE = 30;
const MAX_JOURNALISTS = 30;

function cursorFrom(before = "") {
  const [time, id] = before.split("_").map(Number);
  return before && Number.isFinite(time) && Number.isFinite(id) ? { time: time!, id: id! } : null;
}

/** Sayfa dolduysa sonraki sayfanın başlangıcı. */
function nextCursor(rows: { published_at: number; id: number }[]): string | null {
  const last = rows.at(-1);
  return rows.length === PAGE && last ? `${last.published_at}_${last.id}` : null;
}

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
  const articles = await listArticles(c.env.DB, ids, cursorFrom(before), PAGE);
  return c.json({ articles, next: nextCursor(articles) });
});

api.get("/journalists", async (c) => c.json({ journalists: await listJournalists(c.env.DB) }));

api.post("/journalists", async (c) => {
  const body = await c.req.json<{ name?: unknown; address?: unknown }>().catch(() => null);
  const text = (value: unknown, max: number) =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
  const name = text(body?.name, 80);
  if (name.length < 3) return c.json({ error: "Gazetecinin adını yaz" }, 400);
  if ((await listJournalists(c.env.DB)).filter((j) => j.kind !== "x").length >= MAX_JOURNALISTS) {
    return c.json({ error: `En fazla ${MAX_JOURNALISTS} kayıt eklenebilir` }, 400);
  }
  try {
    await follow(c.env, name, text(body?.address, 500), Date.now());
  } catch (error) {
    if (error instanceof FollowError) return c.json({ error: error.message }, 400);
    throw error;
  }
  return c.json({ journalists: await listJournalists(c.env.DB) });
});

api.delete("/journalists/:id", async (c) => {
  await removeJournalist(c.env.DB, Number(c.req.param("id")));
  return c.json({ journalists: await listJournalists(c.env.DB) });
});

api.get("/posts", async (c) => {
  const { name, before } = c.req.query();
  const posts = await listPosts(c.env.DB, name ?? "", cursorFrom(before), PAGE);
  return c.json({ posts, next: nextCursor(posts) });
});

api.get("/important", async (c) => c.json({ stories: await listImportant(c.env.DB, 50) }));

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
