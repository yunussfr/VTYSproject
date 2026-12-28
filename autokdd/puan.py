"""Panel ve vitrin için müşteri kuponları ve etkinlik puanları."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import psycopg
from autokdd.db import connect as db_connect
from psycopg.rows import dict_row, tuple_row

from .demo import persist
from .elle import validate
from .kapsamli_kupon import (
    affordability,
    coupon_point_cost,
    decide_scoped,
    max_affordable_cost,
    required_points,
    scoped_pending,
    spend_points,
)
from .katalog import validation_catalog
from .teklif import OfferError, serial, stored

# (puan_bedeli, TL indirim, minimum sepet). Basit kupon az puan, büyük kampanya orantılı puan harcar.
LEVELS = [
    (5, 5, 25),
    (12, 10, 60),
    (20, 15, 80),
    (28, 20, 100),
    (42, 30, 140),
    (55, 40, 180),
    (80, 60, 240),
]
MAX_OFFER_STEPS = 5


def rules(conn):
    return [dict(r) for r in conn.execute("""
        SELECT kural_kodu, ad, aciklama, puan, tekrar_politikasi
        FROM vtysp.puan_kurallari
        WHERE aktif
        ORDER BY sira, kural_kodu
    """).fetchall()]


def ledger(conn, customer, limit=12):
    rows = conn.execute("""
        SELECT * FROM (
            SELECT h.hareket_id, h.kural_kodu, k.ad AS kural_adi, h.puan, NULL::integer AS kupon_bedeli,
                   h.urun_id, u.ad AS urun_adi, h.kaynak, h.olusturma_zamani
            FROM vtysp.puan_hareketleri h
            JOIN vtysp.puan_kurallari k USING (kural_kodu)
            LEFT JOIN vtysp.urunler u USING (urun_id)
            WHERE h.musteri_id = %(cid)s
            UNION ALL
            SELECT -s.harcama_id AS hareket_id, 'kupon_harcama' AS kural_kodu, s.aciklama AS kural_adi,
                   -s.puan AS puan, s.kupon_bedeli, s.urun_id, u.ad AS urun_adi, 'vitrin' AS kaynak, s.olusturma_zamani
            FROM vtysp.puan_harcamalari s
            LEFT JOIN vtysp.urunler u USING (urun_id)
            WHERE s.musteri_id = %(cid)s
        ) combined
        ORDER BY olusturma_zamani DESC, hareket_id DESC
        LIMIT %(limit)s
    """, {"cid": customer, "limit": limit}).fetchall()
    return [
        {**r, "olusturma_zamani": r["olusturma_zamani"].isoformat()}
        for r in rows
    ]


def breakdown(conn, row):
    """Toplam puanı oluşturan satırlar; puanların toplamı her zaman ekrandaki puana eşittir."""
    minute = conn.execute(
        "SELECT puan FROM vtysp.puan_kurallari WHERE kural_kodu='aktif_dakika' AND aktif"
    ).fetchone()
    minutes = int(row["aktif_saniye"]) // 60
    lines = [
        {"kod": "baslangic", "ad": "Başlangıç puanı", "adet": None, "puan": int(row["baslangic"])},
        {"kod": "aktif_dakika", "ad": "Aktif dakika", "adet": minutes,
         "puan": minutes * (minute["puan"] if minute else 1)},
    ]
    # Kapatılmış kuralların eski puanları da toplamda olduğu için dökümde görünür.
    lines += [
        {"kod": r["kural_kodu"], "ad": r["ad"] + ("" if r["aktif"] else " (eski kural)"),
         "adet": r["adet"], "puan": int(r["puan"])}
        for r in conn.execute("""
            SELECT k.kural_kodu, k.ad, k.aktif, count(*) AS adet, sum(h.puan) AS puan
            FROM vtysp.puan_hareketleri h JOIN vtysp.puan_kurallari k USING (kural_kodu)
            WHERE h.musteri_id=%s GROUP BY k.kural_kodu ORDER BY k.sira, k.kural_kodu
        """, (row["musteri_id"],))
    ]
    if row["harcanan_puan"]:
        lines.append({"kod": "harcama", "ad": "Kuponlara harcanan", "adet": None, "puan": -int(row["harcanan_puan"])})
    gap = int(row["puan"]) - sum(line["puan"] for line in lines)
    if gap:
        lines.append({"kod": "alt_sinir", "ad": "Puan sıfırın altına inmez", "adet": None, "puan": gap})
    return lines


def summary(conn, customer, product=""):
    row = conn.execute("""
        SELECT p.*, i.aktif_begeni_sayisi, i.begenildi
        FROM vtysp.vitrin_puan_ozeti p
        CROSS JOIN LATERAL (
            SELECT count(*) AS aktif_begeni_sayisi, coalesce(bool_or(urun_id=%s), false) AS begenildi
            FROM vtysp.urun_ilgisi WHERE musteri_id=p.musteri_id AND begeni_zamani IS NOT NULL
        ) i
        WHERE p.musteri_id=%s
    """, (product, customer)).fetchone()
    if not row:
        raise ValueError("Müşteri bulunamadı.")
    cap = max_affordable_cost(row["puan"])
    row["esnek_ust_sinir"] = cap
    # Eşik, sıradaki teklifin bedeli değil o teklifin açıldığı müşteri puanıdır.
    row["sonraki_esik"] = next((required_points(cost) for cost, _, _ in LEVELS if cost > cap), None)
    row["sonraki_dakika_kalan"] = 60 - (int(row["aktif_saniye"]) % 60)
    row["kurallar"] = rules(conn)
    row["puan_dokumu"] = breakdown(conn, row)
    row["son_hareketler"] = ledger(conn, customer)
    return row


def activity(conn, customer, visit, action, product):
    if not visit or not conn.execute("""
        SELECT 1 FROM vtysp.vitrin_oturumlari WHERE oturum_id=%s AND musteri_id=%s
        AND bitis IS NULL AND son_gecerlilik>now()
    """, (visit, customer)).fetchone():
        raise OfferError("Vitrin oturumu geçersiz.")
    if action == "begen":
        if not conn.execute("""
            INSERT INTO vtysp.urun_ilgisi(musteri_id,urun_id,begeni_zamani)
            SELECT %s,urun_id,now() FROM vtysp.urunler WHERE urun_id=%s
            ON CONFLICT(musteri_id,urun_id) DO UPDATE
            SET begeni_zamani=coalesce(urun_ilgisi.begeni_zamani,now()) RETURNING 1
        """, (customer, product)).fetchone():
            raise OfferError("Ürün bulunamadı.")
    elif action == "begeniyi_kaldir":
        conn.execute("""
            UPDATE vtysp.urun_ilgisi SET begeni_zamani=NULL
            WHERE musteri_id=%s AND urun_id=%s AND begeni_zamani IS NOT NULL
        """, (customer, product))
    else:
        # Saniyeyi istemci göndermez. Uzun boşluklar ve eşzamanlı sekmeler ek süre kazandırmaz.
        conn.execute("""
            UPDATE vtysp.vitrin_puanlari SET
                aktif_saniye=aktif_saniye + CASE WHEN son_oturum=%s AND son_sinyal IS NOT NULL
                   AND now()-son_sinyal BETWEEN interval '0 seconds' AND interval '25 seconds'
                   THEN round(extract(epoch FROM now()-son_sinyal))::int ELSE 0 END,
                son_sinyal=CASE WHEN %s THEN NULL ELSE now() END, son_oturum=%s
            WHERE musteri_id=%s
        """, (visit, action == "dur", visit, customer))
    return summary(conn, customer, product)


def pending(conn, customer, product="", current_points=None):
    rows = conn.execute("""
        SELECT r.urun_id,u.ad AS urun_adi,r.kupon_id,k.kampanya_id,k.indirim_tutari,
               k.minimum_sepet_tutari,c.para_birimi,r.gecerlilik_bitisi,s.skor_id,
               t.teklif_id, pt.teklif_puani, s.tur, r.parti_id,
               coalesce(ty.yildizli, false) AS yildizli,
               ty.sira AS teklif_sirasi
        FROM vtysp.parti_satirlari r
        JOIN vtysp.veri_partileri p USING(parti_id)
        JOIN vtysp.autokdd_kosulari a USING(parti_id,kosu_id)
        JOIN vtysp.skorlar s USING(parti_id,satir_anahtari)
        JOIN vtysp.urunler u USING(urun_id)
        JOIN vtysp.kuponlar q USING(kupon_id,kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING(kombinasyon_id)
        JOIN vtysp.kampanyalar c USING(kampanya_id)
        LEFT JOIN vtysp.puan_teklifleri pt USING(parti_id)
        LEFT JOIN vtysp.teklif_yildizlari ty ON ty.musteri_id = r.musteri_id AND ty.skor_id = s.skor_id
        LEFT JOIN LATERAL (SELECT teklif_id,karar FROM vtysp.teklifler WHERE skor_id=s.skor_id
                           ORDER BY karar NULLS LAST,teklif_id LIMIT 1) t ON true
        WHERE r.musteri_id=%(cid)s AND (%(urun)s='' OR r.urun_id=%(urun)s)
          AND p.kaynak='elle' AND a.durum='basarili' AND q.atanabilir AND c.aktif
          AND (p.girdi->>'sadece_tahmin' IS DISTINCT FROM 'true' OR t.teklif_id IS NOT NULL)
          AND c.butce>=k.indirim_tutari AND t.karar IS NULL
          AND r.gecerlilik_baslangici<=now() AND now()<r.gecerlilik_bitisi
          AND NOT EXISTS (SELECT FROM vtysp.parti_satirlari x JOIN vtysp.skorlar xs USING(parti_id,satir_anahtari)
                          JOIN vtysp.teklifler xt USING(skor_id) JOIN vtysp.atamalar USING(teklif_id)
                          WHERE x.musteri_id=r.musteri_id AND x.kupon_id=r.kupon_id)
        ORDER BY coalesce(ty.sira, 999999) ASC, p.olusturma_zamani ASC, s.skor DESC, r.kupon_id
    """, {"cid": customer, "urun": product}).fetchall()
    if current_points is None:
        return rows
    enriched = []
    for row in rows:
        item = dict(row)
        item.update(affordability(current_points, coupon_point_cost(item["indirim_tutari"])))
        enriched.append(item)
    return enriched


def cluster_pending(conn, customer, product="", current_points=None):
    rows = conn.execute("""
        SELECT kt.teklif_id::text AS kume_teklif_id, kt.cluster_id, m.segment_adi AS kume_adi,
               kt.urun_id, u.ad AS urun_adi, kt.kupon_id, k.kampanya_id, k.indirim_tutari,
               k.minimum_sepet_tutari, c.para_birimi, kt.gecerlilik_bitisi,
               NULL::text AS skor_id, NULL::text AS teklif_id, NULL::bigint AS teklif_puani,
               'kume'::text AS tur, NULL::text AS parti_id
        FROM vtysp.kume_teklifleri kt
        JOIN vtysp.musteri_kumeleri m USING (cluster_id)
        JOIN vtysp.urunler u USING (urun_id)
        JOIN vtysp.kuponlar q USING (kupon_id, kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        JOIN vtysp.kampanyalar c USING (kampanya_id)
        WHERE kt.karar = 'kabul'
          AND kt.cluster_id = vtysp.musteri_kumesi(%(cid)s)
          AND (%(urun)s = '' OR kt.urun_id = %(urun)s)
          AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
          AND kt.gecerlilik_baslangici <= now() AND now() < kt.gecerlilik_bitisi
          AND NOT EXISTS (
              SELECT 1 FROM vtysp.kume_teklif_kararlari d
              WHERE d.kume_teklif_id = kt.teklif_id AND d.musteri_id = %(cid)s
          )
          AND NOT EXISTS (
              SELECT 1 FROM vtysp.parti_satirlari x
              JOIN vtysp.skorlar xs USING (parti_id, satir_anahtari)
              JOIN vtysp.teklifler xt USING (skor_id)
              JOIN vtysp.atamalar USING (teklif_id)
              WHERE x.musteri_id = %(cid)s AND x.kupon_id = kt.kupon_id
          )
        ORDER BY kt.karar_zamani DESC, kt.teklif_id DESC
    """, {"cid": customer, "urun": product}).fetchall()
    if current_points is None:
        return rows
    enriched = []
    for row in rows:
        item = dict(row)
        item.update(affordability(current_points, coupon_point_cost(item["indirim_tutari"])))
        enriched.append(item)
    return enriched


def offer_usage(conn, customer, product, choices):
    # Bekleyen manuel adaylar ve daha önce gezgine giren teklifler aynı hak havuzundadır.
    seen = {}
    for row in choices:
        seen.setdefault(row["urun_id"], set()).add(row["skor_id"])
    tracked = conn.execute("""
        SELECT r.urun_id, y.skor_id
        FROM vtysp.teklif_yildizlari y JOIN vtysp.skorlar s USING (skor_id)
        JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
        WHERE y.musteri_id=%(cid)s AND (%(urun)s='' OR r.urun_id=%(urun)s)
          AND r.gecerlilik_baslangici<=now() AND now()<r.gecerlilik_bitisi
    """, {"cid": customer, "urun": product}).fetchall()
    for row in tracked:
        seen.setdefault(row["urun_id"], set()).add(row["skor_id"])
    return {key: len(scores) for key, scores in seen.items()}


def inbox(dsn, customer, product=""):
    if not dsn:
        return {"kuponlar": [], "puan": 0}
    with db_connect(dsn, row_factory=dict_row) as conn:
        info = summary(conn, customer, product)
        pts = int(info["puan"])
        personal = pending(conn, customer, product, pts)
        rows = (
            list(scoped_pending(conn, customer, product, pts))
            + list(cluster_pending(conn, customer, product, pts))
            + personal
        )
        used = offer_usage(conn, customer, product, personal)
        return dict(info, kuponlar=list(map(serial, rows)), teklif_hakki=MAX_OFFER_STEPS, kullanilan_teklif_haklari=used)


def sample(conn, customer, product, points):
    taken = {r["kupon_id"] for r in conn.execute("""
        SELECT kupon_id FROM vtysp.parti_satirlari WHERE musteri_id=%s AND urun_id=%s
    """, (customer, product))}
    campaign = "puan-" + product
    cap = max_affordable_cost(points)
    # Müşteriye çeşitlilik sun: önce puanına tam uyan/esnek kampanyalar ile daha az puan harcayan basit kuponları karıştır.
    eligible = [(cost, discount, minimum) for cost, discount, minimum in LEVELS if cost <= cap]
    if not eligible:
        eligible = [LEVELS[0]]
    # Sıralama: puanına en yakın uygun teklif, sonra daha az puan harcayanlar, sonra esnek üst sınırdakiler
    eligible.sort(key=lambda item: (item[0] > points, abs(item[0] - points), item[0]))
    for cost, discount, minimum in eligible:
        code = f"{campaign}-{discount}"
        if code not in taken:
            break
    else:
        raise OfferError("Bu ürün için puanınıza uygun başka örnek teklif kalmadı.")
    conn.execute("""INSERT INTO vtysp.kampanyalar(kampanya_id,para_birimi,aktif,butce)
                    VALUES (%s,'TRY',true,1000000) ON CONFLICT DO NOTHING""", (campaign,))
    conn.execute("""INSERT INTO vtysp.kombinasyonlar VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                 (code, campaign, discount, minimum))
    conn.execute("""INSERT INTO vtysp.urun_kombinasyonlari VALUES (%s,%s) ON CONFLICT DO NOTHING""", (product, code))
    conn.execute("""INSERT INTO vtysp.kuponlar(kupon_id,kombinasyon_id,atanabilir)
                    VALUES (%s,%s,true) ON CONFLICT DO NOTHING""", (code, code))
    return dict(urun_id=product, kampanya_id=campaign, kombinasyon_id=code, kupon_id=code,
                indirim_tutari=f"{discount}.00", minimum_sepet_tutari=f"{minimum}.00", para_birimi="TRY")


def issue(conn, customer, product, points, store, previous=None, batch=None, linked_from=None):
    if not product or not conn.execute("SELECT 1 FROM vtysp.urunler WHERE urun_id=%s", (product,)).fetchone():
        raise OfferError("Ürün seçin.")
    pid = "puan-" + uuid4().hex
    instant = datetime.now(timezone.utc).replace(microsecond=0)
    if batch is None:
        item = sample(conn, customer, product, points)
        catalog = {(product, item["kupon_id"]): item.copy()}
        rows = [dict(item, satir_anahtari="aday-1", musteri_id=customer,
                     gecerlilik_baslangici=instant.isoformat(),
                     gecerlilik_bitisi=(instant + timedelta(days=7)).isoformat())]
        cutoff = instant.isoformat()
    else:
        rows = batch["satirlar"]
        cutoff = batch["teklif_kesimi"]
        if not rows or any(r["musteri_id"] != customer or r["urun_id"] != product for r in rows):
            raise OfferError("Kuponlar seçilen müşteri ve ürüne ait olmalı.")
        catalog = validation_catalog(conn, [product])
    data = dict(parti_id=pid, kaynak="elle", veri_alani="vtysp", sozlesme_surumu=1,
                olusturma_zamani=instant.isoformat(), teklif_kesimi=cutoff, satirlar=rows)
    result = validate(data, catalog)
    if result["hatalar"]:
        raise OfferError(result["hatalar"][0]["mesaj"])
    # Örnek sıralama skoru DMBGN tahmini değildir.
    scores = {}
    if batch is not None:
        unavailable = conn.execute("""
            SELECT 1 FROM vtysp.dolu_kuponlar(%s) WHERE kupon_id=ANY(%s)
            LIMIT 1
        """, (customer, [r["kupon_id"] for r in rows])).fetchone()
        if unavailable:
            raise OfferError("Kuponlardan biri daha önce kabul edilmiş veya hâlâ tanımlı. Başka bir kupon seçin.")
    for r in rows:
        if datetime.fromisoformat(r["gecerlilik_bitisi"]) <= instant:
            raise OfferError("Geçerlilik süresi bitmiş kupon tanımlanamaz.")
        scores[r["satir_anahtari"]] = dict(
            tur="temsili", skor=min(points, 150)/150, skor_kaynagi="vitrin_puani",
            skor_hedefi="voucher_redeemed_if_collected", kosu_id="puan-v1",
            skor_zamani=cutoff, kaynak_oturum_id=None)
    conn.row_factory = tuple_row
    try:
        persist(conn, [data], [result], {pid: scores})
    finally:
        conn.row_factory = dict_row
    if not result.get("kaydedildi"):
        raise OfferError("Kuponlar kaydedilemedi.")
    conn.execute("""
        INSERT INTO vtysp.puan_teklifleri
            (parti_id, teklif_puani, kaynak, onceki_teklif_id, baglanti_musteri_id)
        VALUES (%s,%s,%s,%s,%s)
    """, (pid, points, "vitrin" if store else "panel", previous, linked_from))
    return pid


def decide_cluster(conn, customer, cluster_offer_id, action):
    if action not in ("kabul", "ret"):
        raise OfferError("Küme kuponu yalnızca onaylanabilir veya reddedilebilir.")
    row = conn.execute("""
        SELECT kt.teklif_id, kt.cluster_id, kt.urun_id, kt.kombinasyon_id, kt.kupon_id,
               kt.gecerlilik_baslangici, kt.gecerlilik_bitisi, kt.ortalama_skor,
               k.kampanya_id, k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
        FROM vtysp.kume_teklifleri kt
        JOIN vtysp.kuponlar q USING (kupon_id, kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        JOIN vtysp.kampanyalar c USING (kampanya_id)
        WHERE kt.teklif_id::text = %s
          AND kt.karar = 'kabul'
          AND kt.cluster_id = vtysp.musteri_kumesi(%s)
          AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
          AND kt.gecerlilik_baslangici <= now() AND now() < kt.gecerlilik_bitisi
        FOR SHARE OF kt, q, k, c
    """, (str(cluster_offer_id), customer)).fetchone()
    if not row:
        raise OfferError("Bu küme kuponu artık geçerli değil veya kümenize ait değil.")
    already = conn.execute("""
        SELECT karar FROM vtysp.kume_teklif_kararlari
        WHERE kume_teklif_id = %s AND musteri_id = %s
    """, (row["teklif_id"], customer)).fetchone()
    if already:
        raise OfferError("Bu küme kuponu için daha önce karar verdiniz.")
    if action == "ret":
        conn.execute("""
            INSERT INTO vtysp.kume_teklif_kararlari (kume_teklif_id, musteri_id, karar, karar_zamani, teklif_id)
            VALUES (%s, %s, 'ret', now(), NULL)
        """, (row["teklif_id"], customer))
        return {
            "kume_teklif_id": str(row["teklif_id"]),
            "karar": "ret",
            "mesaj": "Küme kuponu reddedildi. Bu kuponu kullanamazsınız.",
        }
    taken = conn.execute("""
        SELECT 1 FROM vtysp.parti_satirlari x
        JOIN vtysp.skorlar xs USING (parti_id, satir_anahtari)
        JOIN vtysp.teklifler xt USING (skor_id)
        JOIN vtysp.atamalar USING (teklif_id)
        WHERE x.musteri_id = %s AND x.kupon_id = %s LIMIT 1
    """, (customer, row["kupon_id"])).fetchone()
    if taken:
        raise OfferError("Bu kupon hesabınızda zaten kabul edilmiş.")
    instant = datetime.now(timezone.utc).replace(microsecond=0)
    pid = "kume-" + uuid4().hex
    item = dict(
        urun_id=row["urun_id"], kampanya_id=row["kampanya_id"], kombinasyon_id=row["kombinasyon_id"],
        kupon_id=row["kupon_id"], indirim_tutari=f"{row['indirim_tutari']:.2f}",
        minimum_sepet_tutari=f"{row['minimum_sepet_tutari']:.2f}", para_birimi=row["para_birimi"],
    )
    batch_row = dict(
        item, satir_anahtari="aday-1", musteri_id=customer,
        gecerlilik_baslangici=row["gecerlilik_baslangici"].isoformat(),
        gecerlilik_bitisi=row["gecerlilik_bitisi"].isoformat(),
    )
    cutoff = max(instant, row["gecerlilik_baslangici"]).isoformat()
    data = dict(
        parti_id=pid, kaynak="elle", veri_alani="vtysp", sozlesme_surumu=1,
        olusturma_zamani=instant.isoformat(), teklif_kesimi=cutoff, satirlar=[batch_row],
    )
    result = validate(data, {(row["urun_id"], row["kupon_id"]): item.copy()})
    if result["hatalar"]:
        raise OfferError(result["hatalar"][0]["mesaj"])
    scores = {
        "aday-1": dict(
            tur="temsili", skor=float(row["ortalama_skor"]), skor_kaynagi="kume_teklifi",
            skor_hedefi="voucher_redeemed_if_collected", kosu_id="kume-v1",
            skor_zamani=cutoff, kaynak_oturum_id=None,
        )
    }
    conn.row_factory = tuple_row
    try:
        persist(conn, [data], [result], {pid: scores})
    finally:
        conn.row_factory = dict_row
    if not result.get("kaydedildi"):
        raise OfferError("Küme kuponu onaylanamadı.")
    score_row = conn.execute(
        "SELECT skor_id FROM vtysp.skorlar WHERE parti_id=%s AND satir_anahtari='aday-1'",
        (pid,),
    ).fetchone()
    tid = uuid4().hex
    conn.execute("""
        INSERT INTO vtysp.teklifler (teklif_id, skor_id, sira, teklif_zamani, secim_gerekcesi)
        VALUES (%s, %s, 1, now(), 'Küme kuponu onaylandı')
    """, (tid, score_row["skor_id"]))
    stored(conn, "kabul", {"teklif_id": tid})
    conn.execute("""
        INSERT INTO vtysp.kume_teklif_kararlari (kume_teklif_id, musteri_id, karar, karar_zamani, teklif_id)
        VALUES (%s, %s, 'kabul', now(), %s)
    """, (row["teklif_id"], customer, tid))
    cost = coupon_point_cost(row["indirim_tutari"])
    spend = spend_points(
        conn, customer, cost, teklif_id=tid, urun_id=row["urun_id"],
        aciklama=f"Küme kuponu ({row['indirim_tutari']} TL)",
    )
    spend_note = f" (-{spend['harcanan_puan']} puan)" if spend["harcanan_puan"] > 0 else ""
    return {
        "kume_teklif_id": str(row["teklif_id"]),
        "teklif_id": tid,
        "karar": "kabul",
        "harcanan_puan": spend["harcanan_puan"],
        "kalan_puan": spend["kalan_puan"],
        "mesaj": f"Küme kuponu onaylandı{spend_note}. Ürün sayfasında siparişte kullanabilirsiniz.",
    }


def _ensure_offer_order(conn, customer, skor_id, order_num):
    conn.execute("""
        INSERT INTO vtysp.teklif_yildizlari (musteri_id, skor_id, yildizli, sira)
        VALUES (%s, %s, false, %s)
        ON CONFLICT (musteri_id, skor_id) DO NOTHING
    """, (customer, skor_id, order_num))


def decide(dsn, body, store=False):
    action, customer = body.get("islem"), body.get("musteri_id")
    product = body.get("urun_id", "")
    if not dsn or not isinstance(customer, str) or not isinstance(product, str):
        raise OfferError("Müşteri ve veritabanı gerekli.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        if store and action in ("begen", "begeniyi_kaldir", "sure", "dur"):
            return activity(conn, customer, body.get("oturum_id"), action, product)
        conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR UPDATE", (customer,))
        if body.get("kural_id"):
            return decide_scoped(conn, customer, body["kural_id"], action, product)
        if body.get("kume_teklif_id"):
            return decide_cluster(conn, customer, body["kume_teklif_id"], action)
        points = summary(conn, customer, product)["puan"]
        if action == "ornek":
            choices = pending(conn, customer, product, points)
            used = offer_usage(conn, customer, product, choices).get(product, 0)
            if used >= MAX_OFFER_STEPS:
                raise OfferError("Bu ürün için tüm teklif haklarınızı kullandınız.")
            pid = issue(conn, customer, product, points, store)
            score_row = conn.execute("SELECT skor_id FROM vtysp.skorlar WHERE parti_id=%s LIMIT 1", (pid,)).fetchone()
            if score_row:
                _ensure_offer_order(conn, customer, score_row["skor_id"], used + 1)
            return dict(parti_id=pid, skor_id=score_row["skor_id"] if score_row else None,
                        mesaj="Puanınıza uygun örnek teklif eklendi.")
        if action == "tanimla" and not store:
            if not isinstance(body.get("parti"), dict):
                raise OfferError("Kupon listesi gerekli.")
            batch = body["parti"]
            linked_from = body.get("baglanti_musteri_id")
            if linked_from is not None:
                recipient = conn.execute(
                    "SELECT musteri_id FROM vtysp.en_guclu_musteri_bagi(%s)", (linked_from,),
                ).fetchone()
                if not recipient or recipient["musteri_id"] != customer:
                    raise OfferError("En güçlü bağlantı değişti veya bulunamadı. Alıcıyı yeniden seçin.")
            try:
                skipped = 0
                if body.get("mevcutlari_atla") and batch.get("satirlar"):
                    rows = batch["satirlar"]
                    if not isinstance(rows, list) or any(not isinstance(row, dict) or row.get("musteri_id") != customer
                                                         or row.get("urun_id") != product for row in rows):
                        raise OfferError("Kuponlar seçilen müşteri ve ürüne ait olmalı.")
                    existing = {row["kupon_id"] for row in conn.execute("""
                        SELECT kupon_id FROM vtysp.dolu_kuponlar(%s) WHERE kupon_id = ANY(%s)
                    """, (customer, [row["kupon_id"] for row in rows])).fetchall()}
                    remaining = [row for row in rows if row["kupon_id"] not in existing]
                    skipped = len(rows) - len(remaining)
                    if not remaining:
                        return dict(mesaj="Seçilen kuponların tamamı zaten tanımlı.")
                    batch = dict(batch, satirlar=remaining)
                pid = issue(conn, customer, product, points, False, batch=batch, linked_from=linked_from)
            except (KeyError, TypeError) as exc:
                raise OfferError("Kupon listesi geçersiz.") from exc
            return dict(parti_id=pid, mesaj="Kuponlar tanımlandı." + (f" {skipped} kupon zaten tanımlı." if skipped else ""))
        if action not in ("kabul", "ret", "yeni", "yildizla"):
            raise OfferError("Geçersiz işlem.")
        choices = pending(conn, customer, product, points)
        row = next((r for r in choices if r["skor_id"] == body.get("skor_id")), None)
        if not row:
            raise OfferError("Bu kupon artık karar beklemiyor.")
        if action == "yildizla":
            existing = conn.execute(
                "SELECT yildizli FROM vtysp.teklif_yildizlari WHERE musteri_id=%s AND skor_id=%s",
                (customer, row["skor_id"]),
            ).fetchone()
            new_star = not bool(existing["yildizli"]) if existing else True
            next_ord = max((r.get("teklif_sirasi") or 0 for r in choices if r["urun_id"] == row["urun_id"]), default=0) + 1
            conn.execute("""
                INSERT INTO vtysp.teklif_yildizlari (musteri_id, skor_id, yildizli, sira, guncelleme_zamani)
                VALUES (%s, %s, %s, %s, now())
                ON CONFLICT (musteri_id, skor_id) DO UPDATE
                SET yildizli = EXCLUDED.yildizli, guncelleme_zamani = now()
            """, (customer, row["skor_id"], new_star, next_ord))
            return {
                "skor_id": row["skor_id"],
                "yildizli": new_star,
                "mesaj": "Teklif yıldızlandı. Karşılaştırma listesinden istediğiniz zaman seçebilirsiniz."
                if new_star else "Teklif yıldızlardan çıkarıldı.",
            }
        if action == "yeni":
            # Önceki teklifi reddetme! Havuzda açık bırak ki müşteri geri dönebilsin veya yıldızlayabilsin.
            same_product = [r for r in choices if r["urun_id"] == row["urun_id"]]
            for idx, item in enumerate(same_product, 1):
                if item.get("teklif_sirasi") is None:
                    _ensure_offer_order(conn, customer, item["skor_id"], idx)
            used = offer_usage(conn, customer, row["urun_id"], same_product).get(row["urun_id"], 0)
            if used >= MAX_OFFER_STEPS:
                return {
                    "skor_id": row["skor_id"],
                    "hak_doldu": True,
                    "mesaj": f"Bu ürün için tüm teklif haklarınızı ({MAX_OFFER_STEPS}/{MAX_OFFER_STEPS}) gördünüz. "
                             "Önceki veya yıldızladığınız tekliflerden dilediğinizi seçebilirsiniz.",
                }
            next_order = used + 1
            try:
                pid = issue(conn, customer, row["urun_id"], points, store)
            except OfferError:
                return {
                    "skor_id": row["skor_id"],
                    "hak_doldu": True,
                    "mesaj": "Bu ürün için puanınıza uygun başka teklif kalmadı. Gördüğünüz teklifler arasından seçim yapabilirsiniz.",
                }
            new_score = conn.execute("SELECT skor_id FROM vtysp.skorlar WHERE parti_id=%s LIMIT 1", (pid,)).fetchone()
            if new_score:
                _ensure_offer_order(conn, customer, new_score["skor_id"], next_order)
            remaining = max(0, MAX_OFFER_STEPS - next_order)
            return {
                "parti_id": pid,
                "skor_id": new_score["skor_id"] if new_score else None,
                "kalan_hak": remaining,
                "hak_doldu": remaining == 0,
                "mesaj": f"Yeni teklif eklendi ({next_order}/{MAX_OFFER_STEPS}). Önceki tekliflere geri dönebilir veya yıldızlayabilirsiniz.",
            }
        tid = row["teklif_id"]
        if not tid:
            tid = uuid4().hex
            conn.execute("""INSERT INTO vtysp.teklifler(teklif_id,skor_id,sira,teklif_zamani,secim_gerekcesi)
                            VALUES (%s,%s,1,now(),'Tanımlanan kupon seçildi')""", (tid, row["skor_id"]))
        result = dict(teklif_id=tid)
        if action == "kabul":
            cost = coupon_point_cost(row["indirim_tutari"])
            spend = spend_points(
                conn, customer, cost, teklif_id=tid, urun_id=row["urun_id"],
                aciklama=f"Kupon seçimi ({row['indirim_tutari']} TL)",
            )
            stored(conn, "kabul", {"teklif_id": tid})
            # Aynı ürünün teklif gezginindeki ("Yenisini iste" / yıldızlı akış) diğer seçilmemiş teklifleri kapat.
            if row.get("teklif_sirasi") is not None:
                for other in choices:
                    if (
                        other["urun_id"] == row["urun_id"]
                        and other["skor_id"] != row["skor_id"]
                        and other.get("teklif_sirasi") is not None
                    ):
                        otid = other["teklif_id"]
                        if not otid:
                            otid = uuid4().hex
                            conn.execute("""INSERT INTO vtysp.teklifler(teklif_id,skor_id,sira,teklif_zamani,secim_gerekcesi)
                                            VALUES (%s,%s,1,now(),'Diğer teklif seçildi')""", (otid, other["skor_id"]))
                        stored(conn, "ret", {"teklif_id": otid})
            result["harcanan_puan"] = spend["harcanan_puan"]
            result["kalan_puan"] = spend["kalan_puan"]
            spend_note = (
                f" (-{spend['harcanan_puan']} puan" + (", esnek hak)" if spend["esnek"] else ")")
                if spend["harcanan_puan"] > 0 else ""
            )
            result["mesaj"] = f"Kupon kabul edildi{spend_note}."
        else:
            stored(conn, "ret", {"teklif_id": tid})
            result["mesaj"] = "Kupon reddedildi."
        if row.get("teklif_sirasi") is None:
            used = offer_usage(conn, customer, row["urun_id"], [r for r in choices if r["urun_id"] == row["urun_id"]])
            _ensure_offer_order(conn, customer, row["skor_id"], used[row["urun_id"]])
        return result
