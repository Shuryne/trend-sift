"""Stable public issue dates, independent of later HN scheduling changes."""

import sqlite3
from datetime import date, timedelta

from .config import settings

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


def record_editions(conn: sqlite3.Connection) -> None:
    """Backfill existing snapshots and pin newly collected UTC dates in the same transaction."""
    conn.execute(
        """INSERT OR IGNORE INTO hn_editions (content_date, edition_date)
           SELECT DISTINCT snapshot_date, date(snapshot_date, ?)
           FROM hn_snapshots WHERE snapshot_date NOT IN (SELECT content_date FROM hn_editions)""",
        (f"+{settings.hn_lag_days} days",),
    )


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
        result.setdefault(edition or edition_for(content), content)
    return result


def daily_dates(conn: sqlite3.Connection, hn: dict[str, str]) -> list[str]:
    days = {
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT snapshot_date FROM gh_snapshots WHERE period='daily'"
        )
    }
    return sorted(days.union(hn), reverse=True)


def initialize_archive(conn: sqlite3.Connection) -> None:
    """Set the initial publication boundary once. New issues must not evict old URLs."""
    record_editions(conn)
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
