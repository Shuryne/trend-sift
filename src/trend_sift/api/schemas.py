"""Explicit public response contracts, separate from storage rows."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, HttpUrl, StrictBool

from ..sources.github.config import Period


def _iso_date(value: object) -> object:
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected YYYY-MM-DD")
    return value


def _http_url(value: object) -> str:
    if not isinstance(value, str) or not value.strip().lower().startswith(("https://", "http://")):
        raise ValueError("Expected an HTTP or HTTPS URL")
    return value.strip()


BoardDate = Annotated[date, BeforeValidator(_iso_date)]
BookmarkURL = Annotated[HttpUrl, Field(max_length=2000), BeforeValidator(_http_url)]
Count = Annotated[int, Field(strict=True, ge=0, le=2**53 - 1)]


class GithubItem(BaseModel):
    rank: int
    previous_rank: int | None = None
    history_path: str | None = None
    full_name: str
    is_new: bool
    days_on_board: int
    first_seen: str
    description: str | None
    language: str | None
    stars: int | None
    stars_period: int | None
    summary_zh: str | None


class HackerNewsItem(BaseModel):
    rank: int
    object_id: str
    title: str
    url: str | None
    points: int | None
    num_comments: int | None
    summary_zh: str | None


class GithubBoard(BaseModel):
    date: str | None
    dates: list[str]
    updated_at: str | None
    items: list[GithubItem]


class HackerNewsBoard(BaseModel):
    content_date: str | None
    date: str | None
    dates: list[str]
    updated_at: str | None
    items: list[HackerNewsItem]


ItemSource = Literal["github", "hacker-news"]


class SearchQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    q: str = Field(min_length=1, max_length=120, pattern=r"^[^\x00]+$")
    source: ItemSource | None = None
    days: Literal[7, 30, 90] | None = None
    start: BoardDate | None = None
    end: BoardDate | None = None
    sort: Literal["relevance", "recent"] = "relevance"
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=1_000_000)


class SearchHit(BaseModel):
    source: ItemSource
    period: Period
    date: str | None
    content_date: str
    item: GithubItem | HackerNewsItem


class SearchResults(BaseModel):
    total: int
    counts: dict[ItemSource, int]
    all_time_total: int
    unfiltered_total: int
    items: list[SearchHit]


class LikeTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: ItemSource
    item_key: str = Field(min_length=1, max_length=300, pattern=r"^[^\x00]+$")


class LikeQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[LikeTarget] = Field(min_length=1, max_length=100)


class LikeUpdate(LikeTarget):
    liked: StrictBool


class LikeState(LikeTarget):
    count: Count
    liked: bool


class BookmarkMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rank: Count | None = Field(default=None, ge=1)
    points: Count | None = None
    num_comments: Count | None = None
    stars: Count | None = None
    stars_period: Count | None = None
    language: str | None = Field(default=None, max_length=128)
    days_on_board: Count | None = None
    first_seen: BoardDate | None = None
    is_new: StrictBool | None = None


class BookmarkCreate(BaseModel):
    source: ItemSource
    item_key: str = Field(min_length=1, max_length=300)
    title: str = Field(min_length=1, max_length=500)
    url: BookmarkURL
    discussion_url: BookmarkURL | None = None
    description: str | None = Field(default=None, max_length=4000)
    summary_zh: str | None = Field(default=None, max_length=4000)
    meta: BookmarkMeta = Field(default_factory=BookmarkMeta)
    board_date: BoardDate | None = None
    period: Period | None = None


class BookmarkItem(BaseModel):
    source: ItemSource
    item_key: str
    title: str
    url: str
    discussion_url: str | None
    description: str | None
    summary_zh: str | None
    meta: BookmarkMeta
    board_date: date | None
    period: Period | None
    created_at: str


class BookmarkList(BaseModel):
    auth_required: bool
    items: list[BookmarkItem]
