"""Real-application execution matrix: Notepad, Explorer and Microsoft Edge."""

import ctypes
import os
import re
import subprocess
import time
from pathlib import Path

import psutil
import pytest
from desktop_worker import DesktopWorker

pytestmark = pytest.mark.uia

NOTEPAD = r"C:\Windows\System32\notepad.exe"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"


def find_wps() -> str | None:
    roots = [
        Path(r"D:\Kingsoft\WPS Office"),
        Path(os.environ.get("LOCALAPPDATA", "")) / "Kingsoft" / "WPS Office",
    ]
    for root in roots:
        if not root.exists():
            continue
        candidates = sorted(root.glob("*/office6/wps.exe"))
        if candidates:
            return str(candidates[-1])
    return None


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


def wait_control(worker: DesktopWorker, window, target: str, timeout_seconds: float = 15.0):
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            return worker.find_control(window, target)
        except Exception:
            time.sleep(0.3)
    raise AssertionError(f"control did not appear: {target}")


def wait_until(predicate, timeout_seconds: float = 10.0) -> None:
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(0.2)
    raise AssertionError("condition was not met in time")


def foreground_title() -> str:
    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    buffer = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(hwnd, buffer, 512)
    return buffer.value


def close_window(worker: DesktopWorker, window) -> None:
    try:
        worker.window_action(window, "close")
    except Exception:
        pass


