"""Check that separate app instances retain independent storage and access settings."""

from pathlib import Path

from fastapi.testclient import TestClient

from trend_sift.api.app import create_app


def test_router_dependencies_are_scoped_to_each_app(tmp_path: Path) -> None:
    private = create_app(tmp_path / "one.db", schedule_enabled=False, bookmark_token="first")
    public = create_app(tmp_path / "two.db", schedule_enabled=False, bookmark_token="")
    entry = {
        "source": "github",
        "item_key": "example/project",
        "title": "example/project",
        "url": "https://example.org/project",
    }
    with TestClient(private) as one, TestClient(public) as two:
        path = "/api/bookmarks"
        assert one.post(path, json=entry).status_code == 401
        assert two.post(path, json=entry).status_code == 200
        assert one.get(path).json() == {"auth_required": True, "items": []}
        headers = {"X-Bookmark-Token": "first"}
        assert one.post(path, headers=headers, json=entry).status_code == 200
        params = {"source": "github", "item_key": "example/project"}
        assert one.delete(path, params=params).status_code == 401
        assert two.delete(path, params=params).json() == {"deleted": True}
        saved = one.get(path)
        assert saved.json()["items"][0]["item_key"] == "example/project"
        assert saved.headers["cache-control"] == "private, no-store"
        assert saved.headers["x-robots-tag"] == "noindex"
        assert two.get(path).json() == {"auth_required": False, "items": []}
