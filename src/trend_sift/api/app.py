"""Serve archived boards and the compiled frontend with optional daily background scheduling."""

import asyncio
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.base import RequestResponseEndpoint

from ..core.config import PROJECT_ROOT, settings
from ..core.schema import init_db
from ..scheduler import daily_loop
from .dependencies import BookmarkAccess, reader_for
from .routes.boards import board_routes
from .routes.bookmarks import bookmark_routes
from .routes.likes import like_routes


def create_app(
    db_path: Path | None = None,
    web_dir: Path | None = None,
    *,
    schedule_enabled: bool | None = None,
    bookmark_token: str | None = None,
) -> FastAPI:
    """Create an independently testable app with a shared persistent database."""
    database = (db_path or settings.db_path).resolve()
    frontend = web_dir or Path(os.getenv("TREND_SIFT_WEB_DIR", str(PROJECT_ROOT / "web/dist")))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        init_db(database)
        enabled = settings.schedule_enabled if schedule_enabled is None else schedule_enabled
        task = None
        if enabled:
            from ..cli.commands import setup_logging

            setup_logging()
            task = asyncio.create_task(
                daily_loop(settings.schedule_time, settings.schedule_timezone)
            )
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(title="trend-sift", lifespan=lifespan)

    @app.middleware("http")
    async def index_policy(request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        path = request.url.path
        if path.startswith(("/api/", "/docs", "/redoc", "/openapi.json")):
            response.headers["X-Robots-Tag"] = "noindex"
        if path.startswith(("/api/bookmarks", "/api/likes")):
            response.headers["Cache-Control"] = "private, no-store"
        return response

    read_connection = reader_for(database)
    app.include_router(board_routes(read_connection))
    app.include_router(bookmark_routes(database, read_connection, BookmarkAccess(bookmark_token)))
    app.include_router(like_routes(database, read_connection))

    if (frontend / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=frontend / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        if not (frontend / "index.html").is_file():
            raise HTTPException(
                503,
                "前端未构建，请在 web 目录执行 pnpm install --frozen-lockfile && pnpm run build",
            )
        return FileResponse(frontend / "index.html")

    return app


app = create_app()
