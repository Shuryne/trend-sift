"""Public, progressively enhanced pages backed only by the local archive."""

import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from urllib.parse import quote, urlencode
from xml.etree import ElementTree as ET

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, PlainTextResponse, RedirectResponse
from jinja2 import Environment, PackageLoader, StrictUndefined
from pydantic import HttpUrl, ValidationError

from ..core.config import settings
from ..core.editions import daily_dates, hn_dates, published_dates
from ..sources.github.config import Period
from .boards import github_board, hn_board
from .dependencies import ReadConnection
from .repositories import Discussion, Project, Repository, directory, project_details
from .schemas import GithubBoard, HackerNewsBoard, HackerNewsItem

GITHUB_PATHS: dict[str, Period] = {
    "/github": "daily",
    "/github/weekly": "weekly",
    "/github/monthly": "monthly",
}
LABELS = {"daily": "日榜", "weekly": "周榜", "monthly": "月榜"}
NAV = {
    "/": "趋势速览",
    "/github": "GitHub 日榜",
    "/github/weekly": "周榜",
    "/github/monthly": "月榜",
    "/hacker-news": "Hacker News",
    "/repos": "项目库",
    "/archive": "往期",
}
templates = Environment(
    loader=PackageLoader("trend_sift.api"),
    autoescape=True,
    undefined=StrictUndefined,
    trim_blocks=True,
    lstrip_blocks=True,
)
templates.policies["json.dumps_kwargs"] = {"ensure_ascii": False}


def origin(request: Request) -> str:
    if settings.trend_sift_public_url:
        return settings.trend_sift_public_url
    try:
        return settings.validate_public_url(str(request.base_url))
    except ValueError as exc:
        raise HTTPException(400, "无效的站点域名") from exc


def discussion_url(item: HackerNewsItem | Discussion) -> str:
    return "https://news.ycombinator.com/item?" + urlencode({"id": item.object_id})


def article_url(item: HackerNewsItem) -> str:
    if item.url:
        try:
            return str(HttpUrl(item.url))
        except ValidationError:
            pass
    return discussion_url(item)


def dashboard_path(day: str, period: Period, published: list[str]) -> str:
    if period == "daily" and day in published:
        return f"/archive/{day}"
    query = {}
    if period != "daily":
        query["period"] = period
    if day:
        query["date"] = day
    return "/?" + urlencode(query) if query else "/"


@dataclass
class Page:
    path: str
    title: str
    heading: str
    description: str
    period: Period = "daily"
    indexable: bool = True
    github: GithubBoard | None = None
    hn: HackerNewsBoard | None = None
    issues: list[dict[str, str]] = field(default_factory=list)
    reader_url: str = ""
    previous: str = ""
    following: str = ""
    seed: dict[str, object] | None = None
    repositories: list[Repository] = field(default_factory=list)
    project: Project | None = None


def summary(
    gh: GithubBoard | None, hn: HackerNewsBoard | None, period: Period, *, issue: bool = False
) -> str:
    parts = []
    if gh and gh.items:
        new = sum(item.is_new for item in gh.items)
        if issue:
            parts.append(f"{gh.items[0].full_name} 位居 GitHub {LABELS[period]}首位。")
        else:
            parts.append(f"{gh.date} GitHub {LABELS[period]}共 {len(gh.items)} 个项目。")
        if new:
            parts.append(f"本站首次收录 {new} 个项目。")
        rising = sum(1 for i in gh.items if i.previous_rank and i.previous_rank > i.rank)
        if rising and (issue or hn is None):
            parts.append(f"{rising} 个项目较上期排名上升。")
    if hn and hn.items:
        parts.append(f"Hacker News 精选 {hn.content_date}（UTC）的 {len(hn.items)} 条热帖。")
    return "".join(parts) or "暂无归档，请稍后再来。"


def issue_list(
    conn: sqlite3.Connection, published: list[str], editions: dict[str, str]
) -> list[dict[str, str]]:
    if not published:
        return []
    repos = dict(
        conn.execute(
            """SELECT snapshot_date, full_name FROM gh_snapshots
           WHERE period='daily' AND rank=1 AND snapshot_date>=?""",
            (published[-1],),
        )
    )
    stories = dict(conn.execute("SELECT snapshot_date, title FROM hn_snapshots WHERE rank=1"))
    return [
        {"date": day, "repo": repos.get(day, ""), "story": stories.get(editions.get(day), "")}
        for day in published
    ]


