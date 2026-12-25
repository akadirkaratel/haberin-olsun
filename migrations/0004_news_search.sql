-- Google Haberler, Cloudflare'den gelen istekleri engelliyor. Arama adresi artık saklanmaz, addan üretilir.
UPDATE journalists SET feed_url = 'haber:' || name, etag = NULL, last_modified = NULL, last_checked_at = NULL, last_error = NULL
WHERE kind = 'haber';
-- "yazi" artık yazarın kendi sayfasıdır; Google aramasıyla eklenenler hiç okunamadı.
DELETE FROM journalists WHERE kind = 'yazi';
