"""PostgreSQL catalog and assignment counts used by the manual entry form."""
from psycopg.rows import dict_row

from .db import connect as db_connect
from .elle import CATALOG, FIELDS
from .dmbgn_kaynak import ARCHIVE_ID
from .queries import query


def catalog_rows(conn, products, after="", search="", limit=None, customer="", cluster=None):
    """Seçili ürünlerin kupon kataloğu. 165 bin ürünlük katalog tümüyle okunmaz; ürün listesi zorunludur."""
    products = [products] if isinstance(products, str) else sorted(set(products))
    if not products:
        return []
    with conn.cursor(row_factory=dict_row) as cursor:
        return query(cursor, "katalog_kombinasyonlari", """
            SELECT u.urun_id, u.ad AS urun_adi, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari, c.para_birimi, c.aktif, q.atanabilir
            FROM vtysp.urun_kombinasyonlari uc
            JOIN vtysp.urunler u USING (urun_id)
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            JOIN vtysp.kuponlar q USING (kombinasyon_id)
            WHERE q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
              AND (%(customer)s='' OR q.kupon_id NOT IN (SELECT kupon_id FROM vtysp.dolu_kuponlar(%(customer)s)))
              AND NOT EXISTS (
                  SELECT 1 FROM vtysp.kume_teklifleri t
                  WHERE t.cluster_id=%(cluster)s AND t.urun_id=u.urun_id AND t.kupon_id=q.kupon_id
                    AND t.karar='kabul' AND t.gecerlilik_bitisi>now())
              AND c.kampanya_id NOT LIKE 'puan-%%'
              AND u.urun_id = ANY(%(products)s)
              AND q.kupon_id > %(after)s
              AND (strpos(lower(q.kupon_id), lower(%(search)s)) > 0
                   OR strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            ORDER BY u.urun_id, q.kupon_id
            LIMIT %(limit)s
        """, dict(products=products, after=after, search=search, limit=limit,
                  customer=customer, cluster=cluster)).fetchall()


def validation_catalog(conn, products):
    return {(row["urun_id"], row["kupon_id"]): {key: row[key] for key in FIELDS}
            for row in catalog_rows(conn, products)}


def assignment_counts(conn):
    return dict(query(conn, "kombinasyon_atamalari", """
        SELECT r.kombinasyon_id, count(DISTINCT r.musteri_id)
        FROM vtysp.atamalar a
        JOIN vtysp.teklifler t USING (teklif_id)
        JOIN vtysp.skorlar s USING (skor_id)
        JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
        GROUP BY r.kombinasyon_id
    """, ()).fetchall())


def form_catalog(dsn, products):
    if not dsn:
        names = {"b02-urun": "Örnek kahve seti", "demo-urun-001": "Demo ürünü"}
        return [dict(row, urun_adi=names[row["urun_id"]], atanan_musteri=None, aktif=True, atanabilir=True)
                for row in CATALOG.values() if products is None or row["urun_id"] in products]
    with db_connect(dsn) as conn:
        counts = assignment_counts(conn)
        rows = catalog_rows(conn, products)
    return [dict(row, atanan_musteri=counts.get(row["kombinasyon_id"], 0)) for row in rows if row["aktif"]]


def categories(dsn):
    """Ürün kategorilerini ve her kategorideki ürün sayısını döndürür."""
    if not dsn:
        return []
    with db_connect(dsn, row_factory=dict_row) as conn:
        return query(conn, "urun_kategorileri", """
            SELECT kategori_adi, count(*)::bigint AS urun_sayisi
            FROM vtysp.urunler
            WHERE kategori_adi IS NOT NULL AND btrim(kategori_adi) <> ''
            GROUP BY kategori_adi
            ORDER BY kategori_adi
        """, ()).fetchall()


def category_coupons(dsn, category="", after="", search="", limit=20):
    """Kategori veya genel kapsam için atanabilir kuponları (puan bedeliyle) listeler."""
    if not dsn:
        return dict(kuponlar=[], sonraki=None)
    from .kapsamli_kupon import coupon_point_cost
    with db_connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute("""
            SELECT DISTINCT ON (q.kupon_id)
                   q.kupon_id, k.kombinasyon_id, k.kampanya_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari,
                   c.para_birimi, c.aktif, q.atanabilir
            FROM vtysp.kuponlar q
            JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
            JOIN vtysp.kampanyalar c USING (kampanya_id)
            WHERE q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
              AND c.kampanya_id NOT LIKE 'puan-%%'
              AND q.kupon_id > %(after)s
              AND (%(search)s = ''
                   OR strpos(lower(q.kupon_id), lower(%(search)s)) > 0
                   OR strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            ORDER BY q.kupon_id
            LIMIT %(limit)s
        """, dict(after=after, search=search, limit=limit + 1)).fetchall()
    page = [dict(row, puan_bedeli=coupon_point_cost(row["indirim_tutari"])) for row in rows[:limit]]
    return dict(kuponlar=page, sonraki=page[-1]["kupon_id"] if len(rows) > limit else None)


