"""Mağaza vitrinindeki müşteri hareketlerini (ürün, sepet, sipariş, kupon) kaydeder ve panel için listeler."""
from decimal import Decimal, InvalidOperation
import psycopg
from psycopg.rows import dict_row

from autokdd.queries import query

COUPON_EVENT_TYPES = {
    "kupon_gosterildi", "kupon_reddedildi", "baska_teklif_istendi", "kupon_kabul_edildi",
}
PRODUCT_EVENT_TYPES = {"urun_goruntuleme", "sepete_ekle", "siparis_ver"}
EVENT_TYPES = COUPON_EVENT_TYPES | PRODUCT_EVENT_TYPES


class StorefrontEventError(ValueError):
    pass


def _parse_amount(raw_amount):
    if raw_amount is None or raw_amount == "":
        return None
    try:
        amount = Decimal(str(raw_amount)).quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError) as exc:
        raise StorefrontEventError("Sipariş tutarı geçerli bir sayı olmalıdır.") from exc
    if not amount.is_finite() or amount <= 0 or amount > Decimal("9999999.99"):
        raise StorefrontEventError("Sipariş tutarı sıfırdan büyük olmalıdır.")
    return amount


def _default_name(customer):
    if customer == "b02-musteri":
        return "Örnek Müşteri 1"
    if customer == "demo-musteri-001":
        return "Örnek Müşteri 2"
    if customer.startswith("dmbgn-"):
        return "Müşteri " + customer[6:]
    return "Müşteri " + customer


