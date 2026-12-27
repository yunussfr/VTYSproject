# Model ve veri kurulumu

Yeni bir makinede, Compose çalışırken bir kez uygulanır.

## Özet

Compose çalışırken, sırayla:

1. **Model ve arşiv**: [Drive koşusundaki](https://drive.google.com/drive/folders/1FhGqxtz6ZYVibAd4GRibHRFXvhUTycDo) 8 koşu dosyasını `artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/` içine kopyalayın ve proje kökünde tek komutla kurulumu çalıştırın:
   ```sh
   python3 scripts/dmbgn_kur.py   # Windows'ta: python scripts/dmbgn_kur.py
   ```
   Betik; `kdd_data.pkl.zip` ve `artifacts/dmbgn/source/0ffe9f3001240389333d729ef50cb230f72cdc50/` altındaki 3 kaynak dosyasını (`DMBGN.py`, `VoucherGraphNet.py`, `util.py`) indirip SHA-256 ile doğrular, `dmbgn_postgresql.json` dosyasını üretir, `autokdd.dmbgn` ve `autokdd.dmbgn_kaynak` aktarımlarını yapar ve `dmbgn-model` servisini başlatır (elle adım adım yapmak için bkz. **DMBGN arşivini PostgreSQL’e aktarma**).
2. **Görünüm verisi**: **Vitrin süs verisi** bölümündeki iki komut (adlar ve internet bağlantısı olmadan da görünen ürün görselleri), ardından `docker compose up -d --build app vitrin`.
3. **3B harita**: `docker compose exec -T app python -m autokdd.uzay --limit 13150`.
4. İsteğe bağlı: `python3 scripts/vitrin_oynat.py` ile örnek alışveriş hareketleri.

`/dmbgn/durum` ve model puanlama ekranının üstündeki durum satırı arşivin ve modelin hazır olduğunu gösterir.

## DMBGN arşivini PostgreSQL'e aktarma

Compose kurulumu aday havuzu kataloğundaki 87 kombinasyonu `demo-urun-001` ürününe `dmbgn_demo` olarak bağlar. Her kombinasyondaki en sık görülen kupon, eşitlikte kupon kimliğiyle seçilir. Ürün bağı demo kataloğuna aittir.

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

## DMBGN ürünleri

Compose ilk kurulumda [DMBGN](https://github.com/fengtong-xiao/DMBGN/tree/master/data) `item_df` tablosundaki 164.917 tekil ürünü `vtysp.urunler` tablosuna yükler (`sql/009_dmbgn_urunler.sql`). Ürün kimliği `dmbgn-urun-<item_id>`, adı `Ürün <item_id>` olur. Kategori, marka ve fiyat seviyesi (1–7) kaynaktan gelir. Ürün, kupon oturumunda sepete eklendiği veya sipariş edildiği kaynak kuponun aday havuzu kombinasyonuna bağlanır. 164.499 ürün en az bir kombinasyona bağlıdır, toplam 655.598 bağ vardır. Vitrin ve panel, yalnız seçili müşteri için kaynak oturumu ve teklif öncesi davranış verisi bulunan kuponları sabit DMBGN ağırlıklarıyla yeniden puanlayarak teklif eder (`tur='sabit_dmbgn'`); uygun kaynak verisi olmayan ürünler için rastgele örnek skor üretilmez. Yükleme bir kez yapılır, sonraki `docker compose up` çalıştırmaları atlar.

Vitrin ürünleri aranabilir ve sayfalı bir ızgarada gösterir (`GET /urunler?ara=&sonra=`; müşteriye uygun kuponlu ürünler için `&musteri=<id>&yalniz_uygun=1`). Ürünler kupon sayısına göre (çoktan aza) sıralanır; sayfa imleci `kupon_sayisi|urun_id` biçimindedir. Görüntü adı, görseli ve fiyatı **Vitrin süs verisi** bölümündeki katalogdan gelir. Paneldeki ürün seçimi aramaya göre en fazla 50 ürün listeler.

`examples/dmbgn/` altındaki CSV dosyaları SHA-256 özeti doğrulanan kaynak arşivden yeniden üretilebilir:

```sh
curl -L -o artifacts/dmbgn/kdd_data.pkl.zip https://raw.githubusercontent.com/fengtong-xiao/DMBGN/master/data/kdd_data.pkl.zip
uv run --python 3.13 --with pandas --with numpy python -I scripts/dmbgn_urunler.py
```

## Vitrin görünüm verisi

DMBGN arşivindeki ürün ve müşteriler anonimdir ("Ürün 123", "Müşteri 45"). `scripts/vitrin_susleme.py` yalnız görünüm alanlarına gerçekçi adlar yazar: ürünlere Open Food Facts Türkiye kataloğundan ad, müşterilere TÜİK sıklıklı ad-soyad, nüfusa göre şehir, maskeli e-posta/telefon ve kaynak oturumlarından ilgi kategorisi. Kimlikler, kupon tutarları ve model girdileri değişmez. Ürün görseli, kategorisi ve fiyatı `panel/katalog.js` dosyasından ürün adına göre gösterilir. DMBGN aktarımlarından sonra çalıştırın:

```bash
docker compose run --rm -T --no-deps -v "$PWD/scripts:/work/scripts:ro" app python scripts/vitrin_susleme.py
```

Ürün görsellerini internet bağlantısı olmadan da görünmeleri için bir kez indirin (yaklaşık 22 MB, `vitrin/gorseller/`, git'e girmez; yeniden `docker compose up -d --build app vitrin` gerekir). İndirilmemişse görseller Open Food Facts'ten yüklenir:

```bash
python3 scripts/vitrin_susleme.py --gorseller vitrin/gorseller
```

DMBGN demografi alanları yalnız kod içerir; ekranda okunur karşılıklar gösterilir ve bunlar varsayımdır: cinsiyet 0 = kadın, 1 = erkek, default = belirtilmedi; yaş kodu 0 = belirtilmedi, 1–8 = yaş aralıkları (18 altı … 50 ve üzeri); alışveriş kodu -1 = belirtilmedi, 1–3 seyrek, 4–7 düzenli, 8–10 sık. Veritabanındaki kodlar değişmez.

Panelde gerçek hareket görünmesi için vitrin akışı otomatik oynatılabilir; betik veritabanına doğrudan yazmaz, vitrinin kullandığı istekleri gönderir (ürün görüntüleme, sepet, kupon kabul/ret, sipariş):

```bash
python3 scripts/vitrin_oynat.py            # dört örnek müşteriyle vitrine girer; --musteri eposta:kabul ... ile seçilebilir
```

Kaynaklar ve lisanslar: [scripts/vitrin_veri/KAYNAKLAR.md](../scripts/vitrin_veri/KAYNAKLAR.md). `--geri` eski adlara döndürür.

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

## Arşivlenmiş koşunun yeniden puanlanması

[Drive koşusundaki](https://drive.google.com/drive/folders/1FhGqxtz6ZYVibAd4GRibHRFXvhUTycDo) sabit ağırlıklar, graf dosyaları ve ön işleme bilgileri yerel `artifacts/dmbgn/` dizininde kullanılır. [Arşiv dizin yapısı](veri-kurulumu.md) doğrulandıktan sonra Docker Compose açıkken proje kökünde PowerShell ile çalıştırın.

```powershell
$parti = 'artifacts/dmbgn/dmbgn_runs/bebfb57bfab2da18/autokdd_dmbgn_replay_parti.json'
uv --no-cache run --offline --python 3.14 python -B scripts/dmbgn_replay.py --run bebfb57bfab2da18 --export-batch $parti
if ($LASTEXITCODE -eq 0) {
    Get-Content -Raw -Encoding utf8 -LiteralPath $parti |
        docker compose exec -T app python -m autokdd --dosya /dev/stdin
}
```

Yeniden puanlama 12.480 arşiv test oturumunu doğrular. İki adaylı prova partisinde ürün ve müşteri eşlemesi doğrulanmış skorlar, model koşusu kimliği ve orijinal arşiv kesimi vardır.
