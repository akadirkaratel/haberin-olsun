import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setSetting } from "../worker/db/queries.ts";
import type { Database, Env, Statement } from "../worker/env.ts";
import { runMinute } from "../worker/feeds/fetch.ts";
import { parseAuthorPage } from "../worker/feeds/author-page.ts";
import { newsSearchUrl } from "../worker/feeds/bing.ts";
import { discoverFeed, runJournalists } from "../worker/feeds/journalists.ts";
import { SOURCES, sourcesForMinute } from "../worker/feeds/sources.ts";
import { api } from "../worker/routes/api.ts";
import { runTranslations } from "../worker/translate.ts";

/** D1 yerine bellekte gerçek SQLite. */
function memoryDb(): Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  const folder = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(folder).sort()) raw.exec(readFileSync(new URL(file, folder), "utf8"));
  const statement = (sql: string, args: unknown[] = []): Statement => {
    const rows = () => raw.prepare(sql).all(...(args as never[]));
    return {
      bind: (...values) => statement(sql, values),
      first: async () => (rows()[0] ?? null) as never,
      all: async () => ({ results: rows() as never }),
      run: async () => {
        const { changes, lastInsertRowid } = raw.prepare(sql).run(...(args as never[]));
        return { meta: { changes: Number(changes), last_row_id: Number(lastInsertRowid) } };
      },
    };
  };
  return { raw, prepare: statement, batch: async (list) => {
    const out = [];
    for (const s of list) out.push({ ...(await s.all()), meta: { changes: 0 } });
    calls++;
    return out as never;
  } };
}

const START = Date.parse("2026-12-25T12:00:00Z");
const MINUTE = 60_000;
let env: Env & { DB: ReturnType<typeof memoryDb> };
let feeds: Record<string, string | number>;
let pushStatus: number;
let pushes: string[];
let calls = 0;
let ai: ReturnType<typeof vi.fn<Env["AI"]["run"]>>;

async function phone(name = "telefon") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
  return { endpoint: `https://push.test/${name}`, keys: { p256dh, auth: Buffer.alloc(16, 7).toString("base64url") } };
}

