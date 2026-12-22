# Kupon Atölyesi (VTYSproject)

Veritabanı Yönetim Sistemleri dersi projesi: PostgreSQL üzerinde çalışan, AutoKDD veri sözleşmesiyle beslenen ve DMBGN modeliyle kişiye özel kupon öneren bir kupon modülü ile bu modülü kullanan örnek bir mağaza vitrini.

[21 Aralık sunum rehberi ve SQL kanıtları](docs/y07.md) · [Sunum hesapları](docs/sunum-hesaplari.md) · [Görev durumu](docs/tally.md)

## Hızlı başlangıç

Docker Compose v2 gerekir. Proje kökünde:

```sh
docker compose up -d --build
docker compose ps -a
```

`migrate` servisi şemayı kurar ve `Exited (0)` ile biter; ardından `db`, `app`, `vitrin` ve `dmbgn-model` sağlıklı (`healthy`) görünür. İki uygulama açılır, ikisi de yalnız bu makineden erişilebilir:

| Uygulama | Adres | Kim kullanır |
|---|---|---|
| Kupon paneli (kupon modülü) | http://127.0.0.1:8030 | Yönetici / personel |
| Mağaza vitrini (simülasyon) | http://127.0.0.1:8031/magaza | Yönetici (müşteri canlandırma) |

Model ağırlıkları ve DMBGN arşivi depoda yoktur. Kişiye özel kuponların, müşteri adlarının ve 3B haritanın görünmesi için yeni bir makinede bir kez **Sunum makinesini hazırlama** adımlarını uygulayın.

`docker compose down` servisleri durdurur, veriler yerel volume'da kalır. PostgreSQL DataGrip vb. için yalnız yerel makinede `127.0.0.1:55432` adresindedir (veritabanı ve kullanıcı `vtys`, şifre `local-demo-only`). Port çakışması olursa `.env` dosyasından `VTYS_PORT`, `VTYS_VITRIN_PORT` ve `VTYS_DB_PORT` değerleri değiştirilebilir (bkz. **Portlar**).

## İki tarafa giriş

Panel (`:8030`) ve vitrin (`:8031`) ayrı portlarda çalışan iki bağımsız uygulamadır ve ayrı oturum çerezleri (`kupon_oturum` / `vitrin_oturum`) kullanır. Paneldeki `http://127.0.0.1:8030/magaza` bağlantısı da tarayıcıyı doğrudan `http://127.0.0.1:8031/magaza` adresine yönlendirir (`302`). Aynı tarayıcıda ikisi aynı anda açık kalabilir.

### Panel: mağaza personeli

1. http://127.0.0.1:8030 adresini açın; oturum yoksa giriş sayfasına yönlendirilirsiniz.
2. E-posta `yonetici@kuponatolyesi.test`, şifre `local-demo-only` (veya örnek yönetici hesapları `admin1@ornek.test` / `admin2@ornek.test`, şifre `1234`).
3. Sol menüde **Müşteriler**, **Genel bakış**, **Kupon girişi**, **Kayıtlı adaylar** ve **Model tahminleri** ekranları açılır. Çıkış sol alttaki **Çıkış** düğmesindedir.

### Vitrin: yönetici simülasyonu

http://127.0.0.1:8031/magaza giriş ekranı herkese açıktır; ancak içeriye yalnızca PostgreSQL `vtysp.hesaplar` tablosunda `personel` rolünde kayıtlı yöneticiler girebilir. Müşteri numarasıyla herkese açık etkinleştirme kapalıdır.

- Giriş sonrası yönetici, üst çubuktaki **Müşteri değiştir / Veri yükle** ekranından mevcut bir müşteriyi canlandırabilir, yeni simülasyon müşterisi oluşturabilir veya JSON dosyasıyla davranış verisi (`urun_goruntuleme`, `sepete_ekle`, `siparis_ver`) yükleyebilir.
- Her giriş ve müşteri değişimi PostgreSQL'de yeni bir `vtysp.vitrin_oturumlari` kaydı açar; yapılan hareketler (`vtysp.vitrin_olaylari`), profil değişiklikleri (`vtysp.oturum_profil_degisiklikleri`) ve canlı model girdileri (`vtysp.vitrin_model_girdileri`) bu oturuma bağlanır.

### Sunum hesapları

| Taraf | E-posta | Şifre | Açıklama |
|---|---|---|---|
| Panel / Vitrin | `yonetici@kuponatolyesi.test` | `local-demo-only` | Ana yönetici (`personel`) |
| Panel / Vitrin | `admin1@ornek.test` | `1234` | Örnek yönetici 1 (varsayılan canlandırma: Fatma Öztürk / `dmbgn-6777`) |
| Panel / Vitrin | `admin2@ornek.test` | `1234` | Örnek yönetici 2 (varsayılan canlandırma: Özlem Çelik / `dmbgn-3912`) |

Hesaplar `docker compose up` sırasında kendiliğinden açılır (`VTYS_DEMO_HESAPLARI=1`); elle yeniden açmak için `docker compose exec app python -m autokdd.hesap`.

## Sunum akışı

1. **Panel → Müşteriler → 3B harita**: müşteri kümeleri ve benzerlik bağları; Fatma Öztürk'e tıklayıp bilgi kartını gösterin.
2. **Vitrin**: Fatma Öztürk olarak girin, **Yalnız bana uygun kuponlu ürünler** süzgeciyle bir ürün açın ve **Kuponu göster**. Kupon, sabit DMBGN ağırlıklarıyla o anda puanlanır.
3. **Reddet → Başka Teklif İste → Kabul Et**, adedi sepet alt sınırına çıkarın, **Sipariş ver**. Üstü çizili fiyat ve ödenen tutar görünür; **Hesabım** altında Kuponlarım, Sepetim ve Siparişlerim güncellenir.
4. **Panel → Genel bakış**: aynı müşterinin kabul ettiği kupon ve vitrin hareketleri. **Model tahminleri**: modelin teklif sıralaması ve hangi kuponun gösterildiği.
5. **Panel → Kupon girişi** ekranını müşteri seçmeden açıp bir küme seçin. Kabul edilen küme teklifinin kupon geçmişinde göründüğünü kontrol edin.
6. Yetkilendirme: README'deki iki `curl` örneğiyle mağaza anahtarının yalnız kendi müşterisine eriştiğini (200 / 403) gösterin.

