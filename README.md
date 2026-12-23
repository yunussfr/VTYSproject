# Kupon Atölyesi

Veritabanı Yönetim Sistemleri dersi projesi. PostgreSQL üzerinde çalışan bir **kupon modülü** ve bu modülü kullanan örnek bir **mağaza vitrini**. Modül, müşterinin geçmiş alışveriş davranışından DMBGN modeliyle kuponu kullanma olasılığını hesaplar, en uygun kuponu teklif eder; kabul, ret, puan ve siparişleri PostgreSQL'de tutar.

> **Vitrin neden var?** Asıl ürün kupon modülüdür; tek başına yalnız bir panel ve API'dir. Bir mağazaya takıldığında nasıl çalıştığını göstermek için `vitrin/` altında, tanıdık bir e-ticaret sitesinin akışını taklit eden **örnek bir mağaza** yazdık: ürün kataloğu, arama, ürün sayfası, sepet, sipariş ve "Hesabım" sayfaları. Vitrin, gerçek bir mağazanın yapacağı gibi kupon modülüne yalnız sunucudan sunucuya, mağaza anahtarıyla bağlanır; ürün sayfasında kuponu gösterir, müşterinin kabul ya da ret kararını ve gezinme, sepete ekleme, sipariş hareketlerini modüle gönderir. Sunumda personel vitrine girip bir müşteriyi (ör. Fatma Öztürk) canlandırır; panelde aynı müşterinin hareketleri, model tahminleri ve kupon kararları anında görünür. Ürün adları, görselleri ve müşteri adları görünüm verisidir; kimlikler ve model girdileri gerçek DMBGN veri setinden gelir.

| | Adres |
|---|---|
| Kupon paneli (personel) | https://kupon-atolyesi-panel.onrender.com |
| Mağaza vitrini | https://kupon-atolyesi-vitrin.onrender.com/magaza |

Canlı ortamın giriş bilgileri sunumda verilir. Ücretsiz sunucular boşta uyuduğu için ilk açılış yaklaşık bir dakika sürebilir. Canlı ortamın kurulumu: [deploy/README.md](deploy/README.md).

## Mimari

```
Vitrin tarayıcısı ──▶ Vitrin (vitrin/)          ── mağaza anahtarı ──▶ Kupon modülü (panel/ + autokdd/) ──▶ PostgreSQL
                       katalog, sepet, sipariş                           │  teklif, kabul, puan, rapor            (vtysp, kaynak)
Personel tarayıcısı ───────────────────────────────────────────────────▶│
                                                                          └──▶ DMBGN model servisi (model_worker/)
```

- **Kupon modülü** (`panel/`, FastAPI): personel paneli ve kupon API'si. İş mantığı ve SQL `autokdd/` paketindedir.
- **Vitrin** (`vitrin/`, FastAPI): kupon modülüne gerçek bir mağaza gibi, sunucudan sunucuya mağaza anahtarıyla bağlanan ayrı uygulama.
- **Model servisi** (`model_worker/`, PyTorch): sabit DMBGN ağırlıklarıyla kupon kullanım olasılığı üretir.
- **PostgreSQL**: `vtysp` uygulama şeması; `kaynak` ham DMBGN veri seti ve onun 3NF görünümleri. Kurallar (puan, bütçe, tek kullanım, eşzamanlı kabul) veritabanında kısıt ve tetikleyicilerle korunur.

Ayrıntılar: [docs/mimari.md](docs/mimari.md) · Veri modeli ve ER diyagramı: [docs/veritabani.md](docs/veritabani.md)

## Klasörler

| Klasör | İçerik |
|---|---|
| `panel/` | Kupon modülü: FastAPI uygulaması (`app.py`, `routers/`), panel ve vitrin arayüzü (HTML/JS/CSS) |
| `vitrin/` | Mağaza vitrini uygulaması |
| `autokdd/` | İş mantığı: teklif, kabul, puan, müşteri, katalog, DMBGN eşleme, 3B müşteri haritası, hesaplar |
| `model_worker/` | DMBGN çıkarım servisi |
| `sql/` | Şema geçişleri (`001`–`026`, `migrate.sql`), uygulama sorguları (`sorgular/`), raporlar (`raporlar/`), SQL testleri (`testler/`) |
| `contracts/` | Veri sözleşmeleri (JSON Schema) |
| `examples/` | Örnek partiler, aday havuzu ve DMBGN ürün listeleri |
| `scripts/` | Veri hazırlama ve bakım betikleri (DMBGN kurulumu, vitrin görünüm verisi, akış oynatma) |
| `tests/`, `e2e/` | Python/PostgreSQL testleri ve Playwright tarayıcı testleri |
| `deploy/` | Canlı ortam: veri küçültme, Supabase yükleme, Render ayarları |
| `docs/` | Mimari, veritabanı, kullanım ve model notları |