def record_event(dsn, raw):
    if not dsn:
        raise StorefrontEventError("Vitrin hareketi için PostgreSQL bağlantısı gerekli.")
    if not isinstance(raw, dict):
        raise StorefrontEventError("Vitrin hareketi geçersiz.")
    customer = str(raw.get("musteri_id") or "").strip()
    kind = raw.get("olay_turu")
    offer = raw.get("teklif_id")
    if not customer or kind not in EVENT_TYPES:
        raise StorefrontEventError("Vitrin hareketi geçersiz.")

    amount = _parse_amount(raw.get("siparis_tutari"))
    discounted = bool(raw.get("indirimli", False))

    if kind in ("urun_goruntuleme", "sepete_ekle"):
        if offer is not None or amount is not None or discounted:
            raise StorefrontEventError("Ürün görüntüleme ve sepet hareketleri teklif veya tutar olmadan gönderilir.")
    elif kind == "siparis_ver":
        if amount is None:
            raise StorefrontEventError("Sipariş hareketi için geçerli bir sipariş tutarı gereklidir.")
    else:
        if offer is None or amount is not None or discounted:
            raise StorefrontEventError("Kupon hareketleri teklif kimliğiyle, ürün hareketleri kimliksiz gönderilir.")

    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn, conn.transaction():
        if kind in ("urun_goruntuleme", "sepete_ekle"):
            product = str(raw.get("urun_id") or "").strip()
            query(conn, "vitrin_musteri_ekle",
                  "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                  (customer,))
            row = query(conn, "vitrin_urun_olayi", """
                INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu)
                SELECT %s, urun_id, %s FROM vtysp.urunler WHERE urun_id=%s
                RETURNING olay_id
            """, (customer, kind, product)).fetchone()
            if row is None:
                raise StorefrontEventError("Ürün bulunamadı.")
            if kind == "sepete_ekle":
                query(conn, "vitrin_sepet_ekle", """
                    INSERT INTO vtysp.vitrin_sepeti (musteri_id, urun_id, adet)
                    VALUES (%s, %s, 1)
                    ON CONFLICT (musteri_id, urun_id) DO UPDATE
                    SET adet=vtysp.vitrin_sepeti.adet+1, guncelleme_zamani=now()
                """, (customer, product))
        elif kind == "siparis_ver":
            product = str(raw.get("urun_id") or "").strip()
            query(conn, "vitrin_musteri_ekle",
                  "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                  (customer,))
            if offer is not None:
                coupon = query(conn, "vitrin_siparis_kupon_kontrol", """
                    SELECT k.indirim_tutari, k.minimum_sepet_tutari,
                           r.gecerlilik_baslangici <= now() AND now() < r.gecerlilik_bitisi AS gecerli
                    FROM vtysp.atamalar a JOIN vtysp.teklifler t USING (teklif_id)
                    JOIN vtysp.skorlar s USING (skor_id)
                    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    WHERE t.teklif_id=%s AND t.karar='kabul' AND r.musteri_id=%s AND r.urun_id=%s
                    FOR UPDATE OF a
                """, (str(offer), customer, product)).fetchone()
                used = query(conn, "vitrin_siparis_kupon_kullanildi", """
                    SELECT 1 FROM vtysp.vitrin_olaylari
                    WHERE teklif_id=%s AND olay_turu='siparis_ver' LIMIT 1
                """, (str(offer),)).fetchone() if coupon else None
                if not coupon or not coupon['gecerli'] or used:
                    raise StorefrontEventError("Kupon bu ürün için geçerli değil veya zaten kullanılmış.")
                if amount < coupon['minimum_sepet_tutari']:
                    raise StorefrontEventError("Sipariş tutarı kuponun minimum sepet tutarının altında.")
                amount = amount - coupon['indirim_tutari']
                if amount <= 0:
                    raise StorefrontEventError("İndirim sonrası sipariş tutarı sıfırdan büyük olmalıdır.")
                row = query(conn, "vitrin_indirimli_siparis", """
                    INSERT INTO vtysp.vitrin_olaylari
                        (musteri_id, urun_id, olay_turu, teklif_id, siparis_tutari, indirimli)
                    SELECT r.musteri_id, r.urun_id, 'siparis_ver', t.teklif_id, %s, true
                    FROM vtysp.atamalar a
                    JOIN vtysp.teklifler t USING (teklif_id)
                    JOIN vtysp.skorlar s USING (skor_id)
                    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                    WHERE t.teklif_id=%s AND r.musteri_id=%s AND (%s = '' OR r.urun_id=%s)
                    RETURNING olay_id
                """, (amount, str(offer), customer, product, product)).fetchone()
                discounted = True
            else:
                if discounted:
                    raise StorefrontEventError("İndirimli sipariş için kabul edilmiş kupon gereklidir.")
                row = query(conn, "vitrin_siparis", """
                    INSERT INTO vtysp.vitrin_olaylari
                        (musteri_id, urun_id, olay_turu, siparis_tutari, indirimli)
                    SELECT %s, urun_id, 'siparis_ver', %s, %s FROM vtysp.urunler WHERE urun_id=%s
                    RETURNING olay_id
                """, (customer, amount, discounted, product)).fetchone()
            if row is not None:
                # Tek ürünlük siparişte sepetten en fazla bir adet düşülür.
                cart_row = query(conn, "vitrin_sepet_siparis_kilitle", """
                    SELECT adet FROM vtysp.vitrin_sepeti
                    WHERE musteri_id=%s AND urun_id=%s FOR UPDATE
                """, (customer, product)).fetchone()
                if cart_row and cart_row["adet"] > 1:
                    query(conn, "vitrin_sepet_siparis_azalt", """
                        UPDATE vtysp.vitrin_sepeti SET adet=adet-1, guncelleme_zamani=now()
                        WHERE musteri_id=%s AND urun_id=%s
                    """, (customer, product))
                elif cart_row:
                    query(conn, "vitrin_sepet_siparis_sil", """
                        DELETE FROM vtysp.vitrin_sepeti WHERE musteri_id=%s AND urun_id=%s
                    """, (customer, product))
                # DMBGN profilindeki sipariş istatistiklerini gerçek vitrin siparişinden türet.
                query(conn, "vitrin_profil_siparis_guncelle", """
                    INSERT INTO vtysp.musteri_profilleri (
                        musteri_id, ad_soyad, alisveris_sikligi, ortalama_sepet,
                        toplam_siparis, indirimli_siparis_sayisi, en_yuksek_siparis,
                        en_dusuk_siparis, profil_kaynagi, guncelleme_zamani
                    )
                    VALUES (%(cid)s, %(name)s, 1, %(amt)s, %(amt)s, %(disc)s, %(amt)s, %(amt)s, 'vitrin', now())
                    ON CONFLICT (musteri_id) DO UPDATE SET
                        alisveris_sikligi = vtysp.musteri_profilleri.alisveris_sikligi + 1,
                        toplam_siparis = vtysp.musteri_profilleri.toplam_siparis + %(amt)s,
                        indirimli_siparis_sayisi = vtysp.musteri_profilleri.indirimli_siparis_sayisi + %(disc)s,
                        en_yuksek_siparis = greatest(vtysp.musteri_profilleri.en_yuksek_siparis, %(amt)s),
                        en_dusuk_siparis = CASE
                            WHEN vtysp.musteri_profilleri.alisveris_sikligi = 0
                                 OR vtysp.musteri_profilleri.en_dusuk_siparis = 0 THEN %(amt)s
                            ELSE least(vtysp.musteri_profilleri.en_dusuk_siparis, %(amt)s)
                        END,
                        ortalama_sepet = round(
                            (vtysp.musteri_profilleri.toplam_siparis + %(amt)s) /
                            (vtysp.musteri_profilleri.alisveris_sikligi + 1), 2
                        ),
                        guncelleme_zamani = now()
                """, {"cid": customer, "name": _default_name(customer),
                      "amt": amount, "disc": 1 if discounted else 0})
        else:
            # Ürün ve müşteri istemciden değil, teklifin kendi satırından alınır.
            row = query(conn, "vitrin_kupon_olayi", """
                INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu, teklif_id)
                SELECT r.musteri_id, r.urun_id, %s, t.teklif_id
                FROM vtysp.teklifler t
                JOIN vtysp.skorlar s USING (skor_id)
                JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                WHERE t.teklif_id=%s AND r.musteri_id=%s
                RETURNING olay_id
            """, (kind, str(offer), customer)).fetchone()
    if row is None:
        raise StorefrontEventError("Ürün veya teklif bu müşteriyle eşleşmiyor.")
    result = {"olay_id": row["olay_id"]}
    if kind == "siparis_ver":
        result["siparis_tutari"] = str(amount)
    return result


def customer_cart(dsn, customer):
    if not dsn or not customer:
        raise StorefrontEventError("Sepet için PostgreSQL bağlantısı ve müşteri gereklidir.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        rows = query(conn, "vitrin_sepet_oku", """
            SELECT s.urun_id, u.ad AS urun_adi, u.kategori_id, u.marka_id,
                   u.fiyat_seviyesi, s.adet
            FROM vtysp.vitrin_sepeti s JOIN vtysp.urunler u USING (urun_id)
            WHERE s.musteri_id=%s ORDER BY s.guncelleme_zamani DESC, s.urun_id
        """, (customer,)).fetchall()
    return list(rows)


def remove_cart_item(dsn, customer, product):
    if not dsn or not customer or not product:
        raise StorefrontEventError("Sepet için müşteri ve ürün gereklidir.")
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        result = query(conn, "vitrin_sepetten_cikar", """
            DELETE FROM vtysp.vitrin_sepeti WHERE musteri_id=%s AND urun_id=%s
        """, (customer, product))
        return {"silindi": result.rowcount > 0}


def customer_orders(dsn, customer, before=None, limit=20):
    if not dsn or not customer:
        raise StorefrontEventError("Sipariş geçmişi için PostgreSQL bağlantısı ve müşteri gereklidir.")
    if before is not None and before <= 0:
        raise StorefrontEventError("Sipariş sayfası geçersiz.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        rows = query(conn, "vitrin_siparis_gecmisi", """
            SELECT v.olay_id, v.olay_zamani, v.urun_id, u.ad AS urun_adi,
                   v.siparis_tutari, v.indirimli, r.kupon_id, k.indirim_tutari, c.para_birimi
            FROM vtysp.vitrin_olaylari v JOIN vtysp.urunler u USING (urun_id)
            LEFT JOIN vtysp.teklifler t USING (teklif_id)
            LEFT JOIN vtysp.skorlar s USING (skor_id)
            LEFT JOIN vtysp.parti_satirlari r ON (r.parti_id, r.satir_anahtari)=(s.parti_id, s.satir_anahtari)
            LEFT JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            LEFT JOIN vtysp.kampanyalar c ON c.kampanya_id=k.kampanya_id
            WHERE v.musteri_id=%s AND v.olay_turu='siparis_ver' AND (%s::bigint IS NULL OR v.olay_id < %s)
            ORDER BY v.olay_id DESC LIMIT %s
        """, (customer, before, before, limit + 1)).fetchall()
    page = rows[:limit]
    return {"siparisler": [{**row, "olay_zamani": row["olay_zamani"].isoformat(),
             "siparis_tutari": str(row["siparis_tutari"]),
             "indirim_tutari": None if row["indirim_tutari"] is None else str(row["indirim_tutari"])}
            for row in page], "sonraki": page[-1]["olay_id"] if len(rows) > limit else None}


def customer_events(dsn, customer, limit=50):
    if not dsn or not customer:
        return []
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        rows = query(conn, "vitrin_hareketleri", """
            SELECT v.olay_id, v.olay_turu, v.olay_zamani, v.urun_id, u.ad AS urun_adi,
                   u.kaynak_urun_id, u.kategori_id, u.marka_id, u.fiyat_seviyesi,
                   v.siparis_tutari, v.indirimli,
                   v.teklif_id, r.kupon_id, k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
            FROM vtysp.vitrin_olaylari v
            JOIN vtysp.urunler u USING (urun_id)
            LEFT JOIN vtysp.teklifler t USING (teklif_id)
            LEFT JOIN vtysp.skorlar s USING (skor_id)
            LEFT JOIN vtysp.parti_satirlari r ON (r.parti_id, r.satir_anahtari) = (s.parti_id, s.satir_anahtari)
            LEFT JOIN vtysp.kombinasyonlar k ON k.kombinasyon_id = r.kombinasyon_id
            LEFT JOIN vtysp.kampanyalar c ON c.kampanya_id = k.kampanya_id
            WHERE v.musteri_id=%s
            ORDER BY v.olay_zamani DESC, v.olay_id DESC
            LIMIT %s
        """, (customer, limit)).fetchall()
    return [
        {**row, "olay_zamani": row["olay_zamani"].isoformat(),
         "siparis_tutari": None if row["siparis_tutari"] is None else str(row["siparis_tutari"]),
         "indirim_tutari": None if row["indirim_tutari"] is None else str(row["indirim_tutari"]),
         "minimum_sepet_tutari": None if row["minimum_sepet_tutari"] is None else str(row["minimum_sepet_tutari"])}
        for row in rows
    ]