SQL kanıtları ve komut satırı adımları [sunum rehberindedir](docs/y07.md). Sunumdan önce panelde gerçek hareket birikmesi için `python3 scripts/vitrin_oynat.py` dört sunum hesabıyla vitrine girip alışveriş yapar.

## Sunum makinesini hazırlama (bir kez)

Compose çalışırken, sırayla:

1. **Model ve arşiv**: [Drive koşusundaki](https://drive.google.com/drive/folders/1FhGqxtz6ZYVibAd4GRibHRFXvhUTycDo) 8 koşu dosyasını `artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/` içine kopyalayın ve proje kökünde tek komutla kurulumu çalıştırın:
   ```sh
   python3 scripts/dmbgn_kur.py   # Windows'ta: python scripts/dmbgn_kur.py
   ```
   Betik; `kdd_data.pkl.zip` ve `artifacts/dmbgn/source/0ffe9f3001240389333d729ef50cb230f72cdc50/` altındaki 3 kaynak dosyasını (`DMBGN.py`, `VoucherGraphNet.py`, `util.py`) indirip SHA-256 ile doğrular, `dmbgn_postgresql.json` dosyasını üretir, `autokdd.dmbgn` ve `autokdd.dmbgn_kaynak` aktarımlarını yapar ve `dmbgn-model` servisini başlatır (elle adım adım yapmak için bkz. **DMBGN arşivini PostgreSQL’e aktarma**).
2. **Görünüm verisi**: **Vitrin süs verisi** bölümündeki iki komut (adlar ve internetsiz sunum için ürün görselleri), ardından `docker compose up -d --build app vitrin`.
3. **3B harita**: `docker compose exec -T app python -m autokdd.uzay --limit 13150`.
4. İsteğe bağlı: `python3 scripts/vitrin_oynat.py` ile örnek alışveriş hareketleri.

`/dmbgn/durum` ve model puanlama ekranının üstündeki durum satırı arşivin ve modelin hazır olduğunu gösterir.

## Davranış kümelerinin otomatik eğitimi

Eğitim servisini açmak ve yeni panel görünümünü yüklemek için proje kökünde çalıştırın.

```sh
docker compose --profile egitim up -d --build app vitrin uzay-egitim
docker compose logs --tail 20 uzay-egitim
```

**Müşteriler → 3B harita → Davranış kümeleri** görünümünde son eğitim zamanı, koşu numarası ve öğrenilen kümeler gösterilir. Model her müşteri için vitrindeki ürün görüntüleme, sepete ekleme ve sipariş olaylarını sayar. Bu üç sayının `log1p` dönüşümünden üç K-Means kümesi ve Öklid uzaklığına göre beş yakın komşu hesaplanır. İlk eğitim için en az üç farklı davranış profili gerekir. Henüz bu olaylardan biri kaydedilmemiş müşteriler listeden seçilebilir.

Haritadaki **Nokta sayısı** alanından bir sayı girilebilir veya 10'ar nokta eklenip çıkarılabilir. Kontrol, seçili görünümde konumu olan müşterilerle sınırlıdır ve eğitim kapsamını değiştirmez. **Eğitim verisi ve küme profilleri** bölümünde kayıtlı müşteriler arasından koşuya kaç kişinin girdiği ve öğrenilen küme merkezlerinin yaklaşık olay sayıları görülebilir. İkinci koşudan itibaren, küme numaraları yerine en yakın merkezler eşleştirilerek ortalama kayma hesaplanır.

Servis başlatıldığında ve varsayılan olarak her 300 saniyede bir eğitim girdisini kontrol eder. Aralık `.env` içindeki `VTYS_UZAY_EGITIM_ARALIGI` ile değiştirilebilir. Girdi değiştiğinde tüm veriyle yeniden eğitim yapılır. PostgreSQL, son başarılı görünümle birlikte koşu geçmişini, veri imzasını, öğrenilen merkezleri ve küme içi kare uzaklık toplamını (`inertia`) saklar. Servis yeniden başlatıldığında aynı veri imzası için yeni bir koşu açılmaz. Öğrenilen kümeler analiz görünümünde kullanılır. Kupon uygunluğu üyelik ve mevcut demo segmentlerine bağlıdır.

İki eğitimde öğrenilen merkezleri karşılaştırmak için son koşuları gösterin.

```sh
docker compose exec -T db psql -U vtys -d vtys -c "SELECT kosu_id, egitim_zamani, musteri_sayisi, merkezler, inertia FROM vtysp.davranis_kume_kosulari ORDER BY kosu_id DESC LIMIT 2"
```

## Mimari ve yetkilendirme

Kupon modülü gerçek bir mağazaya bağlanacak bir hizmet gibi çalışır. Compose'da panel (`app`), vitrin (`vitrin`), model servisi (`dmbgn-model`) ve PostgreSQL (`db`) ayrı konteynerlerdedir:

```
 Vitrin tarayıcısı ──(e-posta+şifre, vitrin_oturum çerezi)──▶ Vitrin :8031 (vitrin/__main__.py)
                                                                  │  Authorization: Bearer vitrin.<anahtar>
                                                                  │  X-Musteri-Kimligi: <oturumdaki müşteri>
                                                                  ▼
 Personel tarayıcısı ─(e-posta+şifre, kupon_oturum çerezi)──▶ Kupon modülü :8030 (panel/__main__.py) ──▶ PostgreSQL :5432
                                                                  │
                                                                  └─(iç ağ)──▶ dmbgn-model :8040
```

### Portlar

| Servis | Konteyner portu | Yerel makine portu (`.env`) | Erişim ve kullanım |
|---|---|---|---|
| `app` (kupon paneli) | `8030` | `127.0.0.1:${VTYS_PORT:-8030}` | Panel (`/`), kupon API uçları; `/magaza` isteği `VTYS_VITRIN_URL` adresine `302` ile yönlendirir |
| `vitrin` (mağaza vitrini) | `8031` | `127.0.0.1:${VTYS_VITRIN_PORT:-8031}` | Mağaza vitrini (`/magaza`); kupon modülüne Docker iç ağından `http://app:8030` üzerinden bağlanır |
| `db` (PostgreSQL) | `5432` | `127.0.0.1:${VTYS_DB_PORT:-55432}` | Yalnız yerel makineden DataGrip / `psql` bağlantısı |
| `dmbgn-model` (DMBGN) | `8040` | Dışarıya kapalı | Yalnız Docker iç ağında `http://dmbgn-model:8040` (`VTYS_DMBGN_URL`) |

Varsayılan portlar makinede doluysa `.env.example` temel alınarak `.env` dosyasında `VTYS_PORT`, `VTYS_VITRIN_PORT` veya `VTYS_DB_PORT` değiştirilebilir.

### Yetkilendirme

| Katman | Kim | Nasıl doğrulanır | Neye erişir |
|---|---|---|---|
| Panel girişi | Mağaza personeli | `POST /giris`, imzalı HttpOnly çerez (8 saat) | Panelin bütün ekranları ve uçları |
| Vitrin girişi | Müşteri | Vitrinin kendi `POST /giris` ucu, ayrı sırla imzalı çerez | Yalnız kendi profili, kuponları ve hareketleri |
| Mağaza anahtarı | Vitrin sunucusu | `Authorization: Bearer <mağaza>.<anahtar>` | Yalnız mağaza uçları: `/urunler`, `/urun`, `/magaza-teklifleri`, `/musteri-profil` (okuma), `/musteri-atamalari`, `/vitrin-sepet`, `/vitrin-siparisleri`, `/vitrin-olay`, `/vitrin-sepetten-cikar`, `/magaza-teklif-uret`, `/teklif`, `/hesabim` |

Vitrin sunucusu müşteri kimliğini oturumdan alır. Panel personeli kupon tanımlar ve seçili müşterinin kuponlarını, model tekliflerini ve kararlarını görür; kabul, ret ve **Yenisini iste** kararını müşteri vitrinde verir. Her iki uygulama aynı kararları ve atamaları kullanır.

**Kupon girişi** ekranında alıcıyı, ürünü ve aday kuponları seçip gönderin. Müşteri seçili değilken bir küme belirleyip **Kümeye kuponu tanımla** veya **Kayıtlı skorlarla değerlendir → Kabul Et** adımlarını kullanabilirsiniz. Yayınlanan küme kuponları, o kümedeki (`vtysp.musteri_kumesi`) tüm müşterilerin hesabında **Tanımlanan kuponlar** altında görünür. Küme kuponunu siparişte onaylayan müşteri kullanabilir (`vtysp.kume_teklif_kararlari`). **Tanımlanan kuponlar** panelde Genel bakış (yalnız görüntüleme), vitrinde müşteri profili ve ürün sayfasında bulunur. Vitrinde geçerli adaylar ayrı ayrı kabul veya reddedilebilir. **Yenisini iste** aynı ürünün diğer adayını öne çıkarır, kalmadığında puana uygun bir örnek teklif oluşturur. Alternatif yoksa mevcut kupon korunur. Kabul edilen kupon siparişte bir kez kullanılabilir.

Vitrin puanı müşteri başına bir kez rastgele 1–100 arasında başlar. Sonrasında tüm davranış puanları `vtysp.puan_kurallari` kataloğuna göre PostgreSQL tetikleyicileriyle otomatik ve yinelenmeye kapalı (idempotent) biçimde `vtysp.puan_hareketleri` defterine yazılır (canlı vitrin ve JSON veri yükleme dâhil): aktif her tam dakika +1, farklı ürüne ilk ziyaret +2, ilk sepete ekleme +4, ilk beğeni +5, kupon kabul +3, sipariş +10 ve kuponlu sipariş +5 ek puan kazandırır. Puan harcanmaz; vitrin üst çubuğundaki canlı sayaçtan anlık izlenir. İlk iki örnek teklif 5 ve 10 TL indirimlidir. 25, 50, 75, 100 ve 150 puanda sırasıyla 15, 20, 30, 40 ve 60 TL indirim açılır. Her ürün için kullanılmamış en yüksek basamak önce sunulur. Örnekler 7 gün geçerlidir ve DMBGN tahminlerinden ayrı tutulur.

Tek tablo yeterlidir: `vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol, musteri_id)`. `rol` müşteri, personel veya mağazadır; müşteri hesabı `vtysp.kullanicilar` kaydına bağlıdır. Şifreler ve mağaza anahtarı tuzlu scrypt özetiyle saklanır (Python standart kitaplığı, ek bağımlılık yok); oturumlar sunucuda tutulmaz, HMAC ile imzalanmış çerezdir.

DMBGN'den aktarılan 13 bin müşterinin kaydı, geçmişi ve skorları vardır ama şifresi yoktur; gerçek bir mağazanın eski sistemden taşıdığı müşteriler gibi. Bu yüzden vitrinde **Hesabımı etkinleştir** adımı vardır (bkz. **İki tarafa giriş**).

### Giriş bilgilerini değiştirme

Bütün şifreler, mağaza anahtarı ve çerez sırları `.env` ile değiştirilir (`VTYS_PERSONEL_KULLANICI`, `VTYS_PERSONEL_SIFRE`, `VTYS_MAGAZA_ANAHTARI`, `VTYS_OTURUM_SIRRI`, `VTYS_VITRIN_SIRRI`); varsayılanlar yalnız yerel ders demosu içindir. Hesaplar elle de hazırlanabilir: `docker compose exec app python -m autokdd.hesap`.

Mağaza anahtarıyla doğrudan deneme:

```bash
curl -H 'Authorization: Bearer vitrin.local-demo-only-vitrin' -H 'X-Musteri-Kimligi: dmbgn-6777' \
     'http://127.0.0.1:8030/musteri-atamalari?musteri=dmbgn-6777'   # 200
curl -H 'Authorization: Bearer vitrin.local-demo-only-vitrin' -H 'X-Musteri-Kimligi: dmbgn-6777' \
     'http://127.0.0.1:8030/musteri-atamalari?musteri=dmbgn-3912'   # 403
```

Demo kapsamı dışında kalanlar: giriş denemesi sınırlama, oturum iptali (çerez süresi dolana kadar geçerlidir), etkinleştirmede SMS/e-posta doğrulaması ve HTTPS (`Secure` çerez bayrağı).

## Panel ekranları (B03)

Panel Compose ile açılır (http://127.0.0.1:8030). Compose dışında çalıştırmak için Python 3.11+ ile `python -m pip install -r panel/requirements.txt` ve `VTYS_DEMO_DSN='dbname=vtys' python -m panel`. Panelin sol menüsünde **Müşteriler**, **Genel bakış**, **Kupon girişi**, **Kayıtlı adaylar** ve **Model tahminleri** ekranları vardır. Seçili müşteri üst çubukta durur ve adres çubuğunda `?musteri=` olarak saklanır. **Müşteriler** ekranında ad soyad veya müşteri numarasıyla arayın ya da listeyi veya **3B harita** görünümünü kullanın (haritada nokta sayısı 300'er artırılıp azaltılır; boş yere tıklamak seçimi kaldırır). **Yeni müşteri** ve üst çubuktaki **Profili düzenle** profil formunu açar. **Genel bakış** profil alanlarını, DMBGN canlı girdi uyumunu, kabul edilen teklifleri ve vitrin hareketlerini gösterir.

**Kupon girişi** ekranında varsayılan seçenek **Müşterinin kendisine** olur. **Müşterinin kümesine** seçeneği kuponu kümenin tüm üyelerine sunar. **En güçlü bağlantısı olan kişiye** seçeneği kuponu müşteri haritasındaki en yüksek ağırlıklı bağın diğer ucundaki kişiye gönderir. Sunucu gönderim anında küme üyeliğini veya bağlantıyı yeniden kontrol eder. Kayıtlı bağı olmayan müşteride bağlantı seçeneği gönderime kapalıdır. Her müşteri kendi kararını verir. Yalnız kabul edilen kupon siparişte kullanılabilir.

Doğrudan tanımda `POST /kuponlar/hazirla` ürün ve hedef için en az iki seçenek hazırlar. Atanabilirlik, kampanya durumu, bütçe, devam eden tanımlar ve önceki kabuller kontrol edilir. `022_kupon_kapsami.sql` eksik ürünlere **Sepet İndirimi** kampanyasından 25 TL'ye 5 TL ve 60 TL'ye 10 TL seçeneklerini bağlar. Bu kodlar da dolduğunda aynı indirimler için sepet alt sınırı her turda 50 TL artar. Kampanya pasifse veya bütçesi yetersizse bu kurallar korunur. Ek seçenekler müşteriye kendiliğinden gönderilmez.

**Model tahminleri** seçili müşterinin kayıtlı tahminlerini ürün ve kayıt zamanına göre gösterir. Kayıt yoksa **Model tahmini yap** ile kuponları seçip **Tahmini hesapla ve kaydet** düğmesine basın. Model uygun DMBGN oturumlarını veya canlı sepet ve sipariş verilerini kullanır. Müşteri seçili değilken bir küme seçerek üyelerin ortalama kupon tahminlerini ve kayıtlı küme tekliflerini görebilirsiniz. Bugünkü küme değerlendirmesi o ana kadar kaydedilen puanları kullanır. Son geçerli günün ertesi 00.00 hariç bitiş zamanıdır.

**Kupon tanımları ve kararlar** tablosu seçili kişinin kendi kayıtlarını ve güncel kümesinin yayınlarını gösterir. Müşteri seçilmemişse tüm hedefler ve küme bazında karar sayıları görünür. `GET /kupon-gecmisi` kapsam filtresinden sonra son 100 kaydı döndürür. Kişisel kararlar `teklifler`, küme kararları `kume_teklif_kararlari` ve kabuller `atamalar` üzerinden izlenir. Küme kabulüyle oluşan kişisel atama tabloda ikinci kez gösterilmez.

Puanlamadan sonra aday kartları kullanım olasılığını, **Önerilen teklifleri göster** ise modelin tekliflerini skor sırasıyla ve her birinin durumunu (şu an müşteriye önerilen, sırada, gösterildi, müşteri kabul/ret etti) listeler; personel bu ekranda karar vermez. Kaydedilen partiler **Kayıtlı adaylar** ekranında kalır. Aday kartındaki sayı, aynı kombinasyonun `vtysp.atamalar` tablosunda kupon atanmış benzersiz müşteri sayısıdır. **Teknik ayrıntılar** altında SQL kanıtı için kimlikler ve **JSON indir** bulunur.

## Mağaza vitrini

[Mağaza vitrini](http://127.0.0.1:8031/magaza) ayrı bir uygulamadır (`vitrin/__main__.py`) ve katalogla açılır; katalog girişsiz gezilir, kupon, sepet ve sipariş giriş ister; giriş sayfası `?giris=1`, ürün sayfası `?urun=`, hesap sayfası `?hesap=1` adresindedir ve tarayıcının geri düğmesi çalışır. Vitrin, bir mağazanın ürün sayfasında mevcut teklif API’siyle kuponu nasıl gösterip müşteri kararını ve alışveriş davranışlarını kaydedebildiğini örnekler. Vitrin yalnız müşterinin göreceği alanları içerir: aranabilir ürün ızgarası (**Yalnız bana uygun kuponlu ürünler** süzgeciyle), ürün kartında **Sepete ekle** / **Sipariş ver** işlemleri, kupon teklifi ve **Hesabım** altında iletişim + demografi bilgileri, **Kuponlarım** (kullanılabilir / kullanıldı / süresi doldu), **Sepetim** ve **Siparişlerim**. Fiyat adet × birim fiyattır; kabul edilen kupon sepet alt sınırına ulaşınca üstü çizili fiyatla uygulanır. Vitrin indirimsiz toplamı gönderir, kupon modülü kuponun bu müşteriye ve ürüne ait, geçerli ve kullanılmamış olduğunu denetleyip indirimi kendisi düşer. Kuponlar üretildikleri gün geçerlidir ve bir kez kullanılır. Model skoru ve teknik kimlikler vitrinde gösterilmez. Hesap değiştirmek için sağ üstteki menüden çıkış yapıp başka hesapla girin. **Bilgilerimi düzenle** yalnız müşteriye açık iletişim ve demografi alanlarını değiştirir (`POST /hesabim`). Üyelik seviyesi ve mağaza notu paneldeki profil düzenleyicide kalır. Sipariş istatistikleri (`ortalama_sepet`, `alisveris_sikligi`, `toplam_siparis`, `indirimli_siparis_sayisi`, `en_yuksek_siparis`, `en_dusuk_siparis`) hiçbir formdan elle yazılmaz; DMBGN kaynak aktarımından ve vitrindeki gerçek sipariş (`siparis_ver`) hareketlerinden otomatik türetilir.

Vitrindeki ürün görüntüleme (`urun_goruntuleme`), sepete ekleme (`sepete_ekle`), sipariş (`siparis_ver`), kupon gösterimi, ret, başka teklif isteği ve kabul `vtysp.vitrin_olaylari` tablosuna gerçek zamanla yazılır (`POST /vitrin-olay`). Bu hareketler ve profil alanları `contracts/dmbgn-canli-girdi-v1.schema.json` sözleşmesiyle birebir uyumludur; müşterinin sözleşme hazır oluşu `GET /dmbgn/canli-girdi` üzerinden ve panelde görüntülenir. Panelde müşteri seçince **Genel bakış** ekranındaki **Vitrin hareketleri** bölümü son 50 hareketi gösterir (`GET /vitrin-hareketleri`).

## Vitrin süs verisi

DMBGN arşivindeki ürün ve müşteriler anonimdir ("Ürün 123", "Müşteri 45"). `scripts/vitrin_susleme.py` yalnız görünüm alanlarına gerçekçi adlar yazar: ürünlere Open Food Facts Türkiye kataloğundan ad, müşterilere TÜİK sıklıklı ad-soyad, nüfusa göre şehir, maskeli e-posta/telefon ve kaynak oturumlarından ilgi kategorisi. Kimlikler, kupon tutarları ve model girdileri değişmez. Ürün görseli, kategorisi ve fiyatı `panel/katalog.js` dosyasından ürün adına göre gösterilir. DMBGN aktarımlarından sonra çalıştırın:

```bash
docker compose run --rm -T --no-deps -v "$PWD/scripts:/work/scripts:ro" app python scripts/vitrin_susleme.py
```

Ürün görsellerini internetsiz sunum için bir kez indirin (yaklaşık 22 MB, `vitrin/gorseller/`, git'e girmez; yeniden `docker compose up -d --build app vitrin` gerekir). İndirilmemişse görseller Open Food Facts'ten yüklenir:

```bash
python3 scripts/vitrin_susleme.py --gorseller vitrin/gorseller
```

DMBGN demografi alanları yalnız kod içerir; ekranda okunur karşılıklar gösterilir ve bunlar varsayımdır: cinsiyet 0 = kadın, 1 = erkek; yaş seviyesi 0 = belirtilmemiş, 1–8 = yaş aralıkları (18 altı … 50 ve üzeri); alışveriş seviyesi 1–10 düşük/orta/yüksek. Veritabanındaki kodlar değişmez.

Sunum öncesi panelde gerçek hareket görünmesi için vitrin akışı otomatik oynatılabilir; betik veritabanına doğrudan yazmaz, vitrinin kullandığı istekleri gönderir (ürün görüntüleme, sepet, kupon kabul/ret, sipariş):

```bash
python3 scripts/vitrin_oynat.py            # dört sunum hesabıyla vitrine girer; --musteri eposta:kabul ... ile seçilebilir
```

Kaynaklar ve lisanslar: [scripts/vitrin_veri/KAYNAKLAR.md](scripts/vitrin_veri/KAYNAKLAR.md). `--geri` eski adlara döndürür.

## DMBGN ürünleri

Compose ilk kurulumda [DMBGN](https://github.com/fengtong-xiao/DMBGN/tree/master/data) `item_df` tablosundaki 164.917 tekil ürünü `vtysp.urunler` tablosuna yükler (`sql/009_dmbgn_urunler.sql`). Ürün kimliği `dmbgn-urun-<item_id>`, adı `Ürün <item_id>` olur. Kategori, marka ve fiyat seviyesi (1–7) kaynaktan gelir. Ürün, kupon oturumunda sepete eklendiği veya sipariş edildiği kaynak kuponun B01 kombinasyonuna bağlanır. 164.499 ürün en az bir kombinasyona bağlıdır, toplam 655.598 bağ vardır. Vitrin ve panel, yalnız seçili müşteri için kaynak oturumu ve teklif öncesi davranış verisi bulunan kuponları sabit DMBGN ağırlıklarıyla yeniden puanlayarak teklif eder (`tur='sabit_dmbgn'`); uygun kaynak verisi olmayan ürünler için rastgele örnek skor üretilmez. Yükleme bir kez yapılır, sonraki `docker compose up` çalıştırmaları atlar.

Vitrin ürünleri aranabilir ve sayfalı bir ızgarada gösterir (`GET /urunler?ara=&sonra=`; müşteriye uygun kuponlu ürünler için `&musteri=<id>&yalniz_uygun=1`). Ürünler kupon sayısına göre (çoktan aza) sıralanır; sayfa imleci `kupon_sayisi|urun_id` biçimindedir. Görüntü adı, görseli ve fiyatı **Vitrin süs verisi** bölümündeki katalogdan gelir. Paneldeki ürün seçimi aramaya göre en fazla 50 ürün listeler.

`examples/dmbgn/` altındaki CSV dosyaları SHA-256 özeti doğrulanan kaynak arşivden yeniden üretilebilir:

```sh
curl -L -o artifacts/dmbgn/kdd_data.pkl.zip https://raw.githubusercontent.com/fengtong-xiao/DMBGN/master/data/kdd_data.pkl.zip
uv run --python 3.13 --with pandas --with numpy python -I scripts/dmbgn_urunler.py
```

## DMBGN arşivini PostgreSQL’e aktarma

Compose kurulumu B01 kataloğundaki 87 kombinasyonu `demo-urun-001` ürününe `dmbgn_demo` olarak bağlar. Her kombinasyondaki en sık görülen kupon, eşitlikte kupon kimliğiyle seçilir. Ürün bağı demo kataloğuna aittir.

Drive klasöründe yalnızca 8 koşu dosyası (`dmbgn_best.pt`, `dmbgn_latest.pt`, `uvg.pt`, `uvg_latest.pt`, `uvg_history_embeddings.pt`, `metrikler.json`, `on_isleme.json`, `test_skorlari.csv`) bulunur; `dmbgn_postgresql.json` yerelde üretilir ve `dmbgn-model` servisi için `kdd_data.pkl.zip` ile 3 DMBGN kaynak dosyası (`DMBGN.py`, `VoucherGraphNet.py`, `util.py`) gerekir.

### Tek komutla kurulum (önerilen)

Drive'daki 8 koşu dosyasını `artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/` dizinine koyduktan sonra, Compose çalışırken proje kökünde çalıştırın (ek Python paketi veya `uv` gerekmez):

```sh
python3 scripts/dmbgn_kur.py   # Windows'ta: python scripts/dmbgn_kur.py
```

### Adım adım kurulum

1. **Koşu dosyaları**: Drive klasöründeki 8 dosyayı `artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/` dizinine yerleştirin.
2. **Kaynak dosyaları ve veri arşivi**: `artifacts/dmbgn/kdd_data.pkl.zip` ile `artifacts/dmbgn/source/0ffe9f3001240389333d729ef50cb230f72cdc50/` altındaki `DMBGN.py`, `VoucherGraphNet.py` ve `util.py` dosyalarını indirip SHA-256 ile doğrulayın:
   ```sh
   python3 scripts/dmbgn_kur.py --sadece-dosyalar
   ```
3. **Arşiv JSON üretimi (`dmbgn_postgresql.json`)**:
   ```sh
   docker compose run --rm -T --no-deps \
     -v "$PWD/artifacts/dmbgn:/model-data:ro" -v "$PWD/scripts:/work/scripts:ro" \
     app python -B /work/scripts/dmbgn_archive.py --root /model-data --run bebfb57bfab2da18 --output - \
     > artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/dmbgn_postgresql.json
   ```
4. **Arşiv müşterileri ve doğrulanmış skorlar (`autokdd.dmbgn`)**:
   ```sh
   docker compose run --rm -T --no-deps -v "$PWD/artifacts/dmbgn:/model-data:ro" \
     app python -m autokdd.dmbgn --dosya /model-data/dmbgn_runs/bebfb57bfab2da18/dmbgn_postgresql.json
   ```
5. **Ham kaynak tabloları ve müşteri profilleri (`autokdd.dmbgn_kaynak`)**: 62.068 kupon oturumu, 1.118.593 davranış ve 286.735 ürün özelliğini `kaynak` şemasına (`sql/016_kaynak_dmbgn_ham.sql`) aktarır ve `vtysp.musteri_profilleri` ile `vtysp.urunler.magaza_id` alanlarını eşitler:
   ```sh
   docker compose run --rm -T --no-deps -v "$PWD/artifacts/dmbgn:/model-data:ro" \
     app python -m autokdd.dmbgn_kaynak --dosya /model-data/kdd_data.pkl.zip
   ```
6. **Model servisini başlatma**:
   ```sh
   docker compose up -d --force-recreate dmbgn-model
   ```

İçe aktarma kaynak müşteri kimliği eşlemesini ve önceden verilmiş uygulama kimliklerini korur. Skor, kaynak kuponu ve koşulları katalogla birebir eşleşirse eklenir. Kaynak oturum ve anonim arşiv kesimi her skorla saklanır. Panelde **Müşteriler** ekranından müşteri seçin; tahminler **Model tahminleri** ekranında görünür. Bir kuponun birden fazla skoru varsa teklif sıralaması en son uygun kaynak kesimindeki skoru kullanır.

Compose içindeki `dmbgn-model` servisi sabit ağırlıkları (`bebfb57bfab2da18`) CPU üzerinde doğrulanmış SHA-256 özetleriyle yükler. Panel (`POST /dmbgn/teklif-uret`, `GET /dmbgn/uygun-kuponlar`) ve vitrin (`POST /magaza-teklif-uret`, `GET /magaza-teklifleri`) seçili müşterinin yalnız teklif öncesi davranışı bulunan uygun kaynak oturumlarını canlı olarak yeniden puanlar (`tur='sabit_dmbgn'`). Servis ve arşiv durumu `GET /dmbgn/durum` adresinden izlenir (varsayılan bağlantı zaman aşımı 1 sn, `VTYS_DMBGN_STATUS_TIMEOUT` ile değiştirilebilir).

## DMBGN ağırlıklarından model skoru

[Drive koşusundaki](https://drive.google.com/drive/folders/1FhGqxtz6ZYVibAd4GRibHRFXvhUTycDo) sabit ağırlıklar, graf dosyaları ve ön işleme bilgileri yerel `artifacts/dmbgn/` dizininde kullanılır. [Arşiv dizin yapısı](docs/y01-y02.md#yerel-çalıştırma) doğrulandıktan sonra Docker Compose açıkken proje kökünde PowerShell ile çalıştırın.

```powershell
$parti = 'artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/autokdd_dmbgn_replay_parti.json'
uv --no-cache run --offline --python 3.14 python -B scripts/dmbgn_replay.py --run bebfb57bfab2da18 --export-batch $parti
if ($LASTEXITCODE -eq 0) {
    Get-Content -Raw -Encoding utf8 -LiteralPath $parti |
        docker compose exec -T app python -m autokdd --dosya /dev/stdin
}
```

Yeniden puanlama 12.480 arşiv test oturumunu doğrular. İki adaylı prova partisinde ürün ve müşteri eşlemesi doğrulanmış skorlar, model koşusu kimliği ve orijinal arşiv kesimi vardır.

## Testler

Birim ve PostgreSQL testleri, Compose içinde ayrı bir `vtys_test` veritabanında:

```sh
docker compose exec -T db psql -U vtys -d vtys -X -c "DROP DATABASE IF EXISTS vtys_test" -c "CREATE DATABASE vtys_test"
docker compose run --rm -T -e PGDATABASE=vtys_test migrate
docker compose run --rm -T --no-deps -v "$PWD:/src:ro" -w /src -e PYTHONDONTWRITEBYTECODE=1 \
  -e VTYS_TEST_DSN="host=db dbname=vtys_test user=vtys password=local-demo-only" app python -m unittest discover -s tests
node tests/test_offer_card.cjs
```

### Tarayıcı testleri (Playwright)

`e2e/` klasöründeki testler çalışan Compose yığınına (panel `http://127.0.0.1:8030`, vitrin `http://127.0.0.1:8031`) bağlanır; `e2e/giris.setup.ts` önce personel ve Fatma Öztürk olarak giriş yapar, her test masaüstü ve mobil görünümde koşar:

```bash
npm install
npx playwright install chromium   # ilk seferde
npm run test:e2e
```

Veritabanına teklif yazan test varsayılan olarak atlanır; `VTYS_E2E_YAZ=1 npm run test:e2e` ile açılır. `.claude/agents/` altındaki Playwright planlayıcı, üretici ve onarıcı ajanları `.mcp.json` içindeki `playwright-test` sunucusunu kullanır; başlangıç testi `e2e/seed.spec.ts`, test planları `specs/` klasörüne yazılır.

## Yerel proje ekranı

Windows’ta `durum-paneli.cmd` dosyasına çift tıkla. Komut dosyası yeni skorları ve `docs/tally.md` değişikliklerini okuyup `durum.html` dosyasını günceller ve tarayıcıda açar. Terminalden yalnızca HTML’yi yenilemek için `uv --no-cache run --offline --python 3.14 python -B scripts/durum_paneli.py` komutunu kullan. Ekran ek Python paketi veya web sunucusu gerektirmez.

- [DMBGN skor kararı, AutoKDD veri sözleşmesi ve yerel komutlar](docs/y01-y02.md)
- [Proje planı](docs/phases.md) ve [ilerleme takibi](docs/tally.md)

- [B01 aday havuzu ve O01 ER diyagramı](docs/b01-er.md)
- [O02 PostgreSQL kurulumu ve testleri](sql/README.md)
- [B02 demo ve hata senaryoları](examples/b02/README.md)

## B04 örnek üretimi

Örnek üretici testler ve prova için `POST /autokdd/uret` üzerinden çalışır. Tohum 42 ve sürüm `b04-v1` ile aynı anonim müşteri için 18 Aralık tarihli iki geçmiş aday ve 21 Aralık tarihli üç kahve seti kuponu üretilir. Skorlar temsilidir.

```powershell
$s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-RestMethod http://127.0.0.1:8030/giris -Method Post -WebSession $s -ContentType 'application/json' -Body '{"kullanici_adi":"yonetici@kuponatolyesi.test","sifre":"local-demo-only"}'
Invoke-RestMethod http://127.0.0.1:8030/autokdd/uret -Method Post -WebSession $s -ContentType 'application/json' -Body '{"tohum":42}'
```

Panel uçları personel oturumu ister; `python -m autokdd` komut satırı doğrudan veritabanına bağlandığı için girişten etkilenmez.

### PostgreSQL bağlantısı

Bağlantı tanımlanmazsa panel yalnız doğrulama ve indirme yapar. [O02 kurulumunu](sql/README.md) tamamlayıp B02 kataloğunu henüz yüklemediyseniz bir kez `psql -X -d vtys -f sql/003_b02.sql` çalıştırın. Ardından aynı veritabanına bağlanın.

```sh
VTYS_DEMO_DSN='dbname=vtys' python -m panel
```

Bu modda elle giriş ve üretici geçerli partileri otomatik kaydeder. Üretici geçmiş ve güncel partiyi tek işlemde yazar. Aynı içerik ve kimlikle yeniden deneme yeni koşu açar, satırları çoğaltmaz. Değişen içerik aynı kimlikle kabul edilmez. Elle giriş formu her gönderimde yeni bir parti kimliği üretir.

```sh
psql -X -d vtys -v veri_alani=vtysp -v parti_id=b04-v1-42-21 -f sql/b04_ozet.sql
```

Test için yalnız 001, 002 ve 003 SQL dosyalarının uygulandığı **ayrı, temiz bir test veritabanı** kullanın. `VTYS_TEST_DSN='dbname=vtys_test' python -m unittest discover -s tests` test partileri ekler. Bu değişken verilmezse PostgreSQL testi atlanır.

## B05 ilk teklif ve karşı teklif

> Panel artık müşteri adına kabul veya ret yapmaz; panelde teklifler yalnız önizlenir. Aşağıdaki B05–B07 karar senaryoları vitrinde müşteri olarak ya da `python scripts/demo_o05.py` ile yürütülür. Teklif ve karşı teklif kuralları değişmedi.

Elle girişte kahve setinin A, B ve C kuponlarını adaylara ekleyip sırasıyla 64, 59 ve 55 örnek tahminlerini girin. **Bu kişiye teklif göster** A kuponunu seçer. **Reddet** mevcut kararı kaydeder. Uygun aday varsa **Başka Teklif İste** ile 250 TL sepete aynı indirimi veren B gösterilir. Her akışta en fazla bir karşı teklif vardır.

- [Aday sorgusu](sql/b05_adaylar.sql) seçili demo partisini, müşteriyi ve ürünü esas alır. Başarılı aktarım, kampanya durumu, bütçe, kuponun atanabilirliği, önceki atamalar, geçerlilik ve skor zamanları PostgreSQL'de denetlenir. Skorsuz satırlar elenir.
- [Sıralama](autokdd/teklif.py) yüksek skoru önceler. Ayrı maliyet alanı bulunmadığından eşit skorda indirim tutarı düşük olan kazanır. Son eşitlikler kombinasyon ve kupon kimliğine göre çözülür. Karşı teklifte aynı para biriminde en az bir koşul iyileşmeli ve diğer koşul kötüleşmemelidir.
- Demo saati partinin teklif kesiminde sabittir. PostgreSQL modunda teklif ve ret kayıtları bu saati kullanır. Önizlemede sabit demo kataloğunun kuponları aktif, atanabilir ve bütçesi yeterli kabul edilir. Önizleme geçmişi bellekte en fazla 128 teklif tutar.
- Skorsuz durumu denemek için bir örnek müşteri oluşturup skorları boş bırakın. Karşı teklifsiz ret için aynı müşteriyle **Demo ürünü** seçip 344 ve 319 kuponlarına sırasıyla 95 ve 80 girin. 319’un karşı teklif koşulu için sepet limiti yüksektir.

## B06 kupon kartı ve karar geçmişi

[Panelde](http://127.0.0.1:8030) B05’teki elle giriş senaryosunu kullanın. **Bu teklif akışının kararları** bölümünde gösterilen teklifleri ve kararları takip edin.

1. A teklifini reddedin ve **Başka Teklif İste** düğmesine basın. B kartında indirim 30 TL kalır. Minimum sepet 300 TL’den 250 TL’ye iner.
2. **Kabul Et** ile B’yi seçin. Karar geçmişinde A’nın reddi, yeni teklif isteği ve B’nin kabulü görünür. B kampanyası 10 puan verir. İlk teklifte A’yı kabul etmek ödülsüzdür.
3. Karşı teklif çıkmayan bir örnek için demo ürününde 344 ve 319 kuponlarını deneyin. 344 seçildiğinde 319 minimum sepeti yükselttiği için panel karşı teklif düğmesi yerine kuralı açıklar.

Önizleme, kararları geçici olarak tutar ve ödülü örnek olarak gösterir. PostgreSQL bağlantısında kabul, atama ve varsa ödül aynı işlemde kaydedilir. [Karar sorgusu](sql/b06_gecmis.sql) ekranda açık olan teklif zinciriyle sınırlıdır. Paneldeki kabul gerçek kupon kullanımı olarak sayılmaz.

## B07 kabulün doğrulanması

PostgreSQL modunda aynı teklif kimliğiyle yinelenen kabul önceki sonucu döndürür. [Kabul sorgusu](sql/b07_kabul.sql) kararı, tek kupon atamasını ve kampanyada tanımlıysa puan hareketini birlikte yazar. Reddedilen teklifler kabul edilemez. Önizlemede aynı davranış bellekte taklit edilir.

Kalıcı bir kabulden sonra **Teklif analizi ve karar geçmişi** bölümündeki teklif kimliğini kullanarak kayıtları sayın. Aşağıdaki komutta `TEKLIF_ID` yerine kimliği yazın.

```sh
psql -X -d vtys -v teklif_id=TEKLIF_ID -f sql/b07_kontrol.sql
```

| Senaryo | Karar | Atama | Ödül | Puan |
| --- | --- | ---: | ---: | ---: |
| B kuponu, eşzamanlı ve art arda kabul | kabul | 1 | 1 | 10 |
| A kuponu, eşzamanlı ve art arda kabul | kabul | 1 | 0 | 0 |
| Ödül yazımı sırasında hata | boş | 0 | 0 | 0 |

[B07 testleri](tests/test_b07.py) iki bağımsız bağlantı kullanır. İlk işlem tamamlanmadan ikinci bağlantının beklediğini PostgreSQL üzerinden denetler. Hata testi yalnızca kendi işlemi içinde ödül yazımını engelleyen geçici bir kısıt ekler. Geri alma sonrasında aynı teklif tekrar kabul edilir.

B04 bölümünde tarif edilen ayrı ve temiz test veritabanında, tabloların sahibiyle çalıştırın. Testler örnek kayıtlar ekler. `VTYS_TEST_DSN` verilmezse yalnız önizleme testi çalışır.

```sh
VTYS_TEST_DSN='dbname=vtys_test' python -m unittest discover -s tests -p test_b07.py -v
```

## O04 ortak entegrasyon testi

Linux ve yerel Docker ile proje kökünde `sh scripts/test_o04.sh` çalıştırın. [Kurulum ve test sonuçları](docs/o04.md) · [SQL kanıtı](docs/o04-sonuc.csv)

## Y03 parti aktarımı

Mevcut O02 ve B02 kurulumuna bir kez `psql -X -d vtys -f sql/004_autokdd.sql` uygulayın. AutoKDD demo alanında elle giriş, üretici ve DMBGN v1 partilerini işler. Girdi, aktarım koşusu ve satır hataları saklanır. Geçersiz başlıklar `vtysp.gecersiz_girdiler` tablosuna gider. Geçersiz satır içeren bir grup hiçbir aday, skor veya yeni müşteri bırakmaz.

[Arşiv örneği](examples/dmbgn_demo_parti.json) yalnız eşleşme içerir. Gerçek skorlu girdi için [Y01–Y02 dışa aktarımını](docs/y01-y02.md) kullanın. İşleyici arşiv eşleşmesini denetler, modeli yeniden çalıştırmaz. Skorsuz parti ve skorlu sürümü için farklı parti kimlikleri kullanın.

## Y04 komut satırı

Panelle aynı `VTYS_DEMO_DSN` bağlantısını ve Python ortamını kullanın. İlk komut dosyayı işler. İkinci komut depolanmış özgün girdiyi yeni koşu kimliğiyle yeniden işler.

```sh
python -m autokdd --dosya examples/b02/gecerli.json
python -m autokdd --parti b02-gecerli
```

Başarıda çıkış kodu 0, reddedilen partide 1, dosya veya bağlantı hatasında 2 olur. Aynı kimlikle değişmiş içerik gönderilirse özgün girdi korunur ve başarısız deneme kaydedilir.

## Y06 SQL ve sorgu günlükleri

Proje kökünde çalışan Compose servisleriyle aşağıdaki komutları kullanın.

```sh
docker compose exec -T db psql -X -U vtys -v veri_alani=vtysp -v parti_id=b02-gecerli < sql/koşu_ozeti.sql
docker compose exec -T db psql -X -U vtys -v veri_alani=vtysp -v parti_id=b02-gecerli -v urun_id=b02-urun < sql/teklif_gecmisi.sql
docker compose logs --tail 20 app
```

İlk sorgu her denemenin durumunu, satır sayılarını ve varsa satır hatalarını verir. İkinci sorgu henüz gösterilmeyen adayları da listeler. Tek bir kabulü incelemek için ikinci komuta yönlendirmeden önce `-v teklif_id=TEKLIF_ID` ekleyin. Aynı kimlikleri `veri_alani=kaynak` ile sorguladığınızda demo kayıtları dönmez.

SQL günlükleri sorgu adı, istek kimliği, milisaniye cinsinden süre, satır sayısı ve hata işareti içerir. CLI sonuç JSON’unu standart çıktıya, günlükleri standart hata akışına yazar.

## O03 panel ve CLI entegrasyonu

Çalışan Compose projesinde `python scripts/test_o03.py` komutu yerel demo kayıtları ekler. Elle gönderilen partiyi CLI ile tekrar işler, 31415 tohumu ile iki parti üretir ve hatalı ürün bağlantısını dener. SQL sonuçlarını kontrol eder. Her çalıştırmada yeni elle giriş kimlikleri kullanır. Aynı tohumla üretilen satırlar çoğalmaz.

15 Aralık provasındaki üretici partileri `b04-v1-31415-18` ve `b04-v1-31415-21` için koşu kimlikleri sırasıyla `4ed98918c49c4ab2941a3fa90b475479` ve `a0b0e40e9c4f432cbf90c3f6e418260b` idi. Yeni bir kurulumda komutun yazdırdığı kimlikleri kullanın.

## O05 uçtan uca prova

`python scripts/demo_o05.py` çalışan Compose panelinde yeni bir anonim müşteriyle üç temsili adayı kaydeder. Her çalıştırma ayrı bir demo partisi ekler. A (%64) reddedilir, B (%59) iki kez kabul edilir ve C (%55) gösterilmez. Betik karar zincirini, skor kaynağını, tek atamayı ve tek 10 puanlık ödülü SQL ile doğrular. Sunumda çıktıda yazan parti ve teklif kimliklerini kullanın.