beforeEach(() => {
  ai = vi.fn(async () => { throw new Error("çeviri kapalı"); });
  env = { DB: memoryDb(), AI: { run: (...args) => ai(...args) }, APP_PASSWORD: "dogru-parola" };
  feeds = {};
  pushes = [];
  pushStatus = 201;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: string) => {
    if (input.startsWith("https://push.test")) {
      pushes.push(input);
      return new Response(null, { status: pushStatus });
    }
    const id = SOURCES.find((s) => s.url === input)?.id ?? input;
    const feed = feeds[id] ?? 503;
    return typeof feed === "number" ? new Response(null, { status: feed }) : new Response(feed, { headers: { etag: `"${id}"` } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const rss = (items: [string, number][], site: string) =>
  `<rss><channel>${items
    .map(([title, at], i) => `<item><title>${title}</title><link>https://${site}.test/${i}</link><pubDate>${new Date(at).toUTCString()}</pubDate></item>`)
    .join("")}</channel></rss>`;

async function round(from: number) {
  for (let i = 0; i < 4; i++) await runMinute(env, from + i * MINUTE);
}
const decisions = (user = 1) =>
  env.DB.raw.prepare("SELECT * FROM decisions WHERE user_id = ?").all(user) as Record<string, unknown>[];
const clusters = () => env.DB.raw.prepare("SELECT * FROM clusters").all() as Record<string, unknown>[];

async function client(password = "dogru-parola") {
  const call = (path: string, method = "GET", body?: unknown, cookie = "") =>
    api.request(`https://app.test/api${path}`, {
      method,
      headers: { cookie, origin: "https://app.test", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env);
  const response = await call("/login", "POST", { password });
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  return (path: string, method?: string, body?: unknown) => call(path, method, body, cookie);
}

test("dört dakikada her kaynak bir kez okunur", () => {
  const ids = [0, 1, 2, 3].flatMap((i) => sourcesForMinute(START + i * MINUTE).map((s) => s.id));
  expect(ids.sort()).toEqual(SOURCES.map((s) => s.id).sort());
});

test("üç kaynaktaki olay bir kez bildirilir", async () => {
  await setSetting(env.DB, "app:1", JSON.stringify({ mode: "live" }));
  const request = await client();
  expect((await request("/push/subscribe", "POST", await phone())).status).toBe(200);
  feeds = {
    aa: rss([["Balıkesir'de fabrikada patlama: 5 ölü", START - 5 * MINUTE], ["Hava yarın ısınıyor mu", START - MINUTE]], "aa"),
    trt: rss([["Balıkesir'deki fabrika patlamasında 5 kişi öldü", START - 4 * MINUTE]], "trt"),
  };
  await round(START);
  expect(pushes).toHaveLength(0);

  feeds.ntv = rss([["Balıkesir'de fabrika patlaması: 5 ölü var", START]], "ntv");
  await round(START + 4 * MINUTE);
  await round(START + 8 * MINUTE);
  expect(pushes).toHaveLength(1);
  expect(decisions()).toMatchObject([{ state: "sent" }]);

  const { articles } = await (await request("/articles?section=turkiye")).json() as { articles: { source_count: number }[] };
  expect(articles.map((a) => a.source_count).sort()).toEqual([1, 3, 3, 3]);
});

test("eski haber bildirim üretmez", async () => {
  await setSetting(env.DB, "app:1", JSON.stringify({ mode: "live" }));
  feeds = { aa: rss([["Van'da 6,1 büyüklüğünde deprem", START - 5 * 60 * MINUTE]], "aa") };
  await round(START);
  expect(clusters()).toHaveLength(1);
  expect(decisions()).toHaveLength(0);
});

test("ulaşmayan bildirim üç kez denenir, ölü kayıt silinir", async () => {
  await setSetting(env.DB, "app:1", JSON.stringify({ mode: "live" }));
  const request = await client();
  await request("/push/subscribe", "POST", await phone());
  feeds = { aa: rss([["Van'da 6,1 büyüklüğünde deprem", START]], "aa") };
  pushStatus = 500;
  await round(START);
  await round(START + 4 * MINUTE);
  expect(pushes).toHaveLength(3);
  expect(decisions()[0]!.state).toBe("failed");

  pushStatus = 410;
  expect((await request("/push/test", "POST")).status).toBe(502);
  expect(env.DB.raw.prepare("SELECT * FROM push_subscriptions").all()).toHaveLength(0);
});

test("yeni haber yokken tur üç veritabanı çağrısıyla biter", async () => {
  feeds = { aa: rss([["Bir haber", START]], "aa"), "bbc-tr": rss([["Başka bir haber", START]], "bbc") };
  await runMinute(env, START);
  calls = 0;
  const single = vi.spyOn(env.DB, "prepare");
  await runMinute(env, START + 4 * MINUTE);
  expect(calls).toBe(3);
  expect(single.mock.calls.map(([sql]) => sql).filter((sql) => /INSERT INTO (articles|clusters)/.test(sql))).toEqual([]);
  expect(clusters()).toHaveLength(2);
});

test("bozuk kaynak diğerini durdurmaz ve düzelince temizlenir", async () => {
  feeds = { aa: 403, "bbc-tr": rss([["Dünyadan bir haber başlığı", START]], "bbc") };
  await runMinute(env, START); // aa ve bbc-tr aynı dakikada
  const state = (id: string) => env.DB.raw.prepare("SELECT * FROM sources WHERE id = ?").get(id);
  expect(state("aa")).toMatchObject({ failures: 1, last_error: "HTTP 403" });
  expect(state("bbc-tr")).toMatchObject({ failures: 0, etag: '"bbc-tr"' });
  feeds.aa = 304;
  await runMinute(env, START + 4 * MINUTE);
  expect(state("aa")).toMatchObject({ failures: 0, last_error: null });
});

test("parolasız erişim yok, çok denemede kilitlenir", async () => {
  const anonymous = (path: string, init?: RequestInit) => api.request(`https://app.test/api${path}`, init, env);
  for (const path of ["/articles", "/settings", "/push/key", "/sources", "/important", "/journalists", "/posts", "/me", "/people", "/yok"]) {
    expect((await anonymous(path)).status).toBe(401);
  }
  const attempt = (password: string) =>
    anonymous("/login", { method: "POST", body: JSON.stringify({ password }), headers: { "content-type": "application/json" } });
  for (let i = 0; i < 10; i++) expect((await attempt("yanlis")).status).toBe(401);
  expect((await attempt("dogru-parola")).status).toBe(429);
});

test("parola tanımlı değilse kimse giremez", async () => {
  env.APP_PASSWORD = "";
  const response = await api.request("https://app.test/api/login", {
    method: "POST", body: JSON.stringify({ password: "" }), headers: { "content-type": "application/json" },
  }, env);
  expect(response.status).toBe(500);
});

test("bildirim anahtarı bir kez üretilir", async () => {
  const request = await client();
  const key = async () => ((await (await request("/push/key")).json()) as { key: string }).key;
  const first = await key();
  expect(Buffer.from(first, "base64url")).toHaveLength(65);
  expect(await key()).toBe(first);
});

test("haber listesi sayfalanır", async () => {
  feeds = { aa: rss(Array.from({ length: 25 }, (_, i) => [`Başlık ${i}`, START - i * MINUTE]), "aa"),
    trt: rss(Array.from({ length: 25 }, (_, i) => [`Diğer ${i}`, START - i * MINUTE]), "trt") };
  await round(START);
  const request = await client();
  type Page = { articles: { id: number }[]; next: string | null };
  const first = (await (await request("/articles")).json()) as Page;
  const second = (await (await request(`/articles?before=${first.next}`)).json()) as Page;
  expect(second.next).toBeNull();
  expect(new Set([...first.articles, ...second.articles].map((a) => a.id)).size).toBe(50);
});

type Item = { id: number; title: string; summary: string };
const sent = (input: Record<string, unknown>) =>
  JSON.parse((input.messages as { content: string }[])[1]!.content) as Item[];
const reply = (rows: unknown) => ({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(rows)}\n\`\`\`` } }] });
const turkish = async (_: string, input: Record<string, unknown>) =>
  reply(sent(input).map((item) => ({ ...item, title: `TR ${item.title}` })));
