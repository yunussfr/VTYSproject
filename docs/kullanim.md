# Kullanım

Panel ve vitrin ekranları, kupon kuralları, komut satırı ve SQL raporları.

## Örnek akış

1. **Panel → Müşteriler → 3B harita**: müşteri kümeleri ve benzerlik bağları; Fatma Öztürk'e tıklayıp bilgi kartını gösterin.
2. **Vitrin**: Fatma Öztürk olarak girin, **Yalnız bana uygun kuponlu ürünler** süzgeciyle bir ürün açın ve **Kuponu göster**. Kupon, sabit DMBGN ağırlıklarıyla o anda puanlanır.
3. **Reddet → Başka Teklif İste → Kabul Et**, adedi sepet alt sınırına çıkarın, **Sipariş ver**. Üstü çizili fiyat ve ödenen tutar görünür; **Hesabım** altında Kuponlarım, Sepetim ve Siparişlerim güncellenir.
4. **Panel → Genel bakış**: aynı müşterinin kabul ettiği kupon ve vitrin hareketleri. **Model tahminleri**: modelin teklif sıralaması ve hangi kuponun gösterildiği.
5. **Panel → Kupon girişi** ekranını müşteri seçmeden açıp bir küme seçin. Kabul edilen küme teklifinin kupon geçmişinde göründüğünü kontrol edin.
6. Yetkilendirme: [mimari belgesindeki](mimari.md) iki `curl` örneğiyle mağaza anahtarının yalnız kendi müşterisine eriştiğini (200 / 403) gösterin.

Panelde hareket birikmesi için `python3 scripts/vitrin_oynat.py` dört örnek müşteriyle vitrine girip alışveriş yapar.

## Yerel hesaplar

Hesaplar `docker compose up` ile kendiliğinden açılır (`VTYS_DEMO_HESAPLARI=1`); elle yeniden açmak için
`docker compose exec app python -m autokdd.hesap`. Şifreler `.env` ile değiştirilebilir.

| Kullanıcı | Şifre | Rol |
|---|---|---|
| `yonetici@kuponatolyesi.test` | `local-demo-only` | Personel |
| `admin1@ornek.test` | `1234` | Personel (ilk müşteri Fatma Öztürk) |
| `admin2@ornek.test` | `1234` | Personel (ilk müşteri Özlem Çelik) |