def build_page(request: Request, conn: sqlite3.Connection) -> Page | RedirectResponse:
    path = request.url.path
    if path == "/repos":
        repos = directory(conn)
        return Page(
            path,
            "GitHub Trending 项目库 · 热门开源项目上榜历史",
            "GitHub Trending 项目库",
            f"查看 {len(repos)} 个开源项目的中文简介、历史排名和上榜记录，按最近上榜日期排列。",
            indexable=bool(repos),
            repositories=repos,
        )
    editions = hn_dates(conn)
    days = daily_dates(conn, editions)
    published = published_dates(conn, days)
    if path.startswith("/repo/"):
        slug = f"{request.path_params['owner']}/{request.path_params['repo']}".lower()
        project = project_details(conn, slug, editions, published)
        if project is None:
            raise HTTPException(404)
        repo = project.repo
        if path != repo.path:
            return RedirectResponse(repo.path, status_code=301)
        description = (
            f"{repo.full_name} 于 {repo.first_seen} 首次被本站收录，"
            f"最近上榜于 {repo.last_seen}，累计在榜 {repo.days} 天。"
        )
        if repo.daily_best:
            description += f"日榜最高第 {repo.daily_best} 名。"
        if project.stories:
            description += f"收录 {len(project.stories)} 条 Hacker News 讨论。"
        return Page(
            repo.path,
            f"{repo.full_name} 的 GitHub Trending 排名与上榜历史",
            repo.full_name,
            description,
            project=project,
        )
    if path == "/archive":
        return Page(
            path,
            "GitHub Trending 与 Hacker News 中文日报归档",
            "往期日报",
            "按期查找 GitHub 日榜上的热门开源项目和 Hacker News 高分热帖，回看中文摘要与排名变化。",
            indexable=bool(published),
            issues=issue_list(conn, published, editions),
        )
    if path in GITHUB_PATHS:
        period = GITHUB_PATHS[path]
        gh = github_board(conn, period, None)
        heading = f"GitHub Trending 中文{LABELS[period]}"
        return Page(
            path,
            f"{heading} · 热门开源项目",
            heading,
            summary(gh, None, period) + ("查看中文简介与新增 Star。" if gh.items else ""),
            period,
            bool(gh.items),
            github=gh,
            reader_url=dashboard_path(gh.date or "", period, published) + "#github",
        )
    if path == "/hacker-news":
        hn = hn_board(conn, None, editions)
        return Page(
            path,
            "Hacker News 中文热帖 · 每日高分讨论",
            "Hacker News 中文热帖",
            summary(None, hn, "daily") + ("阅读中文摘要、原文与社区讨论。" if hn.items else ""),
            indexable=bool(hn.items),
            hn=hn,
            reader_url=dashboard_path(hn.date or "", "daily", published) + "#hacker-news",
        )

    params = request.query_params
    archive = path.startswith("/archive/")
    day = (
        request.path_params["day"]
        if archive
        else (params.get("date") or params.get("hnDate") or params.get("githubDate") or "")
    )
    value = params.get("period", "daily")
    if value not in LABELS:
        raise HTTPException(404)
    period = "weekly" if value == "weekly" else "monthly" if value == "monthly" else "daily"
    period_dates = {"daily": days}
    for key in ("weekly", "monthly"):
        period_dates[key] = [
            row[0]
            for row in conn.execute(
                "SELECT DISTINCT snapshot_date FROM gh_snapshots WHERE period=? "
                "ORDER BY snapshot_date DESC",
                (key,),
            )
        ]
    pagination = period_dates[period]
    if day:
        try:
            valid = date.fromisoformat(day).isoformat() == day
        except ValueError:
            valid = False
        if not valid or day not in pagination or (archive and day not in days):
            raise HTTPException(404)
    if archive and period != "daily":
        return RedirectResponse(dashboard_path(day, period, published), status_code=301)
    if not archive and day in published and period == "daily":
        return RedirectResponse(f"/archive/{day}", status_code=301)

    current = day or next(iter(pagination), None)
    gh = github_board(conn, period, current)
    hn = hn_board(conn, current, editions if current else {})
    if day and not (gh.items or hn.items):
        raise HTTPException(404)

    is_home = not day and period == "daily"
    if is_home:
        heading = "开源趋势与社区热帖"
        title = "GitHub Trending 中文榜与 Hacker News 热帖摘要"
    else:
        heading = f"{day} 趋势日报" if day else f"GitHub {LABELS[period]}与社区热帖"
        title = f"{day} GitHub {LABELS[period]}与 Hacker News 中文摘要".strip()
    intro = summary(gh, hn, period, issue=bool(day))
    page = Page(
        dashboard_path(day, period, published),
        title,
        heading,
        intro,
        period,
        (is_home or (period == "daily" and day in published)) and bool(gh.items or hn.items),
        gh,
        hn,
    )
    if current:
        older = next((d for d in pagination if d < current), None)
        newer = next((d for d in reversed(pagination) if d > current), None)
        if older:
            page.previous = dashboard_path(older, period, published)
        if newer:
            page.following = dashboard_path(newer, period, published)
    page.seed = {
        "date": day,
        "period": period,
        "intro": intro,
        "heading": heading,
        "boards": {"hn": hn.model_dump(), period: gh.model_dump()},
        "published": published,
        "periodDates": period_dates,
        "editions": {content: issue for issue, content in editions.items()},
        "origin": origin(request),
    }
    return page


