"""Cross-source search, edition boundaries and privacy."""

from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from trend_sift.api.app import create_app
from trend_sift.core.store import connect


@pytest.fixture()
def client(tmp_path: Path) -> Iterator[TestClient]:
    db = tmp_path / "archive.db"
    with TestClient(create_app(db, schedule_enabled=False, bookmark_token="secret")) as client:
        with connect(db) as conn:
            conn.executemany(
                """INSERT INTO gh_snapshots
                   (snapshot_date,period,rank,full_name,description,language,stars,fetched_at)
                   VALUES (?,?,?,?,?,?,?,'now')""",
                [
                    ("2026-09-10", "monthly", 2, "Org/DB", "early prototype", "Go", 100),
                    ("2026-09-11", "weekly", 1, "org/db", "100% local", "Rust", 120),
                    ("2026-09-11", "daily", 5, "Org/DB", "SQLite", "Rust", 125),
                    ("2026-10-01", "daily", 1, "test/app", "DB client", "Go", 10),
                ],
            )
            conn.executemany(
                """INSERT INTO gh_summaries
                   (full_name,summary_zh,prompt_version,created_at) VALUES ('org/DB',?,?,?)""",
                [("过期文本", "v1", "01"), ("轻量数据库", "v2", "02"), ("\t ", "v3", "03")],
            )
            conn.executemany(
                """INSERT INTO hn_snapshots
                   (snapshot_date,rank,object_id,title,url,fetched_at) VALUES (?,?,?,?,?,'now')""",
                [
                    ("2026-09-12", 1, "1", "DB news", "https://blog.example.com/hidden_path"),
                    ("2026-09-13", 2, "1", "DB news", "https://blog.example.com/hidden_path"),
                    ("2026-09-13", 3, "2", "AI coding with Rust", "https://[invalid"),
                    ("2026-09-13", 4, "3", "Rust AI coding tools", None),
                ],
            )
            conn.executemany(
                "INSERT INTO hn_editions VALUES (?,?)",
                [("2026-09-12", "2026-09-16"), ("2026-09-13", "2026-09-17")],
            )
            conn.execute(
                """INSERT INTO hn_summaries (object_id,summary_zh,prompt_version,created_at)
                   VALUES ('1','数据库讨论','v1','now')"""
            )
            before = list(conn.iterdump())
        yield client
        with connect(db) as conn:
            assert list(conn.iterdump()) == before


def test_rank_deduplicate_and_paginate(client: TestClient) -> None:
    response = client.post("/api/search", json={"q": " DB "})
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-robots-tag"] == "noindex"
    data = response.json()
    assert data["counts"] == {"github": 2, "hacker-news": 1}
    assert data["total"] == data["all_time_total"] == data["unfiltered_total"] == 3
    repo, story, app = data["items"]
    assert repo["period"] == "daily" and repo["item"]["rank"] == 5
    assert repo["item"]["summary_zh"] == "轻量数据库"
    assert repo["item"]["days_on_board"] == 2
    assert story["date"] == "2026-09-17" and story["content_date"] == "2026-09-13"
    assert story["item"]["summary_zh"] == "数据库讨论"
    assert app["item"]["full_name"] == "test/app"
    page = client.post("/api/search", json={"q": "db", "offset": 1, "limit": 1}).json()
    assert page["total"] == 3 and page["items"] == [story]
    recent = client.post("/api/search", json={"q": "db", "sort": "recent"}).json()
    assert recent["items"] == [app, story, repo]
    phrase = client.post("/api/search", json={"q": "Rust  AI"}).json()
    assert [hit["item"]["object_id"] for hit in phrase["items"]] == ["3", "2"]


def test_fields_and_date_filters(client: TestClient) -> None:
    def query(q: str, **filters: str):
        return client.post("/api/search", json={"q": q, **filters}).json()

    assert query("Rust 数据库")["total"] == 1
    assert query("EXAMPLE.COM 数据库")["total"] == 1
    assert query("hidden_path")["total"] == 0
    assert query("过期文本")["total"] == 0
    assert query("%")["items"][0]["period"] == "weekly"
    assert query("early")["items"][0]["period"] == "monthly"
    assert query("_")["total"] == query("' OR 1=1")["total"] == 0
    old = query("org/db", end="2026-09-10")["items"][0]
    assert old["item"]["stars"] == 100 and old["item"]["is_new"]
    hn = query("DB", start="2026-09-16", end="2026-09-16")
    assert hn["total"] == 1 and hn["items"][0]["content_date"] == "2026-09-12"
    none = query("数据库", source="github", start="2026-09-12")
    assert none["total"] == 0 and none["counts"]["hacker-news"] == 1
    assert none["all_time_total"] == 1 and none["unfiltered_total"] == 2
    assert query("数据库", source="hacker-news")["total"] == 1


@pytest.mark.parametrize("days", [7, 30, 90])
def test_recent_range(tmp_path: Path, days: int) -> None:
    db = tmp_path / "test.db"
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date()
    with TestClient(create_app(db, schedule_enabled=False)) as client:
        with connect(db) as conn:
            for age in [-1, 0, days - 1, days]:
                conn.execute(
                    """INSERT INTO gh_snapshots (snapshot_date,period,rank,full_name,fetched_at)
                       VALUES (?,'daily',1,?,'now')""",
                    ((today - timedelta(days=age)).isoformat(), f"test/{age}"),
                )
        data = client.post("/api/search", json={"q": "test", "days": days}).json()
        assert data["total"] == 2 and data["all_time_total"] == 4


def test_private_bookmarks_and_invalid_requests(tmp_path: Path) -> None:
    with TestClient(
        create_app(tmp_path / "test.db", schedule_enabled=False, bookmark_token="key")
    ) as client:
        saved = {"source": "github", "item_key": "x/y", "title": "private", "url": "https://x.io"}
        assert client.post(
            "/api/bookmarks", json=saved, headers={"X-Bookmark-Token": "key"}
        ).is_success
        assert client.post("/api/search", json={"q": "private"}).json()["total"] == 0
        assert client.get("/api/search?q=test").status_code == 405
        for bad in [
            {"q": " "},
            {"q": "a" * 121},
            {"q": "a\x00"},
            {"start": "2026-02-31"},
            {"start": "2026-03-01", "end": "2026-02-01"},
            {"days": 7, "end": "2026-01-02"},
            {"limit": 101},
            {"offset": -1},
            {"source": "bookmarks"},
            {"days": 5},
        ]:
            assert client.post("/api/search", json={"q": "a", **bad}).status_code == 422
