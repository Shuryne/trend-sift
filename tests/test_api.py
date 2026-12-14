"""Exercise the public read API against isolated archive databases."""

import asyncio
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from trend_sift.api.app import create_app
from trend_sift.core.config import settings
from trend_sift.core.store import connect


@pytest.fixture(autouse=True)
def disable_schedule(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "schedule_enabled", False)


def test_empty_database_and_static_site(tmp_path: Path) -> None:
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<html>Trend Sift</html>")
    (web / "assets" / "app.js").write_text("console.log('ready')")
    with TestClient(create_app(tmp_path / "empty.db", web)) as client:
        assert client.get("/api/health").json() == {"status": "ok"}
        assert client.get("/api/github").json() == {
            "date": None,
            "dates": [],
            "updated_at": None,
            "items": [],
        }
        assert client.get("/api/hacker-news").json()["items"] == []
        assert client.get("/").status_code == 200
        assert client.get("/assets/app.js").status_code == 200
        assert client.get("/api/missing").status_code == 404
        assert client.get("/.env").status_code == 404
        assert client.get("/api/github?period=bad").status_code == 422
        assert client.get("/api/github?date=2026-99-99").status_code == 422
        assert client.get("/api/hacker-news?date=invalid").status_code == 422


def test_archive_dates_periods_summaries_and_no_writes(tmp_path: Path) -> None:
    db = tmp_path / "archive.db"
    with TestClient(create_app(db, tmp_path / "missing")) as client:
        with connect(db) as conn:
            conn.executemany(
                "INSERT INTO gh_snapshots "
                "(snapshot_date,period,rank,full_name,fetched_at) VALUES (?,?,?,?,?)",
                [
                    ("2026-09-16", "daily", 2, "team/two", "2026-09-16T09:00:00+08:00"),
                    ("2026-09-16", "daily", 1, "team/one", "2026-09-16T09:00:00+08:00"),
                    ("2026-09-15", "daily", 1, "team/old", "2026-09-15T09:00:00+08:00"),
                    ("2026-09-14", "weekly", 1, "team/week", "2026-09-14T09:00:00+08:00"),
                ],
            )
            conn.executemany(
                "INSERT INTO gh_summaries "
                "(full_name,summary_zh,prompt_version,created_at) VALUES (?,?,?,?)",
                [
                    ("team/one", "旧摘要", "v1", "2026-09-15"),
                    ("team/one", "最新摘要", "v2", "2026-09-16"),
                    ("team/one", "", "v3", "2026-09-17"),
                ],
            )
            conn.execute(
                "INSERT INTO hn_snapshots "
                "(snapshot_date,rank,object_id,title,url,fetched_at) VALUES (?,?,?,?,?,?)",
                ("2026-09-14", 1, "123", "A story", "https://example.com", "2026-09-16"),
            )
            conn.executemany(
                "INSERT INTO hn_summaries "
                "(object_id,summary_zh,prompt_version,created_at) VALUES (?,?,?,?)",
                [("123", "旧闻", "v1", "2026-09-15"), ("123", "新摘要", "v2", "2026-09-16")],
            )
            before = list(conn.iterdump())
        result = client.get("/api/github").json()
        assert result["date"] == "2026-09-16"
        assert result["dates"] == ["2026-09-16", "2026-09-15"]
        assert [r["full_name"] for r in result["items"]] == ["team/one", "team/two"]
        assert result["items"][0]["summary_zh"] == "最新摘要"
        assert result["items"][1]["summary_zh"] is None
        assert "fetched_at" not in result["items"][0]
        assert (
            client.get("/api/github?date=2026-09-15").json()["items"][0]["full_name"] == "team/old"
        )
        assert client.get("/api/github?period=weekly").json()["date"] == "2026-09-14"
        assert client.get("/api/github?date=2020-01-01").json()["items"] == []
        hn = client.get("/api/hacker-news").json()
        assert hn["date"] == "2026-09-14"
        assert hn["items"][0]["summary_zh"] == "新摘要"
        assert client.get("/api/hacker-news?date=2020-01-01").json()["items"] == []
        assert client.get("/").status_code == 503
        with connect(db) as verify:
            assert list(verify.iterdump()) == before
            assert verify.execute("SELECT COUNT(*) FROM runs").fetchone()[0] == 0


