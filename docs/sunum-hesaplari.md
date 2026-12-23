# Sunum hesapları

## Canlı ortam

Panel ve vitrine aynı personel hesaplarıyla girilir. Veritabanında yalnız scrypt özetleri tutulur
([`sql/026_sunum_hesaplari.sql`](../sql/026_sunum_hesaplari.sql)).

| Kullanıcı | Şifre | Rol | Vitrinde ilk canlandırılan müşteri |
|---|---|---|---|
| `sunum1@kuponatolyesi.test` | `kupon2026` | Personel | Fatma Öztürk (`dmbgn-6777`) |
| `sunum2@kuponatolyesi.test` | `vitrin2026` | Personel | Özlem Çelik (`dmbgn-3912`) |

Canlı veritabanında yerel geliştirme hesapları kapatılmıştır ([`deploy/canli_hazirla.sql`](../deploy/canli_hazirla.sql)).

## Yerel kurulum

Hesaplar `docker compose up` ile kendiliğinden açılır (`VTYS_DEMO_HESAPLARI=1`); elle yeniden açmak için
`docker compose exec app python -m autokdd.hesap`. Şifreler `.env` ile değiştirilebilir.

| Kullanıcı | Şifre | Rol |
|---|---|---|
| `yonetici@kuponatolyesi.test` | `local-demo-only` | Personel |
| `admin1@ornek.test` | `1234` | Personel (ilk müşteri Fatma Öztürk) |
| `admin2@ornek.test` | `1234` | Personel (ilk müşteri Özlem Çelik) |

## Sunumda kullanılan müşteriler

Hepsinin DMBGN geçmişi var ve 3B haritada görünüyorlar. Vitrinde üst çubuktaki **Müşteri değiştir** ile seçilir.

| Müşteri no | Kimlik | Ad soyad | Şehir |
|---|---|---|---|
| 6777 | `dmbgn-6777` | Fatma Öztürk | Ankara |
| 3912 | `dmbgn-3912` | Özlem Çelik | Kocaeli |
| 11420 | `dmbgn-11420` | Hülya Bulut | Ankara |
| 4875 | `dmbgn-4875` | Kamil Arslan | Ordu |

Ad, şehir ve e-posta görünüm verisidir (`scripts/vitrin_susleme.py`); kimlikler ve model girdileri DMBGN'den gelir.
