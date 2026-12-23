# Canlı ortam

Ücretsiz katmanlarla üç parça:

| Parça | Nerede | Not |
|---|---|---|
| PostgreSQL | Supabase (ücretsiz, 500 MB) | Küçültülmüş kopya, yaklaşık 320 MB |
| Kupon paneli ve vitrin | Render (2 ücretsiz Docker web servisi) | Depodaki `Dockerfile`; 15 dk boşta kalınca uyur |
| DMBGN modeli | Sunum makinesi (yerel Compose) + Cloudflare geçici tüneli | Yaklaşık 1 GB bellek ister; ücretsiz sunuculara sığmaz |

Sırlar ve sunum şifreleri `deploy/canli.env` dosyasındadır; bu dosya git'e girmez.

## 1. Veritabanı: Supabase

1. Supabase'de yeni proje açın; bölge **Central EU (Frankfurt)**. Veritabanı şifresini not edin.
2. **Connect → Session pooler** bağlantı adresini alın (IPv4 uyumludur; Render doğrudan bağlantının IPv6 adresine ulaşamaz):
   `postgresql://postgres.<ref>:<şifre>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`
3. Yerel Compose veritabanı tam kurulu ve çalışırken (`docker compose up -d db`) proje kökünde:
   ```sh
   SUPABASE_DSN='postgresql://postgres.<ref>:<şifre>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres' sh deploy/supabase_yukle.sh
   ```
   Betik tam veritabanını geçici bir kopyaya alır, [veri_kucult.sql](veri_kucult.sql) ile küçültür, [test_kalintilari.sql](test_kalintilari.sql) ile geliştirme sırasında elle denenmiş kayıtları siler, [canli_hesaplar.sql](canli_hesaplar.sql) ile yerel hesapları kapatıp sunum hesaplarını açar ve dökümü Supabase'e yükler. Geçici kopya en sonda silinir.

## 2. Model: sunum makinesi ve tünel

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

## Sunumdan önce

1. Sunum makinesinde modeli ve tüneli başlatın (bölüm 2), yeni adresi Render'da panelin `VTYS_DMBGN_URL` değerine yazın.
2. Ücretsiz Render servisleri uyur. Sunumdan 5 dakika önce şu adresleri açın ve yanıt gelmesini bekleyin:

- `https://kupon-atolyesi-panel.onrender.com/durum`
- `https://kupon-atolyesi-vitrin.onrender.com/durum`

Panelde `/dmbgn/durum` `"hazir": true` göstermelidir. Supabase, 7 gün hiç kullanılmayan projeyi duraklatır; panelden **Restore** ile geri açılır.

## Yedek: yerel makine ve tünel

Canlı ortama ulaşılamazsa yerel Compose yığını iki geçici adresle açılabilir (hesap gerekmez):

```sh
docker compose up -d
docker run --rm --network host cloudflare/cloudflared:2026.12.1 tunnel --url http://127.0.0.1:8030   # panel
docker run --rm --network host cloudflare/cloudflared:2026.12.1 tunnel --url http://127.0.0.1:8031   # vitrin
```

Bu durumda panelin `/magaza` yönlendirmesi için `VTYS_VITRIN_URL` değeri vitrin tünelinin adresi olmalıdır.
