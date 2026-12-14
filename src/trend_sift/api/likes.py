"""Read and update reader likes independently of board dates and periods."""

import sqlite3
from collections.abc import Sequence
from itertools import chain

from ..core.store import now_iso
from .schemas import LikeState, LikeTarget, LikeUpdate


def states(
    conn: sqlite3.Connection, items: Sequence[LikeTarget], visitor_id: str | None
) -> list[LikeState]:
    """Only archived items are eligible, including when viewed in shared bookmarks."""
    keys = dict.fromkeys((item.source, item.item_key) for item in items)
    values = ", ".join("(?, ?)" for _ in keys)
    rows = conn.execute(
        f"""WITH requested(source, item_key) AS (VALUES {values})
            SELECT r.source, r.item_key,
                (SELECT COUNT(*) FROM likes l
                 WHERE l.source=r.source AND l.item_key=r.item_key) AS count,
                EXISTS(SELECT 1 FROM likes l
                       WHERE l.source=r.source AND l.item_key=r.item_key
                       AND l.visitor_id=?) AS liked
            FROM requested r
            WHERE CASE r.source
                WHEN 'github' THEN EXISTS(
                    SELECT 1 FROM gh_snapshots WHERE full_name=r.item_key COLLATE NOCASE
                )
                WHEN 'hacker-news' THEN EXISTS(
                    SELECT 1 FROM hn_snapshots WHERE object_id=r.item_key
                )
            END""",
        [*chain.from_iterable(keys), visitor_id],
    )
    return [LikeState.model_validate(dict(row)) for row in rows]


def set_like(conn: sqlite3.Connection, item: LikeUpdate, visitor_id: str) -> LikeState | None:
    # Reserve the writer before checking the archive and computing the new total.
    conn.execute("BEGIN IMMEDIATE")
    current = states(conn, [item], visitor_id)
    if not current:
        return None
    state = current[0]
    if item.liked == state.liked:
        return state

    key = (item.source, item.item_key, visitor_id)
    if item.liked:
        conn.execute(
            "INSERT INTO likes (source, item_key, visitor_id, created_at) VALUES (?, ?, ?, ?)",
            (*key, now_iso()),
        )
        state.count += 1
    else:
        conn.execute("DELETE FROM likes WHERE source=? AND item_key=? AND visitor_id=?", key)
        state.count -= 1
    state.liked = item.liked
    return state
