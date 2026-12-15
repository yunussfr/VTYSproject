# Kupon adayları ve PostgreSQL ilişkileri

[87 aday](../examples/b01/adaylar.csv) · [183 kupon eşleşmesi](../examples/b01/kuponlar.csv) · [ER diyagramını aç](er.svg)

## B01 aday havuzu

DMBGN arşivinin tamamında 62.068 kayıt, 4 kampanya ve 462 farklı kupon kimliği var. Kampanya, indirim ve minimum sepet tutarına göre grupladığımızda 320 kombinasyon oluşuyor. En az 30 kayıt içeren 87 grup, 60.686 kaydı (%97,8) kapsıyor. Eşik grup toplamına uygulanıyor. Örneğin C0 kampanyasında 50 birim sepete 5 birim indirim için 205 ve 211 numaralı kuponların 288 ve 14 kaydı birlikte sayılıyor.

CSV dosyalarını `kombinasyon_id` üzerinden birleştirin. Havuzda her kupon tek kombinasyona bağlı. Kaynak kimliklerini uygulama kimliklerinden ayrı tuttuk. Tutarlar [Y02](y01-y02.md) ile uyumlu XTS biriminde. Sıklık yalnızca demo havuzunu belirler. Ürün uygunluğu kaynakta yok. [Örnek partide](../examples/dmbgn_demo_parti.json) yalnızca 344 ve 319 numaralı kuponların kombinasyonları demo ürününe bağlı. Diğer ürün bağlarını B02 senaryosu belirleyecek. Tekliften önce aktiflik, tarih, bütçe, müşteri uygunluğu, atanabilirlik ve müşteri skoru kontrol edilir.

Python 3.11+ ve pandas bulunan ortamda proje kökünden çalıştırın. Betik arşivin SHA-256 değerini okumadan önce doğrular ve iki örnek eşleşmeyi denetler.

```bash
python scripts/b01.py artifacts/dmbgn/kdd_data.pkl.zip
```

## O01 ilişki modeli

![Kupon teklifinin kaynak kayıtlarından ödüle uzanan ilişkileri](er.svg)

Oklar üst kayıttan bağlı kayıtlara gider. Etiketler bir üst kayda kaç alt kayıt bağlanabileceğini gösterir. PK birincil anahtarı, FK yabancı anahtarı, soru işareti isteğe bağlı alanı gösterir. [Graphviz kaynağından](er.dot) yeniden üretmek için `dot -Tsvg docs/er.dot -o docs/er.svg` çalıştırın.

### O02 için bütünlük kuralları

- Demo ve kaynak verilerini ayrı PostgreSQL şemalarında tutun. Diyagram tek şemanın anahtarlarını gösterir. Aynı kaynak ve anonim kullanıcı kodu yalnız bir müşteriye bağlanır.
- Her deneme yeni bir AutoKDD koşusu açar. Satırın parti ve koşu kimlikleri aynı koşuya birlikte bağlanır. Parti içeriği değişirse denemeyi reddedin. Hataları koşuya bağlayın. Başarısız aktarımda aday satırlarını geri alın.
- Kampanya, indirim ve minimum sepet üçlüsü tekil olmalı. Tutarlar numeric(12,2) olmalı. Satırın ürün ve kupon bağları aynı kombinasyonu göstermeli. Kupon tablosunda (kupon_id, kombinasyon_id) çiftine benzersizlik kısıtı ekleyin.
- Skorsuz satır saklanabilir. Teklif için 0–1 aralığında geçerli bir skor gerekir. Teklif → skor → parti satırı yolu müşteriyi, ürünü, kuponu ve aktarım koşusunu belirler. Geçmiş teklifleri korumak için kullanılan satır ve skorları değiştirmeyin.
- İlk teklifin önceki kaydı yoktur. İkinci teklif aynı müşteri ve ürün için ret ve ayrı bir yeni teklif isteği gerektirir. Önceki teklif kimliği tekil olmalı. Sıra 1 veya 2 olabilir.
- Kabul, atama ve varsa ödül aynı işlemde yazılır. Atama ve ödülün birincil anahtarı teklif kimliğidir. Ödül atamaya bağlıdır. Gözlenen kullanım kabulden bağımsızdır ve bilinmiyorsa boş kalır.
