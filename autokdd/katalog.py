"""PostgreSQL catalog and assignment counts used by the manual entry form."""
import psycopg
from psycopg.rows import dict_row

from .elle import CATALOG, FIELDS
from .queries import query


def catalog_rows(conn, products, after="", search="", limit=None, only_assignable=True):
    """Seçili ürünlerin kupon kataloğu. 165 bin ürünlük katalog tümüyle okunmaz; ürün listesi zorunludur."""
    products = [products] if isinstance(products, str) else sorted(set(products))
    if not products:
        return []
    with conn.cursor(row_factory=dict_row) as cursor:
        return query(cursor, "katalog_kombinasyonlari", """
            SELECT u.urun_id, u.ad AS urun_adi, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari, c.para_birimi, c.aktif, q.atanabilir
            FROM demo.urun_kombinasyonlari uc
            JOIN demo.urunler u USING (urun_id)
            JOIN demo.kombinasyonlar k USING (kombinasyon_id)
            JOIN demo.kampanyalar c USING (kampanya_id)
            JOIN demo.kuponlar q USING (kombinasyon_id)
            WHERE (NOT %(only_assignable)s OR q.atanabilir)
              AND u.urun_id = ANY(%(products)s)
              AND q.kupon_id > %(after)s
              AND (strpos(lower(q.kupon_id), lower(%(search)s)) > 0
                   OR strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            ORDER BY u.urun_id, q.kupon_id
            LIMIT %(limit)s
        """, dict(products=products, after=after, search=search, limit=limit,
                  only_assignable=only_assignable)).fetchall()


def validation_catalog(conn, products):
    return {(row["urun_id"], row["kupon_id"]): {key: row[key] for key in FIELDS}
            for row in catalog_rows(conn, products)}


def assignment_counts(conn):
    return dict(query(conn, "kombinasyon_atamalari", """
        SELECT r.kombinasyon_id, count(DISTINCT r.musteri_id)
        FROM demo.atamalar a
        JOIN demo.teklifler t USING (teklif_id)
        JOIN demo.skorlar s USING (skor_id)
        JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
        GROUP BY r.kombinasyon_id
    """, ()).fetchall())


def form_catalog(dsn, products):
    if not dsn:
        names = {"b02-urun": "Örnek kahve seti", "demo-urun-001": "Demo ürünü"}
        return [dict(row, urun_adi=names[row["urun_id"]], atanan_musteri=None, aktif=True, atanabilir=True)
                for row in CATALOG.values() if products is None or row["urun_id"] in products]
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        counts = assignment_counts(conn)
        rows = catalog_rows(conn, products)
    return [dict(row, atanan_musteri=counts.get(row["kombinasyon_id"], 0)) for row in rows if row["aktif"]]


PRODUCT_PAGE = 24


def products(dsn, search="", after="", limit=PRODUCT_PAGE):
    """Sayfalı ürün listesi. Kimlik, ad, kategori veya marka içinde arar."""
    limit = max(1, min(int(limit), 100))
    if not dsn:
        rows = [dict(urun_id=key, urun_adi=value, kategori_id=None, marka_id=None, fiyat_seviyesi=None,
                     kaynak=None, kupon_sayisi=None)
                for key, value in sorted({row["urun_id"]: row["urun_adi"] for row in form_catalog(None, None)}.items())
                if key > after and search.lower() in (key + " " + value).lower()]
        return dict(toplam=len(rows), urunler=rows[:limit], sonraki=None)
    params = dict(search=search.strip().lower(), after=after, limit=limit + 1)
    where = """(%(search)s = '' OR strpos(lower(u.urun_id), %(search)s) > 0 OR strpos(lower(u.ad), %(search)s) > 0
               OR u.kategori_id = %(search)s OR u.marka_id = %(search)s)"""
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        total = query(conn, "urun_sayisi", f"SELECT count(*) AS n FROM demo.urunler u WHERE {where}",
                      params).fetchone()["n"]
        rows = query(conn, "urunler", f"""
            SELECT u.urun_id, u.ad AS urun_adi, u.kategori_id, u.marka_id, u.fiyat_seviyesi, u.kaynak,
                   (SELECT count(*) FROM demo.urun_kombinasyonlari uc WHERE uc.urun_id = u.urun_id) AS kupon_sayisi
            FROM demo.urunler u
            WHERE {where} AND u.urun_id > %(after)s
            ORDER BY u.urun_id
            LIMIT %(limit)s
        """, params).fetchall()
    page = rows[:limit]
    return dict(toplam=total, urunler=page, sonraki=page[-1]["urun_id"] if len(rows) > limit else None)


def product_detail(dsn, product):
    if not dsn:
        return next((row for row in products(None, limit=100)["urunler"] if row["urun_id"] == product), None)
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        return query(conn, "urun_ayrinti", """
            SELECT u.urun_id, u.ad AS urun_adi, u.kategori_id, u.marka_id, u.fiyat_seviyesi, u.kaynak,
                   (SELECT count(*) FROM demo.urun_kombinasyonlari uc WHERE uc.urun_id = u.urun_id) AS kupon_sayisi
            FROM demo.urunler u WHERE u.urun_id = %s
        """, (product,)).fetchone()


def coupon_page(dsn, product, after, search):
    if not dsn:
        rows = sorted((row for row in form_catalog(None, None) if row["urun_id"] == product and row["kupon_id"] > after
                       and search.lower() in (row["kupon_id"] + " " + row["kampanya_id"]).lower()),
                      key=lambda row: row["kupon_id"])
    else:
        with psycopg.connect(dsn, connect_timeout=4) as conn:
            rows = catalog_rows(conn, product, after, search, 21, only_assignable=False)
            counts = assignment_counts(conn)
        for row in rows:
            row["atanan_musteri"] = counts.get(row["kombinasyon_id"], 0)
    return dict(kuponlar=rows[:20], sonraki=rows[19]["kupon_id"] if len(rows) > 20 else None)
