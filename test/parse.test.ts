import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseFeed } from "../worker/feeds/parse.ts";

test("Atom okur, takip parametresini atar, güvensiz bağlantıyı eler", () => {
  const items = parseFeed(readFileSync(new URL("./fixtures/ntv-atom.xml", import.meta.url), "utf8"));
  expect(items).toEqual([
    {
      key: "https://www.ntv.com.tr/turkiye/toren,abc?id=5",
      url: "https://www.ntv.com.tr/turkiye/toren,abc?id=5",
      title: 'Ankara\'da "büyük" tören & geçit',
      summary: 'Özet "metni"',
      image: "https://cdn.ntv.com.tr/a.jpg",
      publisher: null,
      publishedAt: Date.parse("2026-12-24T18:11:06Z"),
    },
  ]);
});

test("RSS okur: imageUrl, yorum satırı, medya görseli, eksik tarih", () => {
  const items = parseFeed(`<rss><channel><title>TRT</title><link>https://x.tr</link><image><url>https://x.tr/logo.gif</url></image>
    <item><title>Bir &#252;lke</title><link>https://x.tr/1#0</link><imageUrl>https://x.tr/1.jpg</imageUrl>
      <description><![CDATA[<!-- <img src="a.jpg"> -->Metin]]></description><pubDate>Thu, 24 Dec 2026 20:16:00 +0300</pubDate></item>
    <item><title>İki</title><link><![CDATA[https://x.tr/2]]></link><media:thumbnail width="240" url="https://x.tr/2.jpg"/></item>
  </channel></rss>`);
  expect(items.map((i) => [i.title, i.url, i.image, i.summary, i.publishedAt])).toEqual([
    ["Bir ülke", "https://x.tr/1", "https://x.tr/1.jpg", "Metin", Date.parse("2026-12-24T17:16:00Z")],
    ["İki", "https://x.tr/2", "https://x.tr/2.jpg", "", null],
  ]);
});

test("Haber olmayan yanıtta boş döner", () => {
  expect(parseFeed("<html><body>Erişim engellendi</body></html>")).toEqual([]);
});
