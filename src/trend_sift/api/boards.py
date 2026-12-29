"""Shared read models for JSON responses and public HTML."""

import sqlite3
from datetime import date, timedelta

from ..core.config import settings
from ..sources.github.config import Period
from .schemas import GithubBoard, GithubItem, HackerNewsBoard, HackerNewsItem

# Board and archive search rows must agree on summaries and historical metrics.
GITHUB_SUMMARY = """(SELECT summary_zh FROM gh_summaries m
               WHERE m.full_name=s.full_name COLLATE NOCASE
                 AND trim(m.summary_zh, char(9,10,13,32)) != ''
               ORDER BY m.created_at DESC, m.id DESC LIMIT 1)"""
HN_SUMMARY = """(SELECT summary_zh FROM hn_summaries m
           WHERE m.object_id=s.object_id AND trim(m.summary_zh) != ''
           ORDER BY m.created_at DESC, m.id DESC LIMIT 1)"""
GITHUB_HISTORY = """NOT EXISTS (SELECT 1 FROM gh_snapshots h
               WHERE h.full_name=s.full_name COLLATE NOCASE
               AND h.snapshot_date < s.snapshot_date) AS is_new,
           (SELECT COUNT(DISTINCT h.snapshot_date) FROM gh_snapshots h
               WHERE h.full_name=s.full_name COLLATE NOCASE
               AND h.snapshot_date <= s.snapshot_date) AS days_on_board,
           (SELECT MIN(h.snapshot_date) FROM gh_snapshots h
               WHERE h.full_name=s.full_name COLLATE NOCASE
               AND h.snapshot_date <= s.snapshot_date) AS first_seen"""


def github_board(conn: sqlite3.Connection, period: Period, day: str | None) -> GithubBoard:
    dates = [
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT snapshot_date FROM gh_snapshots WHERE period=? "
            "ORDER BY snapshot_date DESC",
            (period,),
        )
    ]
    selected = day or next(iter(dates), None)
    previous = next((d for d in dates if selected and d < selected), None)
    rows = conn.execute(
        f"""SELECT s.*, p.rank AS previous_rank,
           '/repo/' || project.slug AS history_path,
           {GITHUB_SUMMARY} AS summary_zh, {GITHUB_HISTORY}
           FROM gh_snapshots s LEFT JOIN gh_public_repos project ON project.slug=s.full_name
           LEFT JOIN gh_snapshots p
               ON p.full_name=s.full_name COLLATE NOCASE AND p.period=s.period AND p.snapshot_date=?
           WHERE s.snapshot_date=? AND s.period=? ORDER BY s.rank""",
        (previous, selected, period),
    ).fetchall()
    return GithubBoard(
        date=selected,
        dates=dates,
        updated_at=max((r["fetched_at"] for r in rows), default=None),
        items=[GithubItem.model_validate(dict(r)) for r in rows],
    )


def hn_board(
    conn: sqlite3.Connection, day: str | None, editions: dict[str, str] | None = None
) -> HackerNewsBoard:
    if editions is None:
        dates = [
            r[0]
            for r in conn.execute(
                "SELECT DISTINCT snapshot_date FROM hn_snapshots ORDER BY snapshot_date DESC"
            )
        ]
    else:
        dates = sorted(editions, reverse=True)
    selected = day or next(iter(dates), None)
    content = selected
    if editions is not None and selected:
        content = editions.get(selected)
        if content is None:
            # An absent edition may map to a day already pinned to a different issue.
            content = (
                date.fromisoformat(selected) - timedelta(days=settings.hn_lag_days)
            ).isoformat()
    rows = conn.execute(
        f"""SELECT s.*, {HN_SUMMARY} AS summary_zh
           FROM hn_snapshots s WHERE snapshot_date=? ORDER BY rank""",
        (content if selected in dates else None,),
    ).fetchall()
    return HackerNewsBoard(
        date=selected,
        dates=dates,
        content_date=content,
        updated_at=max((r["fetched_at"] for r in rows), default=None),
        items=[HackerNewsItem.model_validate(dict(r)) for r in rows],
    )
