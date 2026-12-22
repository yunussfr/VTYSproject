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
    oturum_id: str | None = None


class ClusterOfferRequest(StrictBase):
    islem: str = Field(min_length=1, max_length=40)


class DmbgnScoreRequest(StrictBase):
    musteri_id: str | None = None
    urun_id: str | None = None
    kupon_id: str | None = None


class CustomerProfileRequest(StrictBase):
    musteri_id: str = Field(min_length=1, max_length=120)
    oturum_id: str | None = None


class ManualBatchRequest(StrictBase):
    kaynak: str | None = None

    @field_validator("kaynak")
    @classmethod
    def check_source(cls, value: str | None) -> str | None:
        return value
