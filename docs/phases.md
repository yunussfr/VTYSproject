# AutoDataMining VTYS proje fazları

**Demo 21 Aralık 2026 · Teslim 22–23 Aralık 2026**

Demoda yeni bir veri partisi AutoKDD ile doğrulanıp PostgreSQL’e aktarılacak. SQL sorguları, seçilen ürün için müşteriye hangi teklifin hangi skorla ve hangi veri partisinden gösterildiğini açıklayacak.

Kaynak iş planı `AutoDataMining_VTYS_Is_Plani_Guncel (1).docx`. [İlerleme takibi](tally.md)

## Panel kapsamı

Proje yalnızca bir e-ticaret sitesinin kupon ve kampanya panelini kapsar. Demo ürün seçimi, veri girişi ve teklif yönetimi bu panelde yapılır.

1. Veri girişinde anonim kullanıcı ve ürün seçilir veya demo kaydı oluşturulur. Kampanya ve kupon kombinasyonları elle girilir ya da örnek senaryo olarak üretilir. Her iki yol da aynı AutoKDD doğrulamasından geçer.
2. Müşteri görünümünde seçilen ürün için geçerli bir kampanya kuponu gösterilir. Müşteri **Kabul Et**, **Reddet** veya **Başka Teklif İste** işlemini seçer. **Reddet** mevcut teklifi kapatır. **Başka Teklif İste**, henüz açık olan teklifi reddedilmiş olarak kaydeder veya önceki reddi kullanır. Aynı ürün için uygun bir alternatif varsa demoda en fazla bir karşı teklif gösterilir.
3. Analiz görünümünde ürün, adaylar, skor kaynağı, veri partisi ve karar geçmişi izlenir. Kabul edilen kupon müşteriye atanır.

## Veri setinden kullanıcı ve ürün kayıtları

