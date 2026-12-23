# Örnek parti: kupon senaryoları

Anonim müşteri `b02-musteri` için tüm skorlar temsilidir. [Şema kurulumundan](../../sql/README.md) sonra `psql -X -d vtys -f sql/003_ornek_parti.sql -f sql/testler/ornek_parti_testi.sql` komutunu proje kökünden çalıştırın. İlk dosya kataloğu bir kez genişletir. İkinci dosya JSON girdilerini geçici tablolarda sınar. Docker testi iki adımı da içerir.

Python ve jsonschema ile `python scripts/ornek_partiler.py --check` kayıtlı partileri v1 sözleşmesine ve üretici çıktısına göre doğrular. Yeniden üretmek için aynı komutu --check olmadan çalıştırın.

## Beklenen sonuçlar

[Geçmiş](gecmis.json) 18 Aralık tarihli iki aday kaydı içerir. İkisi de 21 Aralık teklif kesiminde süresi dolmuş olmalıdır. [Geçerli parti](gecerli.json) için aşağıdaki akışları birbirinden bağımsız deneyin.

| Ürün ve işlem | Beklenen sonuç |
| --- | --- |
| Kahve setinde ilk teklif | 30 TL indirimli A (%64, 300 TL alt limit) gösterilir. Başka üründeki %95 puanlı kupon elenir. |
| A kabul edilir | Bir atama, ödül yok. |
| A reddedilir | Yeni teklif isteği gelene kadar başka kart gösterilmez. |
| Yeni teklif istenir | B (%59, 250 TL) ve C (%55, 200 TL) uygun. B gösterilir. |
| B iki kere kabul edilir | Tek atama ve tek 10 puanlık ödül beklenir. |
| Demo ürününde 344 reddedilir ve yeni teklif istenir | 319 numaralı kupon minimum sepeti 799 XTS’den 1.999 XTS’ye yükselttiği için akış biter. |

TL koşulları için ayrı kampanyalar oluşturuldu. Aday havuzu kataloğundaki 344 ve 319 yalnızca ürün ve kupon eşleşmelerini sağlar. Asıl müşterinin oturumu ve skoru taşınmaz.

[Hatalı parti](hatali.json) biçim denetiminden geçer. Parti aktarımı b satırında `urun_kombinasyon_eslesmiyor` hatası döndürmeli ve a dahil hiçbir satırı aktarmamalı. SQL testi ürün bağını, sıralamayı ve ödül koşullarını doğrular. Atomik aktarım ve çift kabul Python testlerinde (`tests/test_parti_aktarimi.py`, `tests/test_entegrasyon.py`) sınanır.