def test_github_new_and_days_use_only_history_through_selected_date(tmp_path: Path) -> None:
    db = tmp_path / "history.db"
    with TestClient(create_app(db)) as client:
        with connect(db) as conn:
            conn.executemany(
                "INSERT INTO gh_snapshots "
                "(snapshot_date,period,rank,full_name,fetched_at) VALUES (?,?,?,?,?)",
                [
                    ("2026-09-10", "weekly", 1, "team/returning", "2026-09-10"),
                    ("2026-09-10", "monthly", 1, "team/returning", "2026-09-10"),
                    ("2026-09-14", "daily", 1, "team/returning", "2026-09-14"),
                    ("2026-09-14", "weekly", 1, "team/returning", "2026-09-14"),
                    ("2026-09-14", "daily", 2, "team/new", "2026-09-14"),
                    ("2026-09-14", "weekly", 2, "team/new", "2026-09-14"),
                    ("2026-09-16", "daily", 1, "team/returning", "2026-09-16"),
                    ("2026-09-16", "daily", 2, "team/new", "2026-09-16"),
                ],
            )
        for period in ("daily", "weekly"):
            old, new = client.get(f"/api/github?date=2026-09-14&period={period}").json()["items"]
            assert old["is_new"] is False
            assert old["days_on_board"] == 2
            assert old["first_seen"] == "2026-09-10"
            assert new["is_new"] is True
            assert new["days_on_board"] == 1
            assert new["first_seen"] == "2026-09-14"
        first = client.get("/api/github?date=2026-09-10&period=weekly").json()["items"][0]
        assert first["is_new"] is True
        assert first["days_on_board"] == 1
        latest = client.get("/api/github").json()["items"]
        assert [item["days_on_board"] for item in latest] == [3, 2]
        assert all(not item["is_new"] for item in latest)