const titles = async (path = "/articles") => {
  const body = (await (await (await client())(path)).json()) as Record<string, { title: string; translated: number }[]>;
  return (body.articles ?? body.stories)!.map(({ title, translated }) => [title, translated]);
};

test("yalnızca yabancı haberler çevrilir, çevrilene kadar özgün başlık görünür", async () => {
  feeds = { aa: rss([["Türkçe haber", START - MINUTE]], "aa"), bbc: rss([["Foreign story", START]], "bbc") };
  await round(START);
  expect(await titles()).toEqual([["Foreign story", 0], ["Türkçe haber", 0]]);
  ai.mockImplementation(turkish);
  await runTranslations(env);
  expect(await titles()).toEqual([["TR Foreign story", 1], ["Türkçe haber", 0]]);
  await runTranslations(env);
  expect(ai).toHaveBeenCalledTimes(1);
});

test("hizmet kapalıyken deneme hakkı yanmaz, bozuk yanıt beş kez denenir", async () => {
  feeds = { bbc: rss([["First story", START], ["Second story", START - MINUTE]], "bbc") };
  await round(START);
  for (let i = 0; i < 7; i++) await runTranslations(env);
  expect(ai).toHaveBeenCalledTimes(7);

  ai.mockClear();
  ai.mockImplementation(async (_, input) => reply(sent(input).filter((i) => i.title === "First story").map((i) => ({ ...i, title: "İlk" }))));
  for (let i = 0; i < 7; i++) await runTranslations(env);
  expect(ai).toHaveBeenCalledTimes(5);
  expect(await titles()).toEqual([["İlk", 1], ["Second story", 0]]);
});

