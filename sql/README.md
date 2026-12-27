# SQL

| Yol | İçerik |
|---|---|
| `001`–`028_*.sql` | Sıralı şema geçişleri. `migrate.sql` hepsini doğru sırayla ve tekrar çalıştırılabilir biçimde uygular (Compose'daki `migrate` servisi). |
| `tables.sql` | Çekirdek tablolar (`001_init.sql` içinden yüklenir). |
| `urun_fiyatlari.csv` | Vitrin birim fiyatları (`021` yükler). |
| `urun_kategorileri.csv` | Ürün adı → kategori eşlemesi (`028` yükler). |
| `sorgular/` | Uygulamanın çalışırken okuduğu sorgular: teklif adayları, karar zinciri, atomik kabul, kupon geçmişi, DMBGN arşiv eşleşmesi. |
| `raporlar/` | `psql` ile elle çalıştırılan denetim raporları: parti özeti, koşu özeti, teklif geçmişi, kabul kontrolü. |
| `testler/` | Kendi değişikliklerini geri alan SQL testleri ve geçici PostgreSQL üzerinde çalıştıran `calistir.sh`. |

## Şemalar

- `vtysp`: uygulamanın operasyonel şeması (müşteriler, ürünler, kampanyalar, kuponlar, partiler, skorlar, teklifler, atamalar, puanlar, vitrin olayları, hesaplar). Veri modeli: [docs/veritabani.md](../docs/veritabani.md).
- `kaynak`: ham ve kayıpsız DMBGN veri seti (`016`) ile onun 3NF salt okunur görünümleri (`017`).

## Kurulum

Compose kullanmadan, boş bir veritabanında ve proje kökünden:

```sh
psql -X -v ON_ERROR_STOP=1 -d vtys -f sql/migrate.sql
```

`CREATE TABLE IF NOT EXISTS` mevcut tablolara eksik sütun eklemez; eski bir veritabanını yükseltirken `migrate.sql`'i değil, eksik geçişi tek başına uygulayın.

## Testler

Yerel veritabanına dokunmadan geçici PostgreSQL 17 üzerinde:

```sh
docker run --rm --network none --user postgres -v "$PWD/sql:/work/sql:ro" -v "$PWD/examples:/work/examples:ro" -w /work postgres:17 sh sql/testler/calistir.sh
```

[Şema testi](testler/sema_testi.sql) şema ayrımını, katalog sayılarını, geçerli satırları ve kısıt ihlallerinin reddini denetler. [Örnek parti testi](testler/ornek_parti_testi.sql) `examples/ornek_parti/` girdilerini geçici tablolarda sınar. Teklif sırası, kabulün atomikliği ve eşzamanlı istekler Python testlerindedir (`tests/`).

[Demo yüklemesi](002_demo.sql) 4 kampanya, 87 kombinasyon, 183 kupon, 1 müşteri ve 1 ürün içerir; kampanyalar aktif ve her biri 10.000 XTS bütçelidir.
