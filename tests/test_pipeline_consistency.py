import json
import sqlite3
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from trend_sift.api.app import create_app
from trend_sift.core.config import settings
from trend_sift.core.llm import LLMError
from trend_sift.core.schema import init_db
from trend_sift.core.store import connect
from trend_sift.sources.github import enrich as gh_enrich
from trend_sift.sources.github import pipeline as gh
from trend_sift.sources.github import summarize as gh_summary
from trend_sift.sources.github.models import RawPage
from trend_sift.sources.github.store import load_raw_page
from trend_sift.sources.hacker_news import enrich as hn_enrich
from trend_sift.sources.hacker_news import pipeline as hn
from trend_sift.sources.hacker_news import summarize as hn_summary
from trend_sift.sources.hacker_news.models import RawFeed
from trend_sift.sources.hacker_news.store import load_raw_feed

DAY = "2026-09-10"


@pytest.fixture
def db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "pipeline.db"
    monkeypatch.setattr(settings, "trend_sift_db_path", path)
    monkeypatch.setattr(settings, "hn_top_n", 10)
    init_db(path)
    return path


def page(*names: str, timestamp: str = "first") -> RawPage:
    html = "".join(
        f'<article class="Box-row"><h2><a href="/demo/{name}">{name}</a></h2></article>'
        for name in names
    )
    return RawPage(DAY, "daily", "https://example.org", 200, html, timestamp)


def feed(*names: str, timestamp: str = "first") -> RawFeed:
    body = json.dumps({"hits": [{"objectID": n, "title": n} for n in names]})
    return RawFeed(DAY, "https://example.org", 200, body, timestamp)


