"""Kategori, sürekli (kalıcı) ve herkese açık kupon kuralları ile puan harcama ekonomisi."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from psycopg.rows import dict_row, tuple_row

from autokdd.db import connect as db_connect
from .demo import persist
from .elle import validate
from .teklif import OfferError, serial, stored

DISCOUNT_COSTS = {
    5: 5,
    10: 12,
    15: 20,
    20: 28,
    30: 42,
    40: 55,
    60: 80,
}


def coupon_point_cost(discount, explicit_cost=None):
    """Kupon indirim tutarına göre deterministik puan bedeli hesaplar."""
    if explicit_cost is not None and explicit_cost != "":
        value = int(explicit_cost)
        if value < 0:
            raise ValueError("Puan bedeli negatif olamaz.")
        return value
    amount = float(discount)
    rounded = round(amount)
    if rounded in DISCOUNT_COSTS:
        return DISCOUNT_COSTS[rounded]
    return max(5, round(amount * 1.3))


def flex_allowance(points):
    """Müşterinin puanının biraz üstündeki tekliflere erişebilmesi için esnek tolerans."""
    p = max(0, int(points))
    return min(20, max(10, round(p * 0.25)))


def max_affordable_cost(points):
    """Müşterinin erişebileceği en yüksek kupon puan bedeli."""
    p = max(0, int(points))
    return p + flex_allowance(p)


def required_points(cost):
    """Bu bedeldeki kuponun esnek hakla alınabildiği en düşük müşteri puanı."""
    c = max(0, int(cost))
    return next(p for p in range(c + 1) if max_affordable_cost(p) >= c)


def affordability(points, cost):
    """Teklifin müşteri puanına göre erişilebilirlik durumunu döndürür."""
    p = max(0, int(points))
    c = max(0, int(cost))
    cap = max_affordable_cost(p)
    return {
        "puan_bedeli": c,
        "dusulecek_puan": min(p, c),
        "alinabilir": c <= cap,
        "esnek": p < c <= cap,
        # Eksik puan bedelden müşterinin kendi puanı çıkarılarak bulunur; esnek hak ayrıca bildirilir.
        "eksik_puan": max(0, c - p),
        "esnek_icin_puan": max(0, required_points(c) - p),
        "esnek_ust_sinir": cap,
    }


def current_customer_points(conn, customer):
    row = conn.execute(
        "SELECT puan FROM vtysp.vitrin_puan_ozeti WHERE musteri_id=%s",
        (customer,),
    ).fetchone()
    if not row:
        raise OfferError("Müşteri bulunamadı.")
    return int(row["puan"])


def spend_points(conn, customer, cost, *, teklif_id=None, kural_id=None, urun_id=None, aciklama="Kupon seçimi"):
    """Müşterinin puanından kupon bedelini düşer; esnek tolerans içinde bakiye 0'a kadar inebilir."""
    c = max(0, int(cost))
    points = current_customer_points(conn, customer)
    previous = conn.execute("""
        SELECT puan, kupon_bedeli FROM vtysp.puan_harcamalari WHERE musteri_id=%s AND teklif_id=%s
    """, (customer, teklif_id)).fetchone()
    if previous:
        return {"harcanan_puan": previous["puan"], "kupon_bedeli": previous["kupon_bedeli"],
                "esnek": previous["puan"] < previous["kupon_bedeli"], "kalan_puan": points}
    cap = max_affordable_cost(points)
    if c > cap:
        raise OfferError(
            f"Bu kupon {c} puan gerektiriyor. Mevcut puanınız {points} (esnek üst sınır {cap}); "
            f"{c - points} puan eksik. Esnek hakla almak için en az {required_points(c) - points} puan daha kazanmalısınız."
        )
    spent = min(points, c)
    if spent > 0:
        conn.execute(
            """
            INSERT INTO vtysp.puan_harcamalari
                (musteri_id, puan, kupon_bedeli, teklif_id, kural_id, urun_id, aciklama)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (musteri_id, teklif_id) DO NOTHING
            """,
            (customer, spent, c, teklif_id, kural_id, urun_id, aciklama),
        )
    return {
        "harcanan_puan": spent,
        "kupon_bedeli": c,
        "esnek": points < c,
        "kalan_puan": current_customer_points(conn, customer),
    }


def _parse_iso(value, label):
    try:
        dt = datetime.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} geçersiz tarih biçiminde.") from exc
    if dt.tzinfo is None:
        raise ValueError(f"{label} saat dilimi içermeli.")
    return dt