def test_notepad_type_read_and_save_as(tmp_path: Path) -> None:
    pytest.importorskip("pywinauto")
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")
    worker = DesktopWorker()
    source = tmp_path / "matrix-source.txt"
    source.write_text("seed", encoding="utf-8")
    target = tmp_path / "matrix-target.txt"

    worker.start_process(NOTEPAD, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*Notepad")
    try:
        assert worker.read_text(window, "control_type=Document") == "seed"

        document = worker.find_control(window, "control_type=Document")
        document.set_focus()
        document.type_keys("^{END}")
        worker.type_text(window, "control_type=Document", " matrix")
        worker.type_text(window, "control_type=Document", " 中文内容")
        text = worker.read_text(window, "control_type=Document")
        assert "seed matrix" in text
        assert "中文内容" in text

        worker.send_keys("^+s", window)
        worker.wait_window("", timeout_ms=10000, appeared=True, title_re="另存为|Save As")
        worker.file_dialog(str(target), mode="save")
        wait_until(lambda: target.exists() and target.stat().st_size > 0, 10)
        assert "seed matrix" in target.read_text(encoding="utf-8")
        assert "中文内容" in target.read_text(encoding="utf-8")

        saved = wait_title_re(worker, rf".*{re.escape(target.name)}.*Notepad")
        worker.send_keys("^w", saved)
    finally:
        for title in ("另存为", "Save As"):
            try:
                worker.find_window(title=title).close()
            except Exception:
                pass


def test_explorer_list_double_click_context_menu_and_scroll(tmp_path: Path) -> None:
    folder = tmp_path / "matrix-folder"
    folder.mkdir()
    (folder / "alpha.txt").write_text("alpha", encoding="utf-8")
    (folder / "beta.txt").write_text("beta", encoding="utf-8")
    for index in range(40):
        (folder / f"item-{index:02d}.txt").write_text(str(index), encoding="utf-8")

    worker = DesktopWorker()
    subprocess.Popen(["explorer.exe", str(folder)])
    window = wait_title_re(worker, re.escape(folder.name))
    try:
        assert worker.read_text(window, "control_type=ListItem;name=alpha.txt") == "alpha.txt"

        worker.double_click(window, "control_type=ListItem;name=alpha.txt")
        notepad = wait_title_re(worker, r".*alpha\.txt.*Notepad")
        assert worker.read_text(notepad, "control_type=Document").strip() == "alpha"
        worker.send_keys("^w", notepad)

        worker.right_click(window, "control_type=ListItem;name=beta.txt")
        time.sleep(0.8)
        worker.send_keys("{ESC}", window)

        first_item = worker.find_control(window, "control_type=ListItem;name=item-00.txt")
        list_control = first_item.parent()
        before = list_control.iface_scroll.CurrentVerticalScrollPercent
        worker.scroll(window, "control_type=ListItem;name=item-00.txt", -8)
        time.sleep(0.8)
        after = list_control.iface_scroll.CurrentVerticalScrollPercent
        assert after > before
    finally:
        close_window(worker, window)


def test_edge_navigation_and_address_bar(tmp_path: Path) -> None:
    if not Path(EDGE).exists():
        pytest.skip("Microsoft Edge is not available")
    page_dir = tmp_path / "matrix-pages"
    page_dir.mkdir()
    stamp = str(time.time_ns())
    title_one = f"DingBanTongShi Matrix {stamp}"
    title_two = f"Second Page {stamp}"
    page_one = page_dir / f"page1-{stamp}.html"
    page_two = page_dir / f"page2-{stamp}.html"
    page_one.write_text(
        f"<html><head><title>{title_one}</title></head><body>"
        f'<h1>Matrix Page</h1><a href="{page_two.name}">Open second page</a></body></html>',
        encoding="utf-8",
    )
    page_two.write_text(
        f"<html><head><title>{title_two}</title></head><body>"
        "<h1>Second Page Body</h1></body></html>",
        encoding="utf-8",
    )

    worker = DesktopWorker()
    worker.start_process(EDGE, args=f'"{page_one.as_uri()}" --new-window')
    window = wait_title_re(worker, rf"{re.escape(title_one)}.*Edge")
    screenshot = tmp_path / "edge-window.png"
    try:
        worker.window_action(window, "focus")
        wait_control(worker, window, "control_type=Document", 15)
        assert title_one in worker.read_text(window, "control_type=Document")

        worker.click(window, "control_type=Hyperlink;name=Open second page")
        second = wait_title_re(worker, rf"{re.escape(title_two)}.*Edge")
        wait_control(worker, second, "control_type=Document", 15)
        assert title_two in worker.read_text(second, "control_type=Document")

        address_target = (
            "control_type=Edit;auto_id=view_1022 || control_type=Edit;name=地址和搜索栏"
        )
        address = worker.find_control(second, address_target)
        address.set_focus()
        address.type_keys("^a")
        worker.type_text(second, address_target, page_one.as_uri())
        worker.send_keys("{ENTER}", second)
        wait_title_re(worker, rf"{re.escape(title_one)}.*Edge")

        worker.screenshot(screenshot, window=window)
        assert screenshot.stat().st_size > 0
    finally:
        for item in worker.list_windows():
            if stamp in item["title"]:
                close_window(worker, worker.find_window(title=item["title"], found_index=0))


def test_explorer_create_rename_and_delete(tmp_path: Path) -> None:
    folder = tmp_path / "matrix-ops"
    folder.mkdir()
    (folder / "matrix-file.txt").write_text("matrix", encoding="utf-8")

    worker = DesktopWorker()
    subprocess.Popen(["explorer.exe", str(folder)])
    window = wait_title_re(worker, re.escape(folder.name))
    try:
        worker.window_action(window, "focus")
        time.sleep(0.5)

        worker.send_keys("^+n", window)
        time.sleep(1)
        worker.send_keys("matrix-new-folder", window)
        worker.send_keys("{ENTER}", window)
        wait_until(lambda: (folder / "matrix-new-folder").is_dir(), 8)

        worker.find_control(window, "control_type=ListItem;name=matrix-file.txt").click_input()
        time.sleep(0.4)
        worker.send_keys("F2", window)
        time.sleep(0.8)
        worker.send_keys("^a", window)
        worker.send_keys("matrix-renamed.txt", window)
        worker.send_keys("{ENTER}", window)
        wait_until(lambda: (folder / "matrix-renamed.txt").is_file(), 8)
        assert not (folder / "matrix-file.txt").exists()

        worker.find_control(window, "control_type=ListItem;name=matrix-renamed.txt").click_input()
        time.sleep(0.4)
        worker.send_keys("{DELETE}", window)
        wait_until(lambda: not (folder / "matrix-renamed.txt").exists(), 8)
    finally:
        close_window(worker, window)


def test_wps_writer_type_and_save(tmp_path: Path) -> None:
    wps = find_wps()
    if not wps:
        pytest.skip("WPS Office is not installed")
    running = any(
        (process.info["name"] or "").lower().removesuffix(".exe") in {"wps", "et", "wpp"}
        for process in psutil.process_iter(["name"])
    )
    if running:
        pytest.skip("WPS is already running; refusing to interfere")

    source = tmp_path / "matrix-wps.rtf"
    source.write_text(r"{\rtf1\ansi seed text}", encoding="ascii")
    worker = DesktopWorker()
    worker.start_process(wps, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*WPS Office", 30)
    try:
        worker.window_action(window, "focus")
        rect = window.rectangle()
        worker.click_at((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2)
        time.sleep(0.5)

        worker.send_keys("^a", window)
        worker.send_keys("MATRIX WPS TEXT", window)
        time.sleep(1.2)
        worker.send_keys("^s", window)

        wait_until(
            lambda: "MATRIX" in source.read_text(encoding="utf-8", errors="replace"),
            10,
        )
    finally:
        try:
            worker.stop_process(str(window.process_id()))
        except Exception:
            pass


def test_two_explorer_windows_switch_focus(tmp_path: Path) -> None:
    first_dir = tmp_path / "matrix-first"
    second_dir = tmp_path / "matrix-second"
    first_dir.mkdir()
    second_dir.mkdir()
    (first_dir / "first.txt").write_text("first", encoding="utf-8")
    (second_dir / "second.txt").write_text("second", encoding="utf-8")

    worker = DesktopWorker()
    subprocess.Popen(["explorer.exe", str(first_dir)])
    subprocess.Popen(["explorer.exe", str(second_dir)])
    first = wait_title_re(worker, re.escape(first_dir.name))
    second = wait_title_re(worker, re.escape(second_dir.name))
    try:
        titles = [item["title"] for item in worker.list_windows()]
        assert any(first_dir.name in title for title in titles)
        assert any(second_dir.name in title for title in titles)

        worker.window_action(first, "focus")
        time.sleep(0.6)
        assert first_dir.name in foreground_title()

        worker.window_action(second, "focus")
        time.sleep(0.6)
        assert second_dir.name in foreground_title()
    finally:
        close_window(worker, first)
        close_window(worker, second)


def test_find_window_by_app_suffix_after_the_document_name_changes() -> None:
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")

    worker = DesktopWorker()
    process = subprocess.Popen([NOTEPAD])
    try:
        window = wait_title_re(worker, r".*Notepad")
        # The full title will not exist; only the app suffix is stable.
        found = worker.find_window(title="年度报告 - Notepad", found_index=0)
        found.wrapper_object()
        assert "Notepad" in found.window_text()
        worker.window_action(window, "close")
    finally:
        if process.poll() is None:
            process.terminate()
        for item in worker.list_windows():
            if "Notepad" in item["title"]:
                try:
                    worker.find_window(title=item["title"], found_index=0).close()
                except Exception:
                    pass


def test_launch_app_returns_the_new_window_title(tmp_path: Path) -> None:
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")
    source = tmp_path / "matrix-launch.txt"
    source.write_text("launch content", encoding="utf-8")

    worker = DesktopWorker()
    result = worker.launch_app(str(source), timeout_ms=15000)
    window = worker.find_window(title=result["title"], found_index=0)
    try:
        assert source.name in result["title"]
        assert "launch content" in worker.read_text(window, "control_type=Document")
        worker.send_keys("^w", window)
    finally:
        for item in worker.list_windows():
            if source.name in item["title"]:
                try:
                    worker.find_window(title=item["title"], found_index=0).close()
                except Exception:
                    pass
