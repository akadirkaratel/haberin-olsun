-- Yabancı dildeki haberlerin Türkçesi. NULL: henüz çevrilmedi; o sırada özgün metin gösterilir.
ALTER TABLE articles ADD COLUMN title_tr TEXT;
ALTER TABLE articles ADD COLUMN summary_tr TEXT;
-- Modelin bozuk yanıt verdiği deneme sayısı.
ALTER TABLE articles ADD COLUMN translate_failures INTEGER NOT NULL DEFAULT 0;
-- Sıradakileri her seferinde tüm tabloyu okumadan bulmak için (D1'in günlük okuma kotası).
CREATE INDEX articles_untranslated ON articles (published_at DESC, id DESC)
  WHERE lang <> 'tr' AND title_tr IS NULL AND translate_failures < 5;
