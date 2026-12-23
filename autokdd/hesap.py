"""Hesaplar ve yetki: şifre özetleri, iptal edilebilir oturum çerezleri, mağaza entegrasyon anahtarı.

Tek tablo (vtysp.hesaplar) üç rolü taşır:
  musteri  : vitrinde e-posta ve şifreyle giren müşteri; bir müşteri kaydına bağlıdır
  personel : kupon panelini kullanan çalışan
  magaza   : kupon modülüne sunucudan sunucuya bağlanan vitrin; "şifresi" entegrasyon anahtarıdır

Panel oturumları (vtysp.panel_oturumlari) ve vitrin oturumları (vtysp.vitrin_oturumlari)
PostgreSQL'de izlenir; çıkış, hesap silme ve şifre değişiminde anında geçersiz olur.
"""
import argparse
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time

from psycopg.rows import dict_row

from .db import connect as db_connect
from .queries import query

logger = logging.getLogger("autokdd.hesap")

ROLES = ("musteri", "personel", "magaza")
SESSION_SECONDS = 8 * 60 * 60
EMAIL = re.compile(r"[^@\s]+@[^@\s]+")
# scrypt: n=2^14, r=8, p=1 (~16 MiB bellek); Python standart kitaplığında, ek bağımlılık yok.
SCRYPT = dict(n=2 ** 14, r=8, p=1)

_INSECURE_SECRET_MARKERS = (
    "local-demo-only",
    "changeme",
    "change-me",
    "secret",
    "default",
    "1234",
)
_ephemeral_secrets: dict[str, bytes] = {}


class AccountError(ValueError):
    """Kullanıcıya gösterilebilen hesap hatası."""


def is_production() -> bool:
    return os.environ.get("VTYS_ENV", "").strip().lower() in ("prod", "production")


def _is_weak_secret(value: str) -> bool:
    low = value.strip().lower()
    if len(low) < 16:
        return True
    return any(marker in low for marker in _INSECURE_SECRET_MARKERS)


def secret(scope="panel"):
    """Panel ve vitrin oturumları ayrı sırlarla imzalanır; biri ötekinin çerezini kabul etmez.

    Üretimde (VTYS_ENV=production) güçlü ortam değişkeni zorunludur; tanımlı değilse uygulama
    başlatılmaz. Geliştirme/test ortamında ortam değişkeni yoksa kod içine sabitlenmiş zayıf sır
    yerine süreç başına rastgele geçici sır üretilir.
    """
    env_name = "VTYS_VITRIN_SIRRI" if scope == "vitrin" else "VTYS_OTURUM_SIRRI"
    raw = os.environ.get(env_name, "").strip()
    if raw:
        if is_production() and _is_weak_secret(raw):
            raise RuntimeError(
                f"Üretim ortamında {env_name} en az 16 karakterli güçlü bir sır olmalıdır."
            )
        return raw.encode()
    if is_production():
        raise RuntimeError(f"Üretim ortamında {env_name} ortam değişkeni zorunludur.")
    if scope not in _ephemeral_secrets:
        _ephemeral_secrets[scope] = secrets.token_bytes(32)
        logger.warning(
            "%s tanımlı değil; geliştirme için süreç içi rastgele geçici sır üretildi.",
            env_name,
        )
    return _ephemeral_secrets[scope]


def validate_runtime_secrets(scope="panel") -> None:
    """Başlangıçta oturum ve mağaza sırlarının üretim güvenliğini doğrular."""
    secret(scope)
    if is_production():
        store_key = os.environ.get("VTYS_MAGAZA_ANAHTARI", "").strip()
        if not store_key or _is_weak_secret(store_key):
            raise RuntimeError(
                "Üretim ortamında VTYS_MAGAZA_ANAHTARI güçlü bir değerle tanımlanmalıdır."
            )


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, dklen=32, **SCRYPT)
    b64 = lambda raw: base64.b64encode(raw).decode()
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${b64(salt)}${b64(digest)}"


