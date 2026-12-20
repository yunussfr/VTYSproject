"""Merkezi PostgreSQL bağlantı havuzu (psycopg_pool.ConnectionPool)."""
import atexit
from contextlib import contextmanager
import logging
import os
import threading

from psycopg.rows import tuple_row
from psycopg_pool import ConnectionPool

logger = logging.getLogger("autokdd.db")

_lock = threading.Lock()
_pools: dict[str, ConnectionPool] = {}


def _pool_config():
    min_size = max(1, int(os.environ.get("VTYS_DB_POOL_MIN", "2")))
    max_size = max(min_size, int(os.environ.get("VTYS_DB_POOL_MAX", "12")))
    timeout = max(1.0, float(os.environ.get("VTYS_DB_POOL_TIMEOUT", "10")))
    max_idle = max(30.0, float(os.environ.get("VTYS_DB_POOL_MAX_IDLE", "300")))
    return min_size, max_size, timeout, max_idle


def get_pool(dsn: str) -> ConnectionPool:
    """Verilen DSN için paylaşılan ConnectionPool örneğini döndürür (yoksa açar)."""
    if not dsn:
        raise ValueError("PostgreSQL DSN tanımlı değil.")
    pool = _pools.get(dsn)
    if pool is not None and not pool.closed:
        return pool
    with _lock:
        pool = _pools.get(dsn)
        if pool is not None and not pool.closed:
            return pool
        min_size, max_size, timeout, max_idle = _pool_config()
        pool = ConnectionPool(
            conninfo=dsn,
            min_size=min_size,
            max_size=max_size,
            timeout=timeout,
            max_idle=max_idle,
            open=True,
            kwargs={"connect_timeout": 4},
        )
        _pools[dsn] = pool
        logger.info("PostgreSQL bağlantı havuzu açıldı (min=%d, max=%d).", min_size, max_size)
        return pool


@contextmanager
def connect(dsn: str, *, row_factory=None, timeout: float | None = None):
    """Havuzdan bağlantı ödünç alır, işlem sonunda havuza geri verir."""
    pool = get_pool(dsn)
    with pool.connection(timeout=timeout) as conn:
        prev_factory = conn.row_factory
        conn.row_factory = row_factory or tuple_row
        try:
            yield conn
        finally:
            conn.row_factory = prev_factory


def pool_stats(dsn: str | None = None) -> dict:
    """Etkin bağlantı havuzunun anlık istatistiklerini döndürür."""
    with _lock:
        if dsn:
            pool = _pools.get(dsn)
            return dict(pool.get_stats()) if pool and not pool.closed else {}
        return {
            f"pool_{idx}": dict(pool.get_stats())
            for idx, pool in enumerate(_pools.values())
            if not pool.closed
        }


def close_pools() -> None:
    """Tüm açık bağlantı havuzlarını düzgün biçimde kapatır."""
    with _lock:
        pools = list(_pools.values())
        _pools.clear()
    for pool in pools:
        if not pool.closed:
            pool.close()


# CLI gibi uygulama yaşam döngüsü olmayan süreçlerde de havuzları kapat.
atexit.register(close_pools)
