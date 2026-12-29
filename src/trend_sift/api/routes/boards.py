"""Archive health and public board endpoints."""

from contextlib import closing
from datetime import datetime, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query

from ...core.editions import hn_dates
from ...sources.github.config import Period
from ..boards import github_board, hn_board
from ..dependencies import ReadConnection
from ..schemas import BoardDate, GithubBoard, HackerNewsBoard, SearchQuery, SearchResults
from ..search import search_archive


def board_routes(read_connection: ReadConnection) -> APIRouter:
    router = APIRouter(prefix="/api")

    @router.get("/health")
    def health() -> dict[str, str]:
        with closing(read_connection()) as conn:
            conn.execute("SELECT 1 FROM gh_snapshots LIMIT 1")
        return {"status": "ok"}

    @router.get("/github", response_model=GithubBoard)
    def github(
        period: Period = "daily",
        snapshot_date: Annotated[BoardDate | None, Query(alias="date")] = None,
    ) -> GithubBoard:
        with closing(read_connection()) as conn:
            return github_board(conn, period, snapshot_date.isoformat() if snapshot_date else None)

    @router.get("/hacker-news", response_model=HackerNewsBoard)
    def hacker_news(
        snapshot_date: Annotated[BoardDate | None, Query(alias="date")] = None,
        date_basis: Literal["content", "edition"] = "content",
    ) -> HackerNewsBoard:
        with closing(read_connection()) as conn:
            editions = hn_dates(conn) if date_basis == "edition" else None
            try:
                return hn_board(
                    conn, snapshot_date.isoformat() if snapshot_date else None, editions
                )
            except OverflowError as exc:
                raise HTTPException(422, "日期超出支持范围") from exc

    @router.post("/search")
    def search(payload: SearchQuery) -> SearchResults:
        start, end = payload.start, payload.end
        if payload.days:
            if start or end:
                raise HTTPException(422, "请选择一种日期范围")
            end = datetime.now(ZoneInfo("Asia/Shanghai")).date()
            start = end - timedelta(days=payload.days - 1)
        if start and end and start > end:
            raise HTTPException(422, "开始日期不能晚于结束日期")
        with closing(read_connection()) as conn:
            conn.execute("BEGIN")
            return search_archive(
                conn,
                payload,
                start.isoformat() if start else None,
                end.isoformat() if end else None,
            )

    return router
