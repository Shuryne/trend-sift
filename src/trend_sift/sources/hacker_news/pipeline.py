"""Hacker News pipeline: fetch, archive, parse, enrich, and summarize.

Stages use SQLite as their boundary and can be rerun independently. The pipeline remains
separate from GitHub because their source-specific fields and behavior differ materially.
"""

import logging
import time
from typing import Any

from ...core.config import settings
from ...core.pipeline import run_stages
from ...core.store import connect, finish_run, start_run
from .enrich import enrich_stories
from .fetcher import fetch_day, parse_feed, target_date
from .store import (
    load_archived_feed,
    save_raw_feed,
    save_snapshots,
    stories_on,
    stories_seen_before,
)
from .summarize import PROMPT_VERSION, summarize_batch

log = logging.getLogger(__name__)


def run_fetch(snapshot_date: str | None = None) -> dict[str, Any]:
    """Fetch and persist one UTC day while returning run statistics."""
    day = snapshot_date or target_date()

    stats: dict[str, Any] = {"snapshot_date": day, "fetched": 0, "inserted": 0, "new_stories": 0}
    error: str | None = None

    with connect() as conn:
        run_id = start_run(conn, "hn")

    feed = None
    try:
        feed = fetch_day(day)
        stories = parse_feed(feed.body, day, feed.fetched_at)
        with connect() as conn:
            seen_before = stories_seen_before(conn, day)
            save_raw_feed(conn, feed)
            if (
                not stories
                and conn.execute(
                    "SELECT 1 FROM hn_snapshots WHERE snapshot_date=? LIMIT 1", (day,)
                ).fetchone()
            ):
                raise ValueError("HN 返回空榜，保留上次归档")
            inserted = save_snapshots(conn, stories)
        stats["fetched"] = len(stories)
        stats["inserted"] = inserted
        stats["new_stories"] = len({s.object_id for s in stories} - seen_before)
        log.info("HN %s：解析 %d 条，新增 %d 条", day, len(stories), inserted)
    except Exception as exc:  # noqa: BLE001 — record the failed attempt in the run log
        log.exception("HN %s 抓取失败", day)
        error = str(exc) or type(exc).__name__

    with connect() as conn:
        if error and feed:
            save_raw_feed(conn, feed, overwrite=False)
        status = "failed" if error else "ok"
        finish_run(conn, run_id, status, stats, error)
        stats["status"] = status
        stats["errors"] = [error] if error else []

    return stats


def run_enrich(snapshot_date: str | None = None, force: bool = False) -> dict[str, int]:
    day = snapshot_date or target_date()
    with connect() as conn:
        rows = stories_on(conn, day)
        stories = [(r["object_id"], r["url"], r["story_text"]) for r in rows]
    if not stories:
        log.warning("%s 没有 HN 快照数据，先跑 fetch", day)
        return {"enriched": 0, "cached": 0, "no_url": 0, "failed": 0}
    return enrich_stories(stories, force=force)


def run_summarize(snapshot_date: str | None = None, force: bool = False) -> dict[str, Any]:
    started = time.perf_counter()
    day = snapshot_date or target_date()
    with connect() as conn:
        stories = [(r["object_id"], r["title"]) for r in stories_on(conn, day)]
    if not stories:
        log.warning("%s 没有 HN 快照数据，先跑 fetch", day)
        results = []
    else:
        results = summarize_batch(stories, force=force)

    ok = sum(1 for r in results if r.summary_zh)
    return {
        "attempted": len(results),
        "ok": ok,
        "failed": len(results) - ok,
        "skipped_cached": len(stories) - len(results),
        "prompt_version": PROMPT_VERSION,
        "concurrency": settings.llm_summary_concurrency,
        "elapsed_seconds": round(time.perf_counter() - started, 3),
    }


def run_all(
    snapshot_date: str | None = None,
) -> dict[str, Any]:
    """Run all stages and collect errors without blocking subsequent stages."""
    day = snapshot_date or target_date()
    return run_stages(
        "HN",
        day,
        fetch=lambda: run_fetch(day),
        enrich=lambda: run_enrich(day),
        summarize=lambda: run_summarize(day),
    )


def run_reparse(snapshot_date: str) -> dict[str, Any]:
    """Reparse archived JSON without issuing network requests."""
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        archived = load_archived_feed(conn, snapshot_date)
        if archived is None:
            log.warning("%s 没有归档的 HN 原始响应", snapshot_date)
            return {"snapshot_date": snapshot_date, "error": "无归档 JSON"}
        body, fetched_at = archived
        stories = parse_feed(body, snapshot_date, fetched_at)
        inserted = save_snapshots(conn, stories)
        log.info("重放 HN %s：解析 %d 条，新增 %d 条", snapshot_date, len(stories), inserted)
    return {"snapshot_date": snapshot_date, "parsed": len(stories), "inserted": inserted}
