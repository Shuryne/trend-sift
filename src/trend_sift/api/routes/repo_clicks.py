"""Count coarse repository actions without storing referrers or visitor identifiers."""

from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from ...core.store import connect, today_str
from ..visitors import RateLimit


class RepoClick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(max_length=200, pattern=r"^[a-z0-9-]+/[a-z0-9._-]+$")
    action: Literal["history", "directory", "github", "discussion", "edition"]
    source: Literal["internal", "search", "other"]


def repo_click_routes(database: Path) -> APIRouter:
    router = APIRouter(include_in_schema=False)
    writes = RateLimit(60)

    @router.post("/api/repo-clicks", status_code=204)
    def count(payload: RepoClick, request: Request) -> None:
        writes.check(request.client.host if request.client else "unknown")
        with connect(database) as conn:
            row = conn.execute(
                """INSERT INTO gh_repo_clicks(day,slug,source,action,clicks)
                   SELECT ?,slug,?,?,1 FROM gh_public_repos WHERE slug=?
                   ON CONFLICT(day,slug,source,action) DO UPDATE SET clicks=clicks+1""",
                (today_str(), payload.source, payload.action, payload.slug),
            )
            if not row.rowcount:
                raise HTTPException(404, "未找到该项目。")

    return router
