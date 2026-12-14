"""Create the fresh trend-sift SQLite schema."""

import secrets
from pathlib import Path

from ..sources.github.store import GH_SCHEMA, publish_repositories
from ..sources.hacker_news.store import HN_SCHEMA
from .editions import EDITION_SCHEMA, initialize_archive
from .store import COMMON_SCHEMA, connect


def init_db(db_path: Path | None = None, *, backfill: bool = True) -> None:
    """Create schema once per command. Web startup also reconciles imported history."""
    with connect(db_path) as conn:
        conn.executescript(COMMON_SCHEMA + GH_SCHEMA + HN_SCHEMA + EDITION_SCHEMA)
        conn.execute(
            "INSERT OR IGNORE INTO like_signing_key (id, secret) VALUES (1, ?)",
            (secrets.token_bytes(32),),
        )
        initialize_archive(conn, backfill=backfill)
        if backfill:
            publish_repositories(conn)
