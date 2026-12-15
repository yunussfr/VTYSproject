# AutoDataMining VTYS ilerleme takibi

Son güncelleme **15 Aralık 2026**. Görev tanımları ve bitirme ölçütleri [proje fazlarında](phases.md).

Demo kapsamı [kupon ve kampanya paneli](phases.md#panel-kapsamı). Panel veri girişi, ürün seçimi, kupon kabulü, ret ve yeni teklif isteğini kapsar.

Bir işe başlarken durumunu `Sürüyor` yap. Bekleyen bir bağımlılık işi durduruyorsa `Engelli` yaz ve bağımlılığı not et. Fazdaki bitirme ölçütü karşılanınca `Tamamlandı` yap ve kanıt sütununa dosya, commit, PR, parti/koşu kimliği veya sorgu sonucu ekle. `Hazır` başlanabilir, `Bekliyor` ise önceki göreve veya ilgili tarihe bağlı iş anlamına gelir.

## Yunus Emre Dertli

| ID | Görev | Hedef | Durum | Kanıt veya bağımlılık |
| --- | --- | --- | --- | --- |
| Y01 | Hazır skor kaynağını ve hedefini doğrula | 9–11 Aralık | **Tamamlandı · 13 Aralık** | Tam koşu, skor hedefi ve iki demo kupon eşleşmesi doğrulandı. [Skor kararı](y01-y02.md#y01--skor-kaynağı) |
| Y02 | AutoKDD giriş ve skor sözleşmesini çıkar | 9–11 Aralık | **Tamamlandı · 13 Aralık** | v1 parti ve skor sözleşmesi, aday skor CSV’si ve örnek parti doğrulandı. [Veri sözleşmesi](y01-y02.md) |
| Y03 | Parti doğrulaması ve atomik aktarım | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [İşleyici](../autokdd/demo.py) ve [PostgreSQL testleri](../tests/test_y03.py) |
| Y04 | Koşu kayıtları, tekrar işleme ve CLI | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [CLI](../autokdd/__main__.py) ve [tekrar testi](../tests/test_y04.py) |
| Y05 | Docker Compose ve temiz kurulum | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [Compose](../compose.yaml) ve [migration](../sql/migrate.sql). Temiz CLI aktarımı 5 satır, tekrar 0. |
| Y06 | SQL kontrolleri ve sorgu günlükleri | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Koşu özeti](../sql/koşu_ozeti.sql), [teklif geçmişi](../sql/teklif_gecmisi.sql) ve [günlük testi](../tests/test_y06.py) |
| Y07 | Demo, AutoKDD ve SQL kanıtları | 21 Aralık | Hazır | [Sunum rehberi ve CLI yedeği](y07.md) doğrulandı. Canlı sunum bekliyor. |

## Bekir Alataş

| ID | Görev | Hedef | Durum | Kanıt veya bağımlılık |
| --- | --- | --- | --- | --- |
| B01 | 87 demo kombinasyonunu ve atanabilir kuponları çıkar | 9–11 Aralık | **Tamamlandı · 15 Aralık** | [87 aday ve 183 kupon eşleşmesi](b01-er.md) |
| B02 | Anonim demo ve hata senaryoları | 9–11 Aralık | **Tamamlandı · 15 Aralık** | [Senaryolar ve beklenen sonuçlar](../examples/b02/README.md) |
| B03 | Ürün ve kupon verisi girişi, parti hata görünümü | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [Panel](../panel/index.html) ve [AutoKDD doğrulaması](../autokdd/elle.py). Kalıcı aktarım Y03 kapsamında. |
| B04 | Tohumla örnek üretim ve demo şeması | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [Üretici](../autokdd/uretici.py), [demo aktarımı](../autokdd/demo.py) ve [alan filtresi](../sql/b04_ozet.sql) |
| B05 | Ürüne uygun ilk teklif ve yeni teklif isteği | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Aday sorgusu](../sql/b05_adaylar.sql), [teklif akışı](../autokdd/teklif.py) ve [testler](../tests/test_b05.py) |
| B06 | Kupon kartı ve analiz görünümü | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Kart ve analiz](../panel/offer.js), [karar geçmişi](../sql/b06_gecmis.sql) ve [testler](../tests/test_b06.py) |
| B07 | Atomik ve tekrara dayanıklı kabul | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Kabul](../sql/b07_kabul.sql), [SQL kontrolü](../sql/b07_kontrol.sql) ve [eşzamanlılık testleri](../tests/test_b07.py) |
| B08 | Demo, panel ve kupon kartı | 21 Aralık | Hazır | O05 provası tamamlandı. Canlı sunum bekliyor. |

