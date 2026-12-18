# Canlı DMBGN girdisi

`contracts/dmbgn-canli-girdi-v1.schema.json` ve `autokdd.canli_girdi`, ilerideki canlı tahmin için giriş doğrulamasıdır. Bu bileşenler model çalıştırmaz, veri kaynağı sağlamaz ve mevcut teklif akışını değiştirmez.

Canlı tahmin için seçilen müşteri ve kupona ait, teklif öncesi gerçek zaman damgalı profil ve sipariş istatistikleri, kupon geçmişi ve sepet/sipariş davranışları gereklidir. Müşteri, ürün, kupon ve kaynak model kimliklerinin birbirleriyle doğrulanması; kupon koşullarının güncel katalogla eşleşmesi de çağıran servisin sorumluluğudur. Eksik alanlar örnek değerlerle doldurulmamalıdır.

Mevcut DMBGN arşivinde profil, davranış ve ürün özellikleri bulunmaktadır; mevcut PostgreSQL aktarımı bunları henüz kapsamamaktadır. Arşivin olay sırası anonimdir ve gerçek teklif zamanı ile karşılaştırılamaz. Bu veriler, kaynak sırasını koruyan bir demo veya geçmiş oturumların tekrar puanlanması için kullanılabilir; bugünkü gerçek müşteri davranışı olarak sunulmamalıdır. Panelin şimdiki profil tablosu modelin tüm alanlarını ve davranış grafını içermez. Canlı çıkarım için uygun veri aktarımı, sabit ağırlıkları yükleyen servis ve geçmiş/graf oluşturma entegrasyonu hâlâ gereklidir.

Doğrulayıcı, eksik veya eğitim sözlüğünde bulunmayan alanları, geçersiz geçmiş kimliklerini ve teklif anına kadar bilinmeyen olayları reddeder. Bir veri sağlayıcısı `gecmis_tamam` ve `davranis_tamam` alanlarını yalnız gerçekten ilgili verileri doğruladıktan sonra işaretlemelidir.
