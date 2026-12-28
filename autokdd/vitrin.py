"""Mağaza vitrinindeki müşteri hareketlerini (ürün, sepet, sipariş, kupon) kaydeder ve panel için listeler.

Sipariş tutarı istemciden alınmaz; sunucu vtysp.urunler.birim_fiyat * adet üzerinden hesaplar ve
geçerli bir kabul edilmiş kupon varsa indirim tutarını sunucuda düşer.
"""
from contextlib import nullcontext
from decimal import Decimal

from psycopg.rows import dict_row

from autokdd.db import connect as db_connect
from autokdd.queries import query

COUPON_EVENT_TYPES = {
    "kupon_gosterildi", "kupon_reddedildi", "baska_teklif_istendi", "kupon_kabul_edildi",
}
PRODUCT_EVENT_TYPES = {"urun_goruntuleme", "sepete_ekle", "siparis_ver"}
EVENT_TYPES = COUPON_EVENT_TYPES | PRODUCT_EVENT_TYPES


class StorefrontEventError(ValueError):
    pass


def _default_name(customer):
    if customer == "b02-musteri":
        return "Örnek Müşteri 1"
    if customer == "demo-musteri-001":
        return "Örnek Müşteri 2"
    if customer.startswith("dmbgn-"):
        return "Müşteri " + customer[6:]
    return "Müşteri " + customer


def import_events(dsn, session, rows):
    """Yüklenen simülasyon hareketlerini sırayla, tek işlemde uygula."""
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        raise StorefrontEventError("1 ile 100 hareket içeren bir JSON listesi seçin.")
    from autokdd.puan import summary as point_summary
    with db_connect(dsn, row_factory=dict_row) as conn:
        start = point_summary(conn, session["musteri_id"])
        before = start["puan"]
        for idx, item in enumerate(rows, 1):
            if (
                not isinstance(item, dict)
                or set(item) - {"olay_turu", "urun_id", "siparis_tutari", "adet"}
                or item.get("olay_turu") not in tuple(PRODUCT_EVENT_TYPES)
                or not item.get("urun_id")
            ):
                raise StorefrontEventError(f"{idx}. hareketin türü, ürünü veya alanları geçersiz.")
            record_event(
                dsn,
                dict(item, musteri_id=session["musteri_id"], oturum_id=session["oturum_id"]),
                connection=conn,
            )
        after = point_summary(conn, session["musteri_id"])
    previous = {line["kod"]: line for line in start["puan_dokumu"]}
    gains = []
    for line in after["puan_dokumu"]:
        old = previous.get(line["kod"], {"adet": 0, "puan": 0})
        if line["puan"] != old["puan"]:
            gains.append({"kod": line["kod"], "ad": line["ad"],
                          "adet": (line["adet"] or 0) - (old["adet"] or 0), "puan": line["puan"] - old["puan"]})
    scored = sum(line["adet"] for line in gains if line["kod"] in PRODUCT_EVENT_TYPES)
    return {
        "kaydedilen": len(rows),
        "puan_kazanimlari": gains,
        # Ürün inceleme ve sepete ekleme ürün başına bir kez puanlanır; tekrarlar kaydedilir ama puan vermez.
        "puansiz_tekrar": len(rows) - scored,
        "onceki_puan": before,
        "yeni_puan": after["puan"],
        "kazanilan_puan": after["puan"] - before,
        "puan_ozeti": after,
    }


def _parse_quantity(raw_qty):
    if raw_qty is None or raw_qty == "":
        return 1
    if isinstance(raw_qty, bool):
        raise StorefrontEventError("Sipariş adedi geçersiz.")
    try:
        qty = int(raw_qty)
    except (ValueError, TypeError) as exc:
        raise StorefrontEventError("Sipariş adedi geçerli bir tam sayı olmalıdır.") from exc
    if not 1 <= qty <= 99:
        raise StorefrontEventError("Sipariş adedi 1 ile 99 arasında olmalıdır.")
    return qty


