\set ON_ERROR_STOP on
BEGIN;

-- AutoKDD deterministik puan kuralları kataloğu (3NF: tek gerçek kaynak).
-- ML modeli (DMBGN) yalnız kupon dönüşüm olasılığı için kullanılır; davranış puanları
-- veritabanı tetikleyicileriyle sürekli, otomatik ve yinelenmeye kapalı (idempotent) yazılır.
CREATE TABLE IF NOT EXISTS vtysp.puan_kurallari (
    kural_kodu text PRIMARY KEY CHECK (btrim(kural_kodu) <> ''),
    ad text NOT NULL CHECK (btrim(ad) <> ''),
    aciklama text NOT NULL CHECK (btrim(aciklama) <> ''),
    puan integer NOT NULL CHECK (puan > 0),
    tekrar_politikasi text NOT NULL CHECK (tekrar_politikasi IN ('dakika_basi', 'urun_basi', 'olay_basi')),
    sira smallint NOT NULL DEFAULT 10,
    aktif boolean NOT NULL DEFAULT true
);

INSERT INTO vtysp.puan_kurallari (kural_kodu, ad, aciklama, puan, tekrar_politikasi, sira, aktif)
VALUES
    ('aktif_dakika', 'Aktif kalma süresi', 'Vitrin sekmesi açıkken geçirilen her tam aktif dakika (+1 puan)', 1, 'dakika_basi', 1, true),
    ('urun_goruntuleme', 'Ürün inceleme', 'Farklı bir ürünü ilk kez inceleme (ürün başına 1 kez)', 2, 'urun_basi', 2, true),
    ('sepete_ekle', 'Sepete ekleme', 'Farklı bir ürünü ilk kez sepete ekleme (ürün başına 1 kez)', 4, 'urun_basi', 3, true),
    ('urun_begen', 'Ürün beğenme', 'Bir ürünü ilk kez beğenme (ürün başına 1 kez)', 5, 'urun_basi', 4, true),
    ('kupon_kabul_edildi', 'Kupon kabul etme', 'Bir kupon teklifini kabul etme (teklif başına 1 kez)', 3, 'olay_basi', 5, true),
    ('siparis_ver', 'Sipariş tamamlama', 'Geçerli her sipariş kaydı için (sipariş başına 1 kez)', 10, 'olay_basi', 6, true),
    ('indirimli_siparis', 'Kuponlu sipariş bonusu', 'Kabul edilen kuponla tamamlanan siparişe ek bonus (+5, toplam +15)', 5, 'olay_basi', 7, true)
ON CONFLICT (kural_kodu) DO UPDATE SET
    ad = EXCLUDED.ad,
    aciklama = EXCLUDED.aciklama,
    puan = EXCLUDED.puan,
    tekrar_politikasi = EXCLUDED.tekrar_politikasi,
    sira = EXCLUDED.sira,
    aktif = EXCLUDED.aktif;

-- Otomatik puan defteri: tüm davranış puanları tetikleyicilerle tekil anahtarla yazılır.
CREATE TABLE IF NOT EXISTS vtysp.puan_hareketleri (
    hareket_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    musteri_id vtysp.kimlik NOT NULL REFERENCES vtysp.kullanicilar (musteri_id) ON DELETE CASCADE,
    kural_kodu text NOT NULL REFERENCES vtysp.puan_kurallari (kural_kodu),
    tekil_anahtar text NOT NULL CHECK (btrim(tekil_anahtar) <> ''),
    puan integer NOT NULL CHECK (puan > 0),
    olay_id bigint REFERENCES vtysp.vitrin_olaylari (olay_id) ON DELETE SET NULL,
    urun_id vtysp.kimlik REFERENCES vtysp.urunler (urun_id) ON DELETE CASCADE,
    oturum_id uuid,
    kaynak text NOT NULL CHECK (kaynak IN ('vitrin', 'yukleme', 'panel', 'sistem')),
    olusturma_zamani timestamptz NOT NULL DEFAULT now(),
    UNIQUE (musteri_id, kural_kodu, tekil_anahtar)
);

CREATE INDEX IF NOT EXISTS puan_hareketleri_musteri_zaman_idx
    ON vtysp.puan_hareketleri (musteri_id, olusturma_zamani DESC, hareket_id DESC);

