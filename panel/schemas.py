"""Panel ve mağaza entegrasyonu için Pydantic v2 doğrulama şemaları."""
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class StrictBase(BaseModel):
    model_config = ConfigDict(extra="allow")


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kullanici_adi: str = Field(min_length=3, max_length=160)
    sifre: str = Field(min_length=1, max_length=256)


class StatusResponse(BaseModel):
    kayit: bool
    havuz: dict[str, Any] = Field(default_factory=dict)


class StorefrontEventRequest(BaseModel):
    model_config = ConfigDict(extra="allow")
    musteri_id: str = Field(min_length=1, max_length=120)
    olay_turu: Literal[
        "urun_goruntuleme",
        "sepete_ekle",
        "siparis_ver",
        "kupon_gosterildi",
        "kupon_reddedildi",
        "baska_teklif_istendi",
        "kupon_kabul_edildi",
    ]
    urun_id: str | None = Field(default=None, max_length=120)
    teklif_id: int | str | None = None
    adet: int = Field(default=1, ge=1, le=99)
    indirimli: bool = False
    oturum_id: str | None = None
    siparis_tutari: float | str | None = None  # İstemci gönderse de sunucu DB birim_fiyat * adet kullanır


class CartRemoveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    musteri_id: str = Field(min_length=1, max_length=120)
    urun_id: str = Field(min_length=1, max_length=120)
    adet: int | None = Field(default=None, ge=1, le=99)


class CartCheckoutLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    urun_id: str = Field(min_length=1, max_length=120)
    adet: int = Field(ge=1, le=99)
    teklif_id: str | None = Field(default=None, min_length=1, max_length=120)


class CartCheckoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    musteri_id: str = Field(min_length=1, max_length=120)
    oturum_id: str | None = None
    satirlar: list[CartCheckoutLine] = Field(min_length=1)


class StorefrontOfferRequest(BaseModel):
    model_config = ConfigDict(extra="allow")
    musteri_id: str = Field(min_length=1, max_length=120)
    urun_id: str = Field(default="b02-urun", min_length=1, max_length=120)
    oturum_id: str | None = None


class GenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tohum: int | None = None


class OfferActionRequest(StrictBase):
    islem: Literal["ilk", "ret", "yeni", "kabul"]
    parti_id: str | None = None
    musteri_id: str | None = None
    urun_id: str | None = None
    teklif_id: str | int | None = None
    secilen_adaylar: bool | None = None


class InboxActionRequest(StrictBase):
    islem: str = Field(min_length=1, max_length=40)
    musteri_id: str = Field(min_length=1, max_length=120)
    baglanti_musteri_id: str | None = Field(default=None, min_length=1, max_length=120)
    urun_id: str | None = None
    kural_id: str | None = None
    oturum_id: str | None = None
    mevcutlari_atla: bool = False


class ScopedCouponItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kupon_id: str = Field(min_length=1, max_length=120)
    gecerlilik_baslangici: str | None = None
    gecerlilik_bitisi: str | None = None
    puan_bedeli: int | None = Field(default=None, ge=0, le=10000)


class GoldCandidateToggleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kupon_id: str = Field(min_length=1, max_length=200)
    altin_aday: bool


class ScopedCouponRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hedef_turu: Literal["kisi", "kume", "herkes"]
    musteri_id: str | None = None
    kume: int | None = Field(default=None, ge=0, le=2)
    referans_musteri_id: str | None = None
    urun_kapsami: Literal["urun", "kategori", "tum_urunler"]
    urun_id: str | None = None
    kategori_adi: str | None = None
    surekli: bool = False
    mevcutlari_atla: bool = False
    kuponlar: list[ScopedCouponItem] = Field(min_length=1, max_length=50)


class ClusterOfferRequest(StrictBase):
    islem: str = Field(min_length=1, max_length=40)


class DmbgnScoreRequest(StrictBase):
    musteri_id: str | None = None
    urun_id: str | None = None
    kupon_id: str | None = None
    sadece_tahmin: Literal[True] | None = None


class CandidatePreviewItem(StrictBase):
    urun_id: str | None = Field(default=None, min_length=1, max_length=120)
    kupon_id: str = Field(min_length=1, max_length=120)


class CandidatePreviewRequest(StrictBase):
    musteri_id: str = Field(min_length=1, max_length=120)
    kategori_adi: str | None = Field(default=None, min_length=1, max_length=160)
    adaylar: list[CandidatePreviewItem] = Field(min_length=1, max_length=100)


class ClusterCandidatePreviewRequest(StrictBase):
    kume: int = Field(ge=0, le=2)
    kategori_adi: str | None = Field(default=None, min_length=1, max_length=160)
    adaylar: list[CandidatePreviewItem] = Field(min_length=1, max_length=100)


class CustomerProfileRequest(StrictBase):
    musteri_id: str = Field(min_length=1, max_length=120)
    oturum_id: str | None = None


class ManualBatchRequest(StrictBase):
    kaynak: str | None = None

    @field_validator("kaynak")
    @classmethod
    def check_source(cls, value: str | None) -> str | None:
        return value
