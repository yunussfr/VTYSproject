import unittest

from autokdd.musteri import ProfileValidationError, validate_profile_payload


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
