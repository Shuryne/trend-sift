"""Signed anonymous identities and bounded limits for the single Web worker."""

import hmac
import math
import re
import secrets
import sqlite3
import time
from collections import OrderedDict, deque
from threading import Lock

from fastapi import HTTPException

COOKIE_NAME = "trend_sift_visitor"
COOKIE_TTL = 365 * 24 * 60 * 60


def _signature(conn: sqlite3.Connection, payload: str) -> str:
    key = conn.execute("SELECT secret FROM like_signing_key WHERE id=1").fetchone()[0]
    return hmac.digest(key, payload.encode("ascii"), "sha256").hex()


def issue_cookie(conn: sqlite3.Connection) -> str:
    payload = f"{secrets.token_hex(16)}.{int(time.time()) + COOKIE_TTL}"
    return f"{payload}.{_signature(conn, payload)}"


def visitor_id(conn: sqlite3.Connection, cookie: str | None) -> str | None:
    if not cookie or not re.fullmatch(r"[0-9a-f]{32}\.[0-9]{1,12}\.[0-9a-f]{64}", cookie):
        return None
    token, expires, signature = cookie.split(".")
    if int(expires) <= time.time():
        return None
    if not hmac.compare_digest(_signature(conn, f"{token}.{expires}"), signature):
        return None
    return token


class RateLimit:
    """Sliding windows with a hard cap on the number of in-memory clients."""

    def __init__(self, limit: int, seconds: int = 60) -> None:
        self.limit = limit
        self.seconds = seconds
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = Lock()

    def check(self, key: str) -> None:
        with self._lock:
            now = time.monotonic()
            cutoff = now - self.seconds
            while self._hits and next(iter(self._hits.values()))[-1] <= cutoff:
                self._hits.popitem(last=False)
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self.limit:
                raise HTTPException(
                    429,
                    "操作太频繁，请稍后再试。",
                    headers={"Retry-After": str(math.ceil(hits[0] - cutoff))},
                )
            hits.append(now)
            self._hits.move_to_end(key)
            if len(self._hits) > 10_000:
                self._hits.popitem(last=False)
