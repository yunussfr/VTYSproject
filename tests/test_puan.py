"""Otomatik davranış puan kuralları, PostgreSQL tetikleyicileri ve JSON yükleme puanlama testleri."""
import json
import os
import unittest
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row

from autokdd import hesap, puan, vitrin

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


if __name__ == "__main__":
    unittest.main()