`log_df` kupon toplama kayıtlarından oluşur ve aynı `user_id` birden çok satırda bulunabilir. `kullanicilar` tablosunda her anonim kullanıcı için tek uygulama kimliği tutun. İçe aktarılan kullanıcıyı kaynak ve `user_id` ikilisiyle eşleyin. Panelde oluşturulan demo kullanıcıları örnek kullanıcı koduyla tanımlanabilir. Tahmini profil alanları isteğe bağlıdır. Zamanla değişebilen profil ve işlem geçmişi değerleri kaynak oturumuyla saklanır ve skor için teklif kesiminde bilinen kayıtlar kullanılır. [DMBGN veri sözlüğü](https://github.com/fengtong-xiao/DMBGN/tree/master/data)

| `log_df` sütunu | Kullanım |
| --- | --- |
| `user_id` | Anonimleştirilmiş kaynak kullanıcı kimliği |
| `user_age_level` | Tahmini yaş grubu kodu |
| `user_gender` | Tahmini cinsiyet kodu. `default` eksik değeri belirtir. |
| `user_purchase_level` | Tahmini alışveriş seviyesi |
| `user_trd__orders_cnt_hist` | Geçmiş sipariş sayısı |
| `user_trd__orders_cnt_platform_discount_hist` | Kupon kullanılan geçmiş sipariş sayısı |
| `user_trd__actual_gmv_usd_hist` | Geçmiş siparişlerin toplam işlem tutarı, USD |
| `user_trd__max_gmv_usd_hist` | En yüksek geçmiş sipariş tutarı, USD |
| `user_trd__avg_gmv_usd_hist` | Ortalama geçmiş sipariş tutarı, USD |
| `user_trd__min_gmv_usd_hist` | En düşük geçmiş sipariş tutarı, USD |

Yayımlanan şemada ad, e-posta ve parola alanları görünmüyor. `item_df` ürün kimliği ve özellikleri için `item_id`, `category_id`, `brand_id` ve `price_level` alanlarını sağlar. Ürünün panelde görünen adı demo verisinde tanımlanabilir. [DMBGN veri sözlüğü](https://github.com/fengtong-xiao/DMBGN/tree/master/data)

Demo, ürün uygunluğunu `kombinasyon_urunleri` tablosunda açıkça tanımlar. Bir ürün birden çok kombinasyona, bir kombinasyon birden çok ürüne bağlanabilir. DMBGN veri sözlüğündeki `session_df.item_id` bir davranış kaydındaki üründür. Makale platform genelinde geçerli kuponları inceler. Demo ürün eşlemesi panelden girilir veya örnek veri üreticisiyle oluşturulur. [DMBGN makalesi, §1](https://arxiv.org/html/2106.03356#S1)

## Takvim

İş planı kişi başı 10 yarım gün ayırıyor. Bunların dördü ortak PostgreSQL oturumu. 18 Aralık’ta kalan işler birlikte dengelenir.

| Faz | Tarih | Yunus Emre | Bekir | Faz çıktısı |
| --- | --- | --- | --- | --- |
| 1. Veri sözleşmesi | 9–11 Aralık | Y01–Y02 | B01–B02 | Skor kararı, ilk parti sözleşmesi, aday havuzu ve ER taslağı |
| 2. Veritabanı ve veri girişi | 14–16 Aralık | Y03–Y05 | B03–B04 | Tek AutoKDD hattı, çalışan Compose kurulumu ve iki panel girişi |
| 3. Teklif ve doğrulama | 17–18 Aralık | Y06 | B05–B07 | Teklif kuralları, kupon kartı, izlenebilir SQL ve hata testleri |
| 4. Demo | 21 Aralık | Y07 | B08 | Yeni parti, ürün seçimi, ret, yeni teklif isteği ve çift kabul kanıtı |
| 5. Teslim | 22–23 Aralık | O06 | O06 | Düzeltmeler ve ikinci ekip üyesinin temiz kurulumdan tekrarı |

## Yunus Emre Dertli

- **Y01 · Hazır skor kaynağını doğrula. İlk başlangıç görevi.** Ekipteki kaynak dosyayı veya tahmin çıktısını bul. Çıktının hangi dosya ve sütundan geldiğini, hedef olayı, üretim zamanını, girdilerin zaman kesimini, ölçeği ve müşteri–kupon anahtarlarını kaydet. Birkaç satırda müşteri ve atanabilir kupon eşleşmesini doğrula. `label` gibi gözlenen kullanım alanlarını tahmin skorundan ve arayüzdeki kabul/ret kararından ayrı tut. Hedef kupon toplandıktan sonraki kullanımsa gösterim etiketi **Kupon toplanırsa kullanım olasılığı** olsun. Görev, örnek eşleşmelerle desteklenen skor kararı veya kaynak bulunamadığında nedeninin ve demo seçeneğinin `tally.md`’ye yazılmasıyla kapanır.
- **Y02 · AutoKDD giriş ve skor sözleşmesini çıkar.** Parti, satır anahtarı, kaynak ve veri alanı (`demo` veya kaynak veri), müşteri, ürün, kampanya, kombinasyon, kupon, tutarlar, geçerlilik tarihleri ve isteğe bağlı skor için alanları ve hata biçimini tanımla. `skor_teklif(müşteri, kombinasyon, kesim)` için skor, hedef olay, kaynak ve koşu kimliğini döndüren sözleşmeyi belirle. Ürün uygunluğunu aday seçerken denetle. Hazır skoru teklif anında kullanılabilirliği, müşteri ve atanabilir kupon eşleşmesi üzerinden seç. Doğrulanmış sabit model uygunsa onu dene. Demo alanında açıkça etiketlenmiş temsili skor kullanılabilir. Bu kaynaklar yoksa aday skorsuz kalır. Panel, CLI ve analiz görünümü sözleşmeyi paylaşır.
- **Y03 · AutoKDD parti işleyicisini geliştir.** Partiyi kaydet. Sunucuda zorunlu alanları, müşteri, ürün, kampanya, kombinasyon ve kupon ilişkilerini, tutarları, tarihleri ve varsa skorun tanımlanan aralıkta sonlu bir değer olduğunu doğrula. Skor ölçeğini kaynak sözleşmesine göre belirle ve geçerli değeri bir kez yüzde gösterimine dönüştür. Hatalı partinin gerekçelerini ve satır hatalarını sakla. Geçerli partinin satırlarını tek işlemde aktar ve başarılı aktarım sonrasında teklife aç. Hatalı partinin teklif tablolarına kısmi veri bırakmadığını doğrula.
- **Y04 · Koşu kaydını ve CLI’ı bağla.** Her koşuda parti ve koşu kimliğini, başlangıç ve bitiş zamanını, durumunu, satır sayılarını ve hata özetini sakla. Parti ve satır anahtarları yeniden işlemede veri tekrarını önlesin. Yeni deneme ayrı bir koşu olarak izlenebilsin. Panel ve `python -m autokdd --parti PARTI_ID` aynı AutoKDD işleyicisini çağırsın. İki giriş yolundan aynı parti işlendiğinde SQL ile tekrar olmadığını göster.
- **Y05 · Ortak Compose kurulumunu hazırla.** Git’te `compose.yaml`, `.env.example`, şema değişiklikleri, sorgular ve örnek veri üreticisi paylaşılır. `db` sürümü sabitlenmiş PostgreSQL ve yerel volume kullanır. `migrate`, veritabanı hazır olunca çalışır. Arayüzü ve AutoKDD’yi içeren `app`, migration başarıyla bitince açılır. Yerel `.env` Git dışında kalır. `docker compose up -d --build` ve `docker compose exec app python -m autokdd --parti PARTI_ID` temiz kurulumda denenir. Herkes varsayılan olarak kendi veritabanını ve aynı örnek veri tohumunu kullanır. Aynı dolu kopya gerekirse `pg_dump` ve `pg_restore` ile yalnızca demo şemasını ayrı bir demo veritabanına aktar. Ortak canlı veri gerekirse tek demo PostgreSQL örneği kullan.
- **Y06 · SQL sorgularını ve sorgu günlüklerini tamamla.** Şema değişiklikleri, aday seçimi, `teklif_gecmisi.sql`, `koşu_ozeti.sql` ve çift kabul kontrolünü Git’te sürümle. Sorguya göre veri alanını, parti, ürün ve teklif kimliğini parametre al. Analiz ekranından veya PostgreSQL istemcisinden parti sonucu, ürün, adaylar, skor kaynağı, teklif sırası, karar, atama ve varsa ödüle ulaşılabilsin. Uygulama günlüğünde önemli sorgular için sorgu adı, koşu ya da istek kimliği, süre, satır sayısı ve hata durumu bulunsun. Parametre değerleri ve kişisel veriler günlük dışında kalır. Yavaş sorgu incelemesi gerekirse süreye bağlı PostgreSQL günlüklemesi geliştirme ortamında geçici açılır.
- **Y07 · 21 Aralık demosunda AutoKDD ve SQL’i göster.** Geçerli ve geçersiz partiyi işle. SQL’den koşu ve aktarım sonucunu, ilk/ikinci teklifin skor kaynağını ve çift kabulde tek atama ile varsa tek ödülü göster. Arayüz erişilemiyorsa aynı partiyi CLI’dan işle ve SQL sonuçlarını aç.

## Bekir Alataş

- **B01 · Aday havuzunu çıkar ve kuponlara bağla.** İş planındaki veri incelemesinde 4 kampanya ve 462 kupon kimliği bulunuyor. İndirim ve minimum sepet tutarı 243 farklı çift, kampanya kodu da dahil edildiğinde 320 farklı kombinasyon üretiyor. En az 30 kayıtta görülen ve kayıtların %97,8’ini kapsayan 87 kombinasyon demo havuzunu başlatır. Tekil kombinasyon anahtarı kampanya kodu, indirim ve minimum sepet tutarıdır. Puanlamadan önce her adayın kampanyada atanabilir kupon kimliği olmalı. Sıklık aday havuzunu belirler, müşteriye ait skor seçimi belirler. Çıktı, aday tablosu ve kupon eşleşmeleridir.
- **B02 · Tekrarlanabilir demo senaryolarını hazırla.** Anonim müşteri, seçilen ürüne bağlı en az iki aday, başka bir ürüne bağlı aday, örnek geçmiş kayıtlar, geçersiz satır ve uygun alternatif bulunmayan ret örneği hazırla. Beklenen teklif sırasını ve kabulün ödül sonucu olan ve olmayan örneklerini kaydet. Yunus ile giriş sözleşmesi ve ER taslağındaki ürün, kupon ve teklif ilişkilerini doğrula.
- **B03 · Elle veri giriş panelini bağla.** Anonim müşteri seçimine veya örnek müşteri kodu oluşturmaya izin ver. Demo ürün seçimini, kampanya kodunu, indirimi, minimum sepet tutarını ve geçerlilik tarihini al. En az iki aday girilebilsin ve ürünle eşlenebilsin. Hazır skor bulunmadığında demo için isteğe bağlı temsili skor alınabilsin. Sunucu doğrulaması için partiyi AutoKDD’ye gönder. Panel parti kimliğini, kaynağını, doğrulama durumunu ve satır düzeyindeki hataları göstersin.
- **B04 · Tohumla örnek veri üretimini bağla.** Tek düğmeyle anonim bir müşteri, birkaç geçmiş kayıt ve bir demo ürünü için indirim ya da alt limiti farklı en az iki desteklenen kombinasyon üret. Üretim tohumunu ve üretici sürümünü kaydet, panelde tohumu göster ve partiyi B03 ile aynı işleyiciye gönder. Elle girilen ve üretilen veriler demo şemasına gider. Analiz sorguları veri alanına göre filtrelenir ve temsili skor arayüzde açıkça etiketlenir.
- **B05 · İlk ve sonraki teklifin kurallarını uygula.** Seçilen ürüne bağlı, aktif kampanya, müşteri uygunluğu, geçerlilik, atanabilir kupon ve bütçeye uyan adayların skorunu Y02’den getir. Skorlu adayları önce skora göre azalan, eşitlikte kampanya maliyetine göre artan, son eşitlikte sabit kombinasyon sırasına göre diz. Yeni teklif istendiğinde aynı ürüne ait havuzdan daha önce gösterilen ve reddedilen koşulları çıkar. Demo uygulamasında en az bir koşul iyileşir ve diğeri korunur ya da iyileşir. Örneğin minimum sepeti düşürürken indirimi koru veya artır. Kalanları aynı kuralla sırala. Uygun ve puanlanabilir aday yoksa akışı bitir. Demoda en fazla bir karşı teklif göster.
- **B06 · Kupon kartını ve analiz görünümünü bağla.** Ürünü, indirimi, minimum sepeti ve geçerlilik süresini göster. **Kabul Et**, **Reddet** ve **Başka Teklif İste** düğmelerini panel akışına bağla. Alternatif yoksa sonucu göster. Karşı teklifte hangi koşulun değiştiğini belirt. Analiz görünümü ürünü, adayları, seçilme gerekçesini, kaynak ve koşu kimliğiyle birlikte skoru ve karar geçmişini gösterir.
- **B07 · Kabul akışını veritabanı işlemine bağla.** Kabulde teklifi sabitle, kuponu müşteriye ata ve kampanya koşullarında varsa puan hareketini kaydet. Kabul, atama ve ödül tek PostgreSQL işlemi içinde tamamlanır. Atama ve ödül tablolarının her birinde teklif kimliği benzersiz olmalı. Aynı teklifin yinelenen veya eşzamanlı kabulünde tek atama ve varsa tek ödül kaldığını O04’te doğrula.
- **B08 · 21 Aralık demosunda paneli ve teklif akışını göster.** Elle giriş, örnek veri üretimi, parti hata görünümü, ürün seçimi, ilk teklif, ret, yeni teklif isteği, koşul değişikliği ve kabulü göster.

## Ortak PostgreSQL oturumları ve teslim

- **O01 · Oturum 1.** ER diyagramında veri partisi, AutoKDD koşusu, kullanıcı, ürün, kampanya, kombinasyon, kupon, skor, teklif, atama ve ödül ilişkilerini belirleyin. Teklifin ürününü, sırasını, önceki teklifi, kararı, yeni teklif isteğini, zamanı ve varsa gözlenen kullanımı saklayın.
- **O02 · Oturum 2.** Şema değişikliklerini ve örnek veriyi hazırlayın. Demo şeması, yabancı anahtarlar, ürün–kombinasyon eşleşmesinin tekilliği, tekrar işlemeyi önleyen parti/satır anahtarları ve atama/ödül için ayrı teklif benzersizlik kısıtlarını doğrulayın.
- **O03 · Oturum 3.** AutoKDD aktarımını, panel ve CLI kullanımını, kayıtlara izlenebilirliği ve sürümlü sorguları birlikte test edin. Hem elle hem üreticiyle geçerli parti gönderin. Geçersiz bir değerle parti ve satır hatası göründüğünü ve teklife veri geçmediğini doğrulayın. Tekrar işlemede koşu kaydını ve satır sayılarını kontrol edin.
- **O04 · Oturum 4.** Başka ürüne ait kuponu dışlayan filtreyi, skorsuz adayı, eşitlik bozmayı, ret ve yeni teklif isteğini test edin. Alternatif bulunmadığında ve tek karşı teklif gösterildikten sonra akışın kapandığını doğrulayın. Arka arkaya ve eşzamanlı çift kabulde bir atama ve varsa bir ödül olduğunu SQL ile gösterin. Ödülsüz kampanyayı ve işlem yarıda kesildiğinde kısmi yazım kalmadığını doğrulayın. 18 Aralık’ta kalan işleri dengeleyin.
- **O05 · Demo provası.** Seçilen ürüne bağlı 30 TL indirimli A, B ve C adaylarının minimum sepetleri sırasıyla 300, 250 ve 200 TL, temsili skorları %64, %59 ve %55. A’yı gösterip reddedin. **Başka Teklif İste** seçildiğinde B ve C arasından skoru daha yüksek B gösterilir. Kartta 250 TL koşulunu gösterin. B’yi iki kez kabul edin ve SQL kanıtını açın.
- **O06 · 22–23 Aralık teslimi.** Prova düzeltmelerini tamamlayın. İkinci ekip üyesi temiz Docker kurulumunda aynı tohum ve üretici sürümüyle aynı örnek partiyi yeniden üretebilmeli. Elle giriş ve örnek veri AutoKDD’den geçmeli. Geçersiz parti hata kaydı bırakmalı. SQL, tekliften ilgili koşuya ve skora gitmeli ve çift kabulde tek atamayı göstermeli. Doğrulama kanıtlarını `tally.md`’ye ekleyin.

## DMBGN ve demo için skor kararı

**13 Aralık 2026 kararı.** Açık örnek veri üzerinde tamamlanan `bebfb57bfab2da18` koşusunun doğrulanmış skorları demo için kullanılacak. İki eşleşmiş aday, yerel komutlar ve AutoKDD v1 giriş sözleşmesi kaydedildi. [Y01–Y02 doğrulama kaydı](y01-y02.md)

**10 Aralık 2026 incelemesi.** Resmî depo model kodu, deney not defteri ve anonimleştirilmiş örnek veri yayımlıyor. README ve Releases sayfasında indirilebilir tam DMBGN kontrol noktası doğrulanamadı. Veri açıklamasında `atc_emb` ve `ord_emb` hazır ürün gömmeleri, `label` ise gerçekleşen kupon kullanımıdır. Örnek veri şemasında hazır müşteri–kupon tahmin skoru listelenmiyor. Ekipte ayrıca bulunan bir skor dosyası olup olmadığı Y01’de netleşecek. [Resmî depo](https://github.com/fengtong-xiao/DMBGN) · [Releases](https://github.com/fengtong-xiao/DMBGN/releases) · [Veri şeması](https://github.com/fengtong-xiao/DMBGN/tree/master/data) · [Deney not defteri](https://github.com/fengtong-xiao/DMBGN/blob/master/DMBGN_SIGKDD21-release.ipynb)

1. **Önce hazır skor.** Y01’de doğrulanmış, teklif anının veri kesimine uygun, aynı müşteriyle atanabilir kuponu eşleyen skorları içe aktarın.
2. **Koşullu sabit model.** Tam ağırlıklar, model yapılandırması, girdi eşlemeleri ve ön işleme ele geçerse küçük, bilinen bir örnekte tahmini doğrulayın. Müşteri profili, kupon koşulları, geçmiş kupon oturumları ve gereken ürün özelliklerini teklif anındaki veriyle oluşturun. Geçmiş oturumların teklif kesiminden önce bilinen olayları kullanılabilir. Hedef kuponun teklif sonrasındaki olayları ve gerçekleşen kullanım bilgisi girdiye alınmaz. Başarılı olursa sabit ağırlıkları ve kaynak sürümünü koşuyla ilişkilendirin. [DMBGN makalesi, §3](https://arxiv.org/html/2106.03356#S3)
3. **Demo yedeği.** Gerçek skor elde edilemediğinde demo şemasında açıkça etiketlenmiş temsili skorla akışı çalıştırın. Üç kaynak da yoksa aday skorsuz kalır. Skorsuz aday seçilemez.

21 Aralık kapsamı hazır skor aktarımını ve erişim koşulları sağlanırsa sabit modelle çıkarımı içerir. [Colab eğitim deneyi](../notebooks/kupon_kullanim_skoru.ipynb) resmî kodla graf ön eğitimi ve tam DMBGN eğitimini yürütür. Yayımlanan örnekle üretilen skor demo kaynağı olarak etiketlenir. Kaynak oturumu müşteri ve atanabilir kuponla eşleştiğinde AutoKDD için dışa aktarılabilir.
