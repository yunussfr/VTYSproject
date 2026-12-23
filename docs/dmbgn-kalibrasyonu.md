# DMBGN canlı aday puanlaması: geçici kalibrasyon

## Mevcut Geçici Çözüm
- Konum: `autokdd/dmbgn_teklif.py` -> `preview_candidate_scores`
- Uygulanan geçici kural: Ham kalibre olasılık `20` ile çarpılır ve üst sınır `%90` (`0.90`) ile kısıtlanır (`min(prob * 20.0, 0.90)`).

## Neden Ham Çıktılar Çok Düşük (`%0,04` – `%0,9`) Geliyordu?
1. **Soğuk başlangıç (cold-start) profili**: Sipariş geçmişi olmayan (`siparis_sayisi = 0`, `toplam_tutar = 0`, `gecmis = []`) müşterilerde yoğun (dense) özelliklerin çoğu sıfır gider ve model taban olasılığı çok düşük üretir.
2. **Tek düğümlü davranış grafı**: Canlı önizlemede müşterinin geçmiş sepet/sipariş oturumu yoksa `b_atc` grafı yalnızca seçili ürünle 1 düğüm olarak kurulur (`b_ord` boştur).
3. **Para birimi / ölçek farkı (TL vs USD)**: Modelin `on_isleme.json` merkez/ölçek katsayıları USD tabanlı eğitim dağılımına göre hesaplanmıştır; `199 TL` / `699 TL` gibi yüksek sayısal sepet değerleri model tarafından yüksek eşik olarak algılanır.
4. **Platt kalibrasyonu**: Eğitim setindeki düşük pozitif sınıf oranı nedeniyle `calibrate()` çıktıyı daha da aşağı bastırır.

## Yapılacaklar (Kalıcı Çözüm)
- [ ] `voucher_min_spend` ve `voucher_discount` (ve profil harcama alanları) için eğitim dağılımıyla uyumlu para birimi / ölçek dönüşümü tanımlanmalı.
- [ ] Soğuk başlangıç (geçmiş siparişi olmayan) müşteriler için küme tabanlı önsel (prior) veya ayrı kalibrasyon katmanı değerlendirilmeli.
- [ ] Kalıcı kalibrasyon tamamlandıktan sonra `autokdd/dmbgn_teklif.py` içindeki geçici `min(prob * 20.0, 0.90)` çarpanı kaldırılmalı ve `tests/test_dmbgn_teklif.py` güncellenmeli.
