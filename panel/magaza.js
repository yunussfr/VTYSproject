const startCoupon = document.getElementById('store-start');
const couponArea = document.getElementById('store-offer');
const storefrontStatus = document.getElementById('store-status');
const storeHistory = document.getElementById('store-history');

startCoupon.onclick = async () => {
  startCoupon.disabled = true;
  storefrontStatus.textContent = 'Kuponunuz hazırlanıyor…';
  try {
    const response = await fetch('/autokdd/uret', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({tohum:1})
    });
    if (!response.ok) throw new Error();
    const {partiler, sonuclar} = await response.json();
    const coffee = partiler[1];
    const run = sonuclar[1];
    if (run.hatalar.length) throw new Error();
    const params = new URLSearchParams({musteri:coffee.satirlar[0].musteri_id});
    storeHistory.href = '/?' + params + '#kabul-gecmisi';
    startCoupon.hidden = true;
    storefrontStatus.textContent = '';
    offerFlow(couponArea, coffee, run, undefined, true);
  } catch {
    storefrontStatus.textContent = 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
    startCoupon.disabled = false;
  }
};

document.addEventListener('kupon-atandi', () => { storeHistory.hidden = false; });
