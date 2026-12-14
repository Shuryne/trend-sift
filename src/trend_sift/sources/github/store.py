"""GitHub persistence schema plus raw-page and snapshot operations.

Enrichment, summary, and notification writes stay with their producing modules because
their SQL is coupled to API calls, prompt versions, and delivery semantics.
"""

import gzip
import re
import sqlite3
from collections.abc import Iterable

from .config import Period
from .models import RawPage, RepoSnapshot

GH_SCHEMA = """
CREATE TABLE IF NOT EXISTS gh_raw_pages (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_date TEXT    NOT NULL,
    period        TEXT    NOT NULL,
    url           TEXT    NOT NULL,
    http_status   INTEGER NOT NULL,
    html_gz       BLOB    NOT NULL,
    fetched_at    TEXT    NOT NULL,
    UNIQUE(snapshot_date, period)
);

CREATE TABLE IF NOT EXISTS gh_snapshots (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_date TEXT    NOT NULL,
    period        TEXT    NOT NULL,
    rank          INTEGER NOT NULL,
    full_name     TEXT    NOT NULL,
    description   TEXT,
    language      TEXT,
    stars         INTEGER,
    forks         INTEGER,
    stars_period  INTEGER,
    fetched_at    TEXT    NOT NULL,
    UNIQUE(snapshot_date, period, full_name)
);
CREATE INDEX IF NOT EXISTS idx_gh_snap_repo ON gh_snapshots(full_name, snapshot_date);
CREATE INDEX IF NOT EXISTS idx_gh_snap_repo_nocase ON gh_snapshots(full_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_gh_snap_date ON gh_snapshots(snapshot_date, period, rank);

CREATE TABLE IF NOT EXISTS gh_repos (
    full_name   TEXT PRIMARY KEY,
    owner       TEXT,
    topics      TEXT,
    readme_head TEXT,
    homepage    TEXT,
    license     TEXT,
    created_at  TEXT,
    enriched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gh_summaries (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name      TEXT NOT NULL,
    summary_zh     TEXT,
    prompt_version TEXT NOT NULL,
    model          TEXT,
    created_at     TEXT NOT NULL,
    UNIQUE(full_name, prompt_version)
);
CREATE INDEX IF NOT EXISTS idx_gh_summary_name ON gh_summaries(full_name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS gh_public_repos (
    slug TEXT PRIMARY KEY COLLATE NOCASE
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS gh_repo_clicks (
    day     TEXT NOT NULL,
    slug    TEXT NOT NULL REFERENCES gh_public_repos(slug),
    source  TEXT NOT NULL,
    action  TEXT NOT NULL,
    clicks  INTEGER NOT NULL,
    PRIMARY KEY (day, slug, source, action)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS gh_notifications (
    full_name         TEXT PRIMARY KEY,
    first_notified_at TEXT NOT NULL,
    snapshot_date     TEXT NOT NULL
);
"""


def publish_repositories(conn: sqlite3.Connection, names: Iterable[str] | None = None) -> None:
    """Backfill at startup, then admit new repositories in the transaction that qualifies them."""
    keys = tuple(names) if names is not None else ()
    if names is not None and not keys:
        return
    scope = f"AND s.full_name COLLATE NOCASE IN ({','.join('?' for _ in keys)})" if keys else ""
    rows = conn.execute(
        f"""SELECT lower(s.full_name) FROM gh_snapshots s
            WHERE s.period IN ('daily', 'weekly', 'monthly')
              AND NOT EXISTS (SELECT 1 FROM gh_public_repos WHERE slug=s.full_name)
              {scope}
            GROUP BY s.full_name COLLATE NOCASE
            HAVING COUNT(DISTINCT snapshot_date) >= 7
               AND COUNT(DISTINCT period) >= 2
               AND COUNT(DISTINCT CASE WHEN period='daily' THEN snapshot_date END) >= 2
               AND MIN(CASE WHEN period='daily' THEN rank END) <= 5
               AND EXISTS (SELECT 1 FROM gh_summaries m
                           WHERE m.full_name=s.full_name COLLATE NOCASE
                             AND trim(m.summary_zh, char(9,10,13,32)) != '')""",
        keys,
    )
    slugs = [
        (slug,) for (slug,) in rows if re.fullmatch(r"[a-z0-9-]+/(?!\.{1,2}$)[a-z0-9._-]+", slug)
    ]
    conn.executemany("INSERT OR IGNORE INTO gh_public_repos(slug) VALUES (?)", slugs)