-- Ortak yardımcı: kural aktifse tekil anahtarla otomatik puan hareketi yazar.
CREATE OR REPLACE FUNCTION vtysp.puan_yaz(
    p_musteri vtysp.kimlik,
    p_kural text,
    p_tekil text,
    p_olay bigint,
    p_urun vtysp.kimlik,
    p_oturum uuid,
    p_kaynak text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_puan integer;
BEGIN
    SELECT puan INTO v_puan
    FROM vtysp.puan_kurallari
    WHERE kural_kodu = p_kural AND aktif;
    IF v_puan IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO vtysp.puan_hareketleri
        (musteri_id, kural_kodu, tekil_anahtar, puan, olay_id, urun_id, oturum_id, kaynak)
    VALUES
        (p_musteri, p_kural, p_tekil, v_puan, p_olay, p_urun, p_oturum, p_kaynak)
    ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO UPDATE SET
        olay_id = COALESCE(vtysp.puan_hareketleri.olay_id, EXCLUDED.olay_id),
        urun_id = COALESCE(vtysp.puan_hareketleri.urun_id, EXCLUDED.urun_id),
        oturum_id = COALESCE(vtysp.puan_hareketleri.oturum_id, EXCLUDED.oturum_id),
        kaynak = CASE
            WHEN vtysp.puan_hareketleri.kaynak = 'sistem' THEN EXCLUDED.kaynak
            ELSE vtysp.puan_hareketleri.kaynak
        END;
END $$;

-- Tetikleyici 1: vitrin_olaylari kaydı oluştuğunda (canlı vitrin veya JSON yükleme) otomatik puanla.
CREATE OR REPLACE FUNCTION vtysp.olay_puanla() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_kaynak text := CASE WHEN NEW.yuklendi THEN 'yukleme' ELSE 'vitrin' END;
BEGIN
    IF NEW.olay_turu = 'urun_goruntuleme' THEN
        PERFORM vtysp.puan_yaz(NEW.musteri_id, 'urun_goruntuleme', 'urun:' || NEW.urun_id,
                               NEW.olay_id, NEW.urun_id, NEW.oturum_id, v_kaynak);
        INSERT INTO vtysp.urun_ilgisi (musteri_id, urun_id)
        VALUES (NEW.musteri_id, NEW.urun_id)
        ON CONFLICT DO NOTHING;
    ELSIF NEW.olay_turu = 'sepete_ekle' THEN
        PERFORM vtysp.puan_yaz(NEW.musteri_id, 'sepete_ekle', 'urun:' || NEW.urun_id,
                               NEW.olay_id, NEW.urun_id, NEW.oturum_id, v_kaynak);
    ELSIF NEW.olay_turu = 'siparis_ver' THEN
        PERFORM vtysp.puan_yaz(NEW.musteri_id, 'siparis_ver', 'olay:' || NEW.olay_id::text,
                               NEW.olay_id, NEW.urun_id, NEW.oturum_id, v_kaynak);
        IF NEW.indirimli THEN
            PERFORM vtysp.puan_yaz(NEW.musteri_id, 'indirimli_siparis', 'olay:' || NEW.olay_id::text,
                                   NEW.olay_id, NEW.urun_id, NEW.oturum_id, v_kaynak);
        END IF;
    ELSIF NEW.olay_turu = 'kupon_kabul_edildi' AND NEW.teklif_id IS NOT NULL THEN
        PERFORM vtysp.puan_yaz(NEW.musteri_id, 'kupon_kabul_edildi', 'teklif:' || NEW.teklif_id,
                               NEW.olay_id, NEW.urun_id, NEW.oturum_id, v_kaynak);
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER olay_puanla
    AFTER INSERT ON vtysp.vitrin_olaylari
    FOR EACH ROW EXECUTE FUNCTION vtysp.olay_puanla();

-- Olay sonrası oturum/yuklendi güncellenirse hareket metaverisini eşitle.
CREATE OR REPLACE FUNCTION vtysp.olay_puan_metaveri() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE vtysp.puan_hareketleri
    SET oturum_id = COALESCE(oturum_id, NEW.oturum_id),
        kaynak = CASE WHEN NEW.yuklendi THEN 'yukleme' ELSE kaynak END
    WHERE olay_id = NEW.olay_id;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER olay_puan_metaveri
    AFTER UPDATE OF oturum_id, yuklendi ON vtysp.vitrin_olaylari
    FOR EACH ROW EXECUTE FUNCTION vtysp.olay_puan_metaveri();

-- Tetikleyici 2: urun_ilgisi (ürün görüntüleme / beğenme) kaydında otomatik puanla.
CREATE OR REPLACE FUNCTION vtysp.ilgi_puanla() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_oturum uuid;
BEGIN
    SELECT son_oturum INTO v_oturum FROM vtysp.vitrin_puanlari WHERE musteri_id = NEW.musteri_id;
    PERFORM vtysp.puan_yaz(NEW.musteri_id, 'urun_goruntuleme', 'urun:' || NEW.urun_id,
                           NULL, NEW.urun_id, v_oturum, 'vitrin');
    IF NEW.begeni_zamani IS NOT NULL THEN
        PERFORM vtysp.puan_yaz(NEW.musteri_id, 'urun_begen', 'urun:' || NEW.urun_id,
                               NULL, NEW.urun_id, v_oturum, 'vitrin');
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER ilgi_puanla
    AFTER INSERT OR UPDATE OF begeni_zamani ON vtysp.urun_ilgisi
    FOR EACH ROW EXECUTE FUNCTION vtysp.ilgi_puanla();

-- Tetikleyici 3: kupon ataması (hem panel hem vitrinden kabul) gerçekleştiğinde otomatik puanla.
CREATE OR REPLACE FUNCTION vtysp.atama_puanla() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_musteri vtysp.kimlik;
    v_urun vtysp.kimlik;
BEGIN
    SELECT r.musteri_id, r.urun_id INTO v_musteri, v_urun
    FROM vtysp.teklifler t
    JOIN vtysp.skorlar s USING (skor_id)
    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
    WHERE t.teklif_id = NEW.teklif_id;
    IF v_musteri IS NOT NULL THEN
        PERFORM vtysp.puan_yaz(v_musteri, 'kupon_kabul_edildi', 'teklif:' || NEW.teklif_id,
                               NULL, v_urun, NULL, 'sistem');
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER atama_puanla
    AFTER INSERT ON vtysp.atamalar
    FOR EACH ROW EXECUTE FUNCTION vtysp.atama_puanla();

-- Mevcut verileri idempotent biçimde puan defterine aktar (tek seferlik geri dolum).
INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, urun_id, kaynak, olusturma_zamani)
SELECT i.musteri_id, 'urun_goruntuleme', 'urun:' || i.urun_id, k.puan, i.urun_id, 'vitrin', i.ilk_goruntuleme
FROM vtysp.urun_ilgisi i
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'urun_goruntuleme' AND k.aktif
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, urun_id, kaynak, olusturma_zamani)
SELECT i.musteri_id, 'urun_begen', 'urun:' || i.urun_id, k.puan, i.urun_id, 'vitrin', i.begeni_zamani
FROM vtysp.urun_ilgisi i
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'urun_begen' AND k.aktif
WHERE i.begeni_zamani IS NOT NULL
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, olay_id, urun_id, oturum_id, kaynak, olusturma_zamani)
SELECT v.musteri_id, 'urun_goruntuleme', 'urun:' || v.urun_id, k.puan, v.olay_id, v.urun_id, v.oturum_id,
       CASE WHEN v.yuklendi THEN 'yukleme' ELSE 'vitrin' END, v.olay_zamani
