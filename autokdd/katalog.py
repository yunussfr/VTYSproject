"""PostgreSQL catalog and assignment counts used by the manual entry form."""
import psycopg
from psycopg.rows import dict_row

from .elle import CATALOG, FIELDS
from .queries import query


def catalog_rows(conn):
    with conn.cursor(row_factory=dict_row) as cursor:
        return query(cursor, "katalog_kombinasyonlari", """
            SELECT u.urun_id, u.ad AS urun_adi, k.kampanya_id, k.kombinasyon_id, q.kupon_id,
                   k.indirim_tutari::text AS indirim_tutari,
                   k.minimum_sepet_tutari::text AS minimum_sepet_tutari, c.para_birimi, c.aktif
            FROM demo.urun_kombinasyonlari uc
            JOIN demo.urunler u USING (urun_id)
            JOIN demo.kombinasyonlar k USING (kombinasyon_id)
            JOIN demo.kampanyalar c USING (kampanya_id)
            JOIN demo.kuponlar q USING (kombinasyon_id)
            WHERE q.atanabilir
            ORDER BY u.urun_id, q.kupon_id
        """, ()).fetchall()


def validation_catalog(conn):
    return {(row["urun_id"], row["kupon_id"]): {key: row[key] for key in FIELDS} for row in catalog_rows(conn)}


def form_catalog(dsn):
    if not dsn:
        names = {"b02-urun": "Örnek kahve seti", "demo-urun-001": "Demo ürünü"}
        return [dict(row, urun_adi=names[row["urun_id"]], atanan_musteri=None) for row in CATALOG.values()]
    with psycopg.connect(dsn, connect_timeout=4) as conn:
        counts = dict(query(conn, "kombinasyon_atamalari", """
            SELECT r.kombinasyon_id, count(DISTINCT r.musteri_id)
            FROM demo.atamalar a
            JOIN demo.teklifler t USING (teklif_id)
            JOIN demo.skorlar s USING (skor_id)
            JOIN demo.parti_satirlari r USING (parti_id, satir_anahtari)
            GROUP BY r.kombinasyon_id
        """, ()).fetchall())
        rows = catalog_rows(conn)
    return [dict(row, atanan_musteri=counts.get(row["kombinasyon_id"], 0)) for row in rows if row["aktif"]]
