# Canlı ortam

Ücretsiz katmanlarla üç parça:

| Parça | Nerede | Not |
|---|---|---|
| PostgreSQL | Supabase (ücretsiz, 500 MB) | Küçültülmüş kopya, yaklaşık 320 MB |
| Kupon paneli ve vitrin | Render (2 ücretsiz Docker web servisi) | Depodaki `Dockerfile`; 15 dk boşta kalınca uyur |
| DMBGN modeli | Yerel Compose yığını + Cloudflare geçici tüneli | Yaklaşık 1 GB bellek ister; ücretsiz sunuculara sığmaz |

Gizli anahtarlar `deploy/canli.env` dosyasında tutulur; bu dosya git'e girmez. Canlı giriş hesapları ana [README](../README.md#canlı-ortam-ve-hesaplar) dosyasındadır.

## 1. Veritabanı: Supabase

1. Supabase'de yeni proje açın; bölge **Central EU (Frankfurt)**. Veritabanı şifresini not edin.
2. **Connect → Session pooler** bağlantı adresini alın (IPv4 uyumludur; Render doğrudan bağlantının IPv6 adresine ulaşamaz):
   `postgresql://postgres.<ref>:<şifre>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`
3. Yerel Compose veritabanı tam kurulu ve çalışırken (`docker compose up -d db`) proje kökünde:
   ```sh
   SUPABASE_DSN='postgresql://postgres.<ref>:<şifre>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres' sh deploy/supabase_yukle.sh
   ```
   Betik tam veritabanını geçici bir kopyaya alır, [veri_kucult.sql](veri_kucult.sql) ile küçültür, [canli_hazirla.sql](canli_hazirla.sql) ile geliştirme sırasında elle denenmiş kayıtları siler, yerel hesapları kapatıp canlı giriş hesaplarını (`sunum1`, `sunum2`) açar ve dökümü Supabase'e yükler. Geçici kopya en sonda silinir.

## 2. Model: yerel makine ve tünel

DMBGN modeli PyTorch ile yaklaşık 1 GB bellek kullanır; Render'ın ücretsiz servisi 512 MB verir. Bu yüzden model, yerel Compose yığınındaki `dmbgn-model` servisinde çalışır ve Render'daki panel ona Cloudflare'in hesapsız geçici tüneliyle ulaşır:

```sh
docker compose up -d dmbgn-model
docker compose --profile tunel up -d model-tuneli
docker compose logs model-tuneli | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com'
```

Yazdırılan adres panelin `VTYS_DMBGN_URL` değeridir. Tünel her başlatıldığında yeni bir adres alır; adres değişince Render'da panelin bu değişkenini güncelleyin (Render servisi kendiliğinden yeniden başlatır). Yeni adresin DNS kaydının yayılması bir dakika kadar sürebilir. Tüneli kapatmak için `docker compose stop model-tuneli`.

## 3. Panel ve vitrin: Render

İki web servisi, ikisi de **Public Git repository** olarak bu depodan, **Docker** çalışma ortamı, **Free** plan, bölge **Frankfurt**. Ayarların tamamı [render.yaml](../render.yaml) içindedir (depo Render hesabına bağlıysa **Blueprint** olarak tek seferde de kurulabilir).

| Ayar | Panel | Vitrin |
|---|---|---|
| Ad | `kupon-atolyesi-panel` | `kupon-atolyesi-vitrin` |
| Docker Command | (boş) | `python -m vitrin` |
| Health Check Path | `/durum` | `/durum` |

Ortam değişkenleri (gizli değerler `deploy/canli.env` dosyasında):

| Değişken | Panel | Vitrin |
|---|---|---|
| `VTYS_ENV` | `production` | `production` |
| `VTYS_BIND` | `0.0.0.0` | `0.0.0.0` |
| `VTYS_PORT` / `VTYS_VITRIN_PORT`, `PORT` | `8030` | `8031` |
| `VTYS_WORKERS` | `1` | `1` |
| `VTYS_DB_POOL_MIN` / `VTYS_DB_POOL_MAX` | `1` / `4` | `1` / `4` |
| `VTYS_DEMO_DSN` | Supabase session pooler adresi | aynı |
| `VTYS_MAGAZA_ADI` | `vitrin` | `vitrin` |
| `VTYS_MAGAZA_ANAHTARI` | `canli.env` | aynı değer |
| `VTYS_OTURUM_SIRRI` | `canli.env` | – |
| `VTYS_VITRIN_SIRRI` | – | `canli.env` |
| `VTYS_PERSONEL_KULLANICI` / `VTYS_PERSONEL_SIFRE` | `canli.env` (sunum1) | – |
| `VTYS_DMBGN_URL` | Tünel adresi (`https://….trycloudflare.com`) | – |
| `VTYS_DMBGN_STATUS_TIMEOUT` | `5` | – |
| `VTYS_VITRIN_URL` | `https://kupon-atolyesi-vitrin.onrender.com` | – |
| `VTYS_KUPON_URL` | – | `https://kupon-atolyesi-panel.onrender.com` |

Herkese açık depodan kurulan servisler push ile kendiliğinden yenilenmez; **Manual Deploy → Deploy latest commit** kullanın.

Ücretsiz Render servisleri 15 dakika boşta kalınca uyur; ilk istekte yaklaşık bir dakikada uyanır. Supabase, 7 gün hiç kullanılmayan projeyi duraklatır; Supabase panelinden **Restore** ile geri açılır.

## 4. Sunum için örnek davranış (isteğe bağlı)

Vitrinde hiç hareketi olmayan müşteriler panelde boş görünür. `sunum_verisi_ekle.sql`, sunumda açılacak yaklaşık 400 müşteriye (tanıtılan müşteriler, panel listesinin ilk 100'ü, 3B haritanın ilk 300 noktası) uydurma görüntüleme, beğeni, sepet ve sipariş ekler. `sunum_verisi_geri_al.sql` yalnız bu kayıtları siler; sunumda yapılan gerçek hareketler kalır.

```sh
docker compose exec -T db psql -X -U vtys -d vtys < deploy/sunum_verisi_ekle.sql
docker compose exec -T db psql -X -U vtys -d vtys < deploy/sunum_verisi_geri_al.sql
```

Canlıda aynı dosyalar `psql "$SUPABASE_DSN"` ile çalıştırılır.
