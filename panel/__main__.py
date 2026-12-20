"""Kupon Atölyesi panel sunucusu giriş noktası (FastAPI + Uvicorn)."""
import logging
import os

import uvicorn

DSN = os.environ.get("VTYS_DEMO_DSN")


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    host = os.getenv("VTYS_BIND", "127.0.0.1")
    port = int(os.getenv("VTYS_PORT", "8030"))
    workers = max(1, int(os.getenv("VTYS_WORKERS", "2")))
    keep_alive = max(5, int(os.getenv("VTYS_KEEP_ALIVE", "15")))
    print(f"http://{host}:{port} (workers={workers})", flush=True)
    uvicorn.run(
        "panel.app:app",
        host=host,
        port=port,
        workers=workers,
        timeout_keep_alive=keep_alive,
        limit_concurrency=int(os.getenv("VTYS_LIMIT_CONCURRENCY", "128")),
        access_log=False,  # Yapısal JSON erişim logunu SecurityAndObservabilityMiddleware yazar
    )


if __name__ == "__main__":
    main()
