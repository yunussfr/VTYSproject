"""Vitrin süs verisi: DMBGN ürün ve müşteri adlarını gerçekçi görünen adlarla değiştirir.

Yalnız görünüm alanlarına yazar (urunler.ad; musteri_profilleri ad_soyad, eposta, telefon,
sehir, tercih_kategori). Kimlikler, kategori/marka kimlikleri, kupon tutarları ve model
girdileri değişmez. Aynı veriyle her çalıştırmada aynı sonucu üretir; --geri eski adlara döner.
Kaynaklar: scripts/vitrin_veri/KAYNAKLAR.md
"""
import argparse
import hashlib
import json
import random
import sys
from bisect import bisect
from collections import Counter, defaultdict
from itertools import accumulate
from pathlib import Path

DATA = Path(__file__).with_name("vitrin_veri")
FOLD = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
# Sabit kimlikli iki örnek ürün için katalogdan seçilen karşılıklar.
FIXED_PRODUCTS = {"b02-urun": "Kahve", "demo-urun-001": "Çikolata"}
# Cinsiyet kodu boş olan örnek müşteriler için sabit seçim.
FIXED_GENDER = {"b02-musteri": "1", "demo-musteri-001": "0"}


def stable(*parts):
    return int(hashlib.sha256("|".join(map(str, parts)).encode()).hexdigest()[:12], 16)


class Weighted:
    def __init__(self, pairs):
        self.items = [name for name, _ in pairs]
        self.cum = list(accumulate(weight for _, weight in pairs))

    def pick(self, rng):
        return self.items[min(bisect(self.cum, rng.random() * self.cum[-1]), len(self.items) - 1)]


def assign_categories(conn, catalog):
    """Her DMBGN kategori kimliğini bir vitrin kategorisine bağlar; dağılım katalogdaki ürün payını izler."""
    by_category = defaultdict(list)
    for item in catalog:
        by_category[item["kategori"]].append(item["ad"])
    sizes = conn.execute("""
        SELECT coalesce(kategori_id, '-'), count(*) FROM vtysp.urunler
        WHERE kaynak = 'dmbgn' GROUP BY 1 ORDER BY 2 DESC, 1
    """).fetchall()
    total = sum(n for _, n in sizes)
    share = {name: len(items) / len(catalog) for name, items in by_category.items()}
    assigned = Counter()
    mapping = {}
    for source_id, count in sizes:
        target = max(sorted(share), key=lambda name: share[name] * total - assigned[name])
        mapping[source_id] = target
        assigned[target] += count
    return mapping, by_category


def decorate_products(conn, catalog, only_defaults=False):
    mapping, by_category = assign_categories(conn, catalog)
    price_by_name = {item["ad"]: round(float(item["fiyat"]), 2) for item in catalog if item.get("fiyat")}
    category_by_name = {item["ad"]: item["kategori"] for item in catalog if item.get("kategori")}
    rows = conn.execute("""
        SELECT urun_id, coalesce(kategori_id, '-'), kaynak, ad FROM vtysp.urunler ORDER BY urun_id
    """).fetchall()
    updates = []
    position = Counter()
    sorted_names = {}
    for urun_id, category_id, source, old_name in rows:
        if urun_id in FIXED_PRODUCTS:
            names = sorted(by_category[FIXED_PRODUCTS[urun_id]])
            if not only_defaults or old_name in ("Demo ürünü", "Örnek kahve seti"):
                chosen = names[stable(urun_id) % len(names)]
                updates.append((urun_id, chosen, price_by_name.get(chosen, 100.00), FIXED_PRODUCTS[urun_id]))
        elif source == "dmbgn":
            # Listede yan yana gelen aynı kategorideki ürünler sırayla farklı katalog ürünü alır.
            if category_id not in sorted_names:
                sorted_names[category_id] = sorted(by_category[mapping[category_id]], key=lambda name: stable(category_id, name))
            names = sorted_names[category_id]
            if not only_defaults or old_name == "Ürün " + urun_id.removeprefix("dmbgn-urun-"):
                chosen = names[position[category_id] % len(names)]
                updates.append((urun_id, chosen, price_by_name.get(chosen, 100.00), category_by_name.get(chosen, mapping[category_id])))
            position[category_id] += 1
    write(conn, "urunler", "urun_id", ["ad", "birim_fiyat", "kategori_adi"], updates)
    return mapping, len(updates)


