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

**Partiyi doğrula** düğmesi AutoKDD v1 JSON verisini yerel sunucunun `POST /autokdd/dogrula` adresine gönderir. Sunucu [B02 kataloğundaki](examples/b02/gecerli.json) beş ürün-kupon eşleşmesini, kampanya ve tutarları denetler. İlk indirimi 17 yaparak satır hatasını deneyebilirsiniz. Düzeltip doğruladıktan sonra partiyi JSON olarak indirebilirsiniz. Yeni müşteri kodu ve parti bellekte kalır. PostgreSQL'e kalıcı aktarım ve müşteri kaydı Y03 kapsamında bekliyor.

Testler için `python -m unittest discover -s tests` çalıştırın.