## Yerelde çalıştırma

Docker Compose v2 gerekir. Proje kökünde:

```sh
docker compose up -d --build
```

`migrate` servisi şemayı kurup `Exited (0)` ile biter; `db`, `app`, `vitrin` ve `dmbgn-model` sağlıklı görünür.

| Uygulama | Adres | Giriş |
|---|---|---|
| Kupon paneli | http://127.0.0.1:8030 | `yonetici@kuponatolyesi.test` / `local-demo-only` |
| Mağaza vitrini | http://127.0.0.1:8031/magaza | aynı hesap (personel, müşteri canlandırır) |
| PostgreSQL | `127.0.0.1:55432`, veritabanı ve kullanıcı `vtys` | şifre `local-demo-only` |

Bu şifreler yalnız yerel kurulum içindir; `.env` ile değiştirilir (bkz. `.env.example`). Diğer yerel hesaplar: [docs/sunum-hesaplari.md](docs/sunum-hesaplari.md).

**Model ve veri (bir kez):** model ağırlıkları ve DMBGN arşivi boyutları nedeniyle depoda yoktur. Kişiye özel kuponlar, müşteri adları ve 3B harita için [docs/veri-kurulumu.md](docs/veri-kurulumu.md) adımlarını uygulayın; özetle:

```sh
python3 scripts/dmbgn_kur.py            # ağırlıkları doğrular, arşivi PostgreSQL'e aktarır, modeli başlatır
docker compose run --rm -T --no-deps -v "$PWD/scripts:/work/scripts:ro" app python scripts/vitrin_susleme.py
docker compose exec -T app python -m autokdd.uzay --limit 13150
```

## Kullanım

1. **Panel → Müşteriler → 3B harita:** müşteri kümeleri ve benzerlik bağları.
2. **Vitrin:** müşteri olarak bir ürün açın, **Kuponu göster**. Kupon o anda DMBGN ile puanlanır. **Reddet → Başka teklif iste → Kabul et**, ardından **Sipariş ver**.
3. **Panel → Genel bakış / Model tahminleri:** aynı müşterinin kararları, vitrin hareketleri ve modelin teklif sıralaması.
4. **Panel → Kupon girişi:** kişiye, kümeye ya da en güçlü bağlantıya kupon tanımlama.

Ekranların ve kuralların ayrıntısı: [docs/kullanim.md](docs/kullanim.md)

## Testler

```sh
sh tests/calistir.sh                                   # Python + PostgreSQL testleri ve teklif kartı testi
docker run --rm --network none --user postgres -v "$PWD/sql:/work/sql:ro" -v "$PWD/examples:/work/examples:ro" \
  -w /work postgres:17 sh sql/testler/calistir.sh    # yalnız SQL testleri
```

İki betik de testleri geçici bir veritabanında çalıştırır ve bitince siler; sunum veritabanına dokunmaz.

Tarayıcı testleri çalışan Compose yığınına bağlanır (`npm install`, `npx playwright install chromium`, `npm run test:e2e`). Veritabanına teklif yazan testler varsayılan olarak atlanır; `VTYS_E2E_YAZ=1` ile açılır.

## Bilinen sınırlar

- DMBGN modeli yaklaşık 1 GB bellek ister ve ücretsiz sunuculara sığmaz; canlı ortamda model sunum makinesinde çalışır, panel ona geçici bir tünelle bağlanır ([deploy/README.md](deploy/README.md)).
- Canlı ortam, ücretsiz katmana sığması için veritabanının küçültülmüş bir kopyasını kullanır: 3B haritadaki müşterilerin ham DMBGN geçmişi tutulur, diğerlerininki çıkarılır ([deploy/veri_kucult.sql](deploy/veri_kucult.sql)).
- Geçmiş siparişi olmayan müşterilerde DMBGN olasılıkları çok düşük çıktığı için canlı aday puanlamasında geçici bir ölçekleme vardır: [docs/dmbgn-kalibrasyonu.md](docs/dmbgn-kalibrasyonu.md).
- Ad, şehir, e-posta ve ürün görselleri görünüm verisidir (`scripts/vitrin_susleme.py`); kimlikler ve model girdileri DMBGN veri setinden gelir.