FROM vtysp.vitrin_olaylari v
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'urun_goruntuleme' AND k.aktif
WHERE v.olay_turu = 'urun_goruntuleme'
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, olay_id, urun_id, oturum_id, kaynak, olusturma_zamani)
SELECT v.musteri_id, 'sepete_ekle', 'urun:' || v.urun_id, k.puan, v.olay_id, v.urun_id, v.oturum_id,
       CASE WHEN v.yuklendi THEN 'yukleme' ELSE 'vitrin' END, v.olay_zamani
FROM vtysp.vitrin_olaylari v
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'sepete_ekle' AND k.aktif
WHERE v.olay_turu = 'sepete_ekle'
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, olay_id, urun_id, oturum_id, kaynak, olusturma_zamani)
SELECT v.musteri_id, 'siparis_ver', 'olay:' || v.olay_id::text, k.puan, v.olay_id, v.urun_id, v.oturum_id,
       CASE WHEN v.yuklendi THEN 'yukleme' ELSE 'vitrin' END, v.olay_zamani
FROM vtysp.vitrin_olaylari v
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'siparis_ver' AND k.aktif
WHERE v.olay_turu = 'siparis_ver'
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, olay_id, urun_id, oturum_id, kaynak, olusturma_zamani)
SELECT v.musteri_id, 'indirimli_siparis', 'olay:' || v.olay_id::text, k.puan, v.olay_id, v.urun_id, v.oturum_id,
       CASE WHEN v.yuklendi THEN 'yukleme' ELSE 'vitrin' END, v.olay_zamani