## Ortak işler

| ID | Görev | Hedef | Durum | Kanıt veya bağımlılık |
| --- | --- | --- | --- | --- |
| O01 | PostgreSQL oturumu 1, ER diyagramı | 9–11 Aralık | **Tamamlandı · 15 Aralık** | [ER diyagramı](er.svg) ve [bütünlük kuralları](b01-er.md) |
| O02 | PostgreSQL oturumu 2, şema ve örnek veri | 14–16 Aralık | **Tamamlandı · 15 Aralık** | [PostgreSQL 17 kurulumu ve testleri](../sql/README.md) |
| O03 | PostgreSQL oturumu 3, aktarım ve sorgular | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Panel, CLI ve SQL testi](../scripts/test_o03.py). Elle 5 + 0, üretici 2 ve 3, hatalı 0 satır. |
| O04 | PostgreSQL oturumu 4, teklif ve çift kabul testleri | 17–18 Aralık | **Tamamlandı · 15 Aralık** | [Ortak testler](o04.md) ve [SQL çıktısı](o04-sonuc.csv). 18 Aralık iş dağılımı değerlendirmesi ayrıca yapılacak. |
| O05 | Uçtan uca demo provası | 21 Aralık öncesi | **Tamamlandı · 15 Aralık** | [A → B provası](../scripts/demo_o05.py). Tarayıcıda ve panel API’sinde iki kez kabul sonrası tek atama ve 10 puan. |
| O06 | Düzeltmeler, temiz kurulum tekrarı ve teslim | 22–23 Aralık | Bekliyor | Y07 ve B08 |

## Karar ve ilerleme günlüğü

