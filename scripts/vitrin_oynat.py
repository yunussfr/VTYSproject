"""Vitrin akışını gerçek uç noktalar üzerinden otomatik oynatır (panelde örnek hareket birikmesi için).

Veritabanına doğrudan yazmaz: her müşteri vitrine e-posta ve şifresiyle giriş yapar,
ardından vitrinin kullandığı istekleri aynı sırayla gönderir
(ürün görüntüleme, sepete ekleme, kupon gösterme, kabul/ret, sipariş). Böylece panelde
görünen sayılar gerçek akışla oluşur. Her müşteri için bir senaryo seçilir:

  kabul   : kuponu kabul eder, sepet alt sınırına ulaşan adetle indirimli sipariş verir
  karsi   : ilk kuponu reddeder, sonraki teklifi kabul edip indirimli sipariş verir
  ret     : kuponu reddeder, indirimsiz sipariş verir
  gezinti : yalnız ürünlere bakar ve sepete ekler

Kullanım: python3 scripts/vitrin_oynat.py [--adres http://127.0.0.1:8031] [--musteri eposta:senaryo ...]
"""
import argparse
import http.cookiejar
import hashlib
import json
import math
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CATALOG = {item["ad"]: item for item in json.loads(
    (Path(__file__).with_name("vitrin_veri") / "urunler.json").read_text(encoding="utf-8"))}
DEFAULT_PLAN = ["fatma.ozturk@ornek.test:kabul", "ozlem.celik@ornek.test:karsi",
                "hulya.bulut@ornek.test:ret", "kamil.arslan@ornek.test:gezinti"]


class Storefront:
    """Bir müşterinin tarayıcısı gibi: kendi oturum çerezini taşır."""

    def __init__(self, base):
        self.base = base.rstrip("/")
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def sign_in(self, email, password):
        return self.post("/giris", {"eposta": email, "sifre": password})["musteri_id"]

    def get(self, path, **params):
        url = f"{self.base}{path}?{urllib.parse.urlencode(params)}"
        with self.opener.open(url, timeout=60) as response:
            return json.load(response)

    def post(self, path, body):
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"}, method="POST")
        try:
            with self.opener.open(request, timeout=120) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            message = json.loads(error.read() or b"{}").get("mesaj", error.reason)
            raise RuntimeError(f"{path}: {message}") from None

    def event(self, customer, kind, **fields):
        return self.post("/vitrin-olay", {"musteri_id": customer, "olay_turu": kind, **fields})


def eligible_products(shop, customer, count):
    """Müşteriye uygun kuponlu, vitrin kataloğunda fiyatı olan farklı adlı ürünler."""
    rows = shop.get("/urunler", musteri=customer, yalniz_uygun="1", limit="100")["urunler"]
    # Her müşteri listeye farklı bir yerden başlar; herkes aynı ürünü seçmesin.
    start = int(hashlib.sha256(customer.encode()).hexdigest()[:6], 16) % max(1, len(rows))
    rows = rows[start:] + rows[:start]
    picked, names = [], set()
    for row in rows:
        if row["urun_adi"] in CATALOG and row["urun_adi"] not in names:
            names.add(row["urun_adi"])
            picked.append(row)
        if len(picked) == count:
            break
    return picked


