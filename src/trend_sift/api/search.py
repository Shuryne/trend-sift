"""Rank public archive matches, then load full metadata for just one page."""

import sqlite3
from dataclasses import dataclass
from urllib.parse import urlsplit

from ..core.editions import hn_dates
from .boards import GITHUB_HISTORY, GITHUB_SUMMARY, HN_SUMMARY
from .schemas import GithubItem, HackerNewsItem, ItemSource, SearchHit, SearchQuery, SearchResults


@dataclass(frozen=True)
class Match:
    source: ItemSource
    row_id: int
    issue: str | None
    score: int
    rank: int


def _hostname(url: str | None) -> str:
    try:
        return (urlsplit(url or "").hostname or "").removeprefix("www.")
    except ValueError:
        return ""


def _load_page(conn: sqlite3.Connection, matches: list[Match]) -> list[SearchHit]:
    rows: dict[tuple[str, int], sqlite3.Row] = {}
    for source, query in (
        (
            "github",
            f"""SELECT s.*, {GITHUB_SUMMARY} AS summary_zh, {GITHUB_HISTORY},
                      '/repo/' || project.slug AS history_path
                      FROM gh_snapshots s LEFT JOIN gh_public_repos project
                      ON project.slug=s.full_name""",
        ),
        ("hacker-news", f"SELECT s.*, {HN_SUMMARY} AS summary_zh FROM hn_snapshots s"),
    ):
        ids = [m.row_id for m in matches if m.source == source]
        if ids:
            placeholders = ",".join("?" for _ in ids)
            for row in conn.execute(f"{query} WHERE s.id IN ({placeholders})", ids):
                rows[source, row["id"]] = row

    items = []
    for match in matches:
        row = rows[match.source, match.row_id]
        github = match.source == "github"
        model = GithubItem if github else HackerNewsItem
        items.append(
            SearchHit(
                source=match.source,
                date=match.issue,
                content_date=row["snapshot_date"],
                period=row["period"] if github else "daily",
                item=model.model_validate(dict(row)),
            )
        )
    return items


def search_archive(
    conn: sqlite3.Connection,
    payload: SearchQuery,
    start: str | None,
    end: str | None,
) -> SearchResults:
    source, offset = payload.source, payload.offset
    phrase = " ".join(payload.q.lower().split())
    terms = set(phrase.split())
    editions = {content: issue for issue, content in hn_dates(conn).items()}
    all_time: set[tuple[ItemSource, str]] = set()
    selected: dict[tuple[ItemSource, str], Match] = {}

    # Within each source the first matching snapshot in range wins. Older
    # descriptions remain searchable even after a repository changes focus.
    def collect(kind: ItemSource, sql: str) -> None:
        for row_id, day, rank, key, title, description, language, url, summary in conn.execute(sql):
            identity = (kind, key)
            issue = day if kind == "github" else editions.get(day)
            previous = selected.get(identity)
            if previous and (previous.issue or "") >= (issue or ""):
                continue
            inside = not (start or end) or (
                issue is not None and (not start or issue >= start) and (not end or issue <= end)
            )
            if not inside and identity in all_time:
                continue
            heading = title.lower()
            if heading == phrase or (kind == "github" and heading.partition("/")[2] == phrase):
                score = 4
            elif phrase in heading:
                score = 3
            elif all(term in heading for term in terms):
                score = 2
            else:
                body = " ".join((heading, description or "", language or "", summary or "")).lower()
                missing = [term for term in terms if term not in body]
                if missing:
                    if not url:
                        continue
                    host = _hostname(url)
                    if any(term not in host for term in missing):
                        continue
                score = 1
            all_time.add(identity)
            if inside:
                selected[identity] = Match(kind, row_id, issue, score, rank)

    collect(
        "github",
        f"""SELECT id, snapshot_date, rank, lower(full_name), full_name,
            description, language, NULL, {GITHUB_SUMMARY}
            FROM gh_snapshots s
            ORDER BY snapshot_date DESC, period='daily' DESC, period='weekly' DESC, rank, id""",
    )
    collect(
        "hacker-news",
        f"""SELECT id, snapshot_date, rank, object_id, title,
            NULL, NULL, url, {HN_SUMMARY}
            FROM hn_snapshots s ORDER BY snapshot_date DESC, rank, id""",
    )

    counts: dict[ItemSource, int] = {"github": 0, "hacker-news": 0}
    results = []
    for item in selected.values():
        counts[item.source] += 1
        if not source or item.source == source:
            results.append(item)
    results.sort(key=lambda m: (m.issue or "", -m.rank, m.source, m.row_id), reverse=True)
    if payload.sort == "relevance":
        results.sort(key=lambda m: m.score, reverse=True)
    return SearchResults(
        total=len(results),
        counts=counts,
        all_time_total=sum(1 for kind, _ in all_time if not source or source == kind),
        unfiltered_total=len(all_time),
        items=_load_page(conn, results[offset : offset + payload.limit]),
    )
