"""Batch reads and idempotent, cookie-bound writes for guest likes."""

from contextlib import closing
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response

from ...core.store import connect
from .. import likes
from ..dependencies import ReadConnection
from ..schemas import LikeQuery, LikeState, LikeUpdate
from ..visitors import COOKIE_NAME, COOKIE_TTL, RateLimit, issue_cookie, visitor_id


def _client_ip(request: Request) -> str:
    # Uvicorn resolves proxy headers only for explicitly trusted peers.
    return request.client.host if request.client else "unknown"


def like_routes(database: Path, read_connection: ReadConnection) -> APIRouter:
    router = APIRouter(prefix="/api/likes")
    new_visitors = RateLimit(12, seconds=600)
    writes_by_ip = RateLimit(180)
    writes_by_visitor = RateLimit(40)

    @router.post("/query")
    def query_likes(payload: LikeQuery, request: Request) -> list[LikeState]:
        with closing(read_connection()) as conn:
            visitor = visitor_id(conn, request.cookies.get(COOKIE_NAME))
            return likes.states(conn, payload.items, visitor)

    @router.put("/visitor", status_code=204)
    def ensure_visitor(request: Request, response: Response) -> None:
        ip = _client_ip(request)
        writes_by_ip.check(ip)
        with closing(read_connection()) as conn:
            if visitor_id(conn, request.cookies.get(COOKIE_NAME)):
                return
            new_visitors.check(ip)
            response.set_cookie(
                COOKIE_NAME,
                issue_cookie(conn),
                max_age=COOKIE_TTL,
                path="/api/likes",
                secure=request.url.scheme == "https",
                httponly=True,
                samesite="strict",
            )

    @router.put("")
    def update_like(payload: LikeUpdate, request: Request) -> LikeState:
        writes_by_ip.check(_client_ip(request))
        with connect(database) as conn:
            visitor = visitor_id(conn, request.cookies.get(COOKIE_NAME))
            if not visitor:
                raise HTTPException(401, "请允许本站使用 Cookie 后再点赞。")
            writes_by_visitor.check(visitor)
            state = likes.set_like(conn, payload, visitor)
            if state is None:
                raise HTTPException(404, "未找到该榜单条目。")
            return state

    return router