def test_network_calls_leave_database_writable(db: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    writes = []

    def write_during_request() -> None:
        # A second connection must be able to write immediately during every HTTP call.
        conn = sqlite3.connect(db, timeout=0)
        try:
            with conn:
                conn.execute(
                    "INSERT INTO bookmarks (source,item_key,title,url,created_at) "
                    "VALUES ('github', ?, 'title', 'https://example.org', ?)",
                    (str(len(writes)), DAY),
                )
            writes.append(True)
        finally:
            conn.close()

    def fetch_all(*args: object) -> dict[str, RawPage]:
        write_during_request()
        return {"daily": page("A", "B")}

    def fetch_day(*args: object) -> RawFeed:
        write_during_request()
        return feed("1", "2")

    def fetch_meta(client: object, name: str) -> gh_enrich.RepoMeta:
        write_during_request()
        return gh_enrich.RepoMeta(name, "demo", [], None, None, None, None)

    def fetch_article(*args: object) -> hn_enrich.ArticleFetch:
        write_during_request()
        return hn_enrich.ArticleFetch("article", "ok")

    monkeypatch.setattr(gh, "fetch_all", fetch_all)
    monkeypatch.setattr(hn, "fetch_day", fetch_day)
    monkeypatch.setattr(gh_enrich, "fetch_meta", fetch_meta)
    monkeypatch.setattr(hn_enrich, "fetch_article", fetch_article)
    assert gh.run_fetch(["daily"], DAY)["status"] == "ok"
    assert hn.run_fetch(DAY)["status"] == "ok"
    assert gh_enrich.enrich_repos(["demo/A", "demo/B"])["enriched"] == 2
    stories: list[tuple[str, str | None, str | None]] = [
        (key, "https://example.org", None) for key in ("1", "2")
    ]
    assert hn_enrich.enrich_stories(stories)["enriched"] == 2
    assert len(writes) == 6


@pytest.mark.parametrize("source", ["github", "hacker-news"])
def test_repeat_fetch_replaces_only_one_board(
    db: Path, monkeypatch: pytest.MonkeyPatch, source: str
) -> None:
    github = source == "github"
    raw = page("C", "A", timestamp="second") if github else feed("C", "A", timestamp="second")
    if github:
        monkeypatch.setattr(
            gh,
            "fetch_all",
            Mock(
                side_effect=[
                    {"daily": page("A", "B")},
                    {"daily": raw},
                    {"daily": page()},
                ]
            ),
        )
        with connect(db) as conn:
            conn.execute(
                "INSERT INTO gh_snapshots (snapshot_date,period,rank,full_name,fetched_at) "
                "VALUES (?, 'weekly', 1,'demo/weekly','first')",
                (DAY,),
            )
    else:
        monkeypatch.setattr(hn, "fetch_day", Mock(side_effect=[feed("A", "B"), raw, feed()]))

    def fetch():
        return gh.run_fetch(["daily"], DAY) if github else hn.run_fetch(DAY)

    with TestClient(create_app(db, schedule_enabled=False)) as client:
        assert fetch()["inserted"] == 2
        assert fetch()["inserted"] == 1
        url = f"/api/{source}?date={DAY}"
        board = client.get(url).json()
        assert board["updated_at"] == "second"
        assert [
            (r["rank"], r["full_name"].split("/")[-1] if github else r["title"])
            for r in board["items"]
        ] == [(1, "C"), (2, "A")]
        assert fetch()["status"] == "failed"
        assert client.get(url).json() == board
        if github:
            assert (
                client.get(url + "&period=weekly").json()["items"][0]["full_name"] == "demo/weekly"
            )
            assert gh.run_reparse(DAY, ["daily"])["periods"]["daily"]["inserted"] == 0
        else:
            assert hn.run_reparse(DAY)["inserted"] == 0
        assert client.get(url).json() == board


@pytest.mark.parametrize("github", [True, False])
def test_snapshot_insert_failure_rolls_back_entire_board(
    db: Path, monkeypatch: pytest.MonkeyPatch, github: bool
) -> None:
    table = "gh_snapshots" if github else "hn_snapshots"
    monkeypatch.setattr(
        gh, "fetch_all", Mock(side_effect=[{"daily": page("A")}, {"daily": page("B", "C")}])
    )
    monkeypatch.setattr(hn, "fetch_day", Mock(side_effect=[feed("A"), feed("B", "C")]))

    def fetch():
        return gh.run_fetch(["daily"], DAY) if github else hn.run_fetch(DAY)

    assert fetch()["status"] == "ok"
    with connect(db) as conn:
        conn.execute(f"""CREATE TRIGGER fail_insert BEFORE INSERT ON {table}
            WHEN NEW.rank=2 BEGIN SELECT RAISE(ABORT,'fail'); END""")
    assert fetch()["status"] == "failed"
    with connect(db) as conn:
        assert conn.execute(f"SELECT count(*) FROM {table}").fetchone()[0] == 1
        row = conn.execute(f"SELECT * FROM {table}").fetchone()
        if github:
            assert row["full_name"] == "demo/A"
            assert load_raw_page(conn, DAY, "daily") == page("A").html
        else:
            assert row["object_id"] == "A"
            assert load_raw_feed(conn, DAY) == feed("A").body


@pytest.mark.parametrize("github", [True, False])
def test_failed_force_refresh_preserves_cached_summary(
    db: Path, monkeypatch: pytest.MonkeyPatch, github: bool
) -> None:
    module = gh_summary if github else hn_summary
    table = "gh_summaries" if github else "hn_summaries"
    complete = Mock(
        side_effect=[
            {"summary_zh": "original"},
            LLMError("timeout"),
            {"summary_zh": "  "},
            {"summary_zh": None},
            {"summary_zh": "updated"},
        ]
    )
    monkeypatch.setattr(module, "complete_json", complete)

    def refresh():
        return module.summarize_batch([("item", "title")], force=True)[0]

    assert refresh().summary_zh == "original"
    for _ in range(3):
        assert refresh().error
        with connect(db) as conn:
            assert conn.execute(f"SELECT summary_zh FROM {table}").fetchone()[0] == "original"
    assert refresh().summary_zh == "updated"


@pytest.mark.parametrize("source", ["github", "hacker-news"])
@pytest.mark.parametrize(
    ("attempted", "failed", "expected"),
    [(0, 0, "ok"), (2, 1, "partial"), (2, 2, "failed")],
)
def test_summary_status(
    monkeypatch: pytest.MonkeyPatch, source: str, attempted: int, failed: int, expected: str
) -> None:
    pipeline = gh if source == "github" else hn
    monkeypatch.setattr(pipeline, "run_fetch", lambda *_: {"errors": []})
    monkeypatch.setattr(pipeline, "run_enrich", lambda *_: {"failed": 1})
    monkeypatch.setattr(
        pipeline, "run_summarize", lambda *_: {"attempted": attempted, "failed": failed}
    )
    result = gh.run_all(["daily"], DAY) if source == "github" else hn.run_all(DAY)
    assert result["status"] == expected
    assert bool(result["errors"]) == bool(failed)


def test_conflicting_issue_keeps_published_day_and_raw_response(
    db: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dataclasses import replace

    other = "2026-09-11"
    monkeypatch.setattr(settings, "hn_lag_days", 2)
    monkeypatch.setattr(hn, "fetch_day", lambda day: replace(feed(day), snapshot_date=day))
    assert hn.run_fetch(DAY)["status"] == "ok"
    monkeypatch.setattr(settings, "hn_lag_days", 1)
    result = hn.run_fetch(other)
    assert result["status"] == "failed"
    assert "2026-09-12" in result["errors"][0] and DAY in result["errors"][0]
    with connect(db) as conn:
        assert load_raw_feed(conn, other) == feed(other).body
        assert [tuple(r) for r in conn.execute("SELECT * FROM hn_editions")] == [
            (DAY, "2026-09-12")
        ]
        assert not conn.execute(
            "SELECT 1 FROM hn_snapshots WHERE snapshot_date=?", (other,)
        ).fetchone()
    monkeypatch.setattr(settings, "hn_lag_days", 2)
    assert hn.run_reparse(other)["inserted"] == 1
