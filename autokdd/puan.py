"""Panel ve vitrin için müşteri kuponları ve etkinlik puanları."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import psycopg
from autokdd.db import connect as db_connect
from psycopg.rows import dict_row, tuple_row

from .demo import persist
from .elle import validate
from .katalog import validation_catalog
from .teklif import OfferError, serial, stored

# Eşik, TL indirim, minimum sepet. Her ürün için her basamak bir kez açılır.
LEVELS = [(0, 5, 25), (0, 10, 60), (25, 15, 80), (50, 20, 100),
          (75, 30, 140), (100, 40, 180), (150, 60, 240)]


def rules(conn):
    return [dict(r) for r in conn.execute("""
        SELECT kural_kodu, ad, aciklama, puan, tekrar_politikasi
        FROM vtysp.puan_kurallari
        WHERE aktif
        ORDER BY sira, kural_kodu
    """).fetchall()]


def ledger(conn, customer, limit=10):
    rows = conn.execute("""
        SELECT h.hareket_id, h.kural_kodu, k.ad AS kural_adi, h.puan,
               h.urun_id, u.ad AS urun_adi, h.kaynak, h.olusturma_zamani
        FROM vtysp.puan_hareketleri h
        JOIN vtysp.puan_kurallari k USING (kural_kodu)
        LEFT JOIN vtysp.urunler u USING (urun_id)
        WHERE h.musteri_id = %s
        ORDER BY h.olusturma_zamani DESC, h.hareket_id DESC
        LIMIT %s
    """, (customer, limit)).fetchall()
    return [
        {**r, "olusturma_zamani": r["olusturma_zamani"].isoformat()}
        for r in rows
    ]


def summary(conn, customer, product=""):
    row = conn.execute("""
        SELECT p.*, EXISTS(SELECT FROM vtysp.urun_ilgisi i WHERE i.musteri_id=p.musteri_id
                           AND urun_id=%s AND begeni_zamani IS NOT NULL) AS begenildi
        FROM vtysp.vitrin_puan_ozeti p WHERE musteri_id=%s
    """, (product, customer)).fetchone()
    if not row:
        raise ValueError("Müşteri bulunamadı.")
    row["sonraki_esik"] = next((n for n, _, _ in LEVELS if n > row["puan"]), None)
    row["sonraki_dakika_kalan"] = 60 - (int(row["aktif_saniye"]) % 60)
    row["kurallar"] = rules(conn)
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


def pending(conn, customer, product=""):
    return conn.execute("""
        SELECT r.urun_id,u.ad AS urun_adi,r.kupon_id,k.kampanya_id,k.indirim_tutari,
               k.minimum_sepet_tutari,c.para_birimi,r.gecerlilik_bitisi,s.skor_id,
               t.teklif_id, pt.teklif_puani, s.tur, r.parti_id
        FROM vtysp.parti_satirlari r
        JOIN vtysp.veri_partileri p USING(parti_id)
        JOIN vtysp.autokdd_kosulari a USING(parti_id,kosu_id)
        JOIN vtysp.skorlar s USING(parti_id,satir_anahtari)
        JOIN vtysp.urunler u USING(urun_id)
        JOIN vtysp.kuponlar q USING(kupon_id,kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING(kombinasyon_id)
        JOIN vtysp.kampanyalar c USING(kampanya_id)
        LEFT JOIN vtysp.puan_teklifleri pt USING(parti_id)
        LEFT JOIN LATERAL (SELECT teklif_id,karar FROM vtysp.teklifler WHERE skor_id=s.skor_id
                           ORDER BY karar NULLS LAST,teklif_id LIMIT 1) t ON true
        WHERE r.musteri_id=%(cid)s AND (%(urun)s='' OR r.urun_id=%(urun)s)
          AND p.kaynak='elle' AND a.durum='basarili' AND q.atanabilir AND c.aktif
          AND c.butce>=k.indirim_tutari AND t.karar IS NULL
          AND r.gecerlilik_baslangici<=now() AND now()<r.gecerlilik_bitisi
          AND NOT EXISTS (SELECT FROM vtysp.parti_satirlari x JOIN vtysp.skorlar xs USING(parti_id,satir_anahtari)
                          JOIN vtysp.teklifler xt USING(skor_id) JOIN vtysp.atamalar USING(teklif_id)
                          WHERE x.musteri_id=r.musteri_id AND x.kupon_id=r.kupon_id)
        ORDER BY p.olusturma_zamani DESC, s.skor DESC, r.kupon_id
    """, {"cid": customer, "urun": product}).fetchall()


def cluster_pending(conn, customer, product=""):
    return conn.execute("""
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


def inbox(dsn, customer, product=""):
    if not dsn:
        return {"kuponlar": [], "puan": 0}
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = list(cluster_pending(conn, customer, product)) + list(pending(conn, customer, product))
        return dict(summary(conn, customer, product), kuponlar=list(map(serial, rows)))


def sample(conn, customer, product, points):
    taken = {r["kupon_id"] for r in conn.execute("""
        SELECT kupon_id FROM vtysp.parti_satirlari WHERE musteri_id=%s AND urun_id=%s
    """, (customer, product))}
    campaign = "puan-" + product
    for threshold, discount, minimum in reversed(LEVELS):
        code = f"{campaign}-{discount}"
        if threshold <= points and code not in taken:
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
    return {
        "kume_teklif_id": str(row["teklif_id"]),
        "teklif_id": tid,
        "karar": "kabul",
        "mesaj": "Küme kuponu onaylandı. Ürün sayfasında siparişte kullanabilirsiniz.",
    }


def decide(dsn, body, store=False):
    action, customer = body.get("islem"), body.get("musteri_id")
    product = body.get("urun_id", "")
    if not dsn or not isinstance(customer, str) or not isinstance(product, str):
        raise OfferError("Müşteri ve veritabanı gerekli.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        if store and action in ("begen", "sure", "dur"):
            return activity(conn, customer, body.get("oturum_id"), action, product)
        conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s FOR UPDATE", (customer,))
        if body.get("kume_teklif_id"):
            return decide_cluster(conn, customer, body["kume_teklif_id"], action)
        points = summary(conn, customer, product)["puan"]
        if action == "ornek":
            pid = issue(conn, customer, product, points, store)
            return dict(parti_id=pid, mesaj="Puanınıza uygun örnek teklif eklendi.")
        if action == "tanimla" and not store:
            if not isinstance(body.get("parti"), dict):
                raise OfferError("Kupon listesi gerekli.")
            linked_from = body.get("baglanti_musteri_id")
            if linked_from is not None:
                recipient = conn.execute(
                    "SELECT musteri_id FROM vtysp.en_guclu_musteri_bagi(%s)", (linked_from,),
                ).fetchone()
                if not recipient or recipient["musteri_id"] != customer:
                    raise OfferError("En güçlü bağlantı değişti veya bulunamadı. Alıcıyı yeniden seçin.")
            try:
                pid = issue(conn, customer, product, points, False, batch=body["parti"], linked_from=linked_from)
            except (KeyError, TypeError) as exc:
                raise OfferError("Kupon listesi geçersiz.") from exc
            return dict(parti_id=pid, mesaj="Kuponlar tanımlandı.")
        if action not in ("kabul", "ret", "yeni"):
            raise OfferError("Geçersiz işlem.")
        choices = pending(conn, customer, product)
        row = next((r for r in choices if r["skor_id"] == body.get("skor_id")), None)
        if not row:
            raise OfferError("Bu kupon artık karar beklemiyor.")
        tid = row["teklif_id"]
        if not tid:
            tid = uuid4().hex
            conn.execute("""INSERT INTO vtysp.teklifler(teklif_id,skor_id,sira,teklif_zamani,secim_gerekcesi)
                            VALUES (%s,%s,1,now(),'Tanımlanan kupon seçildi')""", (tid, row["skor_id"]))
        result = dict(teklif_id=tid)
        if action == "yeni":
            other = next((r for r in choices if r["urun_id"] == row["urun_id"]
                          and r["kupon_id"] != row["kupon_id"]), None)
            if other:
                result["skor_id"] = other["skor_id"]
            else:
                result["parti_id"] = issue(conn, customer, row["urun_id"], points, store, tid)
        stored(conn, "kabul" if action == "kabul" else "ret", {"teklif_id": tid})
        if action == "yeni":
            conn.execute("""UPDATE vtysp.teklifler SET yeni_teklif_istek_zamani=greatest(now(),karar_zamani)
                            WHERE teklif_id=%s AND sira=1""", (tid,))
        result["mesaj"] = {"kabul": "Kupon kabul edildi.", "ret": "Kupon reddedildi.",
                           "yeni": "Önceki kupon reddedildi. Yeni teklif ilk sırada."}[action]
        return result
