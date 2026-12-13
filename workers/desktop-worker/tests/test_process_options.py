from __future__ import annotations

import subprocess
from pathlib import Path

import pytest
from desktop_worker import DesktopWorker, DesktopWorkerError


class FakeProcess:
    pid = 4242


def test_start_process_passes_env_and_working_directory(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    def fake_popen(argv, **kwargs):
        captured["argv"] = argv
        captured.update(kwargs)
        return FakeProcess()

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.shutil.which", lambda _path: r"C:\Windows\System32\cmd.exe")
    monkeypatch.setattr("desktop_worker.subprocess.Popen", fake_popen)
    monkeypatch.setattr("desktop_worker.Path.is_dir", lambda _self: True)

    worker = object.__new__(DesktopWorker)
    pid = worker.start_process(
        "cmd.exe",
        "/c echo hi",
        '{"DINGBANTONGSHI_TEST":"1"}',
        r"C:\Windows",
    )

    assert pid == 4242
    assert captured["argv"] == r"C:\Windows\System32\cmd.exe /c echo hi"
    assert captured["env"]["DINGBANTONGSHI_TEST"] == "1"  # type: ignore[index]
    assert captured["cwd"] == r"C:\Windows"


def test_start_process_rejects_invalid_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.shutil.which", lambda _path: r"C:\cmd.exe")

    worker = object.__new__(DesktopWorker)
    with pytest.raises(DesktopWorkerError):
        worker.start_process("cmd.exe", "", "not-json")
    with pytest.raises(DesktopWorkerError):
        worker.start_process("cmd.exe", "", '["not", "object"]')


def test_start_process_rejects_missing_working_directory(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.shutil.which", lambda _path: r"C:\cmd.exe")
    monkeypatch.setattr("desktop_worker.Path.is_dir", lambda _self: False)

    worker = object.__new__(DesktopWorker)
    with pytest.raises(DesktopWorkerError, match="working directory"):
        worker.start_process("cmd.exe", "", None, r"C:\missing-dir")


class FakeRunProcess:
    pid = 5151
    returncode = 0

    def __init__(self) -> None:
        self.command_line = ""

    def communicate(self, timeout=None):
        return ("converted", "")

    def kill(self) -> None:
        self.returncode = -9


def test_run_process_captures_output_and_expected_file(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    captured: dict[str, object] = {}
    expected = tmp_path / "order.pdf"
    expected.write_bytes(b"converted-pdf")

    def fake_popen(command_line, **kwargs):
        captured["command_line"] = command_line
        captured.update(kwargs)
        return FakeRunProcess()

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        "desktop_worker.shutil.which", lambda _path: r"C:\Program Files\LibreOffice\soffice.exe"
    )
    monkeypatch.setattr("desktop_worker.subprocess.Popen", fake_popen)

    worker = object.__new__(DesktopWorker)
    result = worker.run_process(
        "soffice.exe",
        "--headless --convert-to pdf",
        None,
        "",
        30000,
        str(expected),
    )

    assert result["pid"] == 5151
    assert result["exitCode"] == 0
    assert result["stdout"] == "converted"
    assert result["timedOut"] is False
    assert result["outputExists"] is True
    assert result["outputSize"] == len(b"converted-pdf")
    assert captured["command_line"] == (
        r'"C:\Program Files\LibreOffice\soffice.exe" --headless --convert-to pdf'
    )
    assert captured["stdout"] == subprocess.PIPE
    assert captured["stderr"] == subprocess.PIPE


class TimeoutThenExitProcess(FakeRunProcess):
    def __init__(self) -> None:
        super().__init__()
        self.calls = 0

    def communicate(self, timeout=None):
        self.calls += 1
        if self.calls == 1:
            raise subprocess.TimeoutExpired(cmd="soffice.exe", timeout=timeout)
        return ("", "killed")


def test_run_process_reports_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.shutil.which", lambda _path: r"C:\cmd.exe")
    monkeypatch.setattr(
        "desktop_worker.subprocess.Popen",
        lambda *_args, **_kwargs: TimeoutThenExitProcess(),
    )

    worker = object.__new__(DesktopWorker)
    result = worker.run_process("cmd.exe", "", None, "", 100)

    assert result["timedOut"] is True
    assert result["stdout"] == ""
