"""Guest identity, validation, shared counters and abuse limits on a local archive."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from trend_sift.api.app import create_app
from trend_sift.api.visitors import COOKIE_NAME, COOKIE_TTL, RateLimit
from trend_sift.core.schema import init_db
from trend_sift.core.store import connect

LIKES = "/api/likes"
VISITOR = f"{LIKES}/visitor"
QUERY = f"{LIKES}/query"
REPO = {"source": "github", "item_key": "Org/Project"}
STORY = {"source": "hacker-news", "item_key": "42"}


@pytest.fixture
def archive(tmp_path: Path) -> Path:
    db = tmp_path / "test.db"
    init_db(db)
    with connect(db) as conn:
        conn.executemany(
            """INSERT INTO gh_snapshots (snapshot_date, period, rank, full_name, fetched_at)
               VALUES (?, ?, 1, ?, '2026-12-13')""",
            [
                ("2026-12-13", "daily", "Org/Project"),
                ("2026-12-12", "weekly", "org/project"),
                ("2026-12-12", "monthly", "Org/Project"),
            ],
        )
        conn.execute(
            """INSERT INTO hn_snapshots (snapshot_date, rank, object_id, title, fetched_at)
               VALUES ('2026-12-11', 1, '42', 'Story', '2026-12-13')"""
        )
    return db


def test_two_readers_share_counts_but_not_liked_state(archive: Path) -> None:
    app = create_app(archive, schedule_enabled=False, bookmark_token="protected")
    with TestClient(app, base_url="https://testserver") as one, TestClient(app) as two:
        items = {"items": [REPO, STORY, REPO]}
        initial = one.post(QUERY, json=items)
        assert initial.json() == [{**item, "liked": False, "count": 0} for item in [REPO, STORY]]
        assert "set-cookie" not in initial.headers
        assert initial.headers["cache-control"] == "private, no-store"
        assert initial.headers["x-robots-tag"] == "noindex"
        visitor = one.put(VISITOR)
        assert visitor.status_code == 204
        cookie = visitor.headers["set-cookie"]
        for flag in [
            "Secure",
            "HttpOnly",
            "SameSite=strict",
            "Path=/api/likes",
            f"Max-Age={COOKIE_TTL}",
        ]:
            assert flag in cookie
        assert "set-cookie" not in one.put(VISITOR).headers
        assert two.put(VISITOR).status_code == 204
        assert two.cookies[COOKIE_NAME] != one.cookies[COOKIE_NAME]

        for repo in [REPO, {**REPO, "item_key": "org/project"}]:
            result = one.put(LIKES, json={**repo, "liked": True})
            assert result.json() == {**repo, "liked": True, "count": 1}
            assert result.headers["cache-control"] == "private, no-store"
        assert two.post(QUERY, json=items).json() == [
            {**REPO, "liked": False, "count": 1},
            {**STORY, "liked": False, "count": 0},
        ]
        assert two.put(LIKES, json={**REPO, "liked": True}).json()["count"] == 2
        assert one.put(LIKES, json={**STORY, "liked": True}).json()["count"] == 1
        for _ in range(2):
            assert one.put(LIKES, json={**REPO, "liked": False}).json() == {
                **REPO,
                "liked": False,
                "count": 1,
            }
        assert two.post(QUERY, json=items).json() == [
            {**REPO, "liked": True, "count": 1},
            {**STORY, "liked": False, "count": 1},
        ]
        assert two.put(LIKES, json={**REPO, "liked": False}).json()["count"] == 0
        assert "liked" not in one.get("/api/github").json()["items"][0]
        assert one.get("/api/bookmarks").json() == {"auth_required": True, "items": []}


def test_concurrent_retries_and_restart_preserve_one_like(archive: Path) -> None:
    with TestClient(create_app(archive, schedule_enabled=False)) as client:
        client.put(VISITOR)
        cookie = client.cookies[COOKIE_NAME]

        def like(_: int) -> int:
            return client.put(LIKES, json={**REPO, "liked": True}).json()["count"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            assert list(pool.map(like, range(12))) == [1] * 12
    with TestClient(create_app(archive, schedule_enabled=False)) as fresh:
        fresh.cookies.set(COOKIE_NAME, cookie)
        assert fresh.post(QUERY, json={"items": [REPO]}).json() == [
            {**REPO, "liked": True, "count": 1}
        ]
        assert fresh.put(LIKES, json={**REPO, "liked": False}).json()["count"] == 0


def test_reject_invalid_cookie_and_non_archive_writes(archive: Path) -> None:
    with TestClient(create_app(archive, schedule_enabled=False)) as client:
        payload = {**STORY, "liked": True}
        assert client.put(LIKES, json=payload).status_code == 401
        assert client.put(VISITOR).status_code == 204
        valid = client.cookies[COOKIE_NAME]
        for invalid in ["garbage", ("0" if valid[0] != "0" else "1") + valid[1:]]:
            client.cookies.clear()
            client.cookies.set(COOKIE_NAME, invalid)
            assert client.put(LIKES, json=payload).status_code == 401
        client.cookies.set(COOKIE_NAME, valid)
        with patch("trend_sift.api.visitors.time.time", return_value=float(valid.split(".")[1])):
            assert client.put(LIKES, json=payload).status_code == 401
        assert client.put(LIKES, json={**payload, "item_key": "999"}).status_code == 404
        assert client.put(LIKES, json={**payload, "source": "github"}).status_code == 404
        for extra in [
            {"liked": "yes"},
            {"visitor_id": "foo"},
            {"source": "other"},
            {"item_key": ""},
        ]:
            assert client.put(LIKES, json={**payload, **extra}).status_code == 422
        assert client.post(QUERY, json={"items": [STORY] * 101}).status_code == 422
        assert client.post(QUERY, json={"items": []}).status_code == 422
        with connect(archive) as conn:
            assert conn.execute("SELECT COUNT(*) FROM likes").fetchone()[0] == 0


def test_limit_new_identities_on_same_ip_and_writes_per_visitor(archive: Path) -> None:
    with TestClient(create_app(archive, schedule_enabled=False)) as client:
        for _ in range(12):
            client.cookies.clear()
            assert client.put(VISITOR).status_code == 204
        assert client.put(VISITOR).status_code == 204
        payload = {**STORY, "liked": True}
        for _ in range(40):
            assert client.put(LIKES, json=payload).status_code == 200
        assert client.put(LIKES, json=payload).status_code == 429
        client.cookies.clear()
        blocked = client.put(VISITOR, headers={"X-Forwarded-For": "192.0.2.123"})
        assert blocked.status_code == 429
        assert 0 < int(blocked.headers["retry-after"]) <= 600
        assert "set-cookie" not in blocked.headers
        assert client.post(QUERY, json={"items": [STORY]}).json() == [
            {**STORY, "count": 1, "liked": False}
        ]


def test_rate_limit_expires_per_client() -> None:
    limit = RateLimit(2, seconds=10)
    with patch("trend_sift.api.visitors.time.monotonic", side_effect=[0, 4, 5, 6, 10, 21]):
        limit.check("one")
        limit.check("one")
        limit.check("two")
        with pytest.raises(HTTPException) as exc:
            limit.check("one")
        assert exc.value.headers == {"Retry-After": "4"}
        limit.check("one")
        limit.check("one")
