"""Per-application database and bookmark access dependencies."""

import hmac
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

from fastapi import Header, HTTPException

from ..core.config import settings

ReadConnection = Callable[[], sqlite3.Connection]


def reader_for(database: Path) -> ReadConnection:
    """Open and close the connection on the same thread as the synchronous query."""
    uri = database.as_uri() + "?mode=ro"

    def read_connection() -> sqlite3.Connection:
        conn = sqlite3.connect(uri, uri=True, timeout=10)
        conn.row_factory = sqlite3.Row
        return conn

    return read_connection


@dataclass(frozen=True)
class BookmarkAccess:
    token: str | None

    @property
    def expected(self) -> str:
        return (settings.bookmark_token if self.token is None else self.token).strip()

    def require(self, x_bookmark_token: Annotated[str | None, Header()] = None) -> None:
        expected = self.expected
        if expected and (
            not x_bookmark_token or not hmac.compare_digest(x_bookmark_token.strip(), expected)
        ):
            raise HTTPException(401, "收藏口令不正确或未填写")
