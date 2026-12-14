"""Bookmark storage and conversion of legacy SQLite rows."""

import sqlite3
from datetime import date

from pydantic import ValidationError

from ..core.store import now_iso
from ..sources.github.config import PERIODS
from .schemas import BookmarkCreate, BookmarkItem, BookmarkMeta, ItemSource


def _from_row(row: sqlite3.Row) -> BookmarkItem:
    try:
        meta = BookmarkMeta.model_validate_json(row["meta_json"])
    except ValidationError:
        # Old clients could store arbitrary metadata. Keep the bookmark readable.
        meta = BookmarkMeta()
    try:
        board_date = date.fromisoformat(row["board_date"]) if row["board_date"] else None
    except ValueError:
        board_date = None
    return BookmarkItem(
        source=row["source"],
        item_key=row["item_key"],
        title=row["title"],
        url=row["url"],
        discussion_url=row["discussion_url"],
        description=row["description"],
        summary_zh=row["summary_zh"],
        meta=meta,
        board_date=board_date,
        period=row["period"] if row["period"] in PERIODS else None,
        created_at=row["created_at"],
    )


def list_items(conn: sqlite3.Connection) -> list[BookmarkItem]:
    # Old archives can contain multiple spellings. Keep the most recent one visible.
    rows = conn.execute("SELECT * FROM bookmarks ORDER BY created_at DESC, rowid DESC")
    seen: set[str] = set()
    result = []
    for row in rows:
        if row["source"] == "github":
            key = row["item_key"].lower()
            if key in seen:
                continue
            seen.add(key)
        result.append(_from_row(row))
    return result


def save(conn: sqlite3.Connection, payload: BookmarkCreate) -> BookmarkItem:
    key = payload.item_key
    if payload.source == "github":
        # Serialize the spelling lookup with the upsert, including on older databases.
        conn.execute("BEGIN IMMEDIATE")
        existing = conn.execute(
            """SELECT item_key FROM bookmarks WHERE source='github' AND item_key=? COLLATE NOCASE
               ORDER BY created_at DESC, rowid DESC LIMIT 1""",
            (key,),
        ).fetchone()
        if existing:
            key = existing[0]
    created_at = now_iso()
    meta_json = payload.meta.model_dump_json(exclude_none=True)
    conn.execute(
        """INSERT INTO bookmarks
           (source, item_key, title, url, discussion_url, description,
            summary_zh, meta_json, board_date, period, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(source, item_key) DO UPDATE SET
               title = excluded.title,
               url = excluded.url,
               discussion_url = excluded.discussion_url,
               description = excluded.description,
               summary_zh = excluded.summary_zh,
               meta_json = excluded.meta_json,
               board_date = excluded.board_date,
               period = excluded.period""",
        (
            payload.source,
            key,
            payload.title,
            str(payload.url),
            str(payload.discussion_url) if payload.discussion_url else None,
            payload.description,
            payload.summary_zh,
            meta_json,
            payload.board_date.isoformat() if payload.board_date else None,
            payload.period,
            created_at,
        ),
    )
    row = conn.execute(
        "SELECT * FROM bookmarks WHERE source = ? AND item_key = ?",
        (payload.source, key),
    ).fetchone()
    assert row is not None
    return _from_row(row)


def delete(conn: sqlite3.Connection, source: ItemSource, item_key: str) -> bool:
    collation = "NOCASE" if source == "github" else "BINARY"
    cur = conn.execute(
        f"DELETE FROM bookmarks WHERE source = ? AND item_key = ? COLLATE {collation}",
        (source, item_key),
    )
    return cur.rowcount > 0