def test_scheduler_lifecycle(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from trend_sift.api import app as api_module
    from trend_sift.cli import commands

    calls: list[str] = []

    async def loop(schedule_time: str, timezone: str) -> None:
        calls.extend([schedule_time, timezone])
        try:
            await asyncio.Future()
        finally:
            calls.append("cancelled")

    monkeypatch.setattr(api_module, "daily_loop", loop)
    monkeypatch.setattr(commands, "setup_logging", Mock())
    with TestClient(create_app(tmp_path / "test.db", schedule_enabled=True)) as client:
        assert client.get("/api/health").status_code == 200
        assert calls == [settings.schedule_time, settings.schedule_timezone]
    assert calls[-1] == "cancelled"


@pytest.mark.parametrize(
    ("lag_days", "edition", "content"),
    [
        (2, "2026-09-17", "2026-09-15"),
        (2, "2026-01-01", "2025-12-30"),
        (0, "2026-09-17", "2026-09-17"),
        (3, "2026-09-17", "2026-09-14"),
    ],
)
def test_hn_edition_dates_map_to_content_dates(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    lag_days: int,
    edition: str,
    content: str,
) -> None:
    monkeypatch.setattr(settings, "hn_lag_days", lag_days)
    db = tmp_path / "edition.db"
    with TestClient(create_app(db)) as client:
        with connect(db) as conn:
            conn.execute(
                "INSERT INTO hn_snapshots "
                "(snapshot_date,rank,object_id,title,fetched_at) VALUES (?,?,?,?,?)",
                (content, 1, "123", "Daily HN story", edition),
            )
        latest = client.get("/api/hacker-news?date_basis=edition").json()
        selected = client.get(f"/api/hacker-news?date_basis=edition&date={edition}").json()
        assert latest == selected
        assert selected["date"] == edition
        assert selected["dates"] == [edition]
        assert selected["content_date"] == content
        assert selected["items"][0]["object_id"] == "123"
        original = client.get(f"/api/hacker-news?date={content}").json()
        assert original["date"] == content
        assert original["dates"] == [content]
        assert original["items"] == selected["items"]
        missing = client.get("/api/hacker-news?date_basis=edition&date=2020-01-10").json()
        assert missing["date"] == "2020-01-10"
        assert missing["items"] == []
        assert client.get("/api/hacker-news?date_basis=invalid").status_code == 422
        if lag_days:
            assert (
                client.get("/api/hacker-news?date_basis=edition&date=0001-01-01").status_code == 422
            )


def test_bookmarks_crud_and_passcode_protection(tmp_path: Path) -> None:
    db = tmp_path / "bookmarks.db"
    payload = {
        "source": "github",
        "item_key": "openai/codex",
        "title": "openai/codex",
        "url": "https://github.com/openai/codex",
        "description": "Lightweight coding agent",
        "summary_zh": "轻量级终端编程代理。",
        "meta": {"stars": 12345, "stars_period": 800, "language": "Rust", "rank": 1},
        "board_date": "2026-09-16",
        "period": "daily",
    }
    with TestClient(create_app(db, bookmark_token="secret-123")) as client:
        headers = {"X-Bookmark-Token": "secret-123"}
        listing = client.get("/api/bookmarks", headers=headers)
        assert listing.status_code == 200
        assert listing.json() == {"auth_required": True, "items": []}

        assert client.post("/api/bookmarks/verify").status_code == 401
        assert (
            client.post("/api/bookmarks/verify", headers={"X-Bookmark-Token": "wrong"}).status_code
            == 401
        )
        assert client.post(
            "/api/bookmarks/verify", headers={"X-Bookmark-Token": "secret-123"}
        ).json() == {"ok": True, "auth_required": True}

        assert client.post("/api/bookmarks", json=payload).status_code == 401
        assert (
            client.delete(
                "/api/bookmarks", params={"source": "github", "item_key": "openai/codex"}
            ).status_code
            == 401
        )

        bad_url = {**payload, "url": "javascript:alert(1)"}
        assert client.post("/api/bookmarks", json=bad_url, headers=headers).status_code == 422

        saved = client.post("/api/bookmarks", json=payload, headers=headers)
        assert saved.status_code == 200
        body = saved.json()
        assert body["source"] == "github"
        assert body["item_key"] == "openai/codex"
        assert body["meta"]["stars"] == 12345

        updated = client.post(
            "/api/bookmarks",
            json={**payload, "summary_zh": "更新后的中文摘要。"},
            headers=headers,
        )
        assert updated.status_code == 200
        assert updated.json()["summary_zh"] == "更新后的中文摘要。"

        for guest_headers in ({}, {"X-Bookmark-Token": "wrong"}):
            denied = client.get("/api/bookmarks", headers=guest_headers)
            assert denied.status_code == 401
            assert "items" not in denied.json()
            assert denied.headers["cache-control"] == "private, no-store"
        denied = client.get("/api/bookmarks", headers={b"X-Bookmark-Token": b"\xe9"})
        assert denied.status_code == 401
        items = client.get("/api/bookmarks", headers=headers).json()["items"]
        assert len(items) == 1
        assert items[0]["summary_zh"] == "更新后的中文摘要。"

        deleted = client.delete(
            "/api/bookmarks",
            params={"source": "github", "item_key": "openai/codex"},
            headers=headers,
        )
        assert deleted.status_code == 200
        assert deleted.json() == {"deleted": True}
        assert client.get("/api/bookmarks", headers=headers).json()["items"] == []


def test_bookmarks_disabled_when_token_empty(tmp_path: Path) -> None:
    db = tmp_path / "disabled-bookmarks.db"
    payload = {
        "source": "hacker-news",
        "item_key": "98765",
        "title": "Show HN: Example",
        "url": "https://example.com/post",
        "discussion_url": "https://news.ycombinator.com/item?id=98765",
        "summary_zh": "一条测试摘要。",
        "meta": {"points": 420, "num_comments": 88, "rank": 2},
        "board_date": "2026-09-14",
        "period": "daily",
    }
    headers = {"X-Bookmark-Token": "previous"}
    with TestClient(create_app(db, bookmark_token="previous")) as client:
        assert client.post("/api/bookmarks", json=payload, headers=headers).status_code == 200
    with TestClient(create_app(db, bookmark_token="")) as client:
        path = "/api/bookmarks"
        assert client.get(path).status_code == 404
        assert client.get(path, headers=headers).status_code == 404
        assert client.post(f"{path}/verify", headers=headers).status_code == 404
        assert client.post(path, json=payload, headers=headers).status_code == 404
        params = {"source": "hacker-news", "item_key": "98765"}
        assert client.delete(path, params=params, headers=headers).status_code == 404
    with TestClient(create_app(db, bookmark_token="new")) as client:
        assert client.get("/api/bookmarks", headers=headers).status_code == 401
        saved = client.get("/api/bookmarks", headers={"X-Bookmark-Token": "new"})
        assert saved.json()["items"][0]["item_key"] == "98765"


def test_bookmark_field_validation_and_legacy_metadata(tmp_path: Path) -> None:
    db = tmp_path / "legacy-bookmarks.db"
    payload = {
        "source": "github",
        "item_key": "example/repo",
        "title": "example/repo",
        "url": "https://example.org/repo",
        "board_date": "2026-09-16",
        "period": "weekly",
        "meta": {"language": "Go", "rank": 2, "first_seen": "2026-09-10", "is_new": False},
    }
    headers = {"X-Bookmark-Token": "secret"}
    with TestClient(
        create_app(db, schedule_enabled=False, bookmark_token="secret"), headers=headers
    ) as client:
        for invalid in [
            {"meta": {"language": {"name": "Go"}}},
            {"meta": {"language": "a" * 129}},
            {"meta": {"rank": 0}},
            {"meta": {"stars": True}},
            {"meta": {"points": "12"}},
            {"meta": {"unknown": []}},
            {"meta": {"first_seen": "2026-02-29"}},
            {"board_date": "2026-13-01"},
            {"period": "yearly"},
            {"url": "https://"},
            {"discussion_url": "http://bad host"},
        ]:
            assert client.post("/api/bookmarks", json={**payload, **invalid}).status_code == 422
        assert client.get("/api/bookmarks").json()["items"] == []
        saved = client.post("/api/bookmarks", json=payload)
        assert saved.status_code == 200
        assert saved.json()["meta"] == payload["meta"]
        assert client.get("/api/bookmarks").json()["items"] == [saved.json()]
        with connect(db) as conn:
            conn.execute(
                "UPDATE bookmarks SET meta_json=?, board_date='bad-date', period='unknown'",
                ('{"language":{"name":"Go"}}',),
            )
        legacy = client.get("/api/bookmarks").json()["items"][0]
        assert legacy["title"] == payload["title"]
        assert legacy["meta"] == {}
        assert legacy["board_date"] is None and legacy["period"] is None


@pytest.mark.parametrize("path", ["/api/github", "/api/hacker-news"])
def test_board_date_is_strict_iso(tmp_path: Path, path: str) -> None:
    with TestClient(create_app(tmp_path / "dates.db", schedule_enabled=False)) as client:
        for value in ("0", "20261212", "2026-12-12T00:00:00", "2026-02-29", ""):
            assert client.get(path, params={"date": value}).status_code == 422
        assert client.get(path, params={"date": "2024-02-29"}).status_code == 200


def test_bookmark_repository_casing_including_legacy_rows(tmp_path: Path) -> None:
    db = tmp_path / "case.db"
    app = create_app(db, schedule_enabled=False, bookmark_token="secret")
    path = "/api/bookmarks"
    with TestClient(app, headers={"X-Bookmark-Token": "secret"}) as client:
        with connect(db) as conn:
            conn.executemany(
                """INSERT INTO bookmarks(source,item_key,title,url,created_at)
                   VALUES ('github',?,'example','https://github.com/Org/Repo',?)""",
                [("org/Repo", "2026-01-01"), ("Org/Repo", "2026-02-01")],
            )
        payload = dict(
            source="github", item_key="ORG/REPO", title="Updated", url="https://github.com/Org/Repo"
        )
        saved = client.post(path, json=payload)
        assert saved.status_code == 200
        assert saved.json()["item_key"] == "Org/Repo"
        assert saved.json()["title"] == "Updated"
        assert client.get(path).json()["items"] == [saved.json()]
        params = {"source": "github", "item_key": "org/repo"}
        assert client.delete(path, params=params).json()["deleted"]
        assert not client.get(path).json()["items"]