def check_password(password, stored):
    try:
        _, n, r, p, salt, digest = stored.split("$")
        expected = base64.b64decode(digest)
        actual = hashlib.scrypt(
            password.encode(),
            salt=base64.b64decode(salt),
            dklen=len(expected),
            n=int(n),
            r=int(r),
            p=int(p),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


# Kullanıcı yoksa da aynı sürede yanıt verilsin (kullanıcı adı yoklamasını zorlaştırır).
_DUMMY = None


def _dummy_hash():
    global _DUMMY
    if _DUMMY is None:
        _DUMMY = hash_password(secrets.token_hex(8))
    return _DUMMY


def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def issue_session(account, seconds=SESSION_SECONDS, scope="panel"):
    body = _b64(
        json.dumps(
            {
                "k": account["kullanici_adi"],
                "r": account["rol"],
                "m": account.get("musteri_id"),
                "o": account.get("oturum_id"),
                "e": int(time.time()) + seconds,
            },
            separators=(",", ":"),
        ).encode()
    )
    signature = _b64(hmac.new(secret(scope), body.encode(), hashlib.sha256).digest())
    return body + "." + signature


def read_session(token, scope="panel"):
    """Geçerli ve süresi dolmamış çerezden {kullanici_adi, rol, musteri_id, oturum_id} döndürür."""
    try:
        body, signature = (token or "").split(".")
        expected = _b64(hmac.new(secret(scope), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            return None
        data = json.loads(_unb64(body))
    except (ValueError, TypeError):
        return None
    if data.get("r") not in ROLES or int(data.get("e", 0)) < time.time():
        return None
    return {
        "kullanici_adi": data["k"],
        "rol": data["r"],
        "musteri_id": data.get("m"),
        "oturum_id": data.get("o"),
    }


def open_panel_session(dsn, username, seconds=SESSION_SECONDS):
    """Personel oturumunu veritabanında açar (iptal ve şifre değişim denetimi için)."""
    username = (username or "").strip().lower()
    with db_connect(dsn, row_factory=dict_row) as conn:
        row = query(
            conn,
            "panel_oturum_ac",
            """
            INSERT INTO vtysp.panel_oturumlari (kullanici_adi, sifre_parmak_izi, son_gecerlilik)
            SELECT kullanici_adi, md5(sifre_ozeti), now() + %s * interval '1 second'
            FROM vtysp.hesaplar
            WHERE kullanici_adi = %s AND rol = 'personel'
            RETURNING oturum_id::text AS oturum_id
            """,
            (seconds, username),
        ).fetchone()
    if not row:
        raise AccountError("Personel hesabı bulunamadı.")
    return row["oturum_id"]


def validate_panel_session(dsn, session):
    """İmzalı panel çerezinin DB'de aktif, iptal edilmemiş ve şifreyle uyumlu olduğunu doğrular."""
    if not session or session.get("rol") != "personel" or not session.get("oturum_id"):
        return None
    with db_connect(dsn) as conn:
        valid = query(
            conn,
            "panel_oturum_dogrula",
            """
            SELECT 1
            FROM vtysp.panel_oturumlari o
            JOIN vtysp.hesaplar h USING (kullanici_adi)
            WHERE o.oturum_id = %s
              AND o.kullanici_adi = %s
              AND h.rol = 'personel'
              AND o.iptal_zamani IS NULL
              AND o.son_gecerlilik > now()
              AND o.sifre_parmak_izi = md5(h.sifre_ozeti)
            """,
            (session["oturum_id"], session["kullanici_adi"]),
        ).fetchone()
    return session if valid else None


def revoke_panel_session(dsn, session_id):
    """Panel oturumunu anında iptal eder."""
    if not dsn or not session_id:
        return
    with db_connect(dsn) as conn:
        query(
            conn,
            "panel_oturum_iptal",
            """
            UPDATE vtysp.panel_oturumlari
            SET iptal_zamani = now()
            WHERE oturum_id = %s AND iptal_zamani IS NULL
            """,
            (session_id,),
        )


def open_visit(conn, customer, admin):
    oturum_id = conn.execute(
        """
        INSERT INTO vtysp.vitrin_oturumlari (musteri_id, yonetici, kaynak, son_gecerlilik, sifre_parmak_izi)
        SELECT k.musteri_id, %s, 'vitrin', now() + %s * interval '1 second',
               (SELECT md5(h.sifre_ozeti) FROM vtysp.hesaplar h WHERE h.kullanici_adi = %s)
        FROM vtysp.kullanicilar k
        WHERE k.musteri_id=%s RETURNING oturum_id::text
        """,
        (admin, SESSION_SECONDS, admin, customer),
    ).fetchone()["oturum_id"]
    conn.execute(
        """
        UPDATE vtysp.musteri_profilleri SET son_oturum_id=%s WHERE musteri_id=%s
        """,
        (oturum_id, customer),
    )
    conn.execute(
        """
        INSERT INTO vtysp.oturum_profil_degisiklikleri (
            musteri_id, oturum_id, yonetici, kaynak, degisiklik_nedeni,
            ad_soyad, uyelik_seviyesi, tercih_kategori, cinsiyet, yas_seviyesi, alisveris_seviyesi,
            alisveris_sikligi, ortalama_sepet, toplam_siparis, indirimli_siparis_sayisi,
            en_yuksek_siparis, en_dusuk_siparis
        )
        SELECT k.musteri_id, %s, %s, coalesce(p.profil_kaynagi, 'vitrin'), 'oturum_acilis',
               p.ad_soyad, p.uyelik_seviyesi, p.tercih_kategori, p.cinsiyet, p.yas_seviyesi, p.alisveris_seviyesi,
               coalesce(p.alisveris_sikligi, 0), coalesce(p.ortalama_sepet, 0), coalesce(p.toplam_siparis, 0),
               coalesce(p.indirimli_siparis_sayisi, 0), coalesce(p.en_yuksek_siparis, 0), coalesce(p.en_dusuk_siparis, 0)
        FROM vtysp.kullanicilar k LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
        WHERE k.musteri_id=%s
        """,
        (oturum_id, admin, customer),
    )
    return oturum_id


def session_cookie(name, token, max_age=SESSION_SECONDS):
    secure = "; Secure" if is_production() else ""
    return f"{name}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"


def csrf_cookie(name, token, max_age=SESSION_SECONDS):
    secure = "; Secure" if is_production() else ""
    return f"{name}={token}; Path=/; SameSite=Lax; Max-Age={max_age}{secure}"


def new_csrf_token() -> str:
    return secrets.token_urlsafe(24)


def cookie_value(header, name):
    for part in (header or "").split(";"):
        key, _, value = part.strip().partition("=")
        if key == name:
            return value
    return ""


def _account(conn, username):
    return query(
        conn,
        "hesap_oku",
        """
        SELECT h.kullanici_adi, h.sifre_ozeti, h.rol, h.musteri_id, p.ad_soyad
        FROM vtysp.hesaplar h LEFT JOIN vtysp.musteri_profilleri p USING (musteri_id)
        WHERE h.kullanici_adi = %s
        """,
        (username,),
    ).fetchone()


def authenticate(dsn, username, password, roles=ROLES):
    """Kullanıcı adı ve şifre doğruysa hesabı (özetsiz) döndürür; değilse None."""
    username = (username or "").strip().lower()
    with db_connect(dsn, row_factory=dict_row) as conn:
        row = _account(conn, username) if username else None
    if not row:
        check_password(password or "", _dummy_hash())
        return None
    if not check_password(password or "", row["sifre_ozeti"]) or row["rol"] not in roles:
        return None
    return {key: row[key] for key in ("kullanici_adi", "rol", "musteri_id", "ad_soyad")}


# Doğrulanmış mağaza anahtarları kısa süre bellekte tutulur (her istekte scrypt pahalıdır).
# Anahtarın kendisi değil, HMAC özeti saklanır; anahtar değişirse en geç KEY_CACHE_SECONDS sonra düşer.
KEY_CACHE_SECONDS = 300
_key_cache = {}


def check_store_key(dsn, header):
    """Authorization: Bearer <mağaza>.<anahtar> başlığını doğrular; mağaza hesabının adını döndürür."""
    scheme, _, credential = (header or "").partition(" ")
    name, _, key = credential.strip().partition(".")
    if scheme.lower() != "bearer" or not name or not key:
        return None
    marker = hmac.new(secret(), credential.strip().encode(), hashlib.sha256).hexdigest()
    cached = _key_cache.get(marker)
    if cached and cached[1] > time.time():
        return cached[0]
    account = authenticate(dsn, name, key, roles=("magaza",))
    if not account:
        return None
    if len(_key_cache) > 64:
        _key_cache.clear()
    _key_cache[marker] = (account["kullanici_adi"], time.time() + KEY_CACHE_SECONDS)
    return account["kullanici_adi"]


def _validate(email, password):
    email = email.strip().lower() if isinstance(email, str) else ""
    if len(email) > 160 or not EMAIL.fullmatch(email):
        raise AccountError("Geçerli bir e-posta adresi girin.")
    if not isinstance(password, str) or len(password.strip()) < 4:
        raise AccountError("Şifre en az 4 karakter olmalı.")
    return email


def _taken(conn, email):
    return conn.execute("SELECT 1 FROM vtysp.hesaplar WHERE kullanici_adi = %s", (email,)).fetchone()


def activate_customer(dsn, customer_no, email, password):
    """İçe aktarılan (DMBGN) müşterinin hesabını ilk kez açar: müşteri no + e-posta + yeni şifre."""
    email = _validate(email, password)
    raw = (customer_no or "").strip()
    customer = f"dmbgn-{raw}" if raw.isdigit() else raw
    with db_connect(dsn, row_factory=dict_row) as conn, conn.transaction():
        if not conn.execute(
            "SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id = %s FOR UPDATE", (customer,)
        ).fetchone():
            raise AccountError("Bu müşteri numarası bulunamadı.")
        if conn.execute("SELECT 1 FROM vtysp.hesaplar WHERE musteri_id = %s", (customer,)).fetchone():
            raise AccountError("Bu müşterinin hesabı zaten açılmış. E-posta ve şifrenizle giriş yapın.")
        if _taken(conn, email):
            raise AccountError("Bu e-posta başka bir hesapta kullanılıyor.")
        query(
            conn,
            "hesap_etkinlestir",
            """
            INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol, musteri_id) VALUES (%s, %s, 'musteri', %s)
            """,
            (email, hash_password(password), customer),
        )
        return authenticate_row(conn, email)


def register_customer(dsn, full_name, email, password):
    """Yeni müşteri: müşteri kaydı, profil ve hesap tek işlemde açılır."""
    email = _validate(email, password)
    full_name = (full_name or "").strip()
    if len(full_name) < 3:
        raise AccountError("Ad soyad girin.")
    customer = "web-" + secrets.token_hex(5)
    with db_connect(dsn, row_factory=dict_row) as conn, conn.transaction():
        if _taken(conn, email):
            raise AccountError("Bu e-posta ile zaten bir hesap var. Giriş yapın.")
        conn.execute("INSERT INTO vtysp.kullanicilar (musteri_id) VALUES (%s)", (customer,))
        conn.execute(
            """
            INSERT INTO vtysp.musteri_profilleri (musteri_id, ad_soyad, eposta, uyelik_seviyesi, profil_kaynagi)
            VALUES (%s, %s, %s, 'Yeni', 'vitrin')
            """,
            (customer, full_name, email),
        )
        query(
            conn,
            "hesap_kayit",
            """
            INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol, musteri_id) VALUES (%s, %s, 'musteri', %s)
            """,
            (email, hash_password(password), customer),
        )
        return authenticate_row(conn, email)


def authenticate_row(conn, email):
    row = _account(conn, email)
    return {key: row[key] for key in ("kullanici_adi", "rol", "musteri_id", "ad_soyad")}


def offer_owner(dsn, offer_id):
    """Teklifin ait olduğu müşteri (mağaza isteklerinde sahiplik denetimi için)."""
    with db_connect(dsn) as conn:
        row = conn.execute(
            """
            SELECT r.musteri_id FROM vtysp.teklifler t
            JOIN vtysp.skorlar s USING (skor_id)
            JOIN vtysp.parti_satirlari r USING (parti_id, satir_anahtari)
            WHERE t.teklif_id = %s
            """,
            (offer_id,),
        ).fetchone()
    return row[0] if row else None


def batch_owners(dsn, batch_id):
    """Partideki satırların müşterileri; parti yoksa boş küme."""
    with db_connect(dsn) as conn:
        rows = conn.execute(
            "SELECT DISTINCT musteri_id FROM vtysp.parti_satirlari WHERE parti_id = %s",
            (str(batch_id),),
        ).fetchall()
    return {row[0] for row in rows}


def upsert_account(conn, username, password, role, customer=None):
    conn.execute(
        """
        INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol, musteri_id) VALUES (%s, %s, %s, %s)
        ON CONFLICT (kullanici_adi) DO UPDATE SET sifre_ozeti = EXCLUDED.sifre_ozeti, rol = EXCLUDED.rol,
            musteri_id = EXCLUDED.musteri_id
        """,
        (username.lower(), hash_password(password), role, customer),
    )


def ensure_service_accounts(dsn):
    """Personel ve mağaza hesaplarını ortam değişkenlerindeki şifrelerle hazırlar (yoksa açar)."""
    accounts = [
        (
            os.environ.get("VTYS_PERSONEL_KULLANICI", "yonetici@kuponatolyesi.test"),
            os.environ.get("VTYS_PERSONEL_SIFRE", "local-demo-only"),
            "personel",
        ),
        (
            os.environ.get("VTYS_MAGAZA_ADI", "vitrin"),
            os.environ.get("VTYS_MAGAZA_ANAHTARI", "local-demo-only-vitrin"),
            "magaza",
        ),
    ]
    with db_connect(dsn) as conn, conn.transaction():
        for username, password, role in accounts:
            row = conn.execute(
                "SELECT sifre_ozeti FROM vtysp.hesaplar WHERE kullanici_adi = %s",
                (username.lower(),),
            ).fetchone()
            if not row or not check_password(password, row[0]):
                upsert_account(conn, username, password, role)
        if os.environ.get("VTYS_DEMO_HESAPLARI") == "1":
            for email in ("admin1@ornek.test", "admin2@ornek.test"):
                conn.execute(
                    """
                    INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol)
                    VALUES (%s, %s, 'personel') ON CONFLICT DO NOTHING
                    """,
                    (email, hash_password(os.environ.get("VTYS_DEMO_ADMIN_SIFRE", "1234"))),
                )


DEMO_CUSTOMERS = {
    "fatma.ozturk@ornek.test": "dmbgn-6777",
    "ozlem.celik@ornek.test": "dmbgn-3912",
    "hulya.bulut@ornek.test": "dmbgn-11420",
    "kamil.arslan@ornek.test": "dmbgn-4875",
}


def seed_demo_customers(dsn, password):
    """Örnek akış için birkaç içe aktarılmış müşterinin hesabını bilinen şifreyle açar."""
    with db_connect(dsn) as conn, conn.transaction():
        for email, customer in DEMO_CUSTOMERS.items():
            if conn.execute(
                "SELECT 1 FROM vtysp.kullanicilar WHERE musteri_id = %s", (customer,)
            ).fetchone():
                conn.execute(
                    "DELETE FROM vtysp.hesaplar WHERE musteri_id = %s AND kullanici_adi <> %s",
                    (customer, email),
                )
                upsert_account(conn, email, password, "musteri", customer)
    return list(DEMO_CUSTOMERS)


def main():
    parser = argparse.ArgumentParser(
        description="Hesapları hazırlar: personel, mağaza anahtarı ve örnek müşteriler."
    )
    parser.add_argument("--dsn", default=os.environ.get("VTYS_DEMO_DSN", "dbname=vtys"))
    parser.add_argument(
        "--musteri-sifresi",
        default=os.environ.get("VTYS_DEMO_MUSTERI_SIFRE", "local-demo-only"),
        help="örnek müşteri hesaplarının şifresi",
    )
    args = parser.parse_args()
    ensure_service_accounts(args.dsn)
    emails = seed_demo_customers(args.dsn, args.musteri_sifresi)
    print(
        json.dumps(
            {
                "personel": os.environ.get("VTYS_PERSONEL_KULLANICI", "yonetici@kuponatolyesi.test"),
                "magaza": os.environ.get("VTYS_MAGAZA_ADI", "vitrin"),
                "ornek_musteriler": emails,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
