# Kupon Atölyesi · Tasarım sistemi

Panel (`/`) ve mağaza vitrini (`/magaza`) bu kurallara göre tasarlanır. Kaynak: UI/UX Pro Max kuralları (erişilebilirlik → etkileşim → performans → stil → yerleşim sırası). Değerler `panel/style.css` başındaki `:root` değişkenlerinde tanımlıdır. Bileşenler ham renk yerine bu değişkenleri kullanır.

## Ürün ve stil

| | Panel | Vitrin |
|---|---|---|
| Ürün tipi | İç operasyon aracı (kupon yönetimi) | E-ticaret ürün sayfası |
| Stil | Minimalism & Swiss, flat yüzeyler, yoğun yerleşim | Aynı sistem, ürün görseli ve kupon öne çıkar |
| Yerleşim | Kenar çubuklu uygulama kabuğu (≥1024 px), mobilde üst çubuk + çekmece | Üst çubuk, katalog ızgarası, ürün sayfası |

## Renkler

| Değişken | Değer | Kullanım |
|---|---|---|
| `--color-primary` | `#0F6E56` | Ana eylem, seçili durum, bağlantı (beyazda 5,9:1) |
| `--color-primary-hover` | `#0B5A46` | Ana eylem üzerine gelme |
| `--color-primary-soft` | `#E6F3EE` | Seçili satır, rozet zemini |
| `--color-accent` | `#C2410C` | Vitrinde indirim vurgusu (beyazda 5,2:1) |
| `--color-bg` | `#F5F6F4` | Sayfa zemini |
| `--color-surface` | `#FFFFFF` | Kart ve tablo |
| `--color-text` | `#15201C` | Gövde metni |
| `--color-text-muted` | `#55625D` | İkincil metin (beyazda 6,1:1) |
| `--color-border` | `#DDE3DF` | Ayraç ve çerçeve |
| `--color-danger` | `#B42318` | Hata, ret |
| `--color-success` | `#067647` | Başarı, kabul |

Renk tek başına anlam taşımaz: durumlar ikon veya metinle de belirtilir.

## Tipografi

Inter (yoksa sistem sans-serif). Ölçek: 12 · 13 · 14 · 16 · 18 · 22 · 28 · 34. Gövde 15 px / 1,55. Mobilde form alanları 16 px. Başlık ağırlığı 650–700, gövde 400, etiket 550–600. Sayı sütunlarında `tabular-nums`.

## Boşluk, köşe, gölge

4 px ölçeği: 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48. Köşe: 6 (alan), 10 (kart), 14 (büyük kart), 999 (rozet). Gölge iki kademe: `--shadow-sm` kartlar, `--shadow-lg` diyalog ve açılır menü.

## Etkileşim

- Dokunma hedefi en az 44 px (yoğun tablo düğmeleri 36 px, 8 px aralık).
- Odak halkası her etkileşimli öğede görünür: 2 px `--color-primary`, 2 px boşluk.
- Geçişler 150–200 ms, yalnız `opacity`/`transform`/renk. `prefers-reduced-motion` açıkken kapatılır.
- Her ekranda tek ana eylem. İkincil eylemler kenarlıklı, tehlikeli eylemler kırmızı ve ayrı.
- Gönder düğmesi önceden pasif bırakılmaz; eksik varsa tıklayınca ne yapılacağı söylenir. İstek sürerken pasif olur.
- Boş durumlar ne olduğunu ve sıradaki adımı söyler.
- Teknik kimlikler (parti, koşu, teklif) "Teknik ayrıntılar" altında kalır.

## Bilgi mimarisi (panel)

Neredeyse her şey seçili müşteriye bağlıdır. Seçili müşteri üst bağlam çubuğunda her ekranda görünür.

1. **Müşteriler**: liste (varsayılan) veya 3B harita ile arama ve seçim, yeni müşteri.
2. **Genel bakış**: profil, özet sayılar, kabul edilen teklifler, vitrin hareketleri.
3. **Kupon girişi**: 1) ürün ve teklif günü, 2) katalogdan kupon seçimi, 3) adaylar ve kaydetme, sonuç ve teklif akışı.
4. **Kayıtlı adaylar**: kaydedilmiş partiler ve teklif akışı.
5. **Model tahminleri**: DMBGN özet, tahmin tablosu, teklif akışı.

Her ekranın adresi vardır: `/#/<ekran>?musteri=<kod>` paylaşılabilir ve geri tuşu çalışır.

## Bilgi mimarisi (vitrin)

`/magaza` katalog, `/magaza?urun=<kimlik>` ürün sayfası, `/magaza?hesap=1` hesabım. Arama üst çubukta. Ürün sayfasında görsel ve kupon yan yana (mobilde alt alta, kupon görselin hemen altında).
