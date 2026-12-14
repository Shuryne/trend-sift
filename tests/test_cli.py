import argparse
from pathlib import Path

import pytest

from trend_sift.cli import commands
from trend_sift.cli.main import build_parser
from trend_sift.core import llm


def test_public_command_names_and_dates() -> None:
    args = build_parser().parse_args(
        ["run", "--github-date", "2026-08-24", "--hn-date", "2026-08-22"]
    )
    assert args.command == "run"
    assert args.github_date == "2026-08-24"
    assert args.hn_date == "2026-08-22"


@pytest.mark.parametrize(
    ("argv", "command"),
    [
        (["github", "fetch", "--date", "2026-08-24"], "github"),
        (["hacker-news", "show", "--date", "2026-08-22"], "hacker-news"),
        (["github", "history", "openai/codex"], "github"),
    ],
)
def test_source_commands_parse(argv: list[str], command: str) -> None:
    assert build_parser().parse_args(argv).command == command


def test_removed_short_source_name_is_rejected() -> None:
    with pytest.raises(SystemExit):
        build_parser().parse_args(["gh", "fetch"])


def test_doctor_checks_llm_and_archive(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr(commands.settings, "llm_base_url", "https://llm.example/v1")
    monkeypatch.setattr(commands.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(commands.settings, "llm_model", "test-model")
    monkeypatch.setattr(commands.settings, "trend_sift_db_path", tmp_path / "doctor.db")
    monkeypatch.setattr(llm, "probe", lambda: "json_object")

    assert commands.cmd_doctor(argparse.Namespace()) == 0
    output = capsys.readouterr().out
    assert "doctor.db" in output
    assert "LLM 摘要额度" in output
    assert "LLM 摘要并发" in output
    assert "全部就绪" in output


def test_combined_run_initializes_once_and_reports_summary_failure(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from unittest.mock import Mock

    db = tmp_path / "combined.db"
    monkeypatch.setattr(commands.settings, "trend_sift_db_path", db)
    initialize = Mock(wraps=commands.init_db)
    monkeypatch.setattr(commands, "init_db", initialize)
    for pipeline in (commands.gh_pipeline, commands.hn_pipeline):
        monkeypatch.setattr(pipeline, "run_fetch", lambda *_: {"errors": []})
        monkeypatch.setattr(pipeline, "run_enrich", lambda *_: {})
    monkeypatch.setattr(
        commands.gh_pipeline, "run_summarize", lambda *_: {"attempted": 1, "failed": 1}
    )
    args = build_parser().parse_args(["run"])
    assert commands.cmd_run(args) == 1
    initialize.assert_called_once_with(backfill=False)
    output = capsys.readouterr().out
    assert "摘要生成失败 1/1" in output and "Hacker News" in output
    assert db.is_file()
