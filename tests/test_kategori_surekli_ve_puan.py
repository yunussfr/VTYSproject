"""Kategori kuponları, tarihli/süresiz sürekli kuponlar, yıldızlı teklif akışı ve puan harcama testleri."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg
from psycopg.rows import tuple_row

from autokdd import dmbgn_teklif, kapsamli_kupon, katalog, kume_teklif, puan, teklif, vitrin
from autokdd.teklif import OfferError

DSN = os.getenv("VTYS_TEST_DSN")


class AffordabilityTests(unittest.TestCase):
    def test_missing_points_are_cost_minus_balance(self):
        # 50 puanla: 12 alınır, 62 esnek hakla alınır, 65 için 15 ve 390 için 340 puan eksiktir.
        cases = {12: (True, False, 0, 0), 62: (True, True, 12, 0), 65: (False, False, 15, 2), 390: (False, False, 340, 320)}
        for cost, expected in cases.items():
            row = kapsamli_kupon.affordability(50, cost)
            self.assertEqual((row["alinabilir"], row["esnek"], row["eksik_puan"], row["esnek_icin_puan"]), expected, cost)

    def test_required_points_is_the_exact_unlock_balance(self):
        for cost in range(0, 500):
            needed = kapsamli_kupon.required_points(cost)
            self.assertTrue(kapsamli_kupon.affordability(needed, cost)["alinabilir"], cost)
            if needed:
                self.assertFalse(kapsamli_kupon.affordability(needed - 1, cost)["alinabilir"], cost)


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class CategoryPersistentAndPointsTests(unittest.TestCase):
    def setUp(self):
        conn = self.enterContext(psycopg.connect(DSN))
        self.enterContext(conn.transaction(force_rollback=True))
        self.conn = conn

        @contextmanager
        def borrow(dsn, row_factory=None):
            conn.row_factory = row_factory or tuple_row
            try:
                yield conn
            finally:
                conn.row_factory = tuple_row

        for module in (puan, katalog, kume_teklif, kapsamli_kupon, teklif, vitrin, dmbgn_teklif):
            self.enterContext(patch.object(module, "db_connect", borrow))

        suffix = uuid4().hex[:10]
        self.customer = f"m-kat-{suffix}"
        self.other = f"a-kat-{suffix}"
        self.choco_1 = f"u-cik1-{suffix}"
        self.choco_2 = f"u-cik2-{suffix}"
        self.coffee_1 = f"u-kah1-{suffix}"
        conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s),(%s)", (self.customer, self.other))
        conn.execute("UPDATE vtysp.vitrin_puanlari SET baslangic=40 WHERE musteri_id=%s", (self.customer,))
        conn.execute("UPDATE vtysp.vitrin_puanlari SET baslangic=40 WHERE musteri_id=%s", (self.other,))
        conn.execute("""
            INSERT INTO vtysp.urunler(urun_id, ad, kategori_adi, birim_fiyat)
            VALUES (%s, 'Test Sütlü Çikolata', 'Çikolata', 100.00),
                   (%s, 'Test Bitter Çikolata', 'Çikolata', 120.00),
                   (%s, 'Test Türk Kahvesi', 'Kahve', 90.00)
        """, (self.choco_1, self.choco_2, self.coffee_1))

        # Test kuponları oluştur (5 TL = 5p, 10 TL = 12p, 60 TL = 80p)
        self.camp = f"camp-{suffix}"
        conn.execute("INSERT INTO vtysp.kampanyalar(kampanya_id, para_birimi, aktif, butce) VALUES (%s,'TRY',true,10000)", (self.camp,))
        self.c_small = f"k-small-{suffix}"
        self.c_std = f"k-std-{suffix}"
        self.c_high = f"k-high-{suffix}"
        for cid, disc, min_b in [(self.c_small, 5, 25), (self.c_std, 10, 60), (self.c_high, 60, 240)]:
            conn.execute("INSERT INTO vtysp.kombinasyonlar VALUES (%s,%s,%s,%s)", (cid, self.camp, disc, min_b))
            conn.execute("INSERT INTO vtysp.kuponlar(kupon_id, kombinasyon_id, atanabilir) VALUES (%s,%s,true)", (cid, cid))

        self.now = datetime.now(timezone.utc).replace(microsecond=0)

    def test_categories_and_product_filter(self):
        cats = katalog.categories(DSN)
        cat_names = {c["kategori_adi"] for c in cats}
        self.assertIn("Çikolata", cat_names)
        self.assertIn("Kahve", cat_names)

        choco_page = katalog.products(DSN, search="Test", category="Çikolata", limit=20)
        ids = {r["urun_id"] for r in choco_page["urunler"]}
        self.assertIn(self.choco_1, ids)
        self.assertIn(self.choco_2, ids)
        self.assertNotIn(self.coffee_1, ids)

    def test_category_coupon_applies_to_any_product_in_category(self):
        created = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi",
            "musteri_id": self.customer,
            "urun_kapsami": "kategori",
            "kategori_adi": "Çikolata",
            "surekli": False,
            "kuponlar": [{
                "kupon_id": self.c_std,
                "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=2)).isoformat(),
            }],
        })
        rule_id = created["kurallar"][0]["kural_id"]
        self.assertEqual(created["kurallar"][0]["puan_bedeli"], 12)

        # Çikolata ürününde görünür, Kahve ürününde görünmez
        inbox_choco = puan.inbox(DSN, self.customer, self.choco_1)
        self.assertTrue(any(r.get("kural_id") == rule_id for r in inbox_choco["kuponlar"]))
        inbox_coffee = puan.inbox(DSN, self.customer, self.coffee_1)
        self.assertFalse(any(r.get("kural_id") == rule_id for r in inbox_coffee["kuponlar"]))

        # Müşteri kuponu kabul eder -> 12 puan düşer (40 -> 28)
        accepted = puan.decide(DSN, {
            "islem": "kabul",
            "musteri_id": self.customer,
            "urun_id": self.choco_1,
            "kural_id": rule_id,
        }, store=True)
        self.assertEqual(accepted["harcanan_puan"], 12)
        self.assertEqual(accepted["kalan_puan"], 28)

        # Başka bir Çikolata ürününde (choco_2, 120 TL) indirimli sipariş verilebilir -> 110 TL öder
        order = vitrin.record_event(DSN, {
            "musteri_id": self.customer,
            "olay_turu": "siparis_ver",
            "urun_id": self.choco_2,
            "teklif_id": accepted["teklif_id"],
            "adet": 1,
            "indirimli": True,
        })
        self.assertEqual(float(order["siparis_tutari"]), 110.0)

    def test_persistent_dated_coupon_reusable_until_deactivated(self):
        created = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "herkes",
            "urun_kapsami": "kategori",
            "kategori_adi": "Çikolata",
            "surekli": True,
            "kuponlar": [{
                "kupon_id": self.c_small,
                "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=10)).isoformat(),
                "puan_bedeli": 5,
            }],
        })
        rule_id = created["kurallar"][0]["kural_id"]

        # İlk kabul ve sipariş
        first = puan.decide(DSN, {
            "islem": "kabul", "musteri_id": self.customer, "urun_id": self.choco_1, "kural_id": rule_id,
        }, store=True)
        vitrin.record_event(DSN, {
            "musteri_id": self.customer, "olay_turu": "siparis_ver",
            "urun_id": self.choco_1, "teklif_id": first["teklif_id"], "adet": 1, "indirimli": True,
        })

        # Sürekli olduğu ve bitiş tarihine 10 gün kaldığı için tekrar görünür olmalı
        inbox_again = puan.inbox(DSN, self.customer, self.choco_2)
        self.assertTrue(any(r.get("kural_id") == rule_id for r in inbox_again["kuponlar"]))

        # Pasife alınınca artık görünmemeli
        kapsamli_kupon.deactivate_scoped_coupon(DSN, rule_id)
        inbox_after = puan.inbox(DSN, self.customer, self.choco_2)
        self.assertFalse(any(r.get("kural_id") == rule_id for r in inbox_after["kuponlar"]))

    def test_coupon_history_ranks_acceptances_and_distinct_customers(self):
        period = {
            "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
            "gecerlilik_bitisi": (self.now + timedelta(days=2)).isoformat(),
            "puan_bedeli": 0,
        }
        shared = kapsamli_kupon.create_scoped_coupons(DSN, dict(
            hedef_turu="herkes", urun_kapsami="kategori", kategori_adi="Çikolata", surekli=True,
            kuponlar=[dict(kupon_id=self.c_small, **period)],
        ))["kurallar"][0]
        cluster = kapsamli_kupon.create_scoped_coupons(DSN, dict(
            hedef_turu="kume", kume=2, urun_kapsami="kategori", kategori_adi="Kahve",
            kuponlar=[dict(kupon_id=self.c_std, **period)],
        ))["kurallar"][0]

        def accept(customer, product, rule):
            return puan.decide(DSN, dict(islem="kabul", musteri_id=customer, urun_id=product,
                                         kural_id=rule["kural_id"]), store=True)

        first = accept(self.customer, self.choco_1, shared)
        vitrin.record_event(DSN, dict(olay_turu="siparis_ver", musteri_id=self.customer,
                                    urun_id=self.choco_1, teklif_id=first["teklif_id"], adet=1, indirimli=True))
        accept(self.customer, self.choco_2, shared)
        accept(self.other, self.choco_1, shared)
        accept(self.customer, self.coffee_1, cluster)

        summary = kume_teklif.coupon_history(DSN, category="Çikolata", detailed=True)
        ranked = next(row for row in summary["siralama"] if row["kupon_id"] == self.c_small)
        self.assertEqual((ranked["kabul_sayisi"], ranked["kisi_sayisi"]), (3, 2))
        self.assertNotIn(self.c_std, [row["kupon_id"] for row in summary["siralama"]])
        publication, = [r for r in summary["kayitlar"] if r["kupon_id"] == self.c_small]
        self.assertEqual((publication["onay"], publication["secen_kisi"]), (3, 2))

        personal = kume_teklif.coupon_history(DSN, self.customer, detailed=True, category="Çikolata")
        ranked = next(row for row in personal["siralama"] if row["kupon_id"] == self.c_small)
        self.assertEqual((ranked["kabul_sayisi"], ranked["kisi_sayisi"]), (2, 1))
        kume = kume_teklif.coupon_history(DSN, scope="kume", cluster=2, category="Kahve", detailed=True)
        ranked = next(row for row in kume["siralama"] if row["kupon_id"] == self.c_std)
        self.assertEqual((ranked["kabul_sayisi"], ranked["kisi_sayisi"]), (1, 1))
        other_cluster = kume_teklif.coupon_history(
            DSN, scope="kume", cluster=1, category="Kahve", detailed=True,
        )["siralama"]
        self.assertNotIn(self.c_std, [row["kupon_id"] for row in other_cluster])

        by_accept = kume_teklif.coupon_history(DSN, category="Çikolata", sort="kabul", detailed=True)["siralama"]
        by_recent = kume_teklif.coupon_history(DSN, category="Çikolata", sort="son", detailed=True)["siralama"]
        self.assertTrue(any(row["kupon_id"] == self.c_small and row["kabul_sayisi"] == 3 for row in by_accept))
        self.assertEqual(by_recent[0]["kupon_id"], self.c_small)

    def test_rejecting_persistent_personal_coupon_ends_it_for_the_customer(self):
        payload = {"hedef_turu": "kisi", "musteri_id": self.customer, "urun_kapsami": "kategori",
                   "kategori_adi": "Çikolata", "surekli": True, "mevcutlari_atla": True,
                   "kuponlar": [{"kupon_id": self.c_std,
                                 "gecerlilik_baslangici": (self.now - timedelta(minutes=1)).isoformat()}]}
        created = kapsamli_kupon.create_scoped_coupons(DSN, payload)
        rule_id = created["kurallar"][0]["kural_id"]
        self.assertEqual(kapsamli_kupon.create_scoped_coupons(DSN, payload)["tanimlanan"], 0)
        self.assertEqual(puan.inbox(DSN, self.customer, self.choco_1)["kuponlar"][0]["kural_id"], rule_id)
        decision = dict(islem="ret", musteri_id=self.customer, urun_id=self.choco_1, kural_id=rule_id)
        self.assertEqual(puan.decide(DSN, decision, store=True)["karar"], "ret")
        self.assertFalse(puan.inbox(DSN, self.customer, self.choco_2)["kuponlar"])
        self.assertEqual(puan.inbox(DSN, self.customer)["harcanan_puan"], 0)
        with self.assertRaises(OfferError):
            puan.decide(DSN, dict(decision, islem="kabul"), store=True)

    def test_cluster_coupon_scope_from_creation_to_checkout(self):
        self.conn.execute("""
            INSERT INTO vtysp.musteri_uzay_koordinatlari(musteri_id,x,y,z,uniqueness_score,cluster_id)
            VALUES (%s,0,0,0,1,1)
        """, (self.other,))
        period = {
            "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
            "gecerlilik_bitisi": (self.now + timedelta(days=2)).isoformat(),
        }
        request = dict(hedef_turu="kume", kume=2, kategori_adi="Çikolata",
                       urun_kapsami="kategori", kuponlar=[dict(kupon_id=self.c_small, **period)])
        category = kapsamli_kupon.create_scoped_coupons(DSN, request)["kurallar"][0]
        single = kapsamli_kupon.create_scoped_coupons(DSN, dict(
            request, urun_kapsami="urun", urun_id=self.choco_1,
            kuponlar=[dict(kupon_id=self.c_std, **period)],
        ))["kurallar"][0]

        def rule_ids(customer, product):
            return {item["kural_id"] for item in puan.inbox(DSN, customer, product)["kuponlar"]
                    if item.get("kural_id")}

        self.assertIsNone(category["urun_id"])
        self.assertEqual(single["kategori_adi"], "Çikolata")
        self.assertEqual(rule_ids(self.customer, self.choco_1), {category["kural_id"], single["kural_id"]})
        self.assertEqual(rule_ids(self.customer, self.choco_2), {category["kural_id"]})
        self.assertEqual(rule_ids(self.customer, self.coffee_1), set())
        self.assertEqual(rule_ids(self.other, self.choco_1), set())
        history = kume_teklif.coupon_history(DSN, self.customer, "kume")["kayitlar"]
        self.assertTrue({category["kural_id"], single["kural_id"]} <= {row["kayit_id"] for row in history})

        def accept(rule, product, customer=self.customer):
            return puan.decide(DSN, dict(islem="kabul", musteri_id=customer,
                                         urun_id=product, kural_id=rule["kural_id"]), store=True)

        with self.assertRaises(OfferError):
            accept(single, self.choco_2)
        with self.assertRaises(OfferError):
            accept(category, self.choco_1, self.other)

        def order(accepted, product):
            return vitrin.record_event(DSN, dict(
                musteri_id=self.customer, olay_turu="siparis_ver", urun_id=product,
                teklif_id=accepted["teklif_id"], adet=1, indirimli=True,
            ))["siparis_tutari"]

        category_offer = accept(category, self.choco_1)
        self.conn.execute("UPDATE vtysp.urunler SET kategori_adi='Kahve' WHERE urun_id=%s", (self.choco_1,))
        with self.assertRaises(vitrin.StorefrontEventError):
            order(category_offer, self.choco_1)
        self.conn.execute("UPDATE vtysp.urunler SET kategori_adi='Çikolata' WHERE urun_id=%s", (self.choco_1,))
        self.assertEqual(float(order(category_offer, self.choco_2)), 115)
        single_offer = accept(single, self.choco_1)
        with self.assertRaises(vitrin.StorefrontEventError):
            order(single_offer, self.choco_2)
        self.assertEqual(float(order(single_offer, self.choco_1)), 90)

    def test_cluster_campaign_rejects_invalid_scope_in_api_and_database(self):
        request = dict(
            hedef_turu="kume", kume=2, urun_kapsami="urun", urun_id=self.choco_1, kategori_adi="Çikolata",
            kuponlar=[dict(kupon_id=self.c_small, gecerlilik_bitisi=(self.now + timedelta(days=1)).isoformat())],
        )
        for invalid in (
            dict(kategori_adi=None), dict(kategori_adi="Kahve"), dict(surekli=True),
            dict(urun_kapsami="tum_urunler"), dict(urun_kapsami="kategori"),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                kapsamli_kupon.create_scoped_coupons(DSN, dict(request, **invalid))
        rule = kapsamli_kupon.create_scoped_coupons(DSN, request)["kurallar"][0]
        for category in (None, "Kahve"):
            with self.subTest(category=category), self.assertRaises(psycopg.errors.CheckViolation):
                with self.conn.transaction():
                    self.conn.execute(
                        "UPDATE vtysp.kapsamli_kuponlar SET kategori_adi=%s WHERE kural_id=%s",
                        (category, rule["kural_id"]),
                    )

    def test_starry_offer_flow_and_point_deduction(self):
        # Bu testte tüm çağrılar tek işlemde; PostgreSQL now() işlem başlangıcında sabitlenir.
        transaction_now = self.conn.execute("SELECT now()").fetchone()[0]
        clock = self.enterContext(patch.object(puan, "datetime", wraps=datetime))
        clock.now.return_value = transaction_now
        # İlk teklif oluştur
        first_res = puan.decide(DSN, {"islem": "ornek", "musteri_id": self.customer, "urun_id": self.choco_1}, store=True)
        first_skor = first_res["skor_id"]

        # İlk teklifi yıldızla
        star_res = puan.decide(DSN, {
            "islem": "yildizla", "musteri_id": self.customer, "urun_id": self.choco_1, "skor_id": first_skor,
        }, store=True)
        self.assertTrue(star_res["yildizli"])

        # Yenisini iste (önceki teklif silinmemeli!)
        second_res = puan.decide(DSN, {
            "islem": "yeni", "musteri_id": self.customer, "urun_id": self.choco_1, "skor_id": first_skor,
        }, store=True)
        self.assertIsNotNone(second_res.get("skor_id"))

        # Havuzda artık 2 teklif birden açık ve ilk teklif hâlâ yıldızlı!
        inbox_mid = puan.inbox(DSN, self.customer, self.choco_1)
        personal = [r for r in inbox_mid["kuponlar"] if r.get("skor_id")]
        self.assertEqual(len(personal), 2)
        first_row = next(r for r in personal if r["skor_id"] == first_skor)
        self.assertTrue(first_row["yildizli"])

        # Müşteri geri dönüp yıldızladığı ilk teklifi kabul eder -> puan düşer, diğer teklif kapanır
        before_pts = inbox_mid["puan"]
        acc = puan.decide(DSN, {
            "islem": "kabul", "musteri_id": self.customer, "urun_id": self.choco_1, "skor_id": first_skor,
        }, store=True)
        self.assertGreater(acc["harcanan_puan"], 0)
        self.assertLess(acc["kalan_puan"], before_pts)
        inbox_done = puan.inbox(DSN, self.customer, self.choco_1)
        self.assertEqual([r for r in inbox_done["kuponlar"] if r.get("skor_id")], [])

    def test_flexible_points_cap_and_blocking(self):
        # Müşterinin 40 puanı var -> esnek üst sınır = 40 + 10 = 50 puan.
        # 50 puanlık kuponu alabilir (puanı 0'a iner); 80 puanlık kuponu alamaz!
        r_flex = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi", "musteri_id": self.other,
            "urun_kapsami": "urun", "urun_id": self.choco_1, "surekli": False,
            "kuponlar": [{
                "kupon_id": self.c_std,
                "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=1)).isoformat(),
                "puan_bedeli": 50,
            }],
        })["kurallar"][0]["kural_id"]
        r_high = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi", "musteri_id": self.other,
            "urun_kapsami": "urun", "urun_id": self.choco_1, "surekli": False,
            "kuponlar": [{
                "kupon_id": self.c_high,
                "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=1)).isoformat(),
                "puan_bedeli": 80,
            }],
        })["kurallar"][0]["kural_id"]

        # Sıradaki eşik teklifin bedelini (55) değil açıldığı puanı gösterir: 44 + 11 = 55.
        self.assertEqual(puan.inbox(DSN, self.other)["sonraki_esik"], 44)
        # 80 puanlık teklif engellenir
        with self.assertRaises(OfferError):
            puan.decide(DSN, {"islem": "kabul", "musteri_id": self.other, "urun_id": self.choco_1, "kural_id": r_high}, store=True)

        # 50 puanlık teklif esnek hak ile kabul edilir ve bakiye 0 olur
        candidate = next(row for row in puan.inbox(DSN, self.other)["kuponlar"] if row["kural_id"] == r_flex)
        self.assertEqual((candidate["puan_bedeli"], candidate["dusulecek_puan"]), (50, 40))
        ok = puan.decide(DSN, {"islem": "kabul", "musteri_id": self.other, "urun_id": self.choco_1, "kural_id": r_flex}, store=True)
        self.assertEqual(ok["kalan_puan"], 0)
        self.assertEqual(ok["harcanan_puan"], 40)
        ledger = puan.inbox(DSN, self.other)["son_hareketler"]
        spend = next(row for row in ledger if row["kural_kodu"] == "kupon_harcama")
        self.assertEqual((spend["puan"], spend["kupon_bedeli"]), (-40, 50))

    def test_live_cluster_candidate_preview_without_publishing(self):
        # Test ürününü kuponlara bağla
        self.conn.execute(
            "INSERT INTO vtysp.urun_kombinasyonlari(urun_id, kombinasyon_id) VALUES (%s,%s),(%s,%s) ON CONFLICT DO NOTHING",
            (self.choco_1, self.c_small, self.choco_1, self.c_std),
        )
        before_count = self.conn.execute("SELECT count(*) FROM vtysp.kume_teklifleri").fetchone()[0]

        def fake_predictor(payload):
            offers = payload["vitrin"]["kuponlar"]
            return {
                "model_kosu_id": "test-run",
                "skor_zamani": self.now.isoformat(),
                "tahminler": [
                    {"kupon_id": o["kupon_id"], "skor": 0.03 if o["kupon_id"] == self.c_std else 0.015}
                    for o in offers
                ],
            }

        fake_readiness = {
            "girdi_ozeti": {
                "veri_kesimi": self.now.isoformat(),
                "davranislar": [],
                "profil": {"cinsiyet": "0", "yas_seviyesi": 3, "alisveris_seviyesi": 5},
            }
        }
        with patch.object(dmbgn_teklif, "live_input_readiness", return_value=fake_readiness):
            res = dmbgn_teklif.preview_cluster_scores(
                DSN,
                2,
                [{"urun_id": self.choco_1, "kupon_id": self.c_small}, {"urun_id": self.choco_1, "kupon_id": self.c_std}],
                predictor=fake_predictor,
                sample_size=3,
            )
        self.assertEqual(res["kume"], 2)
        self.assertGreaterEqual(res["orneklenen_kisi_sayisi"], 1)
        self.assertEqual(len(res["tahminler"]), 2)
        # Yüksek olasılıklı kupon ilk sırada
        self.assertEqual(res["tahminler"][0]["kupon_id"], self.c_std)
        self.assertGreater(res["tahminler"][0]["skor"], res["tahminler"][1]["skor"])
        # Önizleme hiçbir şey yayınlamaz (onay veya iptal kullanıcıya bırakılır)
        after_count = self.conn.execute("SELECT count(*) FROM vtysp.kume_teklifleri").fetchone()[0]
        self.assertEqual(before_count, after_count)

    def test_customer_detailed_history_includes_pending_accepted_expired_and_sorts_by_recent(self):
        from autokdd.elle import FIELDS
        choice = katalog.coupon_page(DSN, self.choco_1, "", "", self.customer, prepare=True)["kuponlar"][0]
        # 1) Bekleyen kişisel kupon (henüz karar verilmedi -> teklif_id IS NULL, puan_kaynagi = 'panel')
        pending_row = dict(
            {k: choice[k] for k in FIELDS},
            satir_anahtari="aday-bekleyen",
            musteri_id=self.customer,
            gecerlilik_baslangici=(self.now - timedelta(hours=1)).isoformat(),
            gecerlilik_bitisi=(self.now + timedelta(days=2)).isoformat(),
        )
        puan.decide(DSN, {
            "islem": "tanimla",
            "musteri_id": self.customer,
            "urun_id": self.choco_1,
            "parti": {"satirlar": [pending_row], "teklif_kesimi": self.now.isoformat()},
        })
        # 2) Süresi dolmuş kural
        expired_rule = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi",
            "musteri_id": self.customer,
            "urun_kapsami": "kategori",
            "kategori_adi": "Kahve",
            "surekli": False,
            "kuponlar": [{
                "kupon_id": self.c_high,
                "gecerlilik_baslangici": (self.now - timedelta(days=3)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=1)).isoformat(),
                "puan_bedeli": 0,
            }],
        })["kurallar"][0]
        self.conn.execute(
            "UPDATE vtysp.kapsamli_kuponlar SET gecerlilik_bitisi=%s WHERE kural_id=%s",
            (self.now - timedelta(hours=2), expired_rule["kural_id"]),
        )
        # 3) Önce 2 kez kabul edilen kupon, ardından daha yeni 1 kez kabul edilen kupon
        older_rule = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi",
            "musteri_id": self.customer,
            "urun_kapsami": "kategori",
            "kategori_adi": "Çikolata",
            "surekli": True,
            "kuponlar": [{
                "kupon_id": self.c_std,
                "gecerlilik_baslangici": (self.now - timedelta(hours=2)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=3)).isoformat(),
                "puan_bedeli": 0,
            }],
        })["kurallar"][0]
        newer_rule = kapsamli_kupon.create_scoped_coupons(DSN, {
            "hedef_turu": "kisi",
            "musteri_id": self.customer,
            "urun_kapsami": "kategori",
            "kategori_adi": "Kahve",
            "surekli": False,
            "kuponlar": [{
                "kupon_id": self.c_small,
                "gecerlilik_baslangici": (self.now - timedelta(hours=1)).isoformat(),
                "gecerlilik_bitisi": (self.now + timedelta(days=3)).isoformat(),
                "puan_bedeli": 0,
            }],
        })["kurallar"][0]
        first = puan.decide(DSN, {"islem": "kabul", "musteri_id": self.customer, "urun_id": self.choco_1, "kural_id": older_rule["kural_id"]}, store=True)
        vitrin.record_event(DSN, {"olay_turu": "siparis_ver", "musteri_id": self.customer, "urun_id": self.choco_1, "teklif_id": first["teklif_id"], "adet": 1, "indirimli": True})
        puan.decide(DSN, {"islem": "kabul", "musteri_id": self.customer, "urun_id": self.choco_2, "kural_id": older_rule["kural_id"]}, store=True)
        # İlk kuralın kabul zamanlarını geriye çek, ikinci kural daha yeni kalsın
        self.conn.execute(
            "UPDATE vtysp.kapsamli_kupon_kararlari SET karar_zamani=%s WHERE kural_id=%s AND musteri_id=%s",
            (self.now - timedelta(hours=1), older_rule["kural_id"], self.customer),
        )
        puan.decide(DSN, {"islem": "kabul", "musteri_id": self.customer, "urun_id": self.coffee_1, "kural_id": newer_rule["kural_id"]}, store=True)

        history = kume_teklif.coupon_history(DSN, self.customer, detailed=True, sort="kabul")
        records = history["kayitlar"]
        self.assertTrue(any(r["kapsam"] == "kisi" and r["kupon_id"] == choice["kupon_id"] and r["durum"] == "Aktif" and r["karar"] is None for r in records))
        self.assertTrue(any(r["kayit_id"] == expired_rule["kural_id"] and r["durum"] == "Süresi doldu" for r in records))
        self.assertTrue(any(r["kayit_id"] == newer_rule["kural_id"] and r["karar"] == "kabul" for r in records))
        # Kişi görünümünde sıralama "kabul" istense dahi en son kabul edilene göre gelir
        self.assertEqual([row["kupon_id"] for row in history["siralama"][:2]], [self.c_small, self.c_std])


if __name__ == "__main__":
    unittest.main()