def backfill_categories(conn, catalog):
    """Mevcut ürün adlarını değiştirmeden vtysp.urunler.kategori_adi sütununu doldurur."""
    category_by_name = {item["ad"]: item["kategori"] for item in catalog if item.get("kategori")}
    mapping, _ = assign_categories(conn, catalog)
    rows = conn.execute("""
        SELECT urun_id, ad, coalesce(kategori_id, '-'), kaynak FROM vtysp.urunler ORDER BY urun_id
    """).fetchall()
    updates = []
    for urun_id, name, category_id, source in rows:
        cat = category_by_name.get(name) or FIXED_PRODUCTS.get(urun_id)
        if not cat and source == "dmbgn":
            cat = mapping.get(category_id)
        if cat:
            updates.append((urun_id, cat))
    if updates:
        write(conn, "urunler", "urun_id", ["kategori_adi"], updates)
    return len(updates)


def preferred_categories(conn, mapping):
    """Müşterinin kaynak oturumlarında en çok etkileştiği kategori (vitrin adına çevrilmiş)."""
    rows = conn.execute("""
        SELECT m.musteri_id, d.item_category_id::text, count(*)
        FROM kaynak.dmbgn_ham_davranislar d
        JOIN kaynak.dmbgn_ham_oturumlar o USING (arsiv_id, session_id)
        JOIN vtysp.kullanicilar m ON m.kaynak = 'dmbgn' AND m.kaynak_kullanici_id = o.user_id
        WHERE d.item_category_id IS NOT NULL
        GROUP BY 1, 2
    """).fetchall()
    scores = defaultdict(Counter)
    for customer, category_id, count in rows:
        if category_id in mapping:
            scores[customer][mapping[category_id]] += count
    return {customer: max(sorted(counter), key=counter.get) for customer, counter in scores.items()}


def mask_email(first, last, rng):
    local = f"{first}.{last}".translate(FOLD).lower().replace(" ", "")
    domain = rng.choice(["gmail.com"] * 6 + ["hotmail.com"] * 3 + ["outlook.com", "yandex.com", "icloud.com"])
    return f"{local[0]}{'*' * 4}{local[local.index('.'):]}{rng.randint(1, 99):02d}@{domain}"


def decorate_customers(conn, mapping, only_defaults=False):
    names = json.loads((DATA / "adlar.json").read_text(encoding="utf-8"))
    female, male, last = (Weighted(names[key]) for key in ("kadin", "erkek", "soyad"))
    cities = Weighted(sorted(json.loads((DATA / "iller.json").read_text(encoding="utf-8")).items()))
    preferred = {} if only_defaults else preferred_categories(conn, mapping)
    # Profili olmayan müşteriler (eski test/entegrasyon kayıtları) listede kod olarak görünmesin.
    conn.execute("""
        INSERT INTO vtysp.musteri_profilleri (musteri_id, ad_soyad, profil_kaynagi)
        SELECT musteri_id, 'Müşteri', 'panel' FROM vtysp.kullanicilar k
        WHERE NOT EXISTS (SELECT 1 FROM vtysp.musteri_profilleri p WHERE p.musteri_id = k.musteri_id)
    """)
    rows = conn.execute("""
        SELECT p.musteri_id, p.cinsiyet, p.tercih_kategori, p.ad_soyad FROM vtysp.musteri_profilleri p ORDER BY 1
    """).fetchall()
    updates = []
    for customer, gender, category, old_name in rows:
        if only_defaults and old_name not in ("Müşteri", "Örnek Müşteri 1", "Örnek Müşteri 2",
                                               "Müşteri " + customer.removeprefix("dmbgn-")):
            continue
        rng = random.Random(stable("musteri", customer))
        if gender not in ("0", "1"):
            gender = FIXED_GENDER.get(customer) or rng.choice("01")
        first = (female if gender == "0" else male).pick(rng)
        surname = last.pick(rng)
        if only_defaults:
            updates.append((customer, f"{first} {surname}"))
            continue
        phone = f"05{rng.choice('0345')}{rng.randint(0, 9)} *** ** {rng.randint(0, 99):02d}"
        updates.append((customer, f"{first} {surname}", mask_email(first, surname, rng), phone,
                        cities.pick(rng), preferred.get(customer, category)))
    write(conn, "musteri_profilleri", "musteri_id",
          ["ad_soyad"] if only_defaults else ["ad_soyad", "eposta", "telefon", "sehir", "tercih_kategori"], updates)
    return len(updates)


def write(conn, table, key, columns, rows):
    with conn.cursor() as cursor:
        cursor.execute(f"CREATE TEMP TABLE yeni (LIKE vtysp.{table} INCLUDING DEFAULTS) ON COMMIT DROP")
        drops = [
            f"ALTER COLUMN {name} DROP NOT NULL"
            for name in (["ad"] if table == "urunler" else ["ad_soyad"] if table == "musteri_profilleri" else [])
        ]
        if drops:
            cursor.execute("ALTER TABLE yeni " + ", ".join(drops))
        with cursor.copy(f"COPY yeni ({key}, {', '.join(columns)}) FROM STDIN") as copy:
            for row in rows:
                copy.write_row(row)
        cursor.execute(f"""
            UPDATE vtysp.{table} t SET {', '.join(f'{c} = y.{c}' for c in columns)}
            FROM yeni y WHERE t.{key} = y.{key}
        """)
        cursor.execute("DROP TABLE yeni")