Canlı ortamın hesapları ana [README](../README.md#canlı-ortam-ve-hesaplar) dosyasındadır.

## Örnek müşteriler

Hepsinin DMBGN geçmişi var ve 3B haritada görünüyorlar. Vitrinde üst çubuktaki **Müşteri değiştir** ile seçilir.

| Müşteri no | Kimlik | Ad soyad | Şehir |
|---|---|---|---|
| 6777 | `dmbgn-6777` | Fatma Öztürk | Ankara |
| 3912 | `dmbgn-3912` | Özlem Çelik | Kocaeli |
| 11420 | `dmbgn-11420` | Hülya Bulut | Ankara |
| 4875 | `dmbgn-4875` | Kamil Arslan | Ordu |

Ad, şehir ve e-posta görünüm verisidir (`scripts/vitrin_susleme.py`); kimlikler ve model girdileri DMBGN'den gelir.

## Panel ekranları

Panel Compose ile açılır (http://127.0.0.1:8030). Compose dışında çalıştırmak için Python 3.11+ ile `python -m pip install -r panel/requirements.txt` ve `VTYS_DEMO_DSN='dbname=vtys' python -m panel`. Panelin sol menüsünde **Müşteriler**, **Genel bakış**, **Kupon girişi**, **Kayıtlı adaylar** ve **Model tahminleri** ekranları vardır. Seçili müşteri üst çubukta durur ve adres çubuğunda `?musteri=` olarak saklanır. **Müşteriler** ekranında ad soyad veya müşteri numarasıyla arayın ya da listeyi veya **3B harita** görünümünü kullanın (haritada nokta sayısı 300'er artırılıp azaltılır; boş yere tıklamak seçimi kaldırır). **Yeni müşteri** ve üst çubuktaki **Profili düzenle** profil formunu açar. **Genel bakış** profil alanlarını, DMBGN canlı girdi uyumunu, kabul edilen teklifleri ve vitrin hareketlerini gösterir.

**Kupon girişi** ekranında varsayılan seçenek **Müşterinin kendisine** olur. **Müşterinin kümesine** seçeneği kuponu kümenin tüm üyelerine sunar. **En güçlü bağlantısı olan kişiye** seçeneği kuponu müşteri haritasındaki en yüksek ağırlıklı bağın diğer ucundaki kişiye gönderir. Sunucu gönderim anında küme üyeliğini veya bağlantıyı yeniden kontrol eder. Kayıtlı bağı olmayan müşteride bağlantı seçeneği gönderime kapalıdır. Her müşteri kendi kararını verir. Yalnız kabul edilen kupon siparişte kullanılabilir.

Doğrudan tanımda `POST /kuponlar/hazirla` ürün ve hedef için en az iki seçenek hazırlar. Atanabilirlik, kampanya durumu, bütçe, devam eden tanımlar ve önceki kabuller kontrol edilir. `022_kupon_kapsami.sql` eksik ürünlere **Sepet İndirimi** kampanyasından 25 TL'ye 5 TL ve 60 TL'ye 10 TL seçeneklerini bağlar. Bu kodlar da dolduğunda aynı indirimler için sepet alt sınırı her turda 50 TL artar. Kampanya pasifse veya bütçesi yetersizse bu kurallar korunur. Ek seçenekler müşteriye kendiliğinden gönderilmez.

**Model tahminleri** seçili müşterinin kayıtlı tahminlerini ürün ve kayıt zamanına göre gösterir. Kayıt yoksa **Model tahmini yap** ile kuponları seçip **Tahmini hesapla ve kaydet** düğmesine basın. Model uygun DMBGN oturumlarını veya canlı sepet ve sipariş verilerini kullanır. Müşteri seçili değilken bir küme seçerek üyelerin ortalama kupon tahminlerini ve kayıtlı küme tekliflerini görebilirsiniz. Bugünkü küme değerlendirmesi o ana kadar kaydedilen puanları kullanır. Son geçerli günün ertesi 00.00 hariç bitiş zamanıdır.

**Kupon tanımları ve kararlar** tablosu seçili kişinin kendi kayıtlarını ve güncel kümesinin yayınlarını gösterir. Müşteri seçilmemişse tüm hedefler ve küme bazında karar sayıları görünür. `GET /kupon-gecmisi` kapsam filtresinden sonra son 100 kaydı döndürür. Kişisel kararlar `teklifler`, küme kararları `kume_teklif_kararlari` ve kabuller `atamalar` üzerinden izlenir. Küme kabulüyle oluşan kişisel atama tabloda ikinci kez gösterilmez.

Puanlamadan sonra aday kartları kullanım olasılığını, **Önerilen teklifleri göster** ise modelin tekliflerini skor sırasıyla ve her birinin durumunu (şu an müşteriye önerilen, sırada, gösterildi, müşteri kabul/ret etti) listeler; personel bu ekranda karar vermez. Kaydedilen partiler **Kayıtlı adaylar** ekranında kalır. Aday kartındaki sayı, aynı kombinasyonun `vtysp.atamalar` tablosunda kupon atanmış benzersiz müşteri sayısıdır. **Teknik ayrıntılar** altında SQL kanıtı için kimlikler ve **JSON indir** bulunur.

## Mağaza vitrini

[Mağaza vitrini](http://127.0.0.1:8031/magaza) ayrı bir uygulamadır (`vitrin/__main__.py`) ve katalogla açılır; katalog girişsiz gezilir, kupon, sepet ve sipariş giriş ister; giriş sayfası `?giris=1`, ürün sayfası `?urun=`, hesap sayfası `?hesap=1` adresindedir ve tarayıcının geri düğmesi çalışır. Vitrin, bir mağazanın ürün sayfasında mevcut teklif API’siyle kuponu nasıl gösterip müşteri kararını ve alışveriş davranışlarını kaydedebildiğini örnekler. Vitrin yalnız müşterinin göreceği alanları içerir: aranabilir ürün ızgarası (**Yalnız bana uygun kuponlu ürünler** süzgeciyle), ürün kartında **Sepete ekle** / **Sipariş ver** işlemleri, kupon teklifi ve **Hesabım** altında iletişim + demografi bilgileri, **Kuponlarım** (kullanılabilir / kullanıldı / süresi doldu), **Sepetim** ve **Siparişlerim**. Fiyat adet × birim fiyattır; kabul edilen kupon sepet alt sınırına ulaşınca üstü çizili fiyatla uygulanır. Vitrin indirimsiz toplamı gönderir, kupon modülü kuponun bu müşteriye ve ürüne ait, geçerli ve kullanılmamış olduğunu denetleyip indirimi kendisi düşer. Kuponlar üretildikleri gün geçerlidir ve bir kez kullanılır. Model skoru ve teknik kimlikler vitrinde gösterilmez. Hesap değiştirmek için sağ üstteki menüden çıkış yapıp başka hesapla girin. **Bilgilerimi düzenle** yalnız müşteriye açık iletişim ve demografi alanlarını değiştirir (`POST /hesabim`). Üyelik seviyesi ve mağaza notu paneldeki profil düzenleyicide kalır. Sipariş istatistikleri (`ortalama_sepet`, `alisveris_sikligi`, `toplam_siparis`, `indirimli_siparis_sayisi`, `en_yuksek_siparis`, `en_dusuk_siparis`) hiçbir formdan elle yazılmaz; DMBGN kaynak aktarımından ve vitrindeki gerçek sipariş (`siparis_ver`) hareketlerinden otomatik türetilir.

Vitrindeki ürün görüntüleme (`urun_goruntuleme`), sepete ekleme (`sepete_ekle`), sipariş (`siparis_ver`), kupon gösterimi, ret, başka teklif isteği ve kabul `vtysp.vitrin_olaylari` tablosuna gerçek zamanla yazılır (`POST /vitrin-olay`). Bu hareketler ve profil alanları `contracts/dmbgn-canli-girdi-v1.schema.json` sözleşmesiyle birebir uyumludur; müşterinin sözleşme hazır oluşu `GET /dmbgn/canli-girdi` üzerinden ve panelde görüntülenir. Panelde müşteri seçince **Genel bakış** ekranındaki **Vitrin hareketleri** bölümü son 50 hareketi gösterir (`GET /vitrin-hareketleri`).

## Teklif ve karşı teklif kuralları

> Panel müşteri adına kabul veya ret yapmaz; panelde teklifler yalnız önizlenir. Aşağıdaki karar senaryoları vitrinde müşteri olarak yürütülür.

Elle girişte kahve setinin A, B ve C kuponlarını adaylara ekleyip sırasıyla 64, 59 ve 55 örnek tahminlerini girin. **Bu kişiye teklif göster** A kuponunu seçer. **Reddet** mevcut kararı kaydeder. Uygun aday varsa **Başka Teklif İste** ile 250 TL sepete aynı indirimi veren B gösterilir. Her akışta en fazla bir karşı teklif vardır.

- [Aday sorgusu](../sql/sorgular/teklif_adaylari.sql) seçili demo partisini, müşteriyi ve ürünü esas alır. Başarılı aktarım, kampanya durumu, bütçe, kuponun atanabilirliği, önceki atamalar, geçerlilik ve skor zamanları PostgreSQL'de denetlenir. Skorsuz satırlar elenir.
- [Sıralama](../autokdd/teklif.py) yüksek skoru önceler. Ayrı maliyet alanı bulunmadığından eşit skorda indirim tutarı düşük olan kazanır. Son eşitlikler kombinasyon ve kupon kimliğine göre çözülür. Karşı teklifte aynı para biriminde en az bir koşul iyileşmeli ve diğer koşul kötüleşmemelidir.
- Demo saati partinin teklif kesiminde sabittir. PostgreSQL modunda teklif ve ret kayıtları bu saati kullanır. Önizlemede sabit demo kataloğunun kuponları aktif, atanabilir ve bütçesi yeterli kabul edilir. Önizleme geçmişi bellekte en fazla 128 teklif tutar.
- Skorsuz durumu denemek için bir örnek müşteri oluşturup skorları boş bırakın. Karşı teklifsiz ret için aynı müşteriyle **Demo ürünü** seçip 344 ve 319 kuponlarına sırasıyla 95 ve 80 girin. 319’un karşı teklif koşulu için sepet limiti yüksektir.

## Kabulün doğrulanması

PostgreSQL modunda aynı teklif kimliğiyle yinelenen kabul önceki sonucu döndürür. [Kabul sorgusu](../sql/sorgular/teklif_kabul.sql) kararı, tek kupon atamasını ve kampanyada tanımlıysa puan hareketini birlikte yazar. Reddedilen teklifler kabul edilemez. Önizlemede aynı davranış bellekte taklit edilir.

Kalıcı bir kabulden sonra **Teklif analizi ve karar geçmişi** bölümündeki teklif kimliğini kullanarak kayıtları sayın. Aşağıdaki komutta `TEKLIF_ID` yerine kimliği yazın.

```sh
psql -X -d vtys -v teklif_id=TEKLIF_ID -f sql/raporlar/kabul_kontrolu.sql
```

| Senaryo | Karar | Atama | Ödül | Puan |
| --- | --- | ---: | ---: | ---: |
| B kuponu, eşzamanlı ve art arda kabul | kabul | 1 | 1 | 10 |
| A kuponu, eşzamanlı ve art arda kabul | kabul | 1 | 0 | 0 |
| Ödül yazımı sırasında hata | boş | 0 | 0 | 0 |

[Kabul testleri](../tests/test_teklif_kabul.py) iki bağımsız bağlantı kullanır. İlk işlem tamamlanmadan ikinci bağlantının beklediğini PostgreSQL üzerinden denetler. Hata testi yalnızca kendi işlemi içinde ödül yazımını engelleyen geçici bir kısıt ekler. Geri alma sonrasında aynı teklif tekrar kabul edilir.

Testler geçici bir veritabanında, çalışan veriye dokunmadan çalışır:

```sh
sh tests/calistir.sh discover -s tests -p test_teklif_kabul.py -v
```

## AutoKDD parti aktarımı

Şema ve örnek katalog kurulumuna (`migrate.sql` bunu yapar) gerekirse bir kez `psql -X -d vtys -f sql/004_autokdd.sql` uygulayın. AutoKDD demo alanında elle giriş, üretici ve DMBGN v1 partilerini işler. Girdi, aktarım koşusu ve satır hataları saklanır. Geçersiz başlıklar `vtysp.gecersiz_girdiler` tablosuna gider. Geçersiz satır içeren bir grup hiçbir aday, skor veya yeni müşteri bırakmaz.

[Arşiv örneği](../examples/dmbgn_demo_parti.json) yalnız eşleşme içerir. Gerçek skorlu girdi için `scripts/dmbgn_demo.py` dışa aktarımını kullanın. İşleyici arşiv eşleşmesini denetler, modeli yeniden çalıştırmaz. Skorsuz parti ve skorlu sürümü için farklı parti kimlikleri kullanın.

## Komut satırı

Panelle aynı `VTYS_DEMO_DSN` bağlantısını ve Python ortamını kullanın. İlk komut dosyayı işler. İkinci komut depolanmış özgün girdiyi yeni koşu kimliğiyle yeniden işler.

```sh
python -m autokdd --dosya examples/ornek_parti/gecerli.json
python -m autokdd --parti b02-gecerli
```

Başarıda çıkış kodu 0, reddedilen partide 1, dosya veya bağlantı hatasında 2 olur. Aynı kimlikle değişmiş içerik gönderilirse özgün girdi korunur ve başarısız deneme kaydedilir.

## SQL raporları ve sorgu günlükleri

Proje kökünde çalışan Compose servisleriyle aşağıdaki komutları kullanın.

```sh
docker compose exec -T db psql -X -U vtys -v veri_alani=vtysp -v parti_id=b02-gecerli < sql/raporlar/kosu_ozeti.sql
docker compose exec -T db psql -X -U vtys -v veri_alani=vtysp -v parti_id=b02-gecerli -v urun_id=b02-urun < sql/raporlar/teklif_gecmisi.sql
docker compose logs --tail 20 app
```

İlk sorgu her denemenin durumunu, satır sayılarını ve varsa satır hatalarını verir. İkinci sorgu henüz gösterilmeyen adayları da listeler. Tek bir kabulü incelemek için ikinci komuta yönlendirmeden önce `-v teklif_id=TEKLIF_ID` ekleyin. Aynı kimlikleri `veri_alani=kaynak` ile sorguladığınızda demo kayıtları dönmez.

SQL günlükleri sorgu adı, istek kimliği, milisaniye cinsinden süre, satır sayısı ve hata işareti içerir. CLI sonuç JSON’unu standart çıktıya, günlükleri standart hata akışına yazar.

## Örnek parti üretimi

Örnek üretici testler ve prova için `POST /autokdd/uret` üzerinden çalışır. Tohum 42 ve sürüm `b04-v1` ile aynı anonim müşteri için 18 Aralık tarihli iki geçmiş aday ve 21 Aralık tarihli üç kahve seti kuponu üretilir. Skorlar temsilidir.

```powershell
$s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod http://127.0.0.1:8030/giris -Method Post -WebSession $s -ContentType 'application/json' -Body '{"kullanici_adi":"yonetici@kuponatolyesi.test","sifre":"local-demo-only"}'
Invoke-RestMethod http://127.0.0.1:8030/autokdd/uret -Method Post -WebSession $s -ContentType 'application/json' -Body '{"tohum":42}'
```

Panel uçları personel oturumu ister; `python -m autokdd` komut satırı doğrudan veritabanına bağlandığı için girişten etkilenmez.

#### PostgreSQL bağlantısı

Bağlantı tanımlanmazsa panel yalnız doğrulama ve indirme yapar. [Şema kurulumunu](../sql/README.md) tamamlayıp örnek kataloğu henüz yüklemediyseniz bir kez `psql -X -d vtys -f sql/003_ornek_parti.sql` çalıştırın. Ardından aynı veritabanına bağlanın.

```sh
VTYS_DEMO_DSN='dbname=vtys' python -m panel
```

Bu modda elle giriş ve üretici geçerli partileri otomatik kaydeder. Üretici geçmiş ve güncel partiyi tek işlemde yazar. Aynı içerik ve kimlikle yeniden deneme yeni koşu açar, satırları çoğaltmaz. Değişen içerik aynı kimlikle kabul edilmez. Elle giriş formu her gönderimde yeni bir parti kimliği üretir.

```sh
psql -X -d vtys -v veri_alani=vtysp -v parti_id=b04-v1-42-21 -f sql/raporlar/parti_ozeti.sql
```

Testler bu partileri geçici bir veritabanında üretir (`sh tests/calistir.sh`); `VTYS_TEST_DSN` verilmezse PostgreSQL testleri atlanır.