test("yabancı olayın bildirimi beklemeden çevrilir, çeviri yoksa özgün başlıkla gider", async () => {
  await setSetting(env.DB, "app:1", JSON.stringify({ mode: "live", quietEnabled: false }));
  await (await client())("/push/subscribe", "POST", await phone());
  ai.mockImplementation(turkish);
  feeds = { bbc: rss([["Magnitude 7.1 earthquake hits Japan", START]], "bbc") };
  await round(START);
  expect(pushes).toHaveLength(1);
  expect(await titles("/important")).toEqual([["TR Magnitude 7.1 earthquake hits Japan", 1]]);

  ai.mockRejectedValue(new Error("kota doldu"));
  feeds = { guardian: rss([["Magnitude 6.4 earthquake strikes Chile coast", START + 4 * MINUTE]], "guardian") };
  await round(START + 4 * MINUTE);
  expect(pushes).toHaveLength(2);
});

test("sıradaki haberler tablo taranmadan bulunur", () => {
  const plan = env.DB.raw.prepare(`EXPLAIN QUERY PLAN SELECT id FROM articles
    WHERE lang <> 'tr' AND title_tr IS NULL AND translate_failures < 5 ORDER BY published_at DESC, id DESC LIMIT 8`).all();
  expect(JSON.stringify(plan)).toContain("articles_untranslated");
});

type Journalists = { journalists: { id: number; kind: string; last_error: string | null }[] };
type Posts = { posts: { title: string; name: string; publisher: string | null; image: string | null }[] };
const bingItem = (title: string, at: number) =>
  `<rss><channel><item><title>${title}</title>
   <link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;tid=${Math.random()}&amp;url=https%3a%2f%2fornek.test%2f${at}&amp;c=1</link>
   <description>&#214;zet</description><pubDate>${new Date(at).toUTCString()}</pubDate><News:Source>Örnek Gazete</News:Source>
   <News:Image>http://www.bing.com/th?id=A&amp;pid=News</News:Image></item></channel></rss>`;

test("adıyla eklenen gazetecinin haberleri gelir, 15 dakikada bir yenilenir, çıkarınca silinir", async () => {
  const request = await client();
  const url = newsSearchUrl("Ayşe Örnek");
  expect(new URL(url).searchParams.get("q")).toBe('"Ayşe Örnek"');
  const now = Date.now();
  feeds[url] = bingItem("İlk haber", now - MINUTE);
  const added = (await (await request("/journalists", "POST", { name: " Ayşe  Örnek " })).json()) as Journalists;
  expect(added.journalists).toMatchObject([{ kind: "haber", last_error: null }]);
  const titles = async () => ((await (await request("/posts?name=Ay%C5%9Fe%20%C3%96rnek")).json()) as Posts).posts;
  expect(await titles()).toMatchObject([{ title: "İlk haber", name: "Ayşe Örnek", publisher: "Örnek Gazete" }]);
  expect(await titles()).toMatchObject([
    { url: `https://ornek.test/${now - MINUTE}`, summary: "Özet", image: "https://www.bing.com/th?id=A&pid=News&w=240&h=240&c=14" },
  ]);
  feeds[url] = bingItem("İlk haber", now - MINUTE); // Yönlendirme adresi değişse de aynı haber
  env.DB.raw.exec("UPDATE journalists SET last_checked_at = NULL");
  await runJournalists(env, now);
  expect(await titles()).toHaveLength(1);
  expect((await request("/journalists", "POST", { name: "Ayşe Örnek" })).status).toBe(400);

  feeds[url] = bingItem("İkinci haber", now);
  await runJournalists(env, now + 5 * MINUTE);
  expect(await titles()).toHaveLength(1);
  await runJournalists(env, now + 16 * MINUTE);
  expect((await titles()).map((p) => p.title)).toEqual(["İkinci haber", "İlk haber"]);
  expect(clusters()).toHaveLength(0);

  await request(`/journalists/${added.journalists[0]!.id}`, "DELETE");
  expect(await titles()).toHaveLength(0);
});