def restore(conn):
    products = conn.execute("""
        UPDATE vtysp.urunler SET ad = CASE urun_id WHEN 'b02-urun' THEN 'Örnek kahve seti'
            WHEN 'demo-urun-001' THEN 'Demo ürünü' ELSE 'Ürün ' || kaynak_urun_id END
        WHERE kaynak = 'dmbgn' OR urun_id IN ('b02-urun', 'demo-urun-001')
    """).rowcount
    customers = conn.execute("""
        UPDATE vtysp.musteri_profilleri p SET ad_soyad = 'Müşteri ' || k.kaynak_kullanici_id,
            eposta = NULL, telefon = NULL, sehir = NULL, tercih_kategori = NULL
        FROM vtysp.kullanicilar k WHERE k.musteri_id = p.musteri_id AND p.profil_kaynagi = 'dmbgn'
    """).rowcount
    return {"urun": products, "musteri": customers}


def write_catalog_js(path):
    catalog = json.loads((DATA / "urunler.json").read_text(encoding="utf-8"))
    rows = {item["ad"]: [item["kategori"], item["fiyat"], item["miktar"], item["gorsel"], item["gorsel_buyuk"], item["kod"]]
            for item in catalog}
    Path(path).write_text(
        "// scripts/vitrin_susleme.py ile üretilir; kaynaklar scripts/vitrin_veri/KAYNAKLAR.md.\n"
        "// Ürün adı → [kategori, fiyat (TL), miktar, küçük görsel, büyük görsel, görsel kodu]\n"
        "const VITRIN_KATALOGU = " + json.dumps(rows, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8")
    return len(rows)


def download_images(folder):
    """Ürün görsellerini (400 px) yerel klasöre indirir; vitrin internetsiz de çalışır."""
    import concurrent.futures
    import urllib.request
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    catalog = json.loads((DATA / "urunler.json").read_text(encoding="utf-8"))

    def fetch(item):
        target = folder / f"{item['kod']}.jpg"
        if target.is_file() and target.stat().st_size:
            return True
        request = urllib.request.Request(item["gorsel_buyuk"], headers={"User-Agent": "VTYS-vitrin/1.0"})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                data = response.read()
        except OSError:
            return False
        if not data.startswith(b"\xff\xd8"):
            return False
        temporary = target.with_suffix(".part")
        temporary.write_bytes(data)
        temporary.replace(target)
        return True

    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        results = list(pool.map(fetch, catalog))
    return {"gorsel": sum(results), "eksik": len(results) - sum(results)}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dsn", default="", help="PostgreSQL bağlantısı (varsayılan: PG* ortam değişkenleri)")
    parser.add_argument("--geri", action="store_true", help="DMBGN ürün ve müşteri adlarını eski hâline döndür")
    parser.add_argument("--yalniz-adlar", action="store_true", help="Yalnız varsayılan ürün ve müşteri adlarını değiştir")
    parser.add_argument("--katalog-js", metavar="YOL", help="yalnız vitrin katalog dosyasını (panel/katalog.js) üret")
    parser.add_argument("--gorseller", metavar="KLASOR", help="yalnız ürün görsellerini indir (vitrin/gorseller)")
    parser.add_argument("--kategoriler", action="store_true", help="yalnız vtysp.urunler.kategori_adi sütununu doldur")
    args = parser.parse_args()
    if args.gorseller:
        print(json.dumps(download_images(args.gorseller)))
        return
    if args.katalog_js:
        print(json.dumps({"katalog_urunu": write_catalog_js(args.katalog_js)}))
        return
    import psycopg
    with psycopg.connect(args.dsn) as conn:
        if args.geri:
            print(json.dumps(restore(conn), ensure_ascii=False))
            return
        catalog = json.loads((DATA / "urunler.json").read_text(encoding="utf-8"))
        if args.kategoriler:
            print(json.dumps({"guncellenen_urun": backfill_categories(conn, catalog)}, ensure_ascii=False))
            return
        mapping, products = decorate_products(conn, catalog, args.yalniz_adlar)
        customers = decorate_customers(conn, mapping, args.yalniz_adlar)
        print(json.dumps({"urun": products, "musteri": customers,
                          "vitrin_kategorisi": len({v for v in mapping.values()})}, ensure_ascii=False))


if __name__ == "__main__":
    sys.exit(main())
