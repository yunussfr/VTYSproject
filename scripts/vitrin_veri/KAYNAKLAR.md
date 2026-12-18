# Vitrin süs verisi kaynakları

Bu klasördeki veriler yalnız görünüm içindir; model girdilerine (kimlikler, kategori/marka kimlikleri, kupon tutarları) dokunmaz.

- `urunler.json`: [Open Food Facts](https://world.openfoodfacts.org) Türkiye ürünleri (ODbL, görseller CC BY-SA). Ad, marka, miktar ve ön yüz görseli kaynaktan alınır; kategori, Open Food Facts kategori etiketinden Türkçe ada çevrilir. Fiyat kaynakta yoktur: kategorinin TL/kg (veya TL/L) aralığından paket miktarına göre hesaplanır ve kategori alt/üst sınırıyla kırpılır.
- `adlar.json`: [mkozturk/trnames](https://github.com/mkozturk/trnames) (MIT) ad ve soyad sıklıkları. Kaynak ASCII büyük harflidir; Türkçe harfler [FrequencyWords](https://github.com/hermitdave/FrequencyWords) Türkçe sözcük listesi ve elle düzeltmelerle geri kazanılmıştır.
- `iller.json`: 81 il ve 2025 TÜİK nüfusu ([Vikipedi: Türkiye'nin illeri](https://tr.wikipedia.org/wiki/T%C3%BCrkiye%27nin_illeri)); müşteri şehirleri nüfusa göre ağırlıklı seçilir.

Katalog dosyası: `python3 scripts/vitrin_susleme.py --katalog-js panel/katalog.js`. Veritabanına uygulamak için: `docker compose run --rm -T --no-deps -v "$PWD/scripts:/work/scripts:ro" app python scripts/vitrin_susleme.py` (DMBGN aktarımlarından sonra; yeniden aktarım adları sıfırlarsa tekrar çalıştırın). `--geri` eski adlara döndürür.