# --------------------------------------------------------------------------
# Layer 0: archived raw HTML.
# --------------------------------------------------------------------------


def save_raw_page(conn: sqlite3.Connection, page: RawPage, *, overwrite: bool = True) -> None:
    """Archive raw HTML, retaining the latest response for a period and date."""
    conn.execute(
        """
        INSERT INTO gh_raw_pages (snapshot_date, period, url, http_status, html_gz, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(snapshot_date, period) DO UPDATE SET
            url=excluded.url,
            http_status=excluded.http_status,
            html_gz=excluded.html_gz,
            fetched_at=excluded.fetched_at
        WHERE ?
        """,
        (
            page.snapshot_date,
            page.period,
            page.url,
            page.http_status,
            gzip.compress(page.html.encode("utf-8")),
            page.fetched_at,
            overwrite,
        ),
    )


def load_archived_page(
    conn: sqlite3.Connection, snapshot_date: str, period: Period
) -> tuple[str, str] | None:
    """Load archived HTML and the original fetch time for replay."""
    row = conn.execute(
        "SELECT html_gz, fetched_at FROM gh_raw_pages WHERE snapshot_date = ? AND period = ?",
        (snapshot_date, period),
    ).fetchone()
    if row is None:
        return None
    return gzip.decompress(row["html_gz"]).decode("utf-8"), row["fetched_at"]


def load_raw_page(conn: sqlite3.Connection, snapshot_date: str, period: Period) -> str | None:
    archived = load_archived_page(conn, snapshot_date, period)
    return archived[0] if archived else None


# --------------------------------------------------------------------------
# Layer 1: complete board snapshots.
# --------------------------------------------------------------------------


def save_snapshots(conn: sqlite3.Connection, snaps: Iterable[RepoSnapshot]) -> int:
    """Replace one complete board atomically and count newly appearing keys."""
    items = list(snaps)
    if not items:
        return 0
    boards = {(s.snapshot_date, s.period) for s in items}
    keys = {s.full_name for s in items}
    if len(boards) != 1 or len(keys) != len(items) or len({s.rank for s in items}) != len(items):
        raise ValueError("Invalid snapshot batch")
    board = boards.pop()
    previous = {
        row[0]
        for row in conn.execute(
            "SELECT full_name FROM gh_snapshots WHERE snapshot_date = ? AND period = ?", board
        )
    }
    rows = [
        (
            s.snapshot_date,
            s.period,
            s.rank,
            s.full_name,
            s.description,
            s.language,
            s.stars,
            s.forks,
            s.stars_period,
            s.fetched_at,
        )
        for s in items
    ]
    conn.execute("DELETE FROM gh_snapshots WHERE snapshot_date = ? AND period = ?", board)
    conn.executemany(
        """
        INSERT INTO gh_snapshots
            (snapshot_date, period, rank, full_name, description,
             language, stars, forks, stars_period, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    publish_repositories(conn, keys)
    return len(keys - previous)


def repos_seen_before(conn: sqlite3.Connection, snapshot_date: str) -> set[str]:
    """Return repositories observed before the requested snapshot date."""
    rows = conn.execute(
        "SELECT DISTINCT full_name FROM gh_snapshots WHERE snapshot_date < ?",
        (snapshot_date,),
    ).fetchall()
    return {r["full_name"] for r in rows}


def distinct_repos_on(conn: sqlite3.Connection, snapshot_date: str) -> list[sqlite3.Row]:
    """Return repositories deduplicated across periods using their best rank.

    Enrichment and summaries are repository-level; notifications retain period detail.
    """
    return conn.execute(
        """
        SELECT full_name, description, language, stars, forks,
               MIN(rank) AS best_rank,
               MAX(stars_period) AS stars_period,
               GROUP_CONCAT(period) AS periods
        FROM gh_snapshots
        WHERE snapshot_date = ?
        GROUP BY full_name
        ORDER BY best_rank
        """,
        (snapshot_date,),
    ).fetchall()


def days_on_board(conn: sqlite3.Connection, full_name: str) -> int:
    row = conn.execute(
        "SELECT COUNT(DISTINCT snapshot_date) AS n FROM gh_snapshots WHERE full_name = ?",
        (full_name,),
    ).fetchone()
    return row["n"] if row else 0
