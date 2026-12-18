import copy
import unittest

from autokdd.canli_girdi import validate_live_features


class LiveFeatureValidationTests(unittest.TestCase):
    def setUp(self):
        self.preprocessing = {"session_ids": {"eski-oturum": 1}, "vocabularies": {
            "promotion_id": {"319": 1, "344": 2}, "user_gender": {"0": 1},
            "user_age_level": {"2.0": 1}, "user_purchase_level": {"3.0": 1}}}
        self.offer_time = "2026-12-18T10:00:00+03:00"
        self.features = {
            "surum": 1, "musteri_id": "m1", "urun_id": "u1", "kupon_id": "k1",
            "kaynak_kupon_id": "319", "kampanya_id": "c1", "veri_kesimi": "2026-12-18T09:00:00+03:00",
            "profil": {"cinsiyet": "0", "yas_seviyesi": "2.0", "alisveris_seviyesi": "3.0",
                       "siparis_sayisi": 5, "toplam_tutar": 200, "indirimli_siparis_sayisi": 1,
                       "en_yuksek_siparis": 100, "ortalama_siparis": 40, "en_dusuk_siparis": 10},
            "kupon": {"minimum_sepet": 100, "indirim": 10}, "gecmis_tamam": True,
            "gecmis": [{"kaynak_oturum_id": "eski-oturum", "kaynak_kupon_id": "344", "kampanya_id": "c0",
                        "toplama_zamani": "2026-12-17T09:00:00+03:00", "kullanim_zamani": "2026-12-17T10:00:00+03:00"}],
            "davranis_tamam": True, "davranislar": [{"zaman": "2026-12-18T08:00:00+03:00", "tur": "sepet",
                "urun_kaynak_id": 1, "kategori_id": 2, "marka_id": 3, "fiyat_seviyesi": 4}]
        }

    def test_valid_and_explicit_empty_history(self):
        self.assertTrue(validate_live_features(self.features, self.offer_time, self.preprocessing))
        self.features["gecmis"] = []
        self.assertTrue(validate_live_features(self.features, self.offer_time, self.preprocessing))

    def test_missing_or_unmapped_features_are_rejected(self):
        for change in (lambda x: x.pop("gecmis_tamam"),
                       lambda x: x.update(kaynak_kupon_id="bilinmeyen"),
                       lambda x: x["davranislar"].clear(),
                       lambda x: x["profil"].update(toplam_tutar=float("nan"))):
            with self.subTest(change=change):
                item = copy.deepcopy(self.features)
                change(item)
                with self.assertRaises(ValueError):
                    validate_live_features(item, self.offer_time, self.preprocessing)

    def test_future_and_same_campaign_history_are_rejected(self):
        for change in (lambda x: x.update(veri_kesimi="2026-12-18T11:00:00+03:00"),
                       lambda x: x["davranislar"][0].update(zaman="2026-12-18T10:00:00+03:00"),
                       lambda x: x["gecmis"][0].update(kullanim_zamani="2026-12-19T10:00:00+03:00"),
                       lambda x: x["gecmis"][0].update(kampanya_id="c1"),
                       lambda x: x["gecmis"][0].update(kaynak_oturum_id="bilinmeyen")):
            with self.subTest(change=change):
                item = copy.deepcopy(self.features)
                change(item)
                with self.assertRaises(ValueError):
                    validate_live_features(item, self.offer_time, self.preprocessing)
