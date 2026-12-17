"""PostgreSQL catalog and assignment counts used by the manual entry form."""
import psycopg
from psycopg.rows import dict_row

from .elle import CATALOG, FIELDS
from .queries import query


def catalog_rows(conn, product=None, after="", search="", limit=None, only_assignable=True):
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
              AND (%(product)s::text IS NULL OR u.urun_id=%(product)s)
              AND q.kupon_id > %(after)s
              AND (strpos(lower(q.kupon_id), lower(%(search)s)) > 0
                   OR strpos(lower(k.kampanya_id), lower(%(search)s)) > 0)
            ORDER BY u.urun_id, q.kupon_id
            LIMIT %(limit)s
        """, dict(product=product, after=after, search=search, limit=limit, only_assignable=only_assignable)).fetchall()


def validation_catalog(conn):
    return {(row["urun_id"], row["kupon_id"]): {key: row[key] for key in FIELDS} for row in catalog_rows(conn)}


def assignment_counts(conn):
    return dict(query(conn, "kombinasyon_atamalari", """
        SELECT r.kombinasyon_id, count(DISTINCT r.musteri_id)
        FROM demo.atamalar a
        JOIN demo.teklifler t USING (teklif_id)
        JOIN demo.skorlar s USING (skor_id)
        JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
        GROUP BY r.kombinasyon_id
    """, ()).fetchall())


def form_catalog(dsn):
    if not dsn:
        names = {"b02-urun": "Örnek kahve seti", "demo-urun-001": "Demo ürünü"}
        return [dict(row, urun_adi=names[row["urun_id"]], atanan_musteri=None, aktif=True, atanabilir=True)
                for row in CATALOG.values()]
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        counts = assignment_counts(conn)
        rows = catalog_rows(conn)
    return [dict(row, atanan_musteri=counts.get(row["kombinasyon_id"], 0)) for row in rows if row["aktif"]]


def products(dsn):
    if not dsn:
        return [dict(urun_id=key, urun_adi=value) for key, value in
                {row["urun_id"]: row["urun_adi"] for row in form_catalog(None)}.items()]
    with psycopg.connect(dsn, row_factory=dict_row, connect_timeout=4) as conn:
        return query(conn, "urunler", "SELECT urun_id, ad AS urun_adi FROM demo.urunler ORDER BY urun_id", ()).fetchall()


def coupon_page(dsn, product, after, search):
    if not dsn:
        rows = sorted((row for row in form_catalog(None) if row["urun_id"] == product and row["kupon_id"] > after
                       and search.lower() in (row["kupon_id"] + " " + row["kampanya_id"]).lower()),
                      key=lambda row: row["kupon_id"])
    else:
        with psycopg.connect(dsn, connect_timeout=4) as conn:
            rows = catalog_rows(conn, product, after, search, 21, only_assignable=False)
            counts = assignment_counts(conn)
        for row in rows:
            row["atanan_musteri"] = counts.get(row["kombinasyon_id"], 0)
    return dict(kuponlar=rows[:20], sonraki=rows[19]["kupon_id"] if len(rows) > 20 else None)