def create_scoped_coupons(dsn, payload):
    """Kişi/küme/herkes ve ürün/kategori/tüm ürünler için süreli veya sürekli kupon kuralları oluşturur."""
    if not dsn:
        raise ValueError("Kupon tanımlamak için PostgreSQL bağlantısı gerekli.")
    target_type = payload.get("hedef_turu")
    scope_type = payload.get("urun_kapsami")
    persistent = bool(payload.get("surekli", False))
    customer_id = (payload.get("musteri_id") or "").strip() or None
    cluster_id = payload.get("kume")
    ref_customer = (payload.get("referans_musteri_id") or "").strip() or None
    product_id = (payload.get("urun_id") or "").strip() or None
    category_name = (payload.get("kategori_adi") or "").strip() or None
    selections = payload.get("kuponlar") or []

    if target_type not in ("kisi", "kume", "herkes"):
        raise ValueError("Geçersiz hedef türü.")
    if scope_type not in ("urun", "kategori", "tum_urunler"):
        raise ValueError("Geçersiz ürün kapsamı.")
    if not selections:
        raise ValueError("En az bir kupon seçin.")
    coupon_ids = [item.get("kupon_id") for item in selections]
    if any(not cid for cid in coupon_ids) or len(set(coupon_ids)) != len(coupon_ids):
        raise ValueError("Kupon seçimi geçersiz veya mükerrer.")

    if target_type == "kisi":
        if not customer_id:
            raise ValueError("Kişiye özel kupon için müşteri seçin.")
        cluster_id = None
    elif target_type == "kume":
        if cluster_id is None or int(cluster_id) not in (0, 1, 2):
            raise ValueError("Küme kuponu için geçerli bir küme seçin.")
        if persistent or scope_type == "tum_urunler":
            raise ValueError("Küme kuponu kategoriye veya kategoriden seçilen ürüne süreli olarak tanımlanabilir.")
        if not category_name:
            raise ValueError("Küme kuponu için bir ürün kategorisi seçin.")
        if scope_type == "kategori" and product_id:
            raise ValueError("Seçilen ürün için tekil ürün kapsamını kullanın.")
        cluster_id = int(cluster_id)
        customer_id = None
    else:
        customer_id = None
        cluster_id = None

    if scope_type == "urun":
        if not product_id:
            raise ValueError("Tekil ürün kuponu için ürün seçin.")
        if target_type != "kume":
            category_name = None
    elif scope_type == "kategori":
        if not category_name:
            raise ValueError("Kategori kuponu için bir ürün kategorisi seçin.")
        product_id = None
    else:
        product_id = None
        category_name = None

    now = datetime.now(timezone.utc)
    created = []
    skipped = 0
    with db_connect(dsn, row_factory=dict_row) as conn:
        if target_type == "kisi":
            if not conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s", (customer_id,)).fetchone():
                raise ValueError("Seçilen müşteri bulunamadı.")
        elif target_type == "kume":
            if not conn.execute(
                "SELECT 1 FROM vtysp.musteri_kumeleri WHERE cluster_id=%s FOR NO KEY UPDATE", (cluster_id,)
            ).fetchone():
                raise ValueError("Seçilen küme bulunamadı.")

        product_name = None
        if scope_type == "urun":
            prow = conn.execute(
                "SELECT ad, kategori_adi FROM vtysp.urunler WHERE urun_id=%s FOR SHARE", (product_id,)
            ).fetchone()
            if not prow:
                raise ValueError("Seçilen ürün bulunamadı.")
            if target_type == "kume" and prow["kategori_adi"] != category_name:
                raise ValueError("Seçilen ürün bu kategoriye ait değil.")
            product_name = prow["ad"]
        elif scope_type == "kategori":
            crow = conn.execute(
                "SELECT 1 FROM vtysp.urunler WHERE kategori_adi=%s LIMIT 1 FOR SHARE",
                (category_name,),
            ).fetchone()
            if not crow:
                raise ValueError("Seçilen kategoride ürün bulunamadı.")

        for item in selections:
            cid = item["kupon_id"]
            start = _parse_iso(item["gecerlilik_baslangici"], "Başlangıç tarihi") if item.get("gecerlilik_baslangici") else now
            end_raw = item.get("gecerlilik_bitisi")
            if end_raw:
                end = _parse_iso(end_raw, "Bitiş tarihi")
                if end <= start:
                    raise ValueError("Bitiş tarihi başlangıç tarihinden sonra olmalı.")
                if end <= now:
                    raise ValueError("Geçerlilik süresi bitmiş kupon tanımlanamaz.")
            else:
                if not persistent:
                    raise ValueError("Süreli kuponlar için bitiş tarihi gereklidir.")
                end = None

            terms = conn.execute(
                """
                SELECT q.kupon_id, q.kombinasyon_id, k.kampanya_id,
                       k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
                FROM vtysp.kuponlar q
                JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                WHERE q.kupon_id=%s AND q.atanabilir AND c.aktif
                  AND c.butce >= k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%%'
                FOR SHARE OF q, k, c
                """,
                (cid,),
            ).fetchone()
            if not terms:
                raise ValueError(f"Seçilen kupon ({cid}) atanabilir değil veya bütçesi yetersiz.")

            dup = conn.execute(
                """
                SELECT 1 FROM vtysp.kapsamli_kuponlar
                WHERE aktif AND hedef_turu=%s AND musteri_id IS NOT DISTINCT FROM %s
                  AND cluster_id IS NOT DISTINCT FROM %s
                  AND urun_kapsami=%s AND urun_id IS NOT DISTINCT FROM %s
                  AND (urun_kapsami='urun' OR kategori_adi IS NOT DISTINCT FROM %s)
                  AND kupon_id=%s
                  AND (gecerlilik_bitisi IS NULL OR gecerlilik_bitisi > now())
                LIMIT 1
                """,
                (target_type, customer_id, cluster_id, scope_type, product_id, category_name, cid),
            ).fetchone()
            if dup:
                if payload.get("mevcutlari_atla"):
                    skipped += 1
                    continue
                raise ValueError(f"{cid} kuponu bu hedef ve kapsam için zaten aktif olarak tanımlı.")

            cost = coupon_point_cost(terms["indirim_tutari"], item.get("puan_bedeli"))
            rule_id = str(uuid4())
            conn.execute(
                """
                INSERT INTO vtysp.kapsamli_kuponlar (
                    kural_id, hedef_turu, musteri_id, cluster_id,
                    urun_kapsami, urun_id, kategori_adi,
                    kombinasyon_id, kupon_id, surekli,
                    gecerlilik_baslangici, gecerlilik_bitisi, puan_bedeli,
                    aktif, referans_musteri_id
                )
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,true,%s)
                """,
                (
                    rule_id, target_type, customer_id, cluster_id,
                    scope_type, product_id, category_name,
                    terms["kombinasyon_id"], cid, persistent,
                    start, end, cost, ref_customer,
                ),
            )
            created.append({
                "kural_id": rule_id,
                "hedef_turu": target_type,
                "musteri_id": customer_id,
                "kume": cluster_id,
                "urun_kapsami": scope_type,
                "urun_id": product_id,
                "urun_adi": product_name,
                "kategori_adi": category_name,
                "kupon_id": cid,
                "kampanya_id": terms["kampanya_id"],
                "indirim_tutari": str(terms["indirim_tutari"]),
                "minimum_sepet_tutari": str(terms["minimum_sepet_tutari"]),
                "para_birimi": terms["para_birimi"],
                "surekli": persistent,
                "puan_bedeli": cost,
                "gecerlilik_baslangici": start.isoformat(),
                "gecerlilik_bitisi": end.isoformat() if end else None,
            })

    scope_label = (
        f"{category_name} kategorisi"
        if scope_type == "kategori"
        else "tüm ürünler"
        if scope_type == "tum_urunler"
        else (product_name or product_id)
    )
    target_label = (
        "tüm müşteriler"
        if target_type == "herkes"
        else f"Küme {cluster_id}"
        if target_type == "kume"
        else customer_id
    )
    mode_label = "sürekli kupon" if persistent else "kupon"
    return {
        "tanimlanan": len(created),
        "kurallar": created,
        "mesaj": f"{len(created)} {mode_label} ({scope_label} · {target_label}) tanımlandı."
                 + (f" {skipped} kupon zaten tanımlı." if skipped else ""),
    }


