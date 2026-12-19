\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA IF NOT EXISTS kaynak;

-- Ham DMBGN (kdd_data.pkl.zip) veri setinin eksiksiz, kayıpsız kopyası.
-- Bu tablolar vtysp proje şemasından tamamen bağımsızdır; hiçbir kolon, satır
-- veya değer (ör. label=0 iken voucher_redeem_time, tüm 462 promotion_id,
-- 286.735 ürün satırı ve gömme vektörleri) filtrelenmez veya dönüştürülmez.

CREATE TABLE IF NOT EXISTS kaynak.dmbgn_arsiv (
    arsiv_id text PRIMARY KEY,
    dosya_adi text NOT NULL,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    oturum_satir_sayisi integer NOT NULL CHECK (oturum_satir_sayisi >= 0),
    davranis_satir_sayisi integer NOT NULL CHECK (davranis_satir_sayisi >= 0),
    urun_satir_sayisi integer NOT NULL CHECK (urun_satir_sayisi >= 0),
    aktarim_zamani timestamptz NOT NULL DEFAULT now()
);

-- Frame 1: log_df (62.068 satır × 19 ham kolon)
CREATE TABLE IF NOT EXISTS kaynak.dmbgn_ham_oturumlar (
    arsiv_id text NOT NULL REFERENCES kaynak.dmbgn_arsiv ON DELETE CASCADE,
    satir_no bigint NOT NULL,
    session_id text NOT NULL,
    label smallint NOT NULL,
    user_id text NOT NULL,
    promotion_id text NOT NULL,
    voucher_min_spend bigint NOT NULL,
    voucher_discount bigint NOT NULL,
    voucher_collect_time bigint NOT NULL,
    voucher_redeem_time bigint,
    campaign_name text NOT NULL,
    user_age_level double precision,
    user_gender text,
    user_purchase_level double precision,
    user_trd__orders_cnt_hist double precision,
    user_trd__actual_gmv_usd_hist double precision,
    user_trd__orders_cnt_platform_discount_hist double precision,
    user_trd__max_gmv_usd_hist double precision,
    user_trd__avg_gmv_usd_hist double precision,
    user_trd__min_gmv_usd_hist double precision,
    dtype text NOT NULL,
    PRIMARY KEY (arsiv_id, satir_no),
    UNIQUE (arsiv_id, session_id)
);

CREATE INDEX IF NOT EXISTS dmbgn_ham_oturum_user_idx
    ON kaynak.dmbgn_ham_oturumlar (arsiv_id, user_id, voucher_collect_time);
CREATE INDEX IF NOT EXISTS dmbgn_ham_oturum_promo_idx
    ON kaynak.dmbgn_ham_oturumlar (arsiv_id, promotion_id, campaign_name);
CREATE INDEX IF NOT EXISTS dmbgn_ham_oturum_esleme_idx
    ON kaynak.dmbgn_ham_oturumlar (
        arsiv_id, user_id, promotion_id, campaign_name,
        voucher_min_spend, voucher_discount, voucher_collect_time DESC, session_id
    );

-- Frame 2: action_df (1.118.593 satır × 14 ham kolon)
CREATE TABLE IF NOT EXISTS kaynak.dmbgn_ham_davranislar (
    arsiv_id text NOT NULL,
    satir_no bigint NOT NULL,
    label smallint NOT NULL,
    session_id text NOT NULL,
    promotion_id text NOT NULL,
    voucher_min_spend bigint NOT NULL,
    voucher_discount_amount bigint NOT NULL,
    voucher_collect_time bigint NOT NULL,
    item_id text NOT NULL,
    action_type text NOT NULL,
    type text NOT NULL,
    rk integer NOT NULL,
    action_time bigint NOT NULL,
    item_category_id bigint NOT NULL,
    item_brand_id bigint NOT NULL,
    item_price_level double precision,
    PRIMARY KEY (arsiv_id, satir_no),
    UNIQUE (arsiv_id, session_id, action_type, type, rk),
    FOREIGN KEY (arsiv_id, session_id)
        REFERENCES kaynak.dmbgn_ham_oturumlar (arsiv_id, session_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS dmbgn_ham_davranis_session_idx
    ON kaynak.dmbgn_ham_davranislar (arsiv_id, session_id, type, action_type, rk);
CREATE INDEX IF NOT EXISTS dmbgn_ham_davranis_item_idx
    ON kaynak.dmbgn_ham_davranislar (arsiv_id, item_id);
CREATE INDEX IF NOT EXISTS dmbgn_ham_davranis_bef10_idx
    ON kaynak.dmbgn_ham_davranislar (arsiv_id, session_id, action_time)
    WHERE type = 'bef' AND rk <= 10;

-- Frame 3: item_df (286.735 satır × 6 ham kolon)
CREATE TABLE IF NOT EXISTS kaynak.dmbgn_ham_urunler (
    arsiv_id text NOT NULL REFERENCES kaynak.dmbgn_arsiv ON DELETE CASCADE,
    satir_no bigint NOT NULL,
    item_id text NOT NULL,
    atc_emb text,
    ord_emb text,
    brand_id bigint NOT NULL,
    shop_id double precision,
    price_level double precision,
    PRIMARY KEY (arsiv_id, satir_no)
);

CREATE INDEX IF NOT EXISTS dmbgn_ham_urun_item_idx
    ON kaynak.dmbgn_ham_urunler (arsiv_id, item_id, satir_no);

-- 3NF salt okunur kaynak görünümleri (ham veriyi bozmadan tekilleştirilmiş analiz katmanı)
CREATE OR REPLACE VIEW kaynak.dmbgn_kullanicilar AS
SELECT
    arsiv_id,
    user_id,
    min(user_age_level) AS user_age_level,
    min(user_gender) AS user_gender,
    min(user_purchase_level) AS user_purchase_level,
    count(*) AS oturum_sayisi,
    count(*) FILTER (WHERE dtype = 'train') AS egitim_oturum_sayisi,
    count(*) FILTER (WHERE dtype = 'test') AS test_oturum_sayisi,
    count(*) FILTER (WHERE label = 1) AS kullanim_sayisi
FROM kaynak.dmbgn_ham_oturumlar
GROUP BY arsiv_id, user_id;

CREATE OR REPLACE VIEW kaynak.dmbgn_kupon_kosullari AS
SELECT
    arsiv_id,
    promotion_id,
    campaign_name,
    voucher_min_spend,
    voucher_discount,
    count(*) AS oturum_sayisi,
    count(*) FILTER (WHERE label = 1) AS kullanim_sayisi
FROM kaynak.dmbgn_ham_oturumlar
GROUP BY arsiv_id, promotion_id, campaign_name, voucher_min_spend, voucher_discount;

CREATE OR REPLACE VIEW kaynak.dmbgn_urun_ozeti AS
SELECT
    arsiv_id,
    item_id,
    min(price_level) AS price_level,
    count(*) AS ham_satir_sayisi,
    count(DISTINCT brand_id) AS marka_sayisi,
    count(DISTINCT shop_id) AS magaza_sayisi,
    bool_or(atc_emb IS NOT NULL) AS sepet_gommesi_var,
    bool_or(ord_emb IS NOT NULL) AS siparis_gommesi_var
FROM kaynak.dmbgn_ham_urunler
GROUP BY arsiv_id, item_id;

COMMIT;