PRODUCT_PAGE = 24


def products(dsn, search="", after="", limit=PRODUCT_PAGE, eligible_customer="", category=""):
    """Ürünleri atanabilir kupon sayısına göre azalan sırada sayfalar."""
    limit = max(1, min(int(limit), 100))
    eligible_customer = (eligible_customer or "").strip()
    category = (category or "").strip()
    after_count, after_id = None, ""
    if after:
        count_text, separator, after_id = after.partition("|")
        if not separator or not count_text.isdecimal() or not after_id:
            raise ValueError("Geçersiz ürün sayfası.")
        after_count = int(count_text)
    if not dsn:
        catalog = form_catalog(None, None)
        names = {row["urun_id"]: row["urun_adi"] for row in catalog}
        rows = [dict(urun_id=key, urun_adi=value, kategori_id=None, marka_id=None, magaza_id=None, fiyat_seviyesi=None,
                     birim_fiyat=100.0, kaynak=None, kupon_sayisi=sum(row["urun_id"] == key for row in catalog))
                for key, value in names.items() if search.lower() in (key + " " + value).lower()]
        rows.sort(key=lambda row: (-row["kupon_sayisi"], row["urun_id"]))
        total = len(rows)
        rows = [row for row in rows if after_count is None or row["kupon_sayisi"] < after_count or
                (row["kupon_sayisi"] == after_count and row["urun_id"] > after_id)]
        page = rows[:limit]
        return dict(toplam=total, urunler=page,
                    sonraki=f'{page[-1]["kupon_sayisi"]}|{page[-1]["urun_id"]}' if len(rows) > limit else None)
    params = dict(search=search.strip().lower(), after_id=after_id, after_count=after_count, limit=limit + 1,
                  customer=eligible_customer, archive=ARCHIVE_ID, category=category)
    where = """(%(category)s = '' OR u.kategori_adi = %(category)s)
               AND (%(search)s = '' OR strpos(lower(u.urun_id), %(search)s) > 0 OR strpos(lower(u.ad), %(search)s) > 0
               OR strpos(lower(coalesce(u.kategori_adi, '')), %(search)s) > 0
               OR u.kategori_id = %(search)s OR u.marka_id = %(search)s OR u.magaza_id = %(search)s)"""
    if eligible_customer:
        cte = """
            WITH uygun_kombinasyonlar AS (
                SELECT DISTINCT k.kombinasyon_id, q.kupon_id
                FROM kaynak.dmbgn_ham_oturumlar s
                JOIN vtysp.kullanicilar m ON m.kaynak = 'dmbgn' AND m.kaynak_kullanici_id = s.user_id
                JOIN vtysp.kampanyalar c ON c.kaynak_kampanya_id = s.campaign_name
                JOIN vtysp.kombinasyonlar k
                  ON k.kampanya_id = c.kampanya_id
                 AND k.minimum_sepet_tutari = s.voucher_min_spend
                 AND k.indirim_tutari = s.voucher_discount
                JOIN vtysp.kuponlar q
                  ON q.kombinasyon_id = k.kombinasyon_id
                 AND q.kaynak_kupon_id = s.promotion_id
                WHERE s.arsiv_id = %(archive)s AND m.musteri_id = %(customer)s
                  AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                  AND EXISTS (SELECT 1 FROM kaynak.dmbgn_ham_davranislar d
                              WHERE d.arsiv_id = s.arsiv_id AND d.session_id = s.session_id
                                AND d.type = 'bef' AND d.rk <= 10 AND d.action_time < s.voucher_collect_time)
                UNION
                SELECT k.kombinasyon_id, q.kupon_id
                FROM vtysp.kuponlar q JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                JOIN vtysp.kampanyalar c USING (kampanya_id)
                WHERE q.kaynak_kupon_id ~ '^[0-9]+$' AND q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari
                  AND EXISTS (SELECT FROM vtysp.model_davranislari WHERE musteri_id=%(customer)s)
            ),
            kombinasyon_sayilari AS (
                SELECT kombinasyon_id, count(*) AS sayi FROM uygun_kombinasyonlar
                WHERE kupon_id NOT IN (SELECT kupon_id FROM vtysp.dolu_kuponlar(%(customer)s))
                GROUP BY kombinasyon_id
            ),
            uygun_urunler AS (
                -- count(DISTINCT kupon_id) ile aynı sonuç (bkz. aşağıdaki kupon_sayilari), sıralama yapmadan.
                SELECT uc.urun_id, sum(ks.sayi)::bigint AS uygun_kupon_sayisi
                FROM vtysp.urun_kombinasyonlari uc
                JOIN kombinasyon_sayilari ks USING (kombinasyon_id)
                GROUP BY uc.urun_id
            )
        """
        with db_connect(dsn, row_factory=dict_row) as conn:
            total = query(conn, "uygun_urun_sayisi",
                          f"{cte} SELECT count(*) AS n FROM uygun_urunler uu JOIN vtysp.urunler u USING (urun_id) WHERE {where}",
                          params).fetchone()["n"]
            rows = query(conn, "uygun_urunler", f"""
                {cte}
                SELECT u.urun_id, u.ad AS urun_adi, u.kategori_id, u.kategori_adi, u.marka_id, u.magaza_id, u.fiyat_seviyesi,
                       u.birim_fiyat::float8 AS birim_fiyat, u.kaynak,
                       uu.uygun_kupon_sayisi AS kupon_sayisi
                FROM uygun_urunler uu
                JOIN vtysp.urunler u USING (urun_id)
                WHERE {where} AND (%(after_count)s::bigint IS NULL OR
                      uu.uygun_kupon_sayisi < %(after_count)s OR
                      (uu.uygun_kupon_sayisi = %(after_count)s AND u.urun_id > %(after_id)s))
                ORDER BY uu.uygun_kupon_sayisi DESC, u.urun_id
                LIMIT %(limit)s
            """, params).fetchall()
    else:
        with db_connect(dsn, row_factory=dict_row) as conn:
            total = query(conn, "urun_sayisi", f"SELECT count(*) AS n FROM vtysp.urunler u WHERE {where}",
                          params).fetchone()["n"]
            rows = query(conn, "urunler", f"""
                -- Geçerli kuponlar önce kombinasyon başına sayılır (~90 satır), sonra ürünlere toplanır.
                -- Bir kupon tek kombinasyona bağlı ve (urun_id, kombinasyon_id) tekil olduğundan
                -- sonuç count(DISTINCT kupon_id) ile aynıdır; 2 milyon satırı sıralamaz.
                WITH gecerli_kuponlar AS (
                    SELECT q.kombinasyon_id, count(*) AS sayi
                    FROM vtysp.kuponlar q
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    JOIN vtysp.kampanyalar c USING (kampanya_id)
                    WHERE q.atanabilir AND c.aktif AND c.butce >= k.indirim_tutari AND c.kampanya_id NOT LIKE 'puan-%%'
                    GROUP BY q.kombinasyon_id
                ),
                kupon_sayilari AS (
                    SELECT uc.urun_id, sum(g.sayi)::bigint AS sayi
                    FROM vtysp.urun_kombinasyonlari uc JOIN gecerli_kuponlar g USING (kombinasyon_id)
                    GROUP BY uc.urun_id
                )
                SELECT u.urun_id, u.ad AS urun_adi, u.kategori_id, u.kategori_adi, u.marka_id, u.magaza_id, u.fiyat_seviyesi,
                       u.birim_fiyat::float8 AS birim_fiyat, u.kaynak,
                       coalesce(ks.sayi, 0) AS kupon_sayisi
                FROM vtysp.urunler u
                LEFT JOIN kupon_sayilari ks USING (urun_id)
                WHERE {where} AND (%(after_count)s::bigint IS NULL OR
                      coalesce(ks.sayi, 0) < %(after_count)s OR
                      (coalesce(ks.sayi, 0) = %(after_count)s AND u.urun_id > %(after_id)s))
                ORDER BY coalesce(ks.sayi, 0) DESC, u.urun_id
                LIMIT %(limit)s
            """, params).fetchall()
    page = rows[:limit]
    return dict(toplam=total, urunler=page,
                sonraki=f'{page[-1]["kupon_sayisi"]}|{page[-1]["urun_id"]}' if len(rows) > limit else None)


