"""Publication, indexing and navigation tests for GitHub repository history."""

import sqlite3
from pathlib import Path
from xml.etree import ElementTree

import pytest
from fastapi.testclient import TestClient
from selectolax.parser import HTMLParser

from trend_sift.api.app import create_app
from trend_sift.api.repositories import directory, project_details
from trend_sift.core.config import settings
from trend_sift.core.schema import init_db
from trend_sift.core.store import connect
from trend_sift.sources.github.models import RepoSnapshot
from trend_sift.sources.github.store import publish_repositories, save_snapshots
from trend_sift.sources.github.summarize import Summary, _save_summary

ORIGIN = "https://example.org"
SLUG = "team/example.app"
PATH = f"/repo/{SLUG}"


@pytest.fixture
def site(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setattr(settings, "trend_sift_public_url", ORIGIN)
    monkeypatch.setattr(settings, "hn_lag_days", 2)
    db = tmp_path / "archive.db"
    init_db(db)
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<html></html>")
    return db, web


def seed(
    conn: sqlite3.Connection,
    name: str = "Team/Example.App",
    *,
    daily: int = 2,
    weekly: int = 5,
    best: int = 5,
    summary: str | None = "中文简介",
) -> None:
    rows = [(f"2026-01-{i + 1:02d}", "daily", best + i, name) for i in range(daily)] + [
        (f"2026-01-{i + daily + 1:02d}", "weekly", 1, name) for i in range(weekly)
    ]
    conn.executemany(
        """INSERT INTO gh_snapshots
           (snapshot_date,period,rank,full_name,stars_period,stars,fetched_at)
           VALUES (?,?,?,?,51,1000,'now')""",
        rows,
    )
    if summary is not None:
        conn.execute(
            """INSERT INTO gh_summaries(full_name,summary_zh,prompt_version,created_at)
               VALUES (?,?,'v1','2026-01-01')""",
            (name, summary),
        )


def links(doc: HTMLParser, selector: str) -> list[str]:
    return [str(node.attributes["href"]) for node in doc.css(selector)]


def test_backfill_admits_every_qualifying_repo_and_only_those(site: tuple[Path, Path]) -> None:
    db, _ = site
    with connect(db) as conn:
        for i in range(14):
            seed(conn, f"Org/Project_{i}")
        seed(conn, "team/one-day", daily=1, weekly=6)
        seed(conn, "team/sixth", best=6)
        seed(conn, "team/one-period", daily=7, weekly=0)
        seed(conn, "team/short", weekly=4)
        seed(conn, "team/no-summary", summary=None)
        seed(conn, "team/empty", summary=" \n\t")
        seed(conn, "team/../bad")
        conn.execute(
            """INSERT INTO gh_snapshots (snapshot_date,period,rank,full_name,fetched_at)
               VALUES ('2026-01-01','monthly',1,'team/short','now')"""
        )
    init_db(db)
    with TestClient(create_app(*site, schedule_enabled=False)) as client:
        paths = {f"/repo/org/project_{i}" for i in range(14)}
        response = client.get("/repos?utm_source=ref")
        assert response.status_code == 200
        index = HTMLParser(response.text)
        assert links(index, 'link[rel="canonical"]') == [ORIGIN + "/repos"]
        assert set(links(index, "a.directory-row")) == paths
        xml = ElementTree.fromstring(client.get("/sitemap.xml").content)
        locations = [node.text for node in xml.findall(".//{*}loc")]
        assert ORIGIN + "/repos" in locations
        assert {s for s in locations if s and "/repo/" in s} == {ORIGIN + p for p in paths}
        assert len(locations) == len(set(locations))
        for path in paths:
            assert client.get(path).status_code == 200
        for invalid in ("one-day", "sixth", "one-period", "short", "no-summary", "empty", "other"):
            resp = client.get("/repo/team/" + invalid)
            assert resp.status_code == 404 and resp.headers["x-robots-tag"] == "noindex"
            assert "未找到项目" in resp.text and 'href="/repos"' in resp.text
        api = client.get("/api/github?date=2026-01-01").json()["items"]
        assert {row["history_path"] for row in api} == paths | {None}
        board = HTMLParser(client.get("/archive/2026-01-02").text)
        assert set(links(board, 'a[data-repo-action="history"]')) == paths


def test_snapshot_or_summary_can_trigger_publication_without_restart(
    site: tuple[Path, Path],
) -> None:
    db, _ = site
    with TestClient(create_app(*site, schedule_enabled=False)) as client:
        empty = client.get("/repos")
        assert empty.headers["x-robots-tag"] == "noindex"
        assert "/repos" not in client.get("/sitemap.xml").text
        with connect(db) as conn:
            seed(conn, weekly=4)
            seed(conn, "org/other", summary=None)
            publish_repositories(conn)
            assert not directory(conn)
            save_snapshots(
                conn,
                [
                    RepoSnapshot(
                        "2026-01-07", "weekly", 1, "org/other", None, None, 2, 1, 1, "new"
                    ),
                    RepoSnapshot("2026-01-07", "weekly", 2, SLUG, None, None, 25, 1, 6, "new"),
                ],
            )
            _save_summary(conn, Summary("Org/Other", "另一个项目", None))
        for path in [PATH, "/repo/org/other"]:
            assert client.get(path).status_code == 200
            assert path in client.get("/sitemap.xml").text
        board = client.get("/api/github?date=2026-01-01").json()["items"]
        assert board[0]["history_path"] == PATH and board[0]["days_on_board"] == 1
        with connect(db) as conn:
            # A later correction below the initial threshold must not invalidate a published URL.
            save_snapshots(
                conn, [RepoSnapshot("2026-01-07", "weekly", 1, "a/b", None, None, 7, 1, 3, "new")]
            )
            publish_repositories(conn, [])
        assert client.get(PATH).status_code == 200
        assert "累计在榜 6 天" in client.get(PATH).text


def test_history_ranks_dates_canonical_and_direct_hn_links(site: tuple[Path, Path]) -> None:
    db, _ = site
    with connect(db) as conn:
        seed(conn)
        conn.executemany(
            """INSERT INTO gh_snapshots(snapshot_date,period,rank,full_name,fetched_at)
               VALUES (?,'daily',?,'Team/Example.App','then')""",
            [("2026-01-04", 5), ("2026-01-05", 8)],
        )
        conn.execute(
            """INSERT INTO gh_summaries(full_name,summary_zh,prompt_version,created_at)
               VALUES ('team/EXAMPLE.app','新的简介 <b>test</b>','v2','2026-01-08')"""
        )
        urls = [
            "https://www.github.com/Team/Example.App.git/?utm_source=web#readme",
            "https://github.com/team/example.app/issues/8",
            "https://othergithub.com/team/example.app",
            "https://github.com/team/example.app2",
            "https://bad@github.com/team/example.app",
            "https://[github.com/team/example.app",
            "https://github.com/fork/example.app",
            "ftp://github.com/team/example.app",
        ]
        conn.executemany(
            """INSERT INTO hn_snapshots
               (object_id,snapshot_date,rank,title,url,points,num_comments,fetched_at)
               VALUES (?,'2026-01-02',?,'HN <script>unsafe</script>',?,120,22,'now')""",
            [(str(i), i, u) for i, u in enumerate(urls, 1)],
        )
        conn.execute(
            """INSERT INTO hn_snapshots(object_id,snapshot_date,rank,title,url,fetched_at)
               VALUES ('1','2026-01-01',1,'earlier','https://github.com/team/example.app','now')"""
        )
        conn.execute("INSERT INTO hn_editions VALUES ('2026-01-02','2026-01-06')")
        conn.execute("INSERT INTO archive_window VALUES (1,'2026-01-04')")
    with TestClient(create_app(*site, schedule_enabled=False)) as client:
        case = client.get("/repo/Team/Example.App", follow_redirects=False)
        assert case.status_code == 301 and case.headers["location"] == PATH
        doc = HTMLParser(client.get(PATH + "?utm_source=twitter").text)
        assert links(doc, 'link[rel="canonical"]') == [ORIGIN + PATH]
        assert doc.css("h1")[0].text() == "Team/Example.App"
        assert doc.body is not None
        assert "新的简介 <b>test</b>" in doc.body.text()
        assert not doc.css(".repo-summary b, .repo-story script, #reading-data")
        assert len(doc.css(".history-panel")) == 2
        assert len(doc.css("#chart-daily polyline")) == 2
        assert len(doc.css("#chart-daily tbody tr")) == 4
        description = doc.css('meta[name="description"]')[0].attributes["content"]
        assert description and "累计在榜 7 天" in description
        assert links(doc, ".repo-source") == ["https://github.com/Team/Example.App"]
        assert links(doc, ".repo-story h3 a") == ["https://news.ycombinator.com/item?id=1"]
        assert "2026-01-02 (UTC)" in doc.body.text()
        assert "120 分" in doc.body.text() and "22 条评论" in doc.body.text()
        assert links(doc, ".repo-story .repo-facts a") == ["/archive/2026-01-06#hacker-news"]
        assert links(doc, ".repo-overview a") == [
            "/?date=2026-01-01#github",
            "/archive/2026-01-05#github",
            "/?period=weekly&date=2026-01-03#github",
            "/?period=weekly&date=2026-01-07#github",
        ]
        for address in links(doc, "a[data-repo-action=edition]"):
            assert client.get(address, follow_redirects=False).status_code == 200
        # The latest issue (Jan 6) has HN only. The GitHub hub still shows Jan 5.
        assert not links(HTMLParser(client.get("/").text), "a[data-repo-action=history]")
        assert PATH in links(HTMLParser(client.get("/github").text), "a[data-repo-action=history]")
        with connect(db) as conn:
            details = project_details(conn, SLUG, {}, [])
            assert details and details.histories[0].best.day == "2026-01-01"
            assert details.histories[1].records[0].stars_period == 51


def test_clicks_aggregate_without_identity_and_reject_unknown_keys(site: tuple[Path, Path]) -> None:
    db, _ = site
    with connect(db) as conn:
        seed(conn)
    with TestClient(create_app(*site, schedule_enabled=False)) as client:
        url = "/api/repo-clicks"
        data = {"slug": SLUG, "source": "internal", "action": "history"}
        for _ in range(2):
            resp = client.post(url, json=data)
            assert resp.status_code == 204 and not resp.cookies
            assert resp.headers["x-robots-tag"] == "noindex"
        assert client.post(url, json={**data, "slug": "missing/repo"}).status_code == 404
        for invalid in ({"source": "bad"}, {"action": "bad"}, {"search": "secret"}):
            assert client.post(url, json={**data, **invalid}).status_code == 422
        assert client.get(url).status_code == 405
    with connect(db) as conn:
        rows = conn.execute("SELECT * FROM gh_repo_clicks").fetchall()
        assert len(rows) == 1
        assert rows[0].keys() == ["day", "slug", "source", "action", "clicks"]
        assert rows[0]["clicks"] == 2