def public_pages(frontend: Path, read_connection: ReadConnection) -> APIRouter:
    router = APIRouter(include_in_schema=False)

    @router.get("/robots.txt")
    def robots(request: Request) -> PlainTextResponse:
        return PlainTextResponse(
            f"User-agent: *\nAllow: /\n\nSitemap: {origin(request)}/sitemap.xml\n"
        )

    @router.get("/sitemap.xml")
    def sitemap(request: Request) -> Response:
        with closing(read_connection()) as conn:
            conn.execute("BEGIN")
            editions = hn_dates(conn)
            days = daily_dates(conn, editions)
            published = published_dates(conn, days)
            periods = {r[0] for r in conn.execute("SELECT DISTINCT period FROM gh_snapshots")}
            repos = directory(conn)
        paths = ["/"] if days else []
        paths.extend(p for p, period in GITHUB_PATHS.items() if period in periods)
        if editions:
            paths.append("/hacker-news")
        if published:
            paths.append("/archive")
            paths.extend(f"/archive/{day}" for day in published)
        if repos:
            paths.append("/repos")
            paths.extend(repo.path for repo in repos)
        root = ET.Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
        base = origin(request)
        for path in paths:
            ET.SubElement(ET.SubElement(root, "url"), "loc").text = base + path
        return Response(
            ET.tostring(root, encoding="utf-8", xml_declaration=True), media_type="application/xml"
        )

    @router.get("/")
    @router.get("/github")
    @router.get("/github/weekly")
    @router.get("/github/monthly")
    @router.get("/hacker-news")
    @router.get("/archive")
    @router.get("/archive/{day}")
    @router.get("/repos")
    @router.get("/repo/{owner}/{repo}")
    def public_page(request: Request) -> Response:
        if not (frontend / "index.html").is_file():
            raise HTTPException(503, "前端未构建，请执行 make web-build")
        manifest_file = frontend / ".vite" / "manifest.json"
        manifest = json.loads(manifest_file.read_text()) if manifest_file.is_file() else {}
        status = 200
        try:
            with closing(read_connection()) as conn:
                conn.execute("BEGIN")
                page = build_page(request, conn)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            status = 404
            if request.url.path.startswith("/repo/"):
                page = Page(
                    "", "未找到项目", "未找到项目", "请从项目库选择已收录的仓库。", indexable=False
                )
            else:
                page = Page(
                    "",
                    "未找到这期日报",
                    "未找到这期日报",
                    "请从往期目录选择其他日期。",
                    indexable=False,
                )
        except sqlite3.OperationalError:
            status = 503
            page = Page("", "暂时无法读取", "暂时无法读取", "请稍后再试。", indexable=False)
        if isinstance(page, RedirectResponse):
            return page
        headers = {} if page.indexable else {"X-Robots-Tag": "noindex"}
        html = templates.get_template("page.html").render(
            page=page,
            origin=origin(request),
            nav=NAV,
            settings_google=settings.google_site_verification,
            label=LABELS[page.period],
            labels=LABELS,
            dashboard_path=dashboard_path,
            projects_script=manifest.get("src/repositories.ts", {}).get("file"),
            entry=manifest.get("index.html", {}),
            icon=manifest.get("src/assets/app-icon.svg", {}).get("file"),
            brand=manifest.get("src/assets/brand-mark.svg", {}).get("file"),
            discussion_url=discussion_url,
            article_url=article_url,
            quote=quote,
        )
        return HTMLResponse(html, status_code=status, headers=headers)

    return router
