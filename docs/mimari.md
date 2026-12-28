# Mimari ve yetkilendirme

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

## Portlar

| Servis | Konteyner portu | Yerel makine portu (`.env`) | Erişim ve kullanım |
|---|---|---|---|
| `app` (kupon paneli) | `8030` | `127.0.0.1:${VTYS_PORT:-8030}` | Panel (`/`), kupon API uçları; `/magaza` isteği `VTYS_VITRIN_URL` adresine `302` ile yönlendirir |
| `vitrin` (mağaza vitrini) | `8031` | `127.0.0.1:${VTYS_VITRIN_PORT:-8031}` | Mağaza vitrini (`/magaza`); kupon modülüne Docker iç ağından `http://app:8030` üzerinden bağlanır |
| `db` (PostgreSQL) | `5432` | `127.0.0.1:${VTYS_DB_PORT:-55432}` | Yalnız yerel makineden DataGrip / `psql` bağlantısı |
| `dmbgn-model` (DMBGN) | `8040` | Dışarıya kapalı | Yalnız Docker iç ağında `http://dmbgn-model:8040` (`VTYS_DMBGN_URL`) |

Varsayılan portlar makinede doluysa `.env.example` temel alınarak `.env` dosyasında `VTYS_PORT`, `VTYS_VITRIN_PORT` veya `VTYS_DB_PORT` değiştirilebilir.

## Yetkilendirme

| Katman | Kim | Nasıl doğrulanır | Neye erişir |
|---|---|---|---|
| Panel girişi | Mağaza personeli | `POST /giris`, imzalı HttpOnly çerez (8 saat) | Panelin bütün ekranları ve uçları |
| Vitrin girişi | Müşteri | Vitrinin kendi `POST /giris` ucu, ayrı sırla imzalı çerez | Yalnız kendi profili, kuponları ve hareketleri |
| Mağaza anahtarı | Vitrin sunucusu | `Authorization: Bearer <mağaza>.<anahtar>` | Yalnız mağaza uçları: `/urunler`, `/urun`, `/magaza-teklifleri`, `/musteri-profil` (okuma), `/musteri-atamalari`, `/vitrin-sepet`, `/vitrin-siparisleri`, `/vitrin-olay`, `/vitrin-sepetten-cikar`, `/magaza-teklif-uret`, `/teklif`, `/hesabim` |

Vitrin sunucusu müşteri kimliğini oturumdan alır. Panel personeli kupon tanımlar ve seçili müşterinin kuponlarını, model tekliflerini ve kararlarını görür; kabul, ret ve **Yenisini iste** kararını müşteri vitrinde verir. Her iki uygulama aynı kararları ve atamaları kullanır.

**Kupon girişi** ekranında alıcıyı, ürünü ve aday kuponları seçip gönderin. Müşteri seçili değilken bir küme belirleyip **Kümeye kuponu tanımla** veya **Kayıtlı skorlarla değerlendir → Kabul Et** adımlarını kullanabilirsiniz. Yayınlanan küme kuponları, o kümedeki (`vtysp.musteri_kumesi`) tüm müşterilerin hesabında **Tanımlanan kuponlar** altında görünür. Küme kuponunu siparişte onaylayan müşteri kullanabilir (`vtysp.kume_teklif_kararlari`). **Tanımlanan kuponlar** panelde Genel bakış (yalnız görüntüleme), vitrinde müşteri profili ve ürün sayfasında bulunur. Vitrinde geçerli adaylar ayrı ayrı kabul veya reddedilebilir. **Yenisini iste** aynı ürünün diğer adayını öne çıkarır, kalmadığında puana uygun bir örnek teklif oluşturur. Alternatif yoksa mevcut kupon korunur. Kabul edilen kupon siparişte bir kez kullanılabilir.

Vitrin puanı her müşteride 50 ile başlar. Sonrasında tüm davranış puanları `vtysp.puan_kurallari` kataloğuna göre PostgreSQL tetikleyicileriyle otomatik ve yinelenmeye kapalı (idempotent) biçimde `vtysp.puan_hareketleri` defterine yazılır (canlı vitrin ve JSON veri yükleme dâhil): aktif her tam dakika +1, farklı ürüne ilk ziyaret +2, ilk sepete ekleme +4, ilk beğeni +5, sipariş +10 ve kuponlu sipariş +5 ek puan kazandırır. Kupon kabulü puan harcar (`vtysp.puan_harcamalari`). Vitrin üst çubuğundaki sayaç toplamı ve onu oluşturan satırları (adet × puan) gösterir. İlk iki örnek teklif 5 ve 10 TL indirimlidir. 25, 50, 75, 100 ve 150 puanda sırasıyla 15, 20, 30, 40 ve 60 TL indirim açılır. Her ürün için kullanılmamış en yüksek basamak önce sunulur. Örnekler 7 gün geçerlidir ve DMBGN tahminlerinden ayrı tutulur.

