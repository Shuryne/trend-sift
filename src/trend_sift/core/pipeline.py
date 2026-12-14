"""Shared stage execution for the two independent archive pipelines."""

import logging
from collections.abc import Callable
from typing import Any

log = logging.getLogger(__name__)


def run_stages(
    source: str,
    day: str,
    *,
    fetch: Callable[[], dict[str, Any]],
    enrich: Callable[[], dict[str, Any]],
    summarize: Callable[[], dict[str, Any]],
) -> dict[str, Any]:
    """Continue after stage errors while preserving an actionable exit status."""
    stats: dict[str, Any] = {"snapshot_date": day}
    errors: list[str] = []
    status = "ok"
    for name, stage in (("fetch", fetch), ("enrich", enrich), ("summarize", summarize)):
        try:
            result = stage()
            stats[name] = result
            if name == "fetch":
                errors.extend(result.get("errors", []))
            elif name == "summarize" and result["failed"]:
                failed, attempted = result["failed"], result["attempted"]
                errors.append(f"摘要生成失败 {failed}/{attempted} 条")
                if failed == attempted:
                    status = "failed"
        except Exception as exc:  # noqa: BLE001 — isolate pipeline stages
            log.exception("%s 阶段 %s 失败", source, name)
            stats[name] = {"error": str(exc)}
            errors.append(f"{name}: {exc}")
            if name == "summarize":
                status = "failed"
    if errors:
        log.warning("%s %s 任务异常：%s", source, day, "；".join(errors))
        if status == "ok":
            status = "partial"
    return {**stats, "status": status, "errors": errors}
