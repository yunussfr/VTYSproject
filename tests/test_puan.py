"""Otomatik davranış puan kuralları, PostgreSQL tetikleyicileri ve JSON yükleme puanlama testleri."""
import json
import os
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from autokdd import hesap, puan, vitrin
from autokdd.katalog import gold_candidates, set_gold_candidate
from autokdd.teklif import OfferError

DSN = os.environ.get("VTYS_TEST_DSN")
SAMPLE_JSON = Path(__file__).resolve().parent.parent / "examples" / "vitrin_ornek_hareketler.json"


@unittest.skipUnless(DSN, "VTYS_TEST_DSN gerekli")
class AutoPointRulesTests(unittest.TestCase):
    def test_rules_triggers_idempotency_and_json_upload(self):
        cid = "test-puan-" + uuid4().hex[:10]
        admin = "admin1@ornek.test"
        with psycopg.connect(DSN, row_factory=dict_row) as conn:
            conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s)", (cid,))
            if not conn.execute("SELECT 1 FROM vtysp.hesaplar WHERE kullanici_adi=%s", (admin,)).fetchone():
                hesap.upsert_account(conn, admin, "1234", "personel")
            visit = hesap.open_visit(conn, cid, admin)
            start = puan.summary(conn, cid, "dmbgn-urun-0")
            self.assertEqual(start["baslangic"], 50)  # herkes eşit başlar
            self.assertEqual(start["puan"], start["baslangic"])
            self.assertEqual(len(start["kurallar"]), 6)  # kupon_kabul_edildi 025 ile kapatıldı

            # Aktif süre: 125 sn -> +2 dk puanı
            conn.execute("UPDATE vtysp.vitrin_puanlari SET aktif_saniye=125 WHERE musteri_id=%s", (cid,))
            after_time = puan.summary(conn, cid, "dmbgn-urun-0")
            self.assertEqual(after_time["puan"], start["baslangic"] + 2)
            self.assertEqual(after_time["sonraki_dakika_kalan"], 55)

        try:
            # Örnek JSON dosyasını yükle: 2 ürün (+4) + 2 sepet (+8) + 1 sipariş (+10) = +22 puan
            rows = json.loads(SAMPLE_JSON.read_text(encoding="utf-8"))
            session = {"musteri_id": cid, "oturum_id": visit}
            first = vitrin.import_events(DSN, session, rows)
            self.assertEqual(first["kaydedilen"], 5)
            self.assertEqual(first["kazanilan_puan"], 22)
            self.assertEqual(first["yeni_puan"], start["baslangic"] + 2 + 22)
            self.assertEqual({g["kod"]: (g["adet"], g["puan"]) for g in first["puan_kazanimlari"]},
                             {"urun_goruntuleme": (2, 4), "sepete_ekle": (2, 8), "siparis_ver": (1, 10)})
            self.assertEqual(first["puansiz_tekrar"], 0)

            # Aynı JSON tekrar yüklenince ürün/sepet yinelenmez, yalnız yeni sipariş (+10) yazar
            second = vitrin.import_events(DSN, session, rows)
            self.assertEqual(second["kazanilan_puan"], 10)
            self.assertEqual(second["puansiz_tekrar"], 4)
            self.assertEqual(second["yeni_puan"], start["baslangic"] + 2 + 32)

            # Beğeni (+5, tekil): ikinci beğeni puan eklemez
            with psycopg.connect(DSN, row_factory=dict_row) as conn:
                liked1 = puan.activity(conn, cid, visit, "begen", "dmbgn-urun-0")
                liked2 = puan.activity(conn, cid, visit, "begen", "dmbgn-urun-0")
                self.assertEqual(liked1["puan"], start["baslangic"] + 2 + 32 + 5)
                self.assertEqual(liked2["puan"], liked1["puan"])
                # Harcama ve kapatılmış kuralın eski puanı da dökümdedir; satırlar toplamı verir.
                conn.execute("""INSERT INTO vtysp.puan_hareketleri (musteri_id,kural_kodu,tekil_anahtar,puan,kaynak)
                                VALUES (%s,'kupon_kabul_edildi','teklif:eski',3,'sistem')""", (cid,))
                conn.execute("""INSERT INTO vtysp.puan_harcamalari (musteri_id,puan,kupon_bedeli,aciklama)
                                VALUES (%s,20,20,'test')""", (cid,))
                total = puan.summary(conn, cid)
                self.assertEqual(total["puan"], liked1["puan"] + 3 - 20)
                self.assertEqual(sum(line["puan"] for line in total["puan_dokumu"]), total["puan"])
                self.assertTrue(any(h["kaynak"] == "yukleme" for h in liked2["son_hareketler"]))
        finally:
            with psycopg.connect(DSN) as conn:
                conn.execute("DELETE FROM vtysp.kullanicilar WHERE musteri_id=%s", (cid,))

    def test_golden_candidates_and_personal_rejection(self):
        suffix = uuid4().hex[:8]
        customer, other = f"ret-{suffix}", f"puan-{suffix}"
        product, second_product = f"altin-test-{suffix}", f"altin-ikinci-{suffix}"
        with psycopg.connect(DSN) as conn:
            conn.execute("INSERT INTO vtysp.kullanicilar(musteri_id) VALUES (%s),(%s)", (customer, other))
            conn.execute("INSERT INTO vtysp.urunler(urun_id,ad) VALUES (%s,'Altın Aday Testi'),(%s,'İkinci Ürün')",
                         (product, second_product))
        self.assertEqual(puan.inbox(DSN, customer)["puan"], puan.inbox(DSN, other)["puan"])
        self.assertEqual(puan.inbox(DSN, customer)["puan"], 50)
        defaults = gold_candidates(DSN, product)
        self.assertEqual(len(defaults), 2)
        self.assertEqual(defaults, gold_candidates(DSN, product))
        self.assertTrue({row["kupon_id"] for row in defaults}.isdisjoint(row["kupon_id"] for row in gold_candidates(DSN, second_product)))
        self.assertEqual(len(gold_candidates(DSN)), 2)

        now = datetime.now(timezone.utc).replace(microsecond=0)
        fields = ("urun_id", "kampanya_id", "kombinasyon_id", "kupon_id", "indirim_tutari", "minimum_sepet_tutari", "para_birimi")
        rows = [dict({key: row[key] for key in fields}, musteri_id=customer, satir_anahtari=f"aday-{index}",
                     gecerlilik_baslangici=(now - timedelta(minutes=1)).isoformat(),
                     gecerlilik_bitisi=(now + timedelta(days=1)).isoformat()) for index, row in enumerate(defaults, 1)]
        batch = {"teklif_kesimi": now.isoformat(), "satirlar": rows}
        publish = dict(islem="tanimla", musteri_id=customer, urun_id=product, parti=batch, mevcutlari_atla=True)
        puan.decide(DSN, publish)
        self.assertIn("zaten tanımlı", puan.decide(DSN, publish)["mesaj"])
        first, second = [row for row in puan.inbox(DSN, customer, product)["kuponlar"] if row.get("skor_id")]

        decision = dict(islem="ret", musteri_id=customer, urun_id=product, skor_id=first["skor_id"])
        rejection = puan.decide(DSN, decision, store=True)
        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("SELECT karar FROM vtysp.teklifler WHERE teklif_id=%s",
                                          (rejection["teklif_id"],)).fetchone(), ("ret",))
        self.assertEqual([row["skor_id"] for row in puan.inbox(DSN, customer)["kuponlar"] if row.get("skor_id")],
                         [second["skor_id"]])
        self.assertEqual(puan.inbox(DSN, customer)["puan"], 50)
        with self.assertRaises(OfferError):
            puan.decide(DSN, dict(decision, islem="kabul"), store=True)

        accepted = puan.decide(DSN, dict(decision, islem="kabul", skor_id=second["skor_id"]), store=True)
        final = puan.inbox(DSN, customer)
        entry = next(row for row in final["son_hareketler"] if row["kural_kodu"] == "kupon_harcama")
        self.assertEqual(entry["puan"], -accepted["harcanan_puan"])
        self.assertEqual(final["harcanan_puan"], -entry["puan"])
        self.assertEqual(final["puan"], 50 + entry["puan"])

    def test_toggle_gold_candidate_add_and_remove(self):
        suffix = uuid4().hex[:8]
        campaign = f"altin-toggle-kamp-{suffix}"
        coupon = f"altin-toggle-kupon-{suffix}"
        product = f"altin-toggle-urun-{suffix}"
        with psycopg.connect(DSN) as conn:
            conn.execute("INSERT INTO vtysp.urunler(urun_id,ad) VALUES (%s,'Altın Toggle Ürün')", (product,))
            conn.execute("INSERT INTO vtysp.kampanyalar(kampanya_id,para_birimi,aktif,butce) VALUES (%s,'TRY',true,1000)",
                         (campaign,))
            conn.execute("""INSERT INTO vtysp.kombinasyonlar(kombinasyon_id,kampanya_id,indirim_tutari,minimum_sepet_tutari)
                            VALUES (%s,%s,15,150)""", (coupon, campaign))
            conn.execute("INSERT INTO vtysp.kuponlar(kupon_id,kombinasyon_id,atanabilir) VALUES (%s,%s,true)", (coupon, coupon))
        try:
            added = set_gold_candidate(DSN, coupon, True)
            self.assertEqual(added, {"kupon_id": coupon, "altin_aday": True})
            self.assertIn(coupon, {row["kupon_id"] for row in gold_candidates(DSN)})
            # İdempotent ekleme
            self.assertEqual(set_gold_candidate(DSN, coupon, True), {"kupon_id": coupon, "altin_aday": True})
            # Ürün kapsamında klonlanmış altın aday kimliği üzerinden de kaldırılabilir
            product_gold = gold_candidates(DSN, product)
            cloned = next(row["kupon_id"] for row in product_gold if row["kupon_id"].startswith(coupon + "-"))
            removed = set_gold_candidate(DSN, cloned, False)
            self.assertEqual(removed, {"kupon_id": coupon, "altin_aday": False})
            self.assertNotIn(coupon, {row["kupon_id"] for row in gold_candidates(DSN)})
            self.assertFalse(any(row["kupon_id"].startswith(coupon + "-") for row in gold_candidates(DSN, product)))
            with self.assertRaises(ValueError):
                set_gold_candidate(DSN, "olmayan-kupon-" + suffix, True)
        finally:
            set_gold_candidate(DSN, coupon, False)


if __name__ == "__main__":
    unittest.main()