Tek tablo yeterlidir: `vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol, musteri_id)`. `rol` müşteri, personel veya mağazadır; müşteri hesabı `vtysp.kullanicilar` kaydına bağlıdır. Şifreler ve mağaza anahtarı tuzlu scrypt özetiyle saklanır (Python standart kitaplığı, ek bağımlılık yok); oturumlar sunucuda tutulmaz, HMAC ile imzalanmış çerezdir.

DMBGN'den aktarılan 13 bin müşterinin kaydı, geçmişi ve skorları vardır ama şifresi yoktur; gerçek bir mağazanın eski sistemden taşıdığı müşteriler gibi. Vitrine personel girer ve bu müşterilerden birini canlandırır.

## Giriş bilgilerini değiştirme

Bütün şifreler, mağaza anahtarı ve çerez sırları `.env` ile değiştirilir (`VTYS_PERSONEL_KULLANICI`, `VTYS_PERSONEL_SIFRE`, `VTYS_MAGAZA_ANAHTARI`, `VTYS_OTURUM_SIRRI`, `VTYS_VITRIN_SIRRI`); varsayılanlar yalnız yerel ders demosu içindir. Hesaplar elle de hazırlanabilir: `docker compose exec app python -m autokdd.hesap`.

Mağaza anahtarıyla doğrudan deneme (yerel kurulumda anahtar `local-demo-only-vitrin`):

```bash
curl -H 'Authorization: Bearer vitrin.<VTYS_MAGAZA_ANAHTARI>' -H 'X-Musteri-Kimligi: dmbgn-6777' \
     'http://127.0.0.1:8030/musteri-atamalari?musteri=dmbgn-6777'   # 200
curl -H 'Authorization: Bearer vitrin.<VTYS_MAGAZA_ANAHTARI>' -H 'X-Musteri-Kimligi: dmbgn-6777' \
     'http://127.0.0.1:8030/musteri-atamalari?musteri=dmbgn-3912'   # 403
```

Giriş denemeleri ve istekler dakika başına sınırlanır (`VTYS_LOGIN_RATE_LIMIT_PER_MIN`, `VTYS_RATE_LIMIT_PER_MIN`). Oturumlar PostgreSQL'de izlenir; çıkış, hesap silme ve şifre değişiminde hemen geçersiz olur. `VTYS_ENV=production` ile çerezler `Secure` olur ve zayıf ya da eksik sırlarla uygulama açılmaz.

## İki uygulamaya giriş

Panel (`:8030`) ve vitrin (`:8031`) ayrı portlarda çalışan iki bağımsız uygulamadır ve ayrı oturum çerezleri (`kupon_oturum` / `vitrin_oturum`) kullanır. Paneldeki `http://127.0.0.1:8030/magaza` bağlantısı da tarayıcıyı doğrudan `http://127.0.0.1:8031/magaza` adresine yönlendirir (`302`). Aynı tarayıcıda ikisi aynı anda açık kalabilir.

#### Panel: mağaza personeli

1. http://127.0.0.1:8030 adresini açın; oturum yoksa giriş sayfasına yönlendirilirsiniz.
2. E-posta `yonetici@kuponatolyesi.test`, şifre `local-demo-only` (veya örnek yönetici hesapları `admin1@ornek.test` / `admin2@ornek.test`, şifre `1234`).
3. Sol menüde **Müşteriler**, **Genel bakış**, **Kupon girişi**, **Kayıtlı adaylar** ve **Model tahminleri** ekranları açılır. Çıkış sol alttaki **Çıkış** düğmesindedir.

#### Vitrin: yönetici simülasyonu

http://127.0.0.1:8031/magaza giriş ekranı herkese açıktır; ancak içeriye yalnızca PostgreSQL `vtysp.hesaplar` tablosunda `personel` rolünde kayıtlı yöneticiler girebilir. Müşteri numarasıyla herkese açık etkinleştirme kapalıdır.

- Giriş sonrası yönetici, üst çubuktaki **Müşteri değiştir / Veri yükle** ekranından mevcut bir müşteriyi canlandırabilir, yeni simülasyon müşterisi oluşturabilir veya JSON dosyasıyla davranış verisi (`urun_goruntuleme`, `sepete_ekle`, `siparis_ver`) yükleyebilir.
- Her giriş ve müşteri değişimi PostgreSQL'de yeni bir `vtysp.vitrin_oturumlari` kaydı açar; yapılan hareketler (`vtysp.vitrin_olaylari`), profil değişiklikleri (`vtysp.oturum_profil_degisiklikleri`) ve canlı model girdileri (`vtysp.vitrin_model_girdileri`) bu oturuma bağlanır.

Hesap listesi: [kullanim.md](kullanim.md#yerel-hesaplar).
