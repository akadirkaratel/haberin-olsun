# Haberin Olsun

Türkiye ve dünyadan haberleri RSS ile toplayan, önemli gelişmelerde telefona bildirim gönderen, sahibinin ve eklediği birkaç kişinin kullandığı PWA.
Tek bir Cloudflare Worker, D1 veritabanı ve React arayüzünden oluşur.

## Yayına alma (tarayıcıdan)

1. Cloudflare'de **My Profile > API Tokens > Create Token** ile "Edit Cloudflare Workers" şablonunu aç,
   izinlere **Account > D1 > Edit** ekle ve anahtarı oluştur. Bu izin olmadan veritabanı kurulamaz.
2. **Workers & Pages** altında bu GitHub deposunu içe aktar. Proje adı `haberin-olsun` olmalı.
   Derleme komutunu boş bırak, yayın komutuna `npm run deploy` yaz, API anahtarı olarak 1. adımdakini seç.
3. İlk yayından sonra Worker'ın **Settings > Variables and Secrets** bölümünde `APP_PASSWORD` adlı bir **Secret** ekle.
   Uygulamaya bu parolayla girilir; uzun ve başka yerde kullanmadığın bir parola seç.
4. Android'de adresi Chrome ile aç, giriş yap, menüden uygulamayı yükle. **Ayarlar > Bildirimleri aç** ve deneme gönder.

`main` dalına giden her değişiklik otomatik yayınlanır.

## Bilgisayardan yayına alma

Node.js 22 veya üzeri gerekir:

```
npm install
npx wrangler login
npm run deploy
npx wrangler secret put APP_PASSWORD
```

## Yerel geliştirme

`.dev.vars.example` dosyasını `.dev.vars` adıyla kopyala. İki ayrı terminalde `npm run build && npm run dev:worker` ve
`npm run dev` çalıştır. Zamanlanmış görevi elle tetiklemek için `http://localhost:8787/cdn-cgi/local/scheduled` adresini aç.
Yerelde çeviri yapılmaz, haberler özgün dilinde kalır. Testler: `npm test`.

## Bildirim kuralları

Uygulama deneme modunda başlar: önemli bulduğu haberleri **Önemli** sekmesinde toplar ama bildirim göndermez.
Seçimler doğru görünüyorsa **Ayarlar > Önemli haberleri bildir** kutusunu aç. Eşikler, sessiz saatler ve kritik kelimeler
de oradan değişir. Kaynak listesi `worker/feeds/sources.ts` dosyasındadır.

## Başka kişiler

Sahip, **Ayarlar > Kişiler** bölümünden en fazla dört kişi ekler. Uygulama her kişiye bir parola üretir ve bir kez gösterir;
veritabanında yalnızca özeti durur. Haber akışı ortaktır; gazeteciler, ayarlar, önemli haberler ve bildirimler kişiye özeldir.
**Yeni parola** eskisini ve açık oturumları kapatır, **Çıkar** kişinin bütün kayıtlarını siler. `APP_PASSWORD` sahibin parolasıdır.

iPhone'da (iOS 16.4 ve üzeri) bildirim için adres Safari'de açılır, **Paylaş > Ana Ekrana Ekle** seçilir ve uygulamaya ana
ekrandaki simgesinden girilir. iPhone'da bildirime dokununca haberin kendisi değil **Önemli** sekmesi açılır.

## Çeviri

Yabancı kaynakların başlık ve özetleri Cloudflare Workers AI ile Türkçeye çevrilir (`worker/translate.ts`). Ayrı anahtar gerekmez;
ücretsiz planın günlük 10.000 nöronluk kotası kullanılır. Yeni haber kısa süre İngilizce görünebilir, çeviri iki dakikada bir çalışır.
Kota biterse haberler özgün dilinde kalır ve kota yenilenince çevrilir. Karta dokununca açılan sayfa kaynağın kendi dilindedir.

## Gazeteciler

**Gazeteciler** sekmesinde **Düzenle** ile gazeteci eklenir. Yalnızca ad yazılırsa adının geçtiği haberler Bing Haberler'den
gelir. YouTube kanalının, herkese açık Telegram kanalının ya da yazdığı sitenin adresi yazılırsa o izlenir: sitenin yazara ait RSS
akışı varsa oradan, yoksa yazarın sayfasındaki yazı listesinden
(ör. gazetenin yazar sayfası). Google Haberler, Cloudflare'i engellediği için kullanılmaz. Aynı kişi için birden çok adres eklenebilir.
X (Twitter) ücretsiz okunamaz; X profilinin adresi yazılırsa gazetecinin adının yanında profili açan bir düğme çıkar.
Her kayıt en sık 15 dakikada bir okunur; bu haberler bildirim üretmez.

## Simge

Mustafa Kemal'in 1922 tarihli kalpaklı portresi, Agence Meurisse, Bibliothèque nationale de France
([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Mustapha_Kemal_g%C3%A9n%C3%A9ralissime_des_arm%C3%A9es_K%C3%A9malistes_(gros_plan)_-_btv1b9053984d.jpg),
kamu malı). Fotoğraf yalnızca kırpılıp boyutlandırıldı.