class OfferSession:
    """Vitrindeki kupon kartının (offer.js / offerFlow) yaptığı istekler."""

    def __init__(self, shop, customer, product):
        self.shop, self.customer, self.product = shop, customer, product
        source = shop.post("/magaza-teklif-uret", {"musteri_id": customer, "urun_id": product})
        self.batch = source["parti"]
        self.selected = bool(source.get("secilen_adaylar")) and bool(source.get("kaydedildi"))
        self.offer = None

    def _send(self, payload):
        if self.selected:
            payload["secilen_adaylar"] = True
        data = self.shop.post("/teklif", payload)
        if data.get("durum") == "teklif" and data.get("teklif"):
            self.offer = data["teklif"]
            self.shop.event(self.customer, "kupon_gosterildi", urun_id=self.product, teklif_id=self.offer["teklif_id"])
        return data

    def show(self):
        first = self.batch["satirlar"][0]
        return self._send({"islem": "ilk", "parti_id": self.batch["parti_id"], "parti": self.batch,
                           "musteri_id": first["musteri_id"], "urun_id": first["urun_id"]})

    def accept(self):
        data = self._send({"islem": "kabul", "teklif_id": self.offer["teklif_id"]})
        self.shop.event(self.customer, "kupon_kabul_edildi", urun_id=self.product, teklif_id=self.offer["teklif_id"])
        return data

    def reject(self):
        rejected = self.offer
        data = self._send({"islem": "ret", "teklif_id": rejected["teklif_id"]})
        self.shop.event(self.customer, "kupon_reddedildi", urun_id=self.product, teklif_id=rejected["teklif_id"])
        return data, rejected

    def next_offer(self, after_reject):
        """Ret sonrası vitrinin 'Yeniden Teklif Al' düğmesinin yaptığı istek."""
        if after_reject.get("durum") == "teklif" and after_reject.get("teklif"):
            return True
        if after_reject.get("sonraki_teklif_var"):
            return self.show().get("durum") == "teklif"
        if after_reject.get("karsi_teklif_var"):
            self.shop.event(self.customer, "baska_teklif_istendi", urun_id=self.product, teklif_id=self.offer["teklif_id"])
            return self._send({"islem": "yeni", "teklif_id": self.offer["teklif_id"]}).get("durum") == "teklif"
        return False


def order(shop, customer, row, coupon=None):
    """Kupon varsa adedi sepet alt sınırına çıkarır; indirim yalnız kabul edilen kuponla uygulanır."""
    price = CATALOG[row["urun_adi"]]["fiyat"]
    quantity = 1
    if coupon:
        quantity = min(99, max(1, math.ceil(float(coupon["minimum_sepet_tutari"]) / price)))
    total = round(price * quantity, 2)
    fields = {"urun_id": row["urun_id"], "siparis_tutari": total}
    if coupon and total >= float(coupon["minimum_sepet_tutari"]):
        # İndirimsiz toplam gönderilir; kupon modülü kuponu doğrulayıp indirimi kendisi düşer.
        fields.update(indirimli=True, teklif_id=coupon["teklif_id"])
    paid = shop.event(customer, "siparis_ver", **fields).get("siparis_tutari", total)
    return quantity, float(paid), bool(fields.get("indirimli"))


def play(shop, customer, scenario):
    products = eligible_products(shop, customer, 5)
    if not products:
        return f"{customer}: uygun kuponlu ürün yok, atlandı"
    for row in products:
        shop.event(customer, "urun_goruntuleme", urun_id=row["urun_id"])
    shop.event(customer, "sepete_ekle", urun_id=products[0]["urun_id"])
    if scenario == "gezinti":
        return f"{customer}: {len(products)} ürün görüntüleme, 1 sepete ekleme"

    target = products[0]
    session = OfferSession(shop, customer, target["urun_id"])
    if session.show().get("durum") != "teklif":
        return f"{customer}: kupon gösterilemedi"
    steps = ["kupon gösterildi"]
    coupon = None
    if scenario == "kabul":
        session.accept()
        coupon, steps = session.offer, steps + ["kabul"]
    elif scenario in ("karsi", "ret"):
        after, _ = session.reject()
        steps.append("ret")
        if scenario == "karsi" and session.next_offer(after):
            session.accept()
            coupon, steps = session.offer, steps + ["yeni teklif", "kabul"]
    quantity, amount, discounted = order(shop, customer, target, coupon)
    steps.append(f"sipariş {quantity} adet {amount:.2f} TL" + (" (indirimli)" if discounted else ""))
    return f"{customer} · {target['urun_adi']}: " + " → ".join(steps)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--adres", default="http://127.0.0.1:8031", help="vitrinin adresi")
    parser.add_argument("--sifre", default="local-demo-only", help="örnek müşteri hesaplarının şifresi")
    parser.add_argument("--musteri", nargs="*", default=DEFAULT_PLAN, metavar="EPOSTA:SENARYO",
                        help="senaryo: kabul, karsi, ret, gezinti (varsayılan: dört örnek müşteri)")
    args = parser.parse_args()
    failed = False
    for item in args.musteri:
        email, _, scenario = item.partition(":")
        customer = email
        try:
            shop = Storefront(args.adres)
            customer = shop.sign_in(email, args.sifre)
            print(play(shop, customer, scenario or "kabul"))
        except (RuntimeError, OSError, KeyError) as error:
            failed = True
            print(f"{customer}: başarısız ({error})", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