test("YouTube kanalı sayfasından bulunur, yanıt vermezse sonra yeniden denenir", async () => {
  const request = await client();
  const feed = `https://www.youtube.com/feeds/videos.xml?channel_id=UC${"a".repeat(22)}`;
  feeds["https://www.youtube.com/@ornek"] = `<html><link rel="alternate" type="application/rss+xml" title="RSS" href="${feed}"></html>`;
  const added = (await (await request("/journalists", "POST", { name: "Ali Örnek", address: "youtube.com/@ornek" })).json()) as { error?: string };
  expect(added.error).toContain("503"); // www'siz adres tanımlı değil
  const saved = (await (await request("/journalists", "POST", { name: "Ali Örnek", address: "https://www.youtube.com/@ornek" })).json()) as Journalists;
  expect(saved.journalists).toMatchObject([{ kind: "youtube", last_error: "HTTP 503" }]);

  const now = Date.now() + 16 * MINUTE;
  feeds[feed] = `<feed><entry><title>Yayın</title><link rel="alternate" href="https://www.youtube.com/watch?v=1"/>
    <published>${new Date(now).toISOString()}</published><media:group><media:content url="https://www.youtube.com/v/1"/>
    <media:thumbnail url="https://i.ytimg.com/1.jpg"/></media:group></entry></feed>`;
  await runJournalists(env, now);
  const { posts } = (await (await request("/posts")).json()) as Posts;
  expect(posts).toMatchObject([{ title: "Yayın", image: "https://i.ytimg.com/1.jpg" }]);
});

test("Telegram kanalı okunur, akışı olmayan yazar sayfasındaki liste izlenir", async () => {
  const request = await client();
  const at = new Date(Date.now() - MINUTE).toISOString();
  feeds["https://t.me/s/ornekkanal"] = `<div class="tgme_widget_message" data-post="ornekkanal/7">
    <i class="tgme_widget_message_user_photo"><img src="https://cdn.test/yuz.jpg"></i>
    <i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn.test/a.jpg')"></i><time class="message_video_duration">0:04</time>
    <div class="tgme_widget_message_text js-message_reply_text">Alıntı</div>
    <div class="tgme_widget_message_text js-message_text" dir="auto"><b>İlk satır</b><br/><br/>Devamı &amp; sonu.</div>
    <time datetime="${at}" class="time">12:00</time></div>
    <div class="tgme_widget_message" data-post="ornekkanal/8"><time datetime="${at}" class="time">12:01</time></div>`;
  const add = async (name: string, address: string) => (await request("/journalists", "POST", { name, address })).json();
  expect(await add("Can Örnek", "t.me/ornekkanal")).toMatchObject({ journalists: [{ kind: "telegram", last_error: null }] });
  const { posts } = (await (await request("/posts")).json()) as Posts;
  expect(posts).toMatchObject([
    { url: "https://t.me/ornekkanal/7", title: "İlk satır", summary: "Devamı & sonu.", image: "https://cdn.test/a.jpg", published_at: Date.parse(at) },
  ]);
  expect(await add("Can Örnek", "https://t.me/yokkanal1")).toMatchObject({ error: expect.stringContaining("Akış okunamadı") });

  feeds["https://www.ornek.test/yazar/can"] = "<html></html>";
  expect(await add("Can Örnek", "https://www.ornek.test/yazar/can")).toMatchObject({ error: expect.stringContaining("yazı listesi") });
  const day = new Date(Date.now() - 3 * 1440 * MINUTE).toISOString().slice(0, 10).split("-").reverse().join(".");
  feeds["https://www.ornek.test/yazar/can"] = `<a href="/yazar/can/kose-yazisi-12"><b>Köşe yazısı</b><i>${day}</i></a>`;
  expect(await add("Can Örnek", "https://www.ornek.test/yazar/can")).toMatchObject({ journalists: [{}, { kind: "yazi", last_error: null }] });
  const page = (await (await request("/posts")).json()) as Posts;
  expect(page.posts.map((p) => p.title)).toEqual(["İlk satır", "Köşe yazısı"]);
});

