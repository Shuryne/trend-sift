"""Read the published repository directory and per-period history from one archive snapshot."""

import sqlite3
from dataclasses import dataclass
from datetime import date
from urllib.parse import urlsplit

from ..sources.github.config import PERIODS, Period


@dataclass(frozen=True)
class Repository:
    slug: str
    full_name: str
    first_seen: str
    last_seen: str
    days: int
    daily_best: int | None
    language: str | None
    stars: int | None
    summary_zh: str | None

    @property
    def path(self) -> str:
        return f"/repo/{self.slug}"


def directory(conn: sqlite3.Connection, slug: str | None = None) -> list[Repository]:
    # Same-day boards may differ. Pick one latest observation explicitly.
    scope = "WHERE p.slug=?" if slug is not None else ""
    rows = conn.execute(
        f"""WITH stats AS (
                SELECT p.slug, MIN(s.snapshot_date) AS first_seen,
                       MAX(s.snapshot_date) AS last_seen,
                       COUNT(DISTINCT s.snapshot_date) AS days,
                       MIN(CASE WHEN s.period='daily' THEN s.rank END) AS daily_best
                FROM gh_public_repos p JOIN gh_snapshots s ON p.slug=s.full_name
                {scope}
                GROUP BY p.slug
            )
            SELECT stats.*, r.full_name, r.language, r.stars,
                (SELECT m.summary_zh FROM gh_summaries m
                 WHERE m.full_name=stats.slug COLLATE NOCASE
                   AND trim(m.summary_zh, char(9,10,13,32)) != ''
                 ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS summary_zh
            FROM stats JOIN gh_snapshots r ON r.id=(
                SELECT t.id FROM gh_snapshots t WHERE t.full_name=stats.slug COLLATE NOCASE
                ORDER BY t.snapshot_date DESC, t.fetched_at DESC, t.id DESC LIMIT 1
            )
            ORDER BY last_seen DESC, days DESC, slug""",
        (slug,) if slug is not None else (),
    )
    return [Repository(**dict(row)) for row in rows]


@dataclass(frozen=True)
class Observation:
    day: str
    rank: int
    stars: int | None
    stars_period: int | None


@dataclass(frozen=True)
class RankHistory:
    period: Period
    records: list[Observation]
    best: Observation
    ceiling: int
    points: list[tuple[float, float]]
    segments: list[str]


def rank_history(period: Period, records: list[Observation]) -> RankHistory:
    """Space observed ranks by appearance, breaking the line at every unobserved day."""
    best = min(records, key=lambda item: (item.rank, item.day))
    ceiling = max(5, ((max(r.rank for r in records) + 4) // 5) * 5)
    days = [date.fromisoformat(item.day).toordinal() for item in records]
    span = len(records) - 1
    points = []
    runs: list[list[str]] = []
    for i, item in enumerate(records):
        x = round(100 * (span - i) / span, 3) if span else 50.0
        y = round(100 * (item.rank - 1) / (ceiling - 1), 3)
        points.append((x, y))
        if i == 0 or days[i - 1] != days[i] + 1:
            runs.append([])
        runs[-1].append(f"{x},{y}")
    segments = [" ".join(run) for run in runs if len(run) > 1]
    return RankHistory(period, records, best, ceiling, points, segments)


@dataclass(frozen=True)
class Discussion:
    object_id: str
    title: str
    content_date: str
    edition: str | None
    points: int | None
    num_comments: int | None


def _links_to_repository(url: str, slug: str) -> bool:
    try:
        parsed = urlsplit(url)
    except ValueError:
        return False
    return (
        parsed.scheme in ("http", "https")
        and parsed.netloc.lower() in ("github.com", "www.github.com")
        and parsed.path.lower().removesuffix("/") in (f"/{slug}", f"/{slug}.git")
    )


def discussions(conn: sqlite3.Connection, slug: str, editions: dict[str, str]) -> list[Discussion]:
    by_content = {content: issue for issue, content in editions.items()}
    # Only a direct story link establishes the association. Do not guess from titles or forks.
    rows = conn.execute(
        """SELECT object_id, title, snapshot_date, points, num_comments, url FROM hn_snapshots
           WHERE instr(lower(url), ?) > 0 ORDER BY snapshot_date DESC, rank""",
        (f"github.com/{slug}",),
    )
    result: dict[str, Discussion] = {}
    for key, title, day, points, comments, url in rows:
        if key not in result and _links_to_repository(url, slug):
            result[key] = Discussion(key, title, day, by_content.get(day), points, comments)
    return list(result.values())


@dataclass(frozen=True)
class Project:
    repo: Repository
    histories: list[RankHistory]
    stories: list[Discussion]
    published: list[str]


def project_details(
    conn: sqlite3.Connection, slug: str, editions: dict[str, str], published: list[str]
) -> Project | None:
    matches = directory(conn, slug)
    if not matches:
        return None
    rows = conn.execute(
        """SELECT period, snapshot_date, rank, stars, stars_period
           FROM gh_snapshots WHERE full_name=? COLLATE NOCASE
           ORDER BY snapshot_date DESC, fetched_at DESC, id DESC""",
        (slug,),
    )
    grouped: dict[Period, dict[str, Observation]] = {p: {} for p in PERIODS}
    for period, day, rank, stars, growth in rows:
        grouped[period].setdefault(day, Observation(day, rank, stars, growth))
    histories = [rank_history(p, list(items.values())) for p, items in grouped.items() if items]
    return Project(matches[0], histories, discussions(conn, slug, editions), published)
