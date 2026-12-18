"""Geçici küme teklifi: kayıtlı, kişi-kupon bazında son model skorları."""
from datetime import datetime

import psycopg
from psycopg.rows import dict_row


def cluster_offer(dsn, payload):
    cluster = payload.get("kume")
    product = payload.get("urun")
    coupons = payload.get("kuponlar")
    cutoff = payload.get("teklif_kesimi")
    if (type(cluster) is not int or cluster not in (0, 1, 2) or
            not isinstance(product, str) or not product or not isinstance(coupons, list) or
            not coupons or len(coupons) > 100 or any(not isinstance(c, str) or not c for c in coupons) or
            len(set(coupons)) != len(coupons) or not isinstance(cutoff, str)):
        raise ValueError("Geçersiz küme veya kupon seçimi.")
    parsed = datetime.fromisoformat(cutoff)
    if parsed.tzinfo is None:
        raise ValueError("Teklif zamanı saat dilimi içermeli.")
    if not dsn:
        raise ValueError("Küme teklifleri için PostgreSQL bağlantısı gerekli.")
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        members = conn.execute("SELECT count(*) AS sayi FROM demo.musteri_uzay_koordinatlari WHERE cluster_id=%s", (cluster,)).fetchone()["sayi"]
        rows = conn.execute("""
            WITH scores AS (
              SELECT DISTINCT ON (r.musteri_id, r.kupon_id)
                r.musteri_id, r.kupon_id, s.skor
              FROM demo.musteri_uzay_koordinatlari z
              JOIN demo.parti_satirlari r USING (musteri_id)
              JOIN demo.skorlar s USING (parti_id, satir_anahtari)
              JOIN demo.veri_partileri p USING (parti_id)
              JOIN demo.autokdd_kosulari a ON a.parti_id=r.parti_id AND a.kosu_id=r.kosu_id
              JOIN demo.kuponlar q ON q.kupon_id=r.kupon_id AND q.kombinasyon_id=r.kombinasyon_id
              JOIN demo.kombinasyonlar k ON k.kombinasyon_id=q.kombinasyon_id
              JOIN demo.kampanyalar c USING (kampanya_id)
              JOIN demo.urun_kombinasyonlari u ON u.urun_id=r.urun_id AND u.kombinasyon_id=r.kombinasyon_id
              WHERE z.cluster_id=%s AND r.urun_id=%s AND r.kupon_id=ANY(%s)
                AND p.kaynak='dmbgn' AND a.durum='basarili'
                AND s.tur IN ('hazir_dmbgn','sabit_dmbgn') AND s.skor_zamani <= %s
                AND (s.veri_kesimi IS NULL OR s.veri_kesimi <= %s)
                AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                AND NOT EXISTS (SELECT 1 FROM demo.atamalar x JOIN demo.teklifler t USING (teklif_id)
                    JOIN demo.skorlar xs USING (skor_id) JOIN demo.parti_satirlari xr USING (parti_id, satir_anahtari)
                    WHERE xr.musteri_id=r.musteri_id AND xr.kupon_id=r.kupon_id)
              ORDER BY r.musteri_id, r.kupon_id, s.kaynak_toplama_sirasi DESC NULLS LAST,
                s.skor_zamani DESC, (p.parti_id LIKE 'dmbgn-arsiv-%%') DESC, s.skor_id
            )
            SELECT kupon_id, count(*) AS kisi_sayisi, avg(skor)::float AS ortalama
            FROM scores GROUP BY kupon_id ORDER BY avg(skor) DESC, kupon_id
        """, (cluster, product, coupons, parsed, parsed)).fetchall()
    return {"kume": cluster, "uye_sayisi": members, "adaylar": rows}