FROM vtysp.vitrin_olaylari v
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'indirimli_siparis' AND k.aktif
WHERE v.olay_turu = 'siparis_ver' AND v.indirimli
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

INSERT INTO vtysp.puan_hareketleri (musteri_id, kural_kodu, tekil_anahtar, puan, urun_id, kaynak, olusturma_zamani)
SELECT r.musteri_id, 'kupon_kabul_edildi', 'teklif:' || a.teklif_id, k.puan, r.urun_id, 'sistem', a.atama_zamani
FROM vtysp.atamalar a
JOIN vtysp.teklifler t USING (teklif_id)
JOIN vtysp.skorlar s USING (skor_id)
JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
JOIN vtysp.puan_kurallari k ON k.kural_kodu = 'kupon_kabul_edildi' AND k.aktif
ON CONFLICT (musteri_id, kural_kodu, tekil_anahtar) DO NOTHING;

-- Canlı puan özeti görünümü (3NF: toplam puan defterden ve aktif süreden anlık türetilir).
-- 025 migration'ı puan_harcamalari ekledikten sonra 019 görünümü daraltmaz; 025 güncel görünümü yazar.
DO $$
BEGIN
    IF to_regclass('vtysp.puan_harcamalari') IS NULL THEN
        EXECUTE $view$
            CREATE OR REPLACE VIEW vtysp.vitrin_puan_ozeti AS
            SELECT
                p.musteri_id,
                p.baslangic,
                p.aktif_saniye,
                coalesce(h.urun_sayisi, 0)::bigint AS urun_sayisi,
                coalesce(h.begeni_sayisi, 0)::bigint AS begeni_sayisi,
                (p.baslangic
                 + (p.aktif_saniye / 60) * coalesce((SELECT puan FROM vtysp.puan_kurallari WHERE kural_kodu = 'aktif_dakika' AND aktif), 1)
                 + coalesce(h.davranis_puani, 0))::bigint AS puan,
                coalesce(h.sepet_sayisi, 0)::bigint AS sepet_sayisi,
                coalesce(h.siparis_sayisi, 0)::bigint AS siparis_sayisi,
                coalesce(h.indirimli_siparis_sayisi, 0)::bigint AS indirimli_siparis_sayisi,
                coalesce(h.kupon_kabul_sayisi, 0)::bigint AS kupon_kabul_sayisi,
                coalesce(h.davranis_puani, 0)::bigint AS davranis_puani
            FROM vtysp.vitrin_puanlari p
            LEFT JOIN LATERAL (
                SELECT
                    count(*) FILTER (WHERE kural_kodu = 'urun_goruntuleme') AS urun_sayisi,
                    count(*) FILTER (WHERE kural_kodu = 'urun_begen') AS begeni_sayisi,
                    count(*) FILTER (WHERE kural_kodu = 'sepete_ekle') AS sepet_sayisi,
                    count(*) FILTER (WHERE kural_kodu = 'siparis_ver') AS siparis_sayisi,
                    count(*) FILTER (WHERE kural_kodu = 'indirimli_siparis') AS indirimli_siparis_sayisi,
                    count(*) FILTER (WHERE kural_kodu = 'kupon_kabul_edildi') AS kupon_kabul_sayisi,
                    coalesce(sum(puan), 0) AS davranis_puani
                FROM vtysp.puan_hareketleri
                WHERE musteri_id = p.musteri_id
            ) h ON true
        $view$;
    END IF;
END $$;

COMMIT;
