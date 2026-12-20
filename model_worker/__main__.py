"""DMBGN yeniden puanlama servisi (FastAPI + Uvicorn, saf Python çıkarım motoru)."""
from contextlib import asynccontextmanager
import logging
import os
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict
import uvicorn

from model_worker.inference import (
    DATA_HASH,
    HASHES,
    ROOT,
    RUN,
    SOURCE_HASHES,
    SOURCE_REV,
    ReplayModel,
    verify_artifacts,
)

logger = logging.getLogger("vtys.model_worker")

__all__ = [
    "DATA_HASH",
    "HASHES",
    "ROOT",
    "RUN",
    "SOURCE_HASHES",
    "SOURCE_REV",
    "ReplayModel",
    "verify_artifacts",
    "create_app",
    "app",
]


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    oturumlar: list[str] | None = None
    vitrin: dict[str, Any] | None = None


def create_app(model_instance: ReplayModel | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if application.state.model is None:
            application.state.model = ReplayModel()
            logger.info("DMBGN saf Python çıkarım servisi hazır (koşu=%s).", RUN)
        yield

    application = FastAPI(
        title="DMBGN Model Servisi",
        description="Saf Python, iş parçacığı güvenli DMBGN kupon kullanım olasılığı tahmin servisi.",
        version="2.0.0",
        lifespan=lifespan,
        docs_url="/docs",
    )
    application.state.model = model_instance

    @application.exception_handler(RequestValidationError)
    async def validation_handler(_request: Request, _exc: RequestValidationError):
        return JSONResponse({"mesaj": "Model girdisi doğrulanamadı."}, status_code=400)

    @application.get("/durum")
    def status(request: Request):
        return {"hazir": request.app.state.model is not None, "model": RUN}

    @application.post("/tahmin")
    def predict(payload: PredictRequest, request: Request):
        model: ReplayModel | None = request.app.state.model
        if model is None:
            return JSONResponse({"mesaj": "Model henüz hazır değil."}, status_code=503)
        try:
            if payload.vitrin is not None and payload.oturumlar is None:
                return model.score_live(payload.vitrin)
            if payload.oturumlar is not None and payload.vitrin is None:
                return model.score(payload.oturumlar)
            raise ValueError("Yalnızca 'vitrin' veya 'oturumlar' alanı gönderilebilir.")
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            logger.warning("Model girdi doğrulama hatası: %s", exc)
            return JSONResponse({"mesaj": "Model girdisi doğrulanamadı."}, status_code=400)
        except Exception:
            logger.exception("Model tahmininde beklenmeyen hata")
            return JSONResponse({"mesaj": "Model tahmini tamamlanamadı."}, status_code=500)

    return application


app = create_app()


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    host = os.getenv("VTYS_MODEL_BIND", "0.0.0.0")
    port = int(os.getenv("VTYS_MODEL_PORT", "8040"))
    print("DMBGN yeniden puanlama servisi başlatılıyor (saf Python + FastAPI)", flush=True)
    uvicorn.run(
        "model_worker.__main__:app",
        host=host,
        port=port,
        workers=1,  # PyTorch model belleğini tek süreçte paylaşır; threadpool ile eşzamanlı çalışır
        timeout_keep_alive=30,
        limit_concurrency=32,
    )


if __name__ == "__main__":
    main()
