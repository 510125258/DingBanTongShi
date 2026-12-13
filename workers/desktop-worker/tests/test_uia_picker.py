"""Global point-and-click desktop control picker on a real window."""

import json
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest
from desktop_worker import DesktopWorker

pytestmark = pytest.mark.uia

NOTEPAD = r"C:\Windows\System32\notepad.exe"
REPO_ROOT = Path(__file__).resolve().parents[3]
SERVER = REPO_ROOT / "workers" / "desktop-worker" / "bin" / "server.py"
VENV_PYTHON = REPO_ROOT / ".venv" / "Scripts" / "python.exe"


def wait_title_re(worker: DesktopWorker, pattern: str, timeout_seconds: float = 20.0):
    window = worker.find_window(title_re=pattern)
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            window.wrapper_object()
            return window
        except Exception:
            time.sleep(0.3)
    raise AssertionError(f"window did not appear: {pattern}")


def test_pick_control_returns_the_clicked_control(tmp_path: Path) -> None:
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")
    source = tmp_path / "matrix-pick.txt"
    source.write_text("pick me", encoding="utf-8")

    worker = DesktopWorker()
    worker.start_process(NOTEPAD, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*Notepad")
    pid = window.process_id()
    python = str(VENV_PYTHON) if VENV_PYTHON.exists() else sys.executable
    process = subprocess.Popen(
        [
            python,
            str(SERVER),
            "--pick",
            "--timeout",
            "20",
            "--window",
            window.window_text(),
        ],
        cwd=str(SERVER.parent.parent),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    try:
        time.sleep(1.5)
        document = worker.find_control(window, "control_type=Document")
        document.click_input()

        stdout, stderr = process.communicate(timeout=15)
        lines = [line for line in stdout.splitlines() if line.strip().startswith("{")]
        assert lines, f"picker returned nothing: {stdout} {stderr}"
        result = json.loads(lines[-1])
        assert result["ok"] is True, result
        assert source.name in result["window"]
        assert "Document" in result["target"]
        assert result["label"]
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        try:
            worker.stop_process(str(pid))
        except Exception:
            pass


def test_pick_control_ignores_other_windows(tmp_path: Path) -> None:
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")
    source = tmp_path / "matrix-pick-ignore.txt"
    source.write_text("ignore me", encoding="utf-8")

    worker = DesktopWorker()
    worker.start_process(NOTEPAD, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*Notepad")
    pid = window.process_id()
    python = str(VENV_PYTHON) if VENV_PYTHON.exists() else sys.executable
    process = subprocess.Popen(
        [
            python,
            str(SERVER),
            "--pick",
            "--timeout",
            "3",
            "--window",
            "Some Other Window",
        ],
        cwd=str(SERVER.parent.parent),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    try:
        time.sleep(1.2)
        worker.find_control(window, "control_type=Document").click_input()

        stdout, _stderr = process.communicate(timeout=10)
        lines = [line for line in stdout.splitlines() if line.strip().startswith("{")]
        assert lines, "picker returned nothing"
        result = json.loads(lines[-1])
        assert result["ok"] is False
        assert result["error"] == "timeout"
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        try:
            worker.stop_process(str(pid))
        except Exception:
            pass