def record_event(dsn, raw, connection=None, *, checkout=False):
    if not dsn:
        raise StorefrontEventError("Vitrin hareketi için PostgreSQL bağlantısı gerekli.")
    if not isinstance(raw, dict):
        raise StorefrontEventError("Vitrin hareketi geçersiz.")
    customer = str(raw.get("musteri_id") or "").strip()
    kind = raw.get("olay_turu")
    offer = raw.get("teklif_id")
    if not customer or kind not in EVENT_TYPES:
        raise StorefrontEventError("Vitrin hareketi geçersiz.")

    discounted = bool(raw.get("indirimli", False))
    quantity = _parse_quantity(raw.get("adet"))
    has_raw_amount = raw.get("siparis_tutari") not in (None, "")

    if kind in ("urun_goruntuleme", "sepete_ekle"):
        if offer is not None or has_raw_amount or discounted:
            raise StorefrontEventError("Ürün görüntüleme ve sepet hareketleri teklif veya tutar olmadan gönderilir.")
    elif kind == "siparis_ver":
        product = str(raw.get("urun_id") or "").strip()
        if not product:
            raise StorefrontEventError("Sipariş hareketi için ürün kimliği gereklidir.")
    else:
        if offer is None or has_raw_amount or discounted:
            raise StorefrontEventError("Kupon hareketleri teklif kimliğiyle, ürün hareketleri kimliksiz gönderilir.")

    amount = None
    gross_amount = None
    unit_price = None
    context = nullcontext(connection) if connection is not None else db_connect(dsn, row_factory=dict_row)
    with context as conn, conn.transaction():
        visit = raw.get("oturum_id")
        visit_admin = None
        if visit:
            vrow = conn.execute(
                """
                SELECT yonetici FROM vtysp.vitrin_oturumlari WHERE oturum_id=%s AND musteri_id=%s
                AND bitis IS NULL AND son_gecerlilik > now() FOR SHARE
                """,
                (visit, customer),
            ).fetchone()
            if not vrow:
                raise StorefrontEventError("Oturum sona erdi.")
            visit_admin = vrow["yonetici"]
        uploaded = connection is not None and not checkout
        if kind in ("urun_goruntuleme", "sepete_ekle"):
            product = str(raw.get("urun_id") or "").strip()
            query(
                conn,
                "vitrin_musteri_ekle",
                "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                (customer,),
            )
            if kind == "sepete_ekle":
                conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR NO KEY UPDATE", (customer,))
            row = query(
                conn,
                "vitrin_urun_olayi",
                """
                INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu, oturum_id, yuklendi)
                SELECT %s, urun_id, %s, %s, %s FROM vtysp.urunler WHERE urun_id=%s
                RETURNING olay_id
                """,
                (customer, kind, visit, uploaded, product),
            ).fetchone()
            if row is None:
                raise StorefrontEventError("Ürün bulunamadı.")
            if kind == "sepete_ekle":
                cart_change = query(
                    conn,
                    "vitrin_sepet_ekle",
                    """
                    INSERT INTO vtysp.vitrin_sepeti (musteri_id, urun_id, adet)
                    VALUES (%s, %s, 1)
                    ON CONFLICT (musteri_id, urun_id) DO UPDATE
                    SET adet=vtysp.vitrin_sepeti.adet+1, guncelleme_zamani=now()
                    WHERE vtysp.vitrin_sepeti.adet < 99
                    """,
                    (customer, product),
                )
                if not cart_change.rowcount:
                    raise StorefrontEventError("Sepete bir üründen en fazla 99 adet eklenebilir.")
        elif kind == "siparis_ver":
            product = str(raw.get("urun_id") or "").strip()
            query(
                conn,
                "vitrin_musteri_ekle",
                "INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                (customer,),
            )
            conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR NO KEY UPDATE", (customer,))
            # Birim fiyat her zaman veritabanından okunur; istemcinin gönderdiği tutara asla güvenilmez.
            product_row = query(
                conn,
                "vitrin_urun_fiyat",
                "SELECT birim_fiyat FROM vtysp.urunler WHERE urun_id=%s",
                (product,),
            ).fetchone()
            if product_row is None:
                raise StorefrontEventError("Ürün bulunamadı.")
            unit_price = Decimal(product_row["birim_fiyat"]).quantize(Decimal("0.01"))
            gross_amount = (unit_price * quantity).quantize(Decimal("0.01"))
            amount = gross_amount
            if amount <= 0 or amount > Decimal("9999999.99"):
                raise StorefrontEventError("Sipariş tutarı geçerli aralıkta değil.")

            if offer is not None:
                coupon = query(
                    conn,
                    "vitrin_siparis_kupon_kontrol",
                    """
                    SELECT k.indirim_tutari, k.minimum_sepet_tutari,
                           r.gecerlilik_baslangici <= now() AND now() < r.gecerlilik_bitisi AS gecerli
                    FROM vtysp.atamalar a JOIN vtysp.teklifler t USING (teklif_id)
                    JOIN vtysp.skorlar s USING (skor_id)
                    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    LEFT JOIN vtysp.kapsamli_kupon_kararlari kd ON kd.teklif_id = t.teklif_id AND kd.karar = 'kabul'
                    LEFT JOIN vtysp.kapsamli_kuponlar kk ON kk.kural_id = kd.kural_id
                    WHERE t.teklif_id=%s AND t.karar='kabul' AND r.musteri_id=%s
                      AND (
                          (coalesce(kk.urun_kapsami, 'urun') = 'urun' AND r.urun_id=%s)
                          OR kk.urun_kapsami = 'tum_urunler'
                          OR (
                              kk.urun_kapsami = 'kategori'
                              AND EXISTS (SELECT FROM vtysp.urunler
                                          WHERE urun_id=%s AND kk.kategori_adi = ANY(vtysp.kupon_kategorileri(kategori_adi)))
                          )
                      )
                    FOR UPDATE OF a
                    """,
                    (str(offer), customer, product, product),
                ).fetchone()
                used = (
                    query(
                        conn,
                        "vitrin_siparis_kupon_kullanildi",
                        """
                        SELECT 1 FROM vtysp.vitrin_olaylari
                        WHERE teklif_id=%s AND olay_turu='siparis_ver' LIMIT 1
                        """,
                        (str(offer),),
                    ).fetchone()
                    if coupon
                    else None
                )
                if not coupon or not coupon["gecerli"] or used:
                    raise StorefrontEventError("Kupon bu ürün için geçerli değil veya zaten kullanılmış.")
                if gross_amount < coupon["minimum_sepet_tutari"]:
                    raise StorefrontEventError("Sipariş tutarı kuponun minimum sepet tutarının altında.")
                amount = (gross_amount - coupon["indirim_tutari"]).quantize(Decimal("0.01"))
                if amount <= 0:
                    raise StorefrontEventError("İndirim sonrası sipariş tutarı sıfırdan büyük olmalıdır.")
                row = query(
                    conn,
                    "vitrin_indirimli_siparis",
                    """
                    INSERT INTO vtysp.vitrin_olaylari
                        (musteri_id, urun_id, olay_turu, teklif_id, siparis_tutari, indirimli, adet, oturum_id, yuklendi)
                    SELECT r.musteri_id, %s, 'siparis_ver', t.teklif_id, %s, true, %s, %s, %s
                    FROM vtysp.atamalar a
                    JOIN vtysp.teklifler t USING (teklif_id)
                    JOIN vtysp.skorlar s USING (skor_id)
                    JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                    WHERE t.teklif_id=%s AND r.musteri_id=%s
                    RETURNING olay_id
                    """,
                    (product, amount, quantity, visit, uploaded, str(offer), customer),
                ).fetchone()
                discounted = True
            else:
                if discounted:
                    raise StorefrontEventError("İndirimli sipariş için kabul edilmiş kupon gereklidir.")
                row = query(
                    conn,
                    "vitrin_siparis",
                    """
                    INSERT INTO vtysp.vitrin_olaylari
                        (musteri_id, urun_id, olay_turu, siparis_tutari, indirimli, adet, oturum_id, yuklendi)
                    SELECT %s, urun_id, 'siparis_ver', %s, %s, %s, %s, %s FROM vtysp.urunler WHERE urun_id=%s
                    RETURNING olay_id
                    """,
                    (customer, amount, discounted, quantity, visit, uploaded, product),
                ).fetchone()
            if row is not None:
                # Sepet ödemesinde her satır yine aynı sipariş ve profil kurallarından geçer.
                cart_row = query(
                    conn,
                    "vitrin_sepet_siparis_kilitle",
                    """
                    SELECT adet FROM vtysp.vitrin_sepeti
                    WHERE musteri_id=%s AND urun_id=%s FOR UPDATE
                    """,
                    (customer, product),
                ).fetchone()
                if cart_row and cart_row["adet"] > quantity:
                    query(
                        conn,
                        "vitrin_sepet_siparis_azalt",
                        """
                        UPDATE vtysp.vitrin_sepeti SET adet=adet-%s, guncelleme_zamani=now()
                        WHERE musteri_id=%s AND urun_id=%s
                        """,
                        (quantity, customer, product),
                    )
                elif cart_row:
                    query(
                        conn,
                        "vitrin_sepet_siparis_sil",
                        """
                        DELETE FROM vtysp.vitrin_sepeti WHERE musteri_id=%s AND urun_id=%s
                        """,
                        (customer, product),
                    )
                # DMBGN profilindeki sipariş istatistiklerini gerçek vitrin siparişinden türet.
                updated_profile = query(
                    conn,
                    "vitrin_profil_siparis_guncelle",
                    """
                    INSERT INTO vtysp.musteri_profilleri (
                        musteri_id, ad_soyad, alisveris_sikligi, ortalama_sepet,
                        toplam_siparis, indirimli_siparis_sayisi, en_yuksek_siparis,
                        en_dusuk_siparis, profil_kaynagi, son_oturum_id, guncelleme_zamani
                    )
                    VALUES (%(cid)s, %(name)s, 1, %(amt)s, %(amt)s, %(disc)s, %(amt)s, %(amt)s, 'vitrin', %(visit)s, now())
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
                        son_oturum_id = COALESCE(%(visit)s, vtysp.musteri_profilleri.son_oturum_id),
                        guncelleme_zamani = now()
                    RETURNING ad_soyad, uyelik_seviyesi, tercih_kategori, cinsiyet, yas_seviyesi, alisveris_seviyesi,
                              alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
                              en_yuksek_siparis, en_dusuk_siparis
                    """,
                    {
                        "cid": customer,
                        "name": _default_name(customer),
                        "amt": amount,
                        "disc": 1 if discounted else 0,
                        "visit": visit,
                    },
                ).fetchone()
                if updated_profile:
                    conn.execute(
                        """
                        INSERT INTO vtysp.oturum_profil_degisiklikleri (
                            musteri_id, oturum_id, yonetici, kaynak, degisiklik_nedeni,
                            ad_soyad, uyelik_seviyesi, tercih_kategori, cinsiyet, yas_seviyesi, alisveris_seviyesi,
                            alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
                            en_yuksek_siparis, en_dusuk_siparis
                        )
                        VALUES (%s, %s, %s, %s, 'siparis_guncelleme', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            customer,
                            visit,
                            visit_admin,
                            "yukleme" if uploaded else "vitrin",
                            updated_profile["ad_soyad"],
                            updated_profile["uyelik_seviyesi"],
                            updated_profile["tercih_kategori"],
                            updated_profile["cinsiyet"],
                            updated_profile["yas_seviyesi"],
                            updated_profile["alisveris_seviyesi"],
                            updated_profile["alisveris_sikligi"],
                            updated_profile["ortalama_sepet"],
                            updated_profile["toplam_siparis"],
                            updated_profile["indirimli_siparis_sayisi"],
                            updated_profile["en_yuksek_siparis"],
                            updated_profile["en_dusuk_siparis"],
                        ),
                    )
        else:
            # Ürün ve müşteri istemciden değil, teklifin kendi satırından alınır.
            row = query(
                conn,
                "vitrin_kupon_olayi",
                """
                INSERT INTO vtysp.vitrin_olaylari (musteri_id, urun_id, olay_turu, teklif_id, oturum_id, yuklendi)
                SELECT r.musteri_id, r.urun_id, %s, t.teklif_id, %s, %s
                FROM vtysp.teklifler t
                JOIN vtysp.skorlar s USING (skor_id)
                JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                WHERE t.teklif_id=%s AND r.musteri_id=%s
                RETURNING olay_id
                """,
                (kind, visit, uploaded, str(offer), customer),
            ).fetchone()
    if row is None:
        raise StorefrontEventError("Ürün veya teklif bu müşteriyle eşleşmiyor.")
    result = {"olay_id": row["olay_id"]}
    if kind == "siparis_ver":
        result["siparis_tutari"] = str(amount)
        result["brut_tutar"] = str(gross_amount)
        result["birim_fiyat"] = str(unit_price)
        result["adet"] = quantity
    return result


def customer_cart(dsn, customer):
    if not dsn or not customer:
        raise StorefrontEventError("Sepet için PostgreSQL bağlantısı ve müşteri gereklidir.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = query(
            conn,
            "vitrin_sepet_oku",
            """
            SELECT s.urun_id, u.ad AS urun_adi, u.kategori_id, u.kategori_adi, u.marka_id,
                   u.fiyat_seviyesi, u.birim_fiyat::float8 AS birim_fiyat, s.adet,
                   vtysp.kupon_kategorileri(u.kategori_adi) AS kupon_kategorileri
            FROM vtysp.vitrin_sepeti s JOIN vtysp.urunler u USING (urun_id)
            WHERE s.musteri_id=%s ORDER BY s.guncelleme_zamani DESC, s.urun_id
            """,
            (customer,),
        ).fetchall()
    return list(rows)


def remove_cart_item(dsn, customer, product, quantity=None):
    """Sepetten istenen adet kadar düşer; adet verilmezse veya kalan yoksa ürünü tümüyle çıkarır."""
    if not dsn or not customer or not product:
        raise StorefrontEventError("Sepet için müşteri ve ürün gereklidir.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR NO KEY UPDATE", (customer,))
        params = (customer, product)
        row = conn.execute("SELECT adet FROM vtysp.vitrin_sepeti WHERE musteri_id=%s AND urun_id=%s", params).fetchone()
        if not row:
            return {"silindi": False, "adet": 0}
        removed = min(row["adet"], quantity) if quantity is not None else row["adet"]
        remaining = row["adet"] - removed
        if remaining:
            conn.execute("""UPDATE vtysp.vitrin_sepeti SET adet=%s, guncelleme_zamani=now()
                            WHERE musteri_id=%s AND urun_id=%s""", (remaining, *params))
        else:
            conn.execute("DELETE FROM vtysp.vitrin_sepeti WHERE musteri_id=%s AND urun_id=%s", params)
        conn.execute("""INSERT INTO vtysp.vitrin_sepet_cikarmalari (musteri_id, urun_id, adet)
                        VALUES (%s, %s, %s)""", (*params, removed))
        return {"silindi": remaining == 0, "adet": remaining}


def cart_removals(dsn, customer, before=None, limit=20):
    if not dsn or not customer:
        raise StorefrontEventError("Sepet geçmişi için PostgreSQL bağlantısı ve müşteri gereklidir.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute("""
            SELECT s.cikarma_id, s.cikarma_zamani, s.urun_id, u.ad AS urun_adi, s.adet
            FROM vtysp.vitrin_sepet_cikarmalari s JOIN vtysp.urunler u USING (urun_id)
            WHERE s.musteri_id=%s AND (%s::bigint IS NULL OR s.cikarma_id < %s)
            ORDER BY s.cikarma_id DESC LIMIT %s
        """, (customer, before, before, limit + 1)).fetchall()
    return {"kayitlar": rows[:limit], "sonraki": rows[limit - 1]["cikarma_id"] if len(rows) > limit else None}


def checkout_cart(dsn, customer, items, visit=None):
    if not dsn:
        raise StorefrontEventError("Sipariş için PostgreSQL bağlantısı gereklidir.")
    expected = {item["urun_id"]: item["adet"] for item in items}
    with db_connect(dsn, row_factory=dict_row) as conn:
        if visit and not conn.execute("""
            SELECT 1 FROM vtysp.vitrin_oturumlari WHERE oturum_id=%s AND musteri_id=%s
            AND bitis IS NULL AND son_gecerlilik > now() FOR SHARE
        """, (visit, customer)).fetchone():
            raise StorefrontEventError("Oturum sona erdi.")
        conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR NO KEY UPDATE", (customer,))
        rows = conn.execute("SELECT urun_id, adet FROM vtysp.vitrin_sepeti WHERE musteri_id=%s", (customer,)).fetchall()
        if not rows or len(expected) != len(items) or expected != {r["urun_id"]: r["adet"] for r in rows}:
            raise StorefrontEventError("Sepet değişti. Güncel sepeti kontrol edip tekrar onaylayın.")
        orders = [record_event(dsn, {
            **item, "musteri_id": customer, "olay_turu": "siparis_ver", "oturum_id": visit,
        }, connection=conn, checkout=True) for item in items]
        total = sum(Decimal(order["siparis_tutari"]) for order in orders)
        return {"siparisler": orders, "toplam": str(total)}


def customer_orders(dsn, customer, before=None, limit=20):
    if not dsn or not customer:
        raise StorefrontEventError("Sipariş geçmişi için PostgreSQL bağlantısı ve müşteri gereklidir.")
    if before is not None and before <= 0:
        raise StorefrontEventError("Sipariş sayfası geçersiz.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = query(
            conn,
            "vitrin_siparis_gecmisi",
            """
            SELECT v.olay_id, v.olay_zamani, v.urun_id, u.ad AS urun_adi,
                   v.siparis_tutari, v.indirimli, v.adet, v.oturum_id::text AS oturum_id, v.yuklendi,
                   r.kupon_id, k.indirim_tutari, c.para_birimi
            FROM vtysp.vitrin_olaylari v JOIN vtysp.urunler u USING (urun_id)
            LEFT JOIN vtysp.teklifler t USING (teklif_id)
            LEFT JOIN vtysp.skorlar s USING (skor_id)
            LEFT JOIN vtysp.parti_satirlari r ON (r.parti_id, r.satir_anahtari)=(s.parti_id, s.satir_anahtari)
            LEFT JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            LEFT JOIN vtysp.kampanyalar c ON c.kampanya_id=k.kampanya_id
            WHERE v.musteri_id=%s AND v.olay_turu='siparis_ver' AND (%s::bigint IS NULL OR v.olay_id < %s)
            ORDER BY v.olay_id DESC LIMIT %s
            """,
            (customer, before, before, limit + 1),
        ).fetchall()
    page = rows[:limit]
    return {
        "siparisler": [
            {
                **row,
                "olay_zamani": row["olay_zamani"].isoformat(),
                "siparis_tutari": str(row["siparis_tutari"]),
                "indirim_tutari": None if row["indirim_tutari"] is None else str(row["indirim_tutari"]),
            }
            for row in page
        ],
        "sonraki": page[-1]["olay_id"] if len(rows) > limit else None,
    }


def customer_events(dsn, customer, limit=50):
    if not dsn or not customer:
        return []
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = query(
            conn,
            "vitrin_hareketleri",
            """
            SELECT v.olay_id, v.olay_turu, v.olay_zamani, v.urun_id, u.ad AS urun_adi,
                   u.kaynak_urun_id, u.kategori_id, u.marka_id, u.fiyat_seviyesi,
                   u.birim_fiyat::float8 AS birim_fiyat,
                   v.siparis_tutari, v.indirimli, v.adet, v.oturum_id::text AS oturum_id, v.yuklendi,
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
            """,
            (customer, limit),
        ).fetchall()
    return [
        {
            **row,
            "olay_zamani": row["olay_zamani"].isoformat(),
            "siparis_tutari": None if row["siparis_tutari"] is None else str(row["siparis_tutari"]),
            "indirim_tutari": None if row["indirim_tutari"] is None else str(row["indirim_tutari"]),
            "minimum_sepet_tutari": None
            if row["minimum_sepet_tutari"] is None
            else str(row["minimum_sepet_tutari"]),
        }
        for row in rows
    ]
