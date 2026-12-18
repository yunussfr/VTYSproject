"""Mağaza vitrinindeki müşteri hareketlerini kaydeder ve panel için listeler."""
import psycopg
from psycopg.rows import dict_row

from autokdd.queries import query

EVENT_TYPES = {
    "urun_goruntuleme", "kupon_gosterildi", "kupon_reddedildi",
    "baska_teklif_istendi", "kupon_kabul_edildi",
}


class StorefrontEventError(ValueError):
    pass


def record_event(dsn, raw):
    if not dsn:
        raise StorefrontEventError("Vitrin hareketi için PostgreSQL bağlantısı gerekli.")
    customer = str(raw.get("musteri_id") or "").strip()
    kind = raw.get("olay_turu")
    offer = raw.get("teklif_id")
    if not customer or kind not in EVENT_TYPES:
        raise StorefrontEventError("Vitrin hareketi geçersiz.")
    if (kind == "urun_goruntuleme") != (offer is None):
        raise StorefrontEventError("Kupon hareketleri teklif kimliğiyle, ürün görüntüleme kimliksiz gönderilir.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn, conn.transaction():
        if offer is None:
            product = str(raw.get("urun_id") or "").strip()
            # Vitrine giriş yapan müşteri kaydı yoksa hesap olarak açılır.
            query(conn, "vitrin_musteri_ekle",
                  "INSERT INTO demo.kullanicilar (musteri_id) VALUES (%s) ON CONFLICT DO NOTHING",
                  (customer,))
            row = query(conn, "vitrin_urun_goruntuleme", """
                INSERT INTO demo.vitrin_olaylari (musteri_id, urun_id, olay_turu)
                SELECT %s, urun_id, 'urun_goruntuleme' FROM demo.urunler WHERE urun_id=%s
                RETURNING olay_id
            """, (customer, product)).fetchone()
        else:
            # Ürün ve müşteri istemciden değil, teklifin kendi satırından alınır.
            row = query(conn, "vitrin_kupon_olayi", """
                INSERT INTO demo.vitrin_olaylari (musteri_id, urun_id, olay_turu, teklif_id)
                SELECT r.musteri_id, r.urun_id, %s, t.teklif_id
                FROM demo.teklifler t
                JOIN demo.skorlar s USING (skor_id)
                JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
                WHERE t.teklif_id=%s AND r.musteri_id=%s
                RETURNING olay_id
            """, (kind, str(offer), customer)).fetchone()
    if row is None:
        raise StorefrontEventError("Ürün veya teklif bu müşteriyle eşleşmiyor.")
    return {"olay_id": row["olay_id"]}


def customer_events(dsn, customer, limit=50):
    if not dsn or not customer:
        return []
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        rows = query(conn, "vitrin_hareketleri", """
            SELECT v.olay_id, v.olay_turu, v.olay_zamani, v.urun_id, u.ad AS urun_adi,
                   v.teklif_id, r.kupon_id, k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
            FROM demo.vitrin_olaylari v
            JOIN demo.urunler u USING (urun_id)
            LEFT JOIN demo.teklifler t USING (teklif_id)
            LEFT JOIN demo.skorlar s USING (skor_id)
            LEFT JOIN demo.parti_satirlari r ON (r.parti_id, r.satir_anahtari) = (s.parti_id, s.satir_anahtari)
            LEFT JOIN demo.kombinasyonlar k ON k.kombinasyon_id = r.kombinasyon_id
            LEFT JOIN demo.kampanyalar c ON c.kampanya_id = k.kampanya_id
            WHERE v.musteri_id=%s
            ORDER BY v.olay_zamani DESC, v.olay_id DESC
            LIMIT %s
        """, (customer, limit)).fetchall()
    return [
        {**row, "olay_zamani": row["olay_zamani"].isoformat(),
         "indirim_tutari": None if row["indirim_tutari"] is None else str(row["indirim_tutari"]),
         "minimum_sepet_tutari": None if row["minimum_sepet_tutari"] is None else str(row["minimum_sepet_tutari"])}
        for row in rows
    ]
