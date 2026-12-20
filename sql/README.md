# O02 PostgreSQL kurulumu

Müşteri profili ve vitrin olayları için model alanları artık doğrudan
[`007`](007_musteri_profilleri.sql) ve [`008`](008_vitrin_olaylari.sql) içinde tanımlanır.
Boş veritabanlarında ve 012'nin uygulandığı kurulumlarda `sql/migrate.sql` yeterlidir.
Bu tabloları içeren ancak 012'yi hiç çalıştırmamış eski bir veritabanını yükseltirken
önce 012'yi içeren önceki sürümün `sql/migrate.sql` dosyasını çalıştırın.
`CREATE TABLE IF NOT EXISTS` mevcut tablolara eksik sütunları eklemez.

Mağaza sepeti için mevcut demo veritabanına `sql/013_vitrin_sepet.sql` uygulanmalıdır;
`sql/migrate.sql` bu adımı içerir. Önceki sepet hareketleri sepetin güncel durumunu
göstermediğinden yeni tabloya otomatik aktarılmaz. Her sipariş tek ürün içindir ve
varsa sepetten o ürünün bir adedi düşülür.

Proje kökünde, boş bir geliştirme veritabanında ve UTF-8 istemciyle çalıştırın. İlk iki dosya tek seferliktir. Aynı şema veya örnek kayıtlar varsa işlem hata vererek geri alınır. Test dosyası kendi değişikliklerini geri alır.

```sh
psql -X -v ON_ERROR_STOP=1 -d vtys -f sql/001_init.sql -f sql/002_demo.sql -f sql/test_o02.sql
```

Yerel veritabanına dokunmadan geçici PostgreSQL 17 üzerinde doğrulamak için proje kökünde çalıştırın.

```sh
docker run --rm --network none --user postgres -v "$PWD/sql:/work/sql:ro" -v "$PWD/examples:/work/examples:ro" -w /work postgres:17 sh sql/test.sh
```

[ER modeli](../docs/b01-er.md) operasyonel proje şeması olan `vtysp` içinde kurulur (`sql/tables.sql` + `004..017`). `kaynak` şeması yalnızca ham, kayıpsız DMBGN veri setini ve onun 3NF salt okunur görünümlerini barındırır (`sql/016_kaynak_dmbgn_ham.sql`, `sql/017_sema_ayrimi_ve_nf.sql`).

[Demo yüklemesi](002_demo.sql) 4 kampanya, 87 kombinasyon, 183 kupon, 1 müşteri ve 1 ürün içerir. Kampanyalar örnek olarak aktif ve her biri 10.000 XTS bütçeli kabul edildi. Yalnızca 344 ve 319 atanabilir. İki kombinasyon demo ürününe bağlıdır. Kalıcı skor ve parti kayıtlarını Y03 aktaracak. Kampanya, tutarlar ve para birimi kombinasyon üzerinden okunur. Skorun model koşusu model_kosu_id alanına yazılır.

[Test](test_o02.sql) şema ayrımını, katalog sayılarını, iki geçerli satırı ve sekiz ihlalin reddini denetler. Teklif sırasının iş kuralları, kabulün atomikliği ve eşzamanlı istek testleri B05, B07 ve O04 kapsamındadır.
