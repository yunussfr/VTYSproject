# VTYSproject
vtys ( data manager system) Our project for the course, in which we use AutoKDD and PostgreSQL

## Yerel proje ekranı

Windows’ta `durum-paneli.cmd` dosyasına çift tıkla. Komut dosyası yeni skorları ve `docs/tally.md` değişikliklerini okuyup `durum.html` dosyasını günceller ve tarayıcıda açar. Terminalden yalnızca HTML’yi yenilemek için `uv --no-cache run --offline --python 3.14 python -B scripts/durum_paneli.py` komutunu kullan. Ekran ek Python paketi veya web sunucusu gerektirmez.

- [DMBGN skor kararı, AutoKDD veri sözleşmesi ve yerel komutlar](docs/y01-y02.md)
- [Proje planı](docs/phases.md) ve [ilerleme takibi](docs/tally.md)

- [B01 aday havuzu ve O01 ER diyagramı](docs/b01-er.md)
- [O02 PostgreSQL kurulumu ve testleri](sql/README.md)
- [B02 demo ve hata senaryoları](examples/b02/README.md)

## Kupon giriş paneli (B03)

Python 3.11 veya üstüyle proje kökünde çalıştırın.

```sh
python -m pip install -r panel/requirements.txt
python -m panel
```

[Yerel paneli açın](http://127.0.0.1:8030). İlk iki adayın temsili skorlarına 64 ve 59 yazın. Üçüncü aday için **Aday ekle** düğmesini kullanın. Skor boş bırakılabilir. Teklif saati Türkiye saatiyle 10.00 olarak alınır. Formda seçilen son geçerli günün ertesi 00.00 değeri sözleşmedeki hariç bitiş zamanıdır.

**Partiyi doğrula** düğmesi AutoKDD v1 JSON verisini yerel sunucunun `POST /autokdd/dogrula` adresine gönderir. Sunucu [B02 kataloğundaki](examples/b02/gecerli.json) beş ürün-kupon eşleşmesini, kampanya ve tutarları denetler. İlk indirimi 17 yaparak satır hatasını deneyebilirsiniz. Düzeltip doğruladıktan sonra partiyi JSON olarak indirebilirsiniz. PostgreSQL bağlantısı ayarlanmışsa geçerli elle girişler de demo şemasına yazılır.

Testler için `python -m unittest discover -s tests` çalıştırın.

## B04 örnek üretimi

Panelde **Örnek üret** düğmesine basın. Tohum 42 ve sürüm `b04-v1` ile aynı anonim müşteri için 18 Aralık tarihli iki geçmiş aday ve 21 Aralık tarihli üç kahve seti kuponu üretilir. Her parti ayrı bir v1 JSON dosyası olarak indirilebilir. Geçmiş kayıtları aday verisidir. Kabul veya kullanım sonucu içermez. Skorlar temsilidir. Tohum 42 için A, B, C skorları sırasıyla %53, %52, %69 olur. A → B karşı teklif akışını denemek için 1 kullanın (%85, %81, %67).

### PostgreSQL bağlantısı

Bağlantı tanımlanmazsa panel yalnız doğrulama ve indirme yapar. [O02 kurulumunu](sql/README.md) tamamlayıp B02 kataloğunu henüz yüklemediyseniz bir kez `psql -X -d vtys -f sql/003_b02.sql` çalıştırın. Ardından aynı veritabanına bağlanın.

```sh
VTYS_DEMO_DSN='dbname=vtys' python -m panel
```

Bu modda **Partiyi doğrula** ve **Örnek üret** geçerli partileri otomatik kaydeder. Üretici geçmiş ve güncel partiyi tek işlemde yazar. Aynı içerik ve kimlikle yeniden deneme yeni koşu açar, satırları çoğaltmaz. Değişen içerik aynı kimlikle kabul edilmez. Elle giriş formu her gönderimde yeni bir parti kimliği üretir.

```sh
psql -X -d vtys -v veri_alani=demo -v parti_id=b04-v1-42-21 -f sql/b04_ozet.sql
```

Test için yalnız 001, 002 ve 003 SQL dosyalarının uygulandığı **ayrı, temiz bir test veritabanı** kullanın. `VTYS_TEST_DSN='dbname=vtys_test' python -m unittest discover -s tests` test partileri ekler. Bu değişken verilmezse PostgreSQL testi atlanır.
