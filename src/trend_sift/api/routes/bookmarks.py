"""Read shared bookmarks publicly and check the token for writes."""

from contextlib import closing
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from ...core.store import connect
from .. import bookmarks
from ..dependencies import BookmarkAccess, ReadConnection
from ..schemas import BookmarkCreate, BookmarkItem, BookmarkList, ItemSource


def bookmark_routes(
    database: Path, read_connection: ReadConnection, access: BookmarkAccess
) -> APIRouter:
    router = APIRouter(prefix="/api/bookmarks")
    protected = [Depends(access.require)]

    @router.get("", response_model_exclude_unset=True)
    def list_bookmarks() -> BookmarkList:
        with closing(read_connection()) as conn:
            return BookmarkList(
                auth_required=bool(access.expected), items=bookmarks.list_items(conn)
            )

    @router.post("/verify", dependencies=protected)
    def verify_bookmark_token() -> dict[str, bool]:
        return {"ok": True, "auth_required": bool(access.expected)}

    @router.post("", dependencies=protected, response_model_exclude_unset=True)
    def save_bookmark(payload: BookmarkCreate) -> BookmarkItem:
        with connect(database) as conn:
            return bookmarks.save(conn, payload)

    @router.delete("", dependencies=protected)
    def delete_bookmark(
        source: ItemSource, item_key: Annotated[str, Query(min_length=1)]
    ) -> dict[str, bool]:
        with connect(database) as conn:
            return {"deleted": bookmarks.delete(conn, source, item_key)}

    return router
