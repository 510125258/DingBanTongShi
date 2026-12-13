"""Shared real-window fixture for UIA integration tests."""

import shutil
import subprocess
import time
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
APP_SCRIPT = REPO_ROOT / "tests" / "fixtures" / "desktop" / "uia-smoke.ps1"
APP_TITLE = "DingBanTongShi UIA Fixture"


def wait_for_window(worker, title: str, timeout_seconds: float = 20.0):
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        for window in worker.list_windows():
            if window["title"] == title:
                return worker.find_window(title=title, found_index=0)
        time.sleep(0.2)
    raise AssertionError(f"window not found: {title}")


@pytest.fixture(scope="module")
def app():
    from desktop_worker import DesktopWorker

    powershell = shutil.which("powershell.exe")
    if not powershell:
        pytest.skip("Windows PowerShell is not available")
    if not APP_SCRIPT.exists():
        pytest.skip(f"UIA fixture not found: {APP_SCRIPT}")

    process = subprocess.Popen(
        [
            powershell,
            "-NoProfile",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(APP_SCRIPT),
            "-Title",
            APP_TITLE,
        ]
    )
    worker = DesktopWorker()
    try:
        window = wait_for_window(worker, APP_TITLE)
        yield worker, window, process
    finally:
        # Terminate first: a modal file dialog keeps the WPF thread busy, so
        # window.close() could block while the dialog is still open.
        if process.poll() is None:
            process.kill()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