def deactivate_scoped_coupon(dsn, rule_id):
    """Aktif bir kapsamlı/sürekli kuponu pasife alır."""
    if not dsn:
        raise ValueError("PostgreSQL bağlantısı gerekli.")
    with db_connect(dsn, row_factory=dict_row) as conn:
        row = conn.execute(
            "UPDATE vtysp.kapsamli_kuponlar SET aktif = false WHERE kural_id::text = %s RETURNING kural_id::text",
            (str(rule_id),),
        ).fetchone()
        if not row:
            raise ValueError("Kupon kuralı bulunamadı.")
    return {"kural_id": row["kural_id"], "aktif": False, "mesaj": "Kupon kuralı pasife alındı."}


def scoped_pending(conn, customer, product="", current_points=None):
    """Müşteriye (ve varsa seçili ürüne/kategorisine) uyan aktif kapsamlı/sürekli kuponları döndürür."""
    if current_points is None:
        current_points = current_customer_points(conn, customer)
    rows = conn.execute(
        """
        SELECT kk.kural_id::text AS kural_id,
               kk.hedef_turu,
               kk.cluster_id,
               m.segment_adi AS kume_adi,
               kk.urun_kapsami,
               kk.urun_id,
               coalesce(u.ad,
                        CASE WHEN kk.urun_kapsami = 'kategori' THEN kk.kategori_adi || ' kategorisi'
                             ELSE 'Tüm ürünler' END) AS urun_adi,
               kk.kategori_adi,
               kk.kupon_id,
               k.kampanya_id,
               k.indirim_tutari,
               k.minimum_sepet_tutari,
               c.para_birimi,
               kk.surekli,
               kk.gecerlilik_baslangici,
               kk.gecerlilik_bitisi,
               kk.puan_bedeli,
               NULL::text AS skor_id,
               NULL::text AS teklif_id,
               NULL::bigint AS teklif_puani,
               'kural'::text AS tur,
               NULL::text AS parti_id
        FROM vtysp.kapsamli_kuponlar kk
        LEFT JOIN vtysp.musteri_kumeleri m USING (cluster_id)
        LEFT JOIN vtysp.urunler u USING (urun_id)
        JOIN vtysp.kuponlar q USING (kupon_id, kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        JOIN vtysp.kampanyalar c USING (kampanya_id)
        WHERE kk.aktif
          AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
          AND kk.gecerlilik_baslangici <= now()
          AND (kk.gecerlilik_bitisi IS NULL OR now() < kk.gecerlilik_bitisi)
          AND (
              kk.hedef_turu = 'herkes'
              OR (kk.hedef_turu = 'kisi' AND kk.musteri_id = %(cid)s)
              OR (kk.hedef_turu = 'kume' AND kk.cluster_id = vtysp.musteri_kumesi(%(cid)s))
          )
          AND (
              %(urun)s = ''
              OR kk.urun_kapsami = 'tum_urunler'
              OR (kk.urun_kapsami = 'urun' AND kk.urun_id = %(urun)s)
              OR (
                  kk.urun_kapsami = 'kategori'
                  AND EXISTS (SELECT FROM vtysp.urunler
                              WHERE urun_id = %(urun)s AND kk.kategori_adi = ANY(vtysp.kupon_kategorileri(kategori_adi)))
              )
          )
          AND NOT EXISTS (
                  SELECT 1 FROM vtysp.kapsamli_kupon_kararlari kd
                  WHERE kd.kural_id = kk.kural_id AND kd.musteri_id = %(cid)s
                    AND (NOT kk.surekli OR kd.karar = 'ret')
          )
          AND (NOT kk.surekli OR NOT EXISTS (
                  -- Sürekli kuponda müşterinin halihazırda kullanılmamış aktif bir kabulü varsa tekrar açma;
                  -- siparişte kullanılınca geçerlilik süresi içinde yeniden alınabilir.
                  SELECT 1 FROM vtysp.kapsamli_kupon_kararlari kd
                  JOIN vtysp.teklifler t ON t.teklif_id = kd.teklif_id
                  JOIN vtysp.skorlar s USING (skor_id)
                  JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
                  WHERE kd.kural_id = kk.kural_id AND kd.musteri_id = %(cid)s
                    AND kd.karar = 'kabul' AND r.gecerlilik_bitisi > now()
                    AND NOT EXISTS (
                        SELECT 1 FROM vtysp.vitrin_olaylari o
                        WHERE o.teklif_id = kd.teklif_id AND o.olay_turu = 'siparis_ver'
                    )
          ))
        ORDER BY kk.surekli DESC, kk.olusturma_zamani DESC, kk.kural_id DESC
        """,
        {"cid": customer, "urun": product},
    ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item.update(affordability(current_points, item["puan_bedeli"]))
        result.append(item)
    return result


def decide_scoped(conn, customer, rule_id, action, product=""):
    """Müşterinin kategori/sürekli/herkes kapsamlı bir kuponu onaylaması veya reddetmesi."""
    if action not in ("kabul", "ret"):
        raise OfferError("Bu kupon yalnızca kabul edilebilir veya reddedilebilir.")
    rule = conn.execute(
        """
        SELECT kk.*, k.kampanya_id, k.indirim_tutari, k.minimum_sepet_tutari, c.para_birimi
        FROM vtysp.kapsamli_kuponlar kk
        JOIN vtysp.kuponlar q USING (kupon_id, kombinasyon_id)
        JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
        JOIN vtysp.kampanyalar c USING (kampanya_id)
        WHERE kk.kural_id::text = %s
          AND kk.aktif
          AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
          AND kk.gecerlilik_baslangici <= now()
          AND (kk.gecerlilik_bitisi IS NULL OR now() < kk.gecerlilik_bitisi)
          AND (
              kk.hedef_turu = 'herkes'
              OR (kk.hedef_turu = 'kisi' AND kk.musteri_id = %s)
              OR (kk.hedef_turu = 'kume' AND kk.cluster_id = vtysp.musteri_kumesi(%s))
          )
          AND (
              %s = '' OR kk.urun_kapsami = 'tum_urunler'
              OR (kk.urun_kapsami = 'urun' AND kk.urun_id = %s)
              OR (kk.urun_kapsami = 'kategori' AND EXISTS (SELECT FROM vtysp.urunler
                  WHERE urun_id=%s AND kk.kategori_adi = ANY(vtysp.kupon_kategorileri(kategori_adi))))
          )
        FOR SHARE OF kk, q, k, c
        """,
        (str(rule_id), customer, customer, product, product, product),
    ).fetchone()
    if not rule:
        raise OfferError("Bu kupon artık geçerli değil veya hesabınıza tanımlı değil.")

    already = conn.execute("""
        SELECT 1 FROM vtysp.kapsamli_kupon_kararlari
        WHERE kural_id=%s AND musteri_id=%s AND (NOT %s OR karar='ret') LIMIT 1
    """, (rule["kural_id"], customer, rule["surekli"])).fetchone()
    if already:
        raise OfferError("Bu kupon için daha önce karar verdiniz.")
    if rule["surekli"]:
        unused = conn.execute(
            """
            SELECT 1 FROM vtysp.kapsamli_kupon_kararlari kd
            JOIN vtysp.teklifler t ON t.teklif_id = kd.teklif_id
            JOIN vtysp.skorlar s USING (skor_id)
            JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
            WHERE kd.kural_id=%s AND kd.musteri_id=%s AND kd.karar='kabul' AND r.gecerlilik_bitisi > now()
              AND NOT EXISTS (
                  SELECT 1 FROM vtysp.vitrin_olaylari o
                  WHERE o.teklif_id = kd.teklif_id AND o.olay_turu = 'siparis_ver'
              )
            LIMIT 1
            """,
            (rule["kural_id"], customer),
        ).fetchone()
        if unused:
            raise OfferError("Bu sürekli kupon hesabınızda zaten kullanıma hazır.")

    if action == "ret":
        conn.execute(
            """
            INSERT INTO vtysp.kapsamli_kupon_kararlari (kural_id, musteri_id, karar, karar_zamani, teklif_id)
            VALUES (%s, %s, 'ret', now(), NULL)
            """,
            (rule["kural_id"], customer),
        )
        return {"kural_id": str(rule["kural_id"]), "karar": "ret", "mesaj": "Kupon reddedildi."}

    # Puan bedeli kontrolü ve düşümü (hata verirse işlem başlamadan durur)
    rep_product = rule["urun_id"]
    if not rep_product:
        if product:
            check = conn.execute(
                "SELECT urun_id, vtysp.kupon_kategorileri(kategori_adi) AS kupon_kategorileri FROM vtysp.urunler WHERE urun_id=%s",
                (product,),
            ).fetchone()
            if check and (rule["urun_kapsami"] == "tum_urunler" or rule["kategori_adi"] in (check["kupon_kategorileri"] or [])):
                rep_product = check["urun_id"]
        if not rep_product:
            if rule["urun_kapsami"] == "kategori":
                found = conn.execute(
                    "SELECT urun_id FROM vtysp.urunler WHERE kategori_adi=%s ORDER BY urun_id LIMIT 1",
                    (rule["kategori_adi"],),
                ).fetchone()
            else:
                found = conn.execute("SELECT urun_id FROM vtysp.urunler ORDER BY urun_id LIMIT 1").fetchone()
            if not found:
                raise OfferError("Kupona bağlanacak ürün bulunamadı.")
            rep_product = found["urun_id"]

    # Temsili ürün-kombinasyon bağlantısını garanti et (FK bütünlüğü için)
    conn.execute(
        """
        INSERT INTO vtysp.urun_kombinasyonlari (urun_id, kombinasyon_id, esleme_kaynagi)
        VALUES (%s, %s, 'kapsamli_kural') ON CONFLICT DO NOTHING
        """,
        (rep_product, rule["kombinasyon_id"]),
    )

    instant = datetime.now(timezone.utc).replace(microsecond=0)
    end_time = rule["gecerlilik_bitisi"] or (instant + timedelta(days=365))
    start_time = min(rule["gecerlilik_baslangici"], instant)
    pid = "kural-" + uuid4().hex
    item = dict(
        urun_id=rep_product,
        kampanya_id=rule["kampanya_id"],
        kombinasyon_id=rule["kombinasyon_id"],
        kupon_id=rule["kupon_id"],
        indirim_tutari=f"{rule['indirim_tutari']:.2f}",
        minimum_sepet_tutari=f"{rule['minimum_sepet_tutari']:.2f}",
        para_birimi=rule["para_birimi"],
    )
    batch_row = dict(
        item,
        satir_anahtari="aday-1",
        musteri_id=customer,
        gecerlilik_baslangici=start_time.isoformat(),
        gecerlilik_bitisi=end_time.isoformat(),
    )
    cutoff = max(instant, start_time).isoformat()
    data = dict(
        parti_id=pid,
        kaynak="elle",
        veri_alani="vtysp",
        sozlesme_surumu=1,
        olusturma_zamani=instant.isoformat(),
        teklif_kesimi=cutoff,
        satirlar=[batch_row],
    )
    result = validate(data, {(rep_product, rule["kupon_id"]): item.copy()})
    if result["hatalar"]:
        raise OfferError(result["hatalar"][0]["mesaj"])

    scores = {
        "aday-1": dict(
            tur="temsili",
            skor=0.0,
            skor_kaynagi="kapsamli_kupon",
            skor_hedefi="voucher_redeemed_if_collected",
            kosu_id="kural-v1",
            skor_zamani=cutoff,
            kaynak_oturum_id=None,
        )
    }
    conn.row_factory = tuple_row
    try:
        persist(conn, [data], [result], {pid: scores})
    finally:
        conn.row_factory = dict_row
    if not result.get("kaydedildi"):
        raise OfferError("Kupon onaylanamadı.")

    score_row = conn.execute(
        "SELECT skor_id FROM vtysp.skorlar WHERE parti_id=%s AND satir_anahtari='aday-1'",
        (pid,),
    ).fetchone()
    tid = uuid4().hex
    conn.execute(
        """
        INSERT INTO vtysp.teklifler (teklif_id, skor_id, sira, teklif_zamani, secim_gerekcesi)
        VALUES (%s, %s, 1, now(), 'Kapsamlı kupon onaylandı')
        """,
        (tid, score_row["skor_id"]),
    )
    stored(conn, "kabul", {"teklif_id": tid})
    conn.execute(
        """
        INSERT INTO vtysp.kapsamli_kupon_kararlari (kural_id, musteri_id, karar, karar_zamani, teklif_id)
        VALUES (%s, %s, 'kabul', now(), %s)
        """,
        (rule["kural_id"], customer, tid),
    )

    label = (
        f"{rule['kategori_adi']} kategorisi kuponu"
        if rule["urun_kapsami"] == "kategori"
        else "Tüm ürünler kuponu"
        if rule["urun_kapsami"] == "tum_urunler"
        else "Özel kupon"
    )
    spend = spend_points(
        conn,
        customer,
        rule["puan_bedeli"],
        teklif_id=tid,
        kural_id=rule["kural_id"],
        urun_id=rep_product,
        aciklama=f"{label} ({rule['indirim_tutari']} TL)",
    )
    spend_note = (
        f" · -{spend['harcanan_puan']} puan harcandı"
        + (" (esnek puan hakkı)" if spend["esnek"] else "")
        if spend["harcanan_puan"] > 0
        else ""
    )
    return {
        "kural_id": str(rule["kural_id"]),
        "teklif_id": tid,
        "karar": "kabul",
        "harcanan_puan": spend["harcanan_puan"],
        "kalan_puan": spend["kalan_puan"],
        "mesaj": f"Kupon onaylandı{spend_note}. Uygun ürün siparişinde kullanabilirsiniz.",
    }