def product_detail(dsn, product):
    if not dsn:
        return next((row for row in products(None, limit=100)["urunler"] if row["urun_id"] == product), None)
    with db_connect(dsn, row_factory=dict_row) as conn:
        return query(conn, "urun_ayrinti", """
            SELECT u.urun_id, u.ad AS urun_adi, u.kategori_id, u.kategori_adi, u.marka_id, u.magaza_id, u.fiyat_seviyesi,
                   u.birim_fiyat::float8 AS birim_fiyat, u.kaynak,
                   (SELECT count(DISTINCT q.kupon_id) FROM vtysp.urun_kombinasyonlari uc
                    JOIN vtysp.kombinasyonlar k USING (kombinasyon_id)
                    JOIN vtysp.kampanyalar c USING (kampanya_id)
                    JOIN vtysp.kuponlar q USING (kombinasyon_id)
                    WHERE uc.urun_id = u.urun_id AND q.atanabilir AND c.aktif AND c.kampanya_id NOT LIKE 'puan-%%'
                      AND c.butce >= k.indirim_tutari) AS kupon_sayisi
            FROM vtysp.urunler u WHERE u.urun_id = %s
        """, (product,)).fetchone()


def complete_options(conn, product, customer, cluster):
    """Hedefe göre eksik kalan seçenekleri aynı işlem içinde, ürün başına sırayla tamamla."""
    if customer and not conn.execute("SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id=%s", (customer,)).fetchone():
        raise ValueError("Müşteri bulunamadı.")
    if not conn.execute("SELECT 1 FROM vtysp.urunler WHERE urun_id=%s FOR NO KEY UPDATE", (product,)).fetchone():
        raise ValueError("Ürün bulunamadı.")
    rows = catalog_rows(conn, product, limit=2, customer=customer, cluster=cluster)
    if len(rows) >= 2:
        return
    # Bir kod başka üründe kullanılmış olabilir. Pasif kodları veya bütçeyi değiştirme.
    with conn.cursor(row_factory=dict_row) as cur:
        campaign = cur.execute("""
            SELECT butce FROM vtysp.kampanyalar WHERE kampanya_id='genel-sepet' AND aktif FOR SHARE
        """).fetchone()
        if not campaign or campaign["butce"] < 5:
            return
        excluded = {r["kupon_id"] for r in cur.execute("""
            SELECT kupon_id FROM vtysp.dolu_kuponlar(%s)
            UNION SELECT q.kupon_id FROM vtysp.kuponlar q
            LEFT JOIN vtysp.urun_kombinasyonlari uk ON uk.kombinasyon_id=q.kombinasyon_id AND uk.urun_id=%s
            WHERE NOT q.atanabilir OR uk.urun_id IS NOT NULL
        """, (customer, product))}
        missing = 2 - len(rows)
        for i in range(1, 2 * (len(excluded) + missing) + 1):
            code = f"genel-{i}"
            discount = 5 if i % 2 else 10
            minimum = (25 if i % 2 else 60) + 50 * ((i - 1) // 2)
            if code in excluded or campaign["butce"] < discount:
                continue
            cur.execute("""INSERT INTO vtysp.kombinasyonlar
                           (kombinasyon_id,kampanya_id,indirim_tutari,minimum_sepet_tutari)
                           VALUES (%s,'genel-sepet',%s,%s) ON CONFLICT DO NOTHING""", (code, discount, minimum))
            cur.execute("""INSERT INTO vtysp.kuponlar(kupon_id,kombinasyon_id,atanabilir)
                           VALUES (%s,%s,true) ON CONFLICT DO NOTHING""", (code, code))
            cur.execute("""INSERT INTO vtysp.urun_kombinasyonlari(urun_id,kombinasyon_id,esleme_kaynagi)
                           VALUES (%s,%s,'genel_sepet') ON CONFLICT DO NOTHING""", (product, code))
            missing -= 1
            if not missing:
                break


def coupon_page(dsn, product, after, search, customer="", cluster=None, prepare=False):
    if not dsn:
        rows = sorted((row for row in form_catalog(None, None) if row["urun_id"] == product and row["kupon_id"] > after
                       and search.lower() in (row["kupon_id"] + " " + row["kampanya_id"]).lower()),
                      key=lambda row: row["kupon_id"])
    else:
        with db_connect(dsn) as conn:
            rows = catalog_rows(conn, product, after, search, 21, customer, cluster)
            if prepare and not after and not search and len(rows) < 2:
                complete_options(conn, product, customer, cluster)
                rows = catalog_rows(conn, product, after, search, 21, customer, cluster)
            counts = assignment_counts(conn)
        for row in rows:
            row["atanan_musteri"] = counts.get(row["kombinasyon_id"], 0)
    return dict(kuponlar=rows[:20], sonraki=rows[19]["kupon_id"] if len(rows) > 20 else None)
