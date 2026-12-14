"""Read and update private bookmarks after checking the token."""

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
    router = APIRouter(prefix="/api/bookmarks", dependencies=[Depends(access.require)])

    @router.get("", response_model_exclude_unset=True)
    def list_bookmarks() -> BookmarkList:
        with closing(read_connection()) as conn:
            return BookmarkList(auth_required=True, items=bookmarks.list_items(conn))

    @router.post("/verify")
    def verify_bookmark_token() -> dict[str, bool]:
        return {"ok": True, "auth_required": True}

    @router.post("", response_model_exclude_unset=True)
    def save_bookmark(payload: BookmarkCreate) -> BookmarkItem:
        with connect(database) as conn:
            return bookmarks.save(conn, payload)

    @router.delete("")
    def delete_bookmark(
        source: ItemSource, item_key: Annotated[str, Query(min_length=1)]
    ) -> dict[str, bool]:
        with connect(database) as conn:
            return {"deleted": bookmarks.delete(conn, source, item_key)}

    return router
