# Sunum hesapları

Yerel ders demosu içindir; bütün şifreler `local-demo-only` ve `.env` ile değiştirilebilir
(bkz. README, **Giriş bilgilerini değiştirme**). Hesaplar `docker compose up` ile kendiliğinden açılır
(`VTYS_DEMO_HESAPLARI=1`); elle yeniden açmak için `docker compose exec app python -m autokdd.hesap`.

## Panel (kupon modülü) · http://127.0.0.1:8030

| Kullanıcı | Şifre | Rol |
|---|---|---|
| `yonetici@kuponatolyesi.test` | `local-demo-only` | Personel |

## Vitrin (mağaza) · http://127.0.0.1:8031/magaza

Hazır müşteri hesapları. Hepsinin DMBGN geçmişi var ve 3B haritada görünüyorlar.

| E-posta | Şifre | Müşteri no | Kimlik | Ad soyad | Şehir | Kaynak oturum |
|---|---|---|---|---|---|---|
| `fatma.ozturk@ornek.test` | `local-demo-only` | 6777 | dmbgn-6777 | Fatma Öztürk | Ankara | 103 |
| `ozlem.celik@ornek.test` | `local-demo-only` | 3912 | dmbgn-3912 | Özlem Çelik | Kocaeli | 53 |
| `hulya.bulut@ornek.test` | `local-demo-only` | 11420 | dmbgn-11420 | Hülya Bulut | Ankara | 64 |
| `kamil.arslan@ornek.test` | `local-demo-only` | 4875 | dmbgn-4875 | Kamil Arslan | Ordu | 55 |

Fatma Öztürk panelin varsayılan müşterisidir. Ad, şehir ve e-posta görünüm verisidir
(`scripts/vitrin_susleme.py`); kimlikler ve model girdileri DMBGN'den gelir.

## Canlı "Hesabımı etkinleştir" denemesi

Henüz hesabı açılmamış, DMBGN geçmişi olan müşteriler:

| Müşteri no | Ad soyad | Şehir | Not |
|---|---|---|---|
| 9648 | İrfan Dursun | İstanbul | Uygun kuponlu ürünü çok; 3B haritada yok |
| 12672 | Murat Ateş | Kocaeli | 3B haritada yok |

Vitrinde **Giriş yap → Hesabımı etkinleştir**: müşteri numarası, herhangi bir e-posta ve en az 8 karakterlik şifre.
Hesap bir kez açılır; prova sonrası yeniden denemek için hesabı silin:

```sh
docker compose exec -T db psql -U vtys -d vtys -c "DELETE FROM vtysp.hesaplar WHERE musteri_id = 'dmbgn-9648'"
```

## Mağaza anahtarı (sunucudan sunucuya)

`Authorization: Bearer vitrin.local-demo-only-vitrin` ve `X-Musteri-Kimligi: <müşteri kimliği>`.
Tarayıcıda kullanılmaz; yalnız vitrin sunucusu ve README'deki `curl` örnekleri içindir.
