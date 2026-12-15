"""Application SQL metrics. Never log SQL text, exceptions or bound values."""
import json
import logging
from contextlib import contextmanager
from contextvars import ContextVar
from time import perf_counter
from uuid import uuid4

logger = logging.getLogger("autokdd.sql")
request_id = ContextVar("request_id", default=None)


@contextmanager
def trace():
    token = request_id.set(uuid4().hex)
    try:
        yield
    finally:
        request_id.reset(token)


def query(conn, name, statement, params):
    start = perf_counter()
    cursor = None
    try:
        cursor = conn.execute(statement, params)
        return cursor
    finally:
        logger.info(json.dumps(dict(
            sorgu=name, istek_id=request_id.get() or uuid4().hex,
            sure_ms=round((perf_counter() - start) * 1000, 3),
            satir=cursor.rowcount if cursor is not None else 0,
            hata=cursor is None,
        )))
