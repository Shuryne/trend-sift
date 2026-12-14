"""Stable public issue dates, independent of later HN scheduling changes."""

import logging
import sqlite3
from datetime import date, timedelta

from .config import settings

log = logging.getLogger(__name__)

EDITION_SCHEMA = """
CREATE TABLE IF NOT EXISTS hn_editions (
    content_date TEXT PRIMARY KEY,
    edition_date TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS archive_window (
    id INTEGER PRIMARY KEY CHECK(id=1),
    first_edition TEXT NOT NULL
);
"""
INITIAL_ISSUES = 30


def edition_for(content: str) -> str:
    return (date.fromisoformat(content) + timedelta(days=settings.hn_lag_days)).isoformat()


class EditionConflict(ValueError):
    """Two different content days cannot share a public issue URL."""


def record_edition(conn: sqlite3.Connection, content: str) -> None:
    """Pin a single date without moving an existing issue when the lag changes."""
    if conn.execute("SELECT 1 FROM hn_editions WHERE content_date=?", (content,)).fetchone():
        return
    issue = edition_for(content)
    try:
        conn.execute("INSERT INTO hn_editions VALUES (?, ?)", (content, issue))
    except sqlite3.IntegrityError as exc:
        existing = conn.execute(
            "SELECT content_date FROM hn_editions WHERE edition_date=?", (issue,)
        ).fetchone()
        if not existing:
            raise
        raise EditionConflict(
            f"HN 期号 {issue} 已登记内容日 {existing[0]}，无法登记 {content}，请检查 HN_LAG_DAYS"
        ) from exc


def backfill_editions(conn: sqlite3.Connection) -> None:
    rows = conn.execute(
        "SELECT DISTINCT snapshot_date FROM hn_snapshots "
        "EXCEPT SELECT content_date FROM hn_editions"
    ).fetchall()
    for (content,) in rows:
        try:
            record_edition(conn, content)
        except EditionConflict as exc:
            # Keep older imports readable by content date even when publication conflicts.
            log.error("%s", exc)


def hn_dates(conn: sqlite3.Connection) -> dict[str, str]:
    """Map displayed issues to real UTC dates, including unregistered imports."""
    rows = conn.execute(
        """SELECT d.snapshot_date, e.edition_date
           FROM (SELECT DISTINCT snapshot_date FROM hn_snapshots) d
           LEFT JOIN hn_editions e ON e.content_date=d.snapshot_date
           ORDER BY e.edition_date DESC"""
    )
    result: dict[str, str] = {}
    for content, edition in rows:
        issue = edition or edition_for(content)
        if issue not in result:
            result[issue] = content
    return result


def daily_dates(conn: sqlite3.Connection, hn: dict[str, str]) -> list[str]:
    days = {
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT snapshot_date FROM gh_snapshots WHERE period='daily'"
        )
    }
    return sorted(days.union(hn), reverse=True)


def initialize_archive(conn: sqlite3.Connection, *, backfill: bool = True) -> None:
    """Set the initial publication boundary once. New issues must not evict old URLs."""
    if backfill:
        backfill_editions(conn)
    if conn.execute("SELECT 1 FROM archive_window").fetchone():
        return
    dates = daily_dates(conn, hn_dates(conn))
    if dates:
        conn.execute(
            "INSERT OR IGNORE INTO archive_window VALUES (1,?)", (dates[:INITIAL_ISSUES][-1],)
        )


def published_dates(conn: sqlite3.Connection, dates: list[str]) -> list[str]:
    row = conn.execute("SELECT first_edition FROM archive_window").fetchone()
    return [day for day in dates if day >= row[0]] if row else dates[:INITIAL_ISSUES]
