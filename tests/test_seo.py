"""Verify public pages against isolated snapshots, without a browser or external services."""

import json
from datetime import date, timedelta
from pathlib import Path
from xml.etree import ElementTree

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from selectolax.parser import HTMLParser, Node

from trend_sift.api.app import create_app
from trend_sift.core.config import settings
from trend_sift.core.schema import init_db
from trend_sift.core.store import connect

ORIGIN = "https://trends.example.org"
UNTRUSTED = '</script><script>alert("bad")</script>'


@pytest.fixture
def archive(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    monkeypatch.setattr(settings, "hn_lag_days", 2)
    monkeypatch.setattr(settings, "trend_sift_public_url", ORIGIN)
    monkeypatch.setattr(settings, "google_site_verification", "google-token")
    db = tmp_path / "site.db"
    frontend = tmp_path / "web"
    (frontend / ".vite").mkdir(parents=True)
    (frontend / "index.html").write_text("<html></html>")
    (frontend / ".vite/manifest.json").write_text(
        json.dumps(
            {
                "index.html": {"file": "assets/test.js", "css": ["assets/test.css"]},
                "src/assets/brand-mark.svg": {"file": "assets/mark.svg"},
                "src/assets/app-icon.svg": {"file": "assets/icon.svg"},
            }
        )
    )
    init_db(db)
    with connect(db) as conn:
        conn.executemany(
            """INSERT INTO gh_snapshots
               (snapshot_date,period,rank,full_name,stars,stars_period,language,fetched_at)
               VALUES (?,?,?,?,1024,24,'Rust','now')""",
            [
                ((date(2025, 1, 1) + timedelta(days=n)).isoformat(), "daily", 1, f"test/day{n}")
                for n in range(32)
            ]
            + [
                ("2025-01-30", "daily", 4, "test/winner"),
                ("2025-01-31", "daily", 3, "test/winner"),
                ("2025-02-01", "daily", 2, "test/winner"),
                ("2025-02-01", "weekly", 1, "test/weekly"),
                ("2025-02-01", "monthly", 1, "test/monthly"),
            ],
        )
        conn.execute(
            """INSERT INTO gh_summaries (full_name,summary_zh,prompt_version,created_at)
            VALUES ('test/winner','项目中文简介','v1','now')"""
        )
        conn.execute(
            """INSERT INTO hn_snapshots
               (snapshot_date,rank,object_id,title,url,points,num_comments,fetched_at)
               VALUES ('2025-01-30',1,'11',?,'javascript:alert(1)',201,20,'now')""",
            (UNTRUSTED,),
        )
        conn.execute(
            """INSERT INTO bookmarks (source,item_key,title,url,created_at)
               VALUES ('github','b','PRIVATE-BOOKMARK','https://example.com','now')"""
        )
    return db, frontend


def element(doc: HTMLParser, selector: str) -> Node:
    nodes = doc.css(selector)
    assert len(nodes) == 1, selector
    return nodes[0]


def locations(client: TestClient) -> list[str]:
    result = client.get("/sitemap.xml")
    assert result.headers["content-type"].startswith("application/xml")
    tree = ElementTree.fromstring(result.content)
    assert tree.tag == "{http://www.sitemaps.org/schemas/sitemap/0.9}urlset"
    return [str(tag.text) for tag in tree.findall(".//{*}loc")]


def test_indexing_paths_render_without_scripts(archive: tuple[Path, Path]) -> None:
    with TestClient(create_app(*archive, schedule_enabled=False)) as client:
        assert f"Sitemap: {ORIGIN}/sitemap.xml" in client.get("/robots.txt").text
        pages = locations(client)
        assert len(pages) == len(set(pages)) == 36
        assert ORIGIN + "/archive/2025-01-03" in pages
        assert ORIGIN + "/archive/2025-01-02" not in pages
        titles = set()
        for url in pages:
            assert url.startswith(ORIGIN) and "?" not in url
            response = client.get(url.removeprefix(ORIGIN), follow_redirects=False)
            assert response.status_code == 200
            assert "PRIVATE-BOOKMARK" not in response.text
            html = HTMLParser(response.text)
            assert len(html.css("h1")) == 1
            assert html.css_first("meta[name=robots]") is None
            assert element(html, "meta[name=description]").attributes["content"]
            assert element(html, "meta[property='og:url']").attributes["content"] == url
            assert element(html, "link[rel=canonical]").attributes["href"] == url
            assert element(html, "link[rel=stylesheet]").attributes["href"] == "/assets/test.css"
            titles.add(element(html, "title").text())
            if url.endswith("/archive"):
                assert len(html.css("a.issue-line")) == 30
            else:
                assert html.css("article h3 a")
        assert len(titles) == len(pages)


def test_home_escapes_data_and_is_crawlable(archive: tuple[Path, Path]) -> None:
    with TestClient(create_app(*archive, schedule_enabled=False)) as client:
        response = client.get("/?utm_source=test")
        assert UNTRUSTED not in response.text and "项目中文简介" in response.text
        doc = HTMLParser(response.text)
        assert element(doc, "link[rel=canonical]").attributes["href"] == ORIGIN + "/"
        assert (
            element(doc, "meta[name=google-site-verification]").attributes["content"]
            == "google-token"
        )
        assert (
            json.loads(element(doc, 'script[type="application/ld+json"]').text())["name"]
            == "Trend Sift"
        )
        data = json.loads(element(doc, "#reading-data").text())
        assert data["boards"]["hn"]["items"][0]["title"] == UNTRUSTED
        assert data["boards"]["daily"]["items"][1]["previous_rank"] == 3
        assert data["editions"]["2025-01-30"] == "2025-02-01"
        links = {tag.attributes["href"] for tag in doc.css("a[href]")}
        assert {
            "/github",
            "/github/weekly",
            "/github/monthly",
            "/hacker-news",
            "/archive",
            "/archive/2025-01-31",
            "https://news.ycombinator.com/item?id=11",
        } <= links
        assert not any(str(link).startswith("javascript:") for link in links)
        assert "test/weekly" in client.get("/github/weekly").text
        assert "test/monthly" in client.get("/github/monthly").text
        assert "项目中文简介" not in client.get("/hacker-news").text
        assert "2025-01-30" in client.get("/hacker-news").text
        assert "上升 1 位" in client.get("/github").text


def test_legacy_urls_status_codes_and_noindex(archive: tuple[Path, Path]) -> None:
    with TestClient(create_app(*archive, schedule_enabled=False), follow_redirects=False) as client:
        for param in ("date", "hnDate", "githubDate"):
            result = client.get(f"/?{param}=2025-02-01")
            assert result.status_code == 301
            assert result.headers["location"] == "/archive/2025-02-01"
        assert client.get("/archive/2025-02-01?period=monthly").headers["location"] == (
            "/?period=monthly&date=2025-02-01"
        )
        for path in ["/?period=weekly&date=2025-02-01", "/?date=2025-01-01", "/archive/2025-01-02"]:
            result = client.get(path)
            assert result.status_code == 200
            assert result.headers["x-robots-tag"] == "noindex"
            assert 'content="noindex"' in result.text
        for path in ["/archive/2099-01-01", "/?date=bad", "/?date=2025-01-90", "/?period=unknown"]:
            result = client.get(path)
            assert result.status_code == 404
            assert 'href="/archive"' in result.text
        for path in ("/api/github", "/docs", "/redoc", "/openapi.json", "/api/bookmarks"):
            assert client.get(path).headers["x-robots-tag"] == "noindex"


def test_published_urls_survive_new_days_and_lag_changes(
    archive: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    db, _ = archive
    with TestClient(create_app(*archive, schedule_enabled=False)) as client:
        before = set(locations(client))
    with connect(db) as conn:
        conn.execute(
            """INSERT INTO gh_snapshots (snapshot_date,period,rank,full_name,fetched_at)
            VALUES ('2025-02-02','daily',1,'test/new','now')"""
        )
    monkeypatch.setattr(settings, "hn_lag_days", 3)
    with TestClient(create_app(*archive, schedule_enabled=False)) as client:
        assert set(locations(client)) == before | {ORIGIN + "/archive/2025-02-02"}
        old = client.get("/api/hacker-news?date_basis=edition&date=2025-02-01").json()
        assert old["content_date"] == "2025-01-30"
        assert old["items"][0]["object_id"] == "11"
        assert (
            client.get("/api/hacker-news?date_basis=edition&date=2025-02-02").json()["items"] == []
        )
        assert "test/new" in client.get("/archive/2025-02-02").text


def test_public_url_validation() -> None:
    assert settings.validate_public_url(ORIGIN + "/") == ORIGIN
    for unsafe in ["ftp://example.org", "https://user:pw@example.org", ORIGIN + "/path"]:
        with pytest.raises((ValueError, ValidationError)):
            settings.validate_public_url(unsafe)


def test_weekly_navigation_skips_days_with_only_other_periods(archive: tuple[Path, Path]) -> None:
    db, _ = archive
    with connect(db) as conn:
        conn.executemany(
            """INSERT INTO gh_snapshots(snapshot_date,period,rank,full_name,fetched_at)
               VALUES (?,?,1,'demo/item','now')""",
            [("2025-02-04", "daily"), ("2025-02-03", "monthly"), ("2025-01-22", "weekly")],
        )
    with TestClient(create_app(*archive, schedule_enabled=False)) as client:
        doc = HTMLParser(client.get("/?period=weekly").text)
        data = json.loads(element(doc, "#reading-data").text())
        assert data["boards"]["weekly"]["date"] == "2025-02-01"
        assert data["periodDates"]["weekly"] == ["2025-02-01", "2025-01-22"]
        assert "2025-02-03" not in data["periodDates"]["daily"]
        assert not doc.css("a[rel=next]")
        prev = element(doc, "a[rel=prev]").attributes["href"]
        assert prev == "/?period=weekly&date=2025-01-22"
        assert client.get(prev).status_code == 200
        assert client.get("/?period=weekly&date=2025-02-04").status_code == 404