test("X profili yalnızca düğme olur, okunmaya çalışılmaz", async () => {
  const request = await client();
  const add = async (address: string) => (await request("/journalists", "POST", { name: "Can Örnek", address })).json();
  expect(await add("https://twitter.com/can_ornek?lang=tr")).toMatchObject({
    journalists: [{ kind: "x", profile: "https://x.com/can_ornek", last_error: null }],
  });
  expect(await add("x.com/can_ornek")).toMatchObject({ error: expect.stringContaining("zaten ekli") });
  expect(await add("https://x.com/can_ornek/status/1")).toMatchObject({ error: "X profilinin adresi geçersiz" });

  await runJournalists(env, Date.now() + 60 * MINUTE);
  expect(await (await request("/journalists")).json()).toMatchObject({ journalists: [{ last_error: null }] });
});

test("yazar sayfasında tüm sitenin akışı kabul edilmez", () => {
  const link = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`;
  const page = new URL("https://gazete.test/yazar/ayse/");
  expect(discoverFeed(link("/feed/") + link("/yazar/ayse/feed/"), page)).toBe("https://gazete.test/yazar/ayse/feed/");
  expect(discoverFeed(link("/feed/"), page)).toBeNull();
  expect(discoverFeed(link("/comments/feed/") + link("/feed/"), new URL("https://ayse.test/"))).toBe("https://ayse.test/feed/");
});

type People = { people: { id: number; name: string }[]; password: string };
const invite = async (owner: Awaited<ReturnType<typeof client>>, name = "Arkadaş") =>
  (await (await owner("/people", "POST", { name })).json()) as People;
const status = async (password: string) => (await api.request("https://app.test/api/login", {
  method: "POST", body: JSON.stringify({ password }), headers: { "content-type": "application/json" },
}, env)).status;

test("eklenen kişi kendi parolasıyla girer, kişileri yönetemez", async () => {
  const owner = await client();
  const { password } = await invite(owner);
  expect(password).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  expect(JSON.stringify(env.DB.raw.prepare("SELECT * FROM users").all())).not.toContain(password);
  const friend = await client(` ${password.toUpperCase().replaceAll("-", " ")} `);
  expect(await (await owner("/me")).json()).toEqual({ owner: true });
  expect(await (await friend("/me")).json()).toEqual({ owner: false });
  expect((await friend("/people")).status).toBe(403);
  expect((await friend("/people", "POST", { name: "Başkası" })).status).toBe(403);
  expect((await friend("/people/2", "DELETE")).status).toBe(403);
  expect((await friend("/people/2/password", "POST")).status).toBe(403);
});

test("kişinin çerezi başka kişiye çevrilemez", async () => {
  const { password } = await invite(await client());
  const response = await api.request("https://app.test/api/login", {
    method: "POST", body: JSON.stringify({ password }), headers: { "content-type": "application/json" },
  }, env);
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  const me = async (value: string) => (await api.request("https://app.test/api/me", { headers: { cookie: value } }, env)).status;
  expect(await me(cookie)).toBe(200);
  for (const forged of [cookie.replace(/\.2$/, ""), cookie.replace(/\.2$/, ".1"), cookie.replace(/\.2$/, ".3"), cookie.replace(/\.2$/, ".")]) {
    expect(await me(forged)).toBe(401);
  }
});

test("yeni parola eskisini ve açık oturumu kapatır, çıkarılan kişinin kaydı kalmaz", async () => {
  const owner = await client();
  const first = await invite(owner);
  const id = first.people[0]!.id;
  const old = await client(first.password);
  const { password } = (await (await owner(`/people/${id}/password`, "POST")).json()) as People;
  expect((await old("/me")).status).toBe(401);
  expect(await status(first.password)).toBe(401);

  const friend = await client(password);
  await friend("/push/subscribe", "POST", await phone());
  await friend("/journalists", "POST", { name: "Ayşe Örnek" });
  await owner(`/people/${id}`, "DELETE");
  expect((await friend("/me")).status).toBe(401);
  for (const table of ["push_subscriptions", "follows", "journalists"]) {
    expect(env.DB.raw.prepare(`SELECT * FROM ${table}`).all()).toHaveLength(0);
  }
  await owner("/people/1", "DELETE");
  expect((await owner("/me")).status).toBe(200);
  expect((await owner("/people/1/password", "POST")).status).toBe(404);
});

test("gazeteciler kişiye özeldir, ortak akış bir kez tutulur", async () => {
  const owner = await client();
  const friend = await client((await invite(owner)).password);
  feeds[newsSearchUrl("Ayşe Örnek")] = bingItem("Haber", Date.now() - MINUTE);
  await owner("/journalists", "POST", { name: "Ayşe Örnek" });
  const posts = async (who: typeof owner) => ((await (await who("/posts")).json()) as Posts).posts.length;
  expect([await posts(owner), await posts(friend)]).toEqual([1, 0]);
  const { journalists } = (await (await friend("/journalists", "POST", { name: "Ayşe Örnek" })).json()) as Journalists;
  expect([await posts(owner), await posts(friend)]).toEqual([1, 1]);
  expect(env.DB.raw.prepare("SELECT * FROM journalists").all()).toHaveLength(1);
  expect((await friend("/journalists", "POST", { name: "Ayşe Örnek" })).status).toBe(400);
  await owner(`/journalists/${journalists[0]!.id}`, "DELETE");
  expect([await posts(owner), await posts(friend)]).toEqual([0, 1]);
  await friend(`/journalists/${journalists[0]!.id}`, "DELETE");
  expect(env.DB.raw.prepare("SELECT * FROM posts").all()).toHaveLength(0);
});

test("herkes kendi kurallarına göre kendi telefonunda bildirim alır", async () => {
  const owner = await client(); // Deneme modunda.
  const friend = await client((await invite(owner)).password);
  await owner("/push/subscribe", "POST", await phone("sahip"));
  await friend("/push/subscribe", "POST", await phone("arkadas"));
  feeds = { aa: rss([["Van'da 6,1 büyüklüğünde deprem", START]], "aa") };
  await round(START);
  expect(pushes).toEqual(["https://push.test/arkadas"]);
  expect([decisions(1)[0]!.state, decisions(2)[0]!.state]).toEqual(["observed", "sent"]);

  await owner("/settings", "PUT", { mode: "live" });
  await friend("/settings", "PUT", { criticalKeywords: [] });
  feeds = { trt: rss([["Muğla'da 5,9 büyüklüğünde deprem oldu", START + 4 * MINUTE]], "trt") };
  await round(START + 4 * MINUTE);
  expect(pushes).toEqual(["https://push.test/arkadas", "https://push.test/sahip"]);
  await owner("/push/test", "POST");
  expect(pushes.at(-1)).toBe("https://push.test/sahip");
  expect(pushes).toHaveLength(3);
});

test("geniş pencere seçen kişi, dar pencere seçeni etkilemez", async () => {
  const owner = await client();
  const friend = await client((await invite(owner)).password);
  await owner("/settings", "PUT", { mode: "live", windowMinutes: 60 });
  await friend("/settings", "PUT", { windowMinutes: 360 });
  feeds = { aa: rss([["Van'da 6,1 büyüklüğünde deprem", START - 120 * MINUTE]], "aa") };
  await round(START);
  expect([decisions(1).length, decisions(2).length]).toEqual([0, 1]);
});

test("tek kullanıcılı sürümün verileri korunur", () => {
  const raw = new DatabaseSync(":memory:");
  const folder = new URL("../migrations/", import.meta.url);
  const files = readdirSync(folder).sort();
  const apply = (list: string[]) => list.forEach((file) => raw.exec(readFileSync(new URL(file, folder), "utf8")));
  apply(files.filter((file) => file < "0005"));
  raw.exec(`INSERT INTO settings VALUES ('app', '{"mode":"live"}');
    INSERT INTO journalists (id, name, kind, feed_url) VALUES (7, 'Ayşe', 'haber', 'https://a.test');
    INSERT INTO push_subscriptions VALUES ('https://push.test/1', 'p', 'a', 'https://app.test', 1);
    INSERT INTO clusters (id, lang, title, url, source_id, created_at, state, reason, critical, decided_at)
      VALUES (3, 'tr', 'Olay', 'https://a.test/1', 'aa', 1, 'sent', '3 kaynak', 0, 2), (4, 'tr', 'Sıradan', 'https://a.test/2', 'aa', 1, NULL, NULL, 0, NULL);`);
  apply(files.filter((file) => file >= "0005"));
  const all = (sql: string) => raw.prepare(sql).all();
  expect(all("SELECT value FROM settings WHERE key = 'app:1'")).toMatchObject([{ value: '{"mode":"live"}' }]);
  expect(all("SELECT * FROM follows")).toMatchObject([{ user_id: 1, journalist_id: 7, name: "Ayşe" }]);
  expect(all("SELECT user_id FROM push_subscriptions")).toMatchObject([{ user_id: 1 }]);
  expect(all("SELECT * FROM decisions")).toMatchObject([{ user_id: 1, cluster_id: 3, state: "sent", reason: "3 kaynak", decided_at: 2 }]);
});

test("yazar sayfası: başlık, tarih ve özet bağlantının içinden bulunur", () => {
  const now = Date.parse("2026-12-25T18:00:00Z");
  const items = parseAuthorPage(`
    <a href="/yazarlar/ayse/2026-12-25/dogrular-ve-yanlislar"><span>Köşe Yazıları</span><span>Aralık 25, 2026</span><h3>Doğrular ve yanlışlar</h3></a>
    <a href="https://gazete.test/yazarlar/ayse/5-8-milyar-odeyen-belediye-99"><!-- Baş --><div>&#x35;,8 milyar ödeyen belediye</div>
      <div>Bu özet, listede başlığın altında görünen ve kırk harften uzun olan metindir.</div><span>20.12.2026</span></a>
    <a href="/yazarlar/ayse/tarihsiz-yazi">Tarihsiz yazı</a>
    <a href="/yazarlar/mehmet/baska-yazar">Başka yazar 20.12.2026</a>
    <a href="https://baska.test/yazarlar/ayse/baska-site">Başka site<i>20.12.2026</i></a>`, new URL("https://gazete.test/yazarlar/ayse"), now);
  expect(items).toMatchObject([
    { title: "Doğrular ve yanlışlar", publishedAt: now, summary: "" },
    { title: "5,8 milyar ödeyen belediye", publishedAt: Date.parse("2026-12-20T09:00:00Z"), summary: expect.stringContaining("Bu özet") },
  ]);
  expect(parseAuthorPage("<a href='/'>x</a>", new URL("https://gazete.test/"))).toBeNull();
});

test("Google ile eklenmiş kayıtlar yeni aramaya taşınır", () => {
  env.DB.raw.exec(`INSERT INTO journalists (name, kind, feed_url, last_error, last_checked_at) VALUES
    ('Ayşe Örnek', 'haber', 'https://news.google.com/a', 'HTTP 503', 5), ('Ayşe Örnek', 'yazi', 'https://news.google.com/b', 'HTTP 503', 5)`);
  env.DB.raw.exec(readFileSync(new URL("../migrations/0004_news_search.sql", import.meta.url), "utf8"));
  expect(env.DB.raw.prepare("SELECT kind, feed_url, last_error, last_checked_at FROM journalists").all()).toEqual([
    { kind: "haber", feed_url: "haber:Ayşe Örnek", last_error: null, last_checked_at: null },
  ]);
});

test("X profili kişiye özel listede de düğme olur, okunmaz", async () => {
  const owner = await client();
  const friend = await client((await invite(owner)).password);
  const profiles = async (who: typeof owner) =>
    ((await (await who("/journalists")).json()) as { journalists: { profile: string | null }[] }).journalists.map((j) => j.profile);
  await owner("/journalists", "POST", { name: "Ayşe Örnek", address: "x.com/ayse" });
  expect([await profiles(owner), await profiles(friend)]).toEqual([["https://x.com/ayse"], []]);
  await friend("/journalists", "POST", { name: "Ayşe Örnek", address: "https://x.com/ayse" });
  await owner("/journalists/1", "DELETE");
  expect([await profiles(owner), await profiles(friend)]).toEqual([[], ["https://x.com/ayse"]]);
});