| Tarih | İlgili görev | Karar veya ilerleme | Kanıt ve sonraki adım |
| --- | --- | --- | --- |
| 2026-12-10 | Planlama | Görev sahipleri, bağımlılıklar ve bitirme ölçütleri kaydedildi. | [Fazlar](phases.md) |
| 2026-12-10 | Y01 | Resmî DMBGN kaynaklarında indirilebilir tam ağırlık doğrulanamadı. Yayımlanmış örnek veri şeması gözlenen kullanım etiketini içeriyor. | [DMBGN karar kaydı](phases.md#dmbgn-ve-demo-için-skor-kararı). Ekipteki olası tahmin dosyasının izini sür. |
| 2026-12-10 | Y01, Y02 | Resmî sonuç tablosunda 0,7885 AUC verilen tam DMBGN seçildi. Küçük örnekte graf ön eğitimi, tam DMBGN eğitimi ve skor eşlemesi yerelde doğrulandı. | [DMBGN Colab defteri](../notebooks/kupon_kullanim_skoru.ipynb). Tam veri üzerindeki ölçüm ve panelin aday eşlemesi bekleniyor. |
| 2026-12-10 | Y02, B03, B05, B06, O01 | Ürün bazlı kupon paneli, ayrı ret ve yeni teklif işlemleri ile anonim kullanıcı alanları belgelendi. | [Panel kapsamı](phases.md#panel-kapsamı) · [Kullanıcı ve ürün alanları](phases.md#veri-setinden-kullanıcı-ve-ürün-kayıtları) |
| 2026-12-13 | Y01–Y02 | `bebfb57bfab2da18` tam koşusunun 12.480 skoru sabit ağırlıklarla yerelde yeniden üretildi. En büyük skor farkı `0,00000012`. İki aday kaynak arşiviyle eşleştirildi ve şemaya uygun parti üretildi. | [Koşu ve sözleşme](y01-y02.md). Sıradaki adım, Y03’te partiyi PostgreSQL’e atomik aktarmak. |
| 2026-12-15 | B01, O01 | 60.686 kayıt kapsandı. İki demo eşleşmesi doğrulandı ve ER diyagramı çizildi. | [Adaylar ve veri modeli](b01-er.md) |
| 2026-12-15 | O02 | Geçici PostgreSQL 17 üzerinde demo ve kaynak şemalarında 14’er tablo kuruldu. B01 yüklendi ve sekiz ihlal reddedildi. | [SQL testi](../sql/test_o02.sql) |
| 2026-12-15 | B02 | Üç parti v1 şemasından geçti. PostgreSQL 17 ile dokuz satırın katalog eşleşmeleri, teklif sırası ve ödül koşulları sınandı. | [B02 testi](../sql/test_b02.sql) |
| 2026-12-15 | B03 | Elle giriş, hata gösterimi, JSON indirme ve mobil genişlik tarayıcıda doğrulandı. | [Sunucu testleri](../tests/test_b03.py) |
| 2026-12-15 | B04 | PostgreSQL 17 ile 13 test ve tarayıcı akışı geçti. 42 tohumu için güncel parti demo alanında üç, kaynakta sıfır satır döndürdü. | [B04 testleri](../tests/test_b04.py) |
| 2026-12-15 | B05 | Tohum 1 ile A → ret → B tarayıcıda doğrulandı. Eşzamanlı iki istekte PostgreSQL yalnız bir karşı teklif kaydetti. | [Teklif testleri](../tests/test_b05.py) |
| 2026-12-15 | B06 | Tohum 1 ile masaüstü ve mobil görünümde 300 → 250 TL değişimi, adaylar ve karar geçmişi doğrulandı. PostgreSQL testinde B kabulü 10 puan, A kabulü ödülsüz sonuçlandı. | [B06 testi](../tests/test_b06.py) |
| 2026-12-15 | B07 | PostgreSQL 17 üzerinde 25 test geçti. Eşzamanlı ve art arda kabulde B için 1 atama ve 10 puanlık 1 ödül, A için 1 atama ve 0 ödül doğrulandı. Ödül hatası sonrası karar ve atama geri alındı. | [Senaryolar ve doğrulama](../README.md#b07-kabulün-doğrulanması) |
| 2026-12-15 | O04 | PostgreSQL 17 üzerinde 30 test geçti. Ürün filtresi, skorsuz aday, eşitlik, ret, karşı teklif sınırı, çift kabul ve geri alma doğrulandı. | [Test komutu](../scripts/test_o04.sh) · [Kanıt sorgusu](../sql/o04_kanit.sql) |
| 2026-12-15 | Y03–Y06 | PostgreSQL 17 ile 37 test geçti. Compose üzerinde b02-gecerli iki kez işlendi. İlk koşuda 5, ikincide 0 satır aktarıldı. Kaynak alanına demo verisi yazılmadı. | [Çalıştırma ve sorgular](../README.md) |
| 2026-12-15 | O03 | o03-4c54ba163a29 için ilk koşu `5e6212c70f394b969d8b144ddec48b73`, CLI tekrarı `753069a83c894cfeae95f905ac7f2381`. Hatalı panel koşusu `79d0f7ff0c9645829cc90af668409b7e` için SQL satır, skor ve teklif sayılarını sıfır gösterdi. | [Entegrasyon testi](../scripts/test_o03.py) |
| 2026-12-15 | O05 | Tarayıcı partisi `elle-85b9f5b8-7f04-4e9f-9b09-8bf7e81dc4bd`, B teklifi `08b1df97f8b14ddebe523176f7811536`. Betik provası `o05-909c104d0398`, koşu `7f73334c7852451586fe284ca4c8bdd8`. | [SQL kontrolü](../sql/teklif_gecmisi.sql) |

## Demo ve teslim kanıtları

- [x] İki demo kuponunun kaynak eşleşmesi doğrulandı. Aday skor CSV’si ve AutoKDD v1 örnek partisi yerelde üretildi.
- [x] Elle girilen geçerli parti ve üretilen geçerli parti aynı AutoKDD işleyicisinden geçti. Parti ve koşu kimlikleri kaydedildi.
- [x] Geçersiz parti için satır hatası gösterildi ve teklif tablolarına satır yazılmadığı SQL ile doğrulandı.
- [x] Aynı parti CLI ile tekrar işlendi. Koşu sonucu izlenebildi ve aktarılmış satırlar çoğalmadı.
- [x] Bir ürüne bağlı adaylar listelendi ve başka ürüne bağlı kuponlar elendi. SQL ve analiz ekranı ilk teklifin ürününü, partisini, koşusunu, skor kaynağını ve seçilme gerekçesini gösterdi.
- [x] Ret kaydedildi. Yeni teklif isteği aynı ürün için en fazla bir karşı teklif gösterdi. Karttaki değişen koşul ve seçilme gerekçesi doğrulandı.
- [x] Çift kabulde tek kupon ataması ve kampanya tanımladıysa tek ödül oluştu.
- [ ] İkinci ekip üyesi temiz Compose kurulumunda aynı tohum ve üretici sürümüyle partiyi yeniden üretti.
