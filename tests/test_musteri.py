import os
import unittest
from uuid import uuid4

from autokdd.musteri import ProfileValidationError, save_customer_profile, validate_profile_payload


class ProfileContractTests(unittest.TestCase):
    def test_valid_profile_passes_contract(self):
        cleaned = validate_profile_payload(
            {
                "sozlesme_surumu": 1,
                "musteri_id": "test-hesap-01",
                "ad_soyad": "Ayşe Yılmaz",
                "eposta": "ayse@ornek.com",
                "telefon": "0532 111 22 33",
                "sehir": "İzmir",
                "uyelik_seviyesi": "Premium",
                "tercih_kategori": "Kahve",
                "ortalama_sepet": 420.5,
                "alisveris_sikligi": 7,
                "notlar": "Test hesabı",
            }
        )
        self.assertEqual(cleaned["musteri_id"], "test-hesap-01")
        self.assertEqual(cleaned["uyelik_seviyesi"], "Premium")
        self.assertEqual(cleaned["ortalama_sepet"], 420.5)

    def test_invalid_id_or_email_rejected(self):
        with self.assertRaises(ProfileValidationError):
            validate_profile_payload({"musteri_id": "gecersiz bosluk", "ad_soyad": "Test"})
        with self.assertRaises(ProfileValidationError):
            validate_profile_payload(
                {"musteri_id": "test-02", "ad_soyad": "Test", "eposta": "bozuk-eposta"}
            )
        with self.assertRaises(ProfileValidationError):
            validate_profile_payload(
                {"musteri_id": "test-03", "ad_soyad": "Test", "uyelik_seviyesi": "Bilinmeyen"}
            )


@unittest.skipUnless(os.environ.get("VTYS_TEST_DSN"), "VTYS_TEST_DSN gerekli")
class ProfileScopeTests(unittest.TestCase):
    def test_customer_scope_keeps_store_fields(self):
        dsn = os.environ["VTYS_TEST_DSN"]
        customer = "kapsam-" + uuid4().hex[:8]
        save_customer_profile(dsn, {
            "sozlesme_surumu": 1, "musteri_id": customer, "ad_soyad": "Mağaza Kaydı",
            "uyelik_seviyesi": "VIP", "notlar": "mağaza notu", "ortalama_sepet": 5000,
        })
        saved = save_customer_profile(dsn, {
            "sozlesme_surumu": 1, "musteri_id": customer, "ad_soyad": "Müşteri Adı",
            "sehir": "İzmir", "uyelik_seviyesi": "Yeni", "notlar": "değişmemeli",
            "cinsiyet": "1", "yas_seviyesi": 4, "alisveris_seviyesi": 7,
            "alisveris_sikligi": 99,
        }, kapsam="musteri")
        self.assertEqual((saved["ad_soyad"], saved["sehir"]), ("Müşteri Adı", "İzmir"))
        self.assertEqual((saved["cinsiyet"], saved["yas_seviyesi"], saved["alisveris_seviyesi"]), ("1", 4, 7))
        self.assertEqual((saved["uyelik_seviyesi"], saved["notlar"]), ("VIP", "mağaza notu"))
        self.assertEqual((saved["ortalama_sepet"], saved["alisveris_sikligi"]), (0.0, 0))
        with self.assertRaises(ProfileValidationError):
            validate_profile_payload({"musteri_id": customer, "ad_soyad": "Test", "cinsiyet": "gecersiz"})
        with self.assertRaises(ProfileValidationError):
            validate_profile_payload({"musteri_id": customer, "ad_soyad": "Test", "yas_seviyesi": 99})
