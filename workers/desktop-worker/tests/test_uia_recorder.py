"""Record real-application actions, convert them to workflows and replay them."""

import ctypes
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import psutil
import pytest
from desktop_recorder import record, to_workflow
from desktop_worker import DesktopWorker
from pywinauto.keyboard import send_keys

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


def wait_until(predicate, timeout_seconds: float = 10.0) -> None:
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        if predicate():
            return
        time.sleep(0.2)
    raise AssertionError("condition was not met in time")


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


def close_window(worker: DesktopWorker, window) -> None:
    try:
        worker.window_action(window, "close")
    except Exception:
        pass


def record_actions(action, timeout_seconds: float = 20.0) -> list[dict]:
    result: dict[str, object] = {}
    ready = threading.Event()

    def run() -> None:
        try:
            result["events"] = record(on_ready=ready.set)
        except Exception as error:  # noqa: BLE001 - surfaced to the test
            result["error"] = error
            ready.set()

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    assert ready.wait(timeout_seconds), "recorder did not become ready"
    if "error" in result:
        raise result["error"]  # type: ignore[misc]
    action()
    time.sleep(0.8)
    send_keys("^+{F12}")
    thread.join(timeout_seconds)
    assert not thread.is_alive(), "recorder did not stop"
    return list(result.get("events", []))  # type: ignore[arg-type]


def replay_nodes(worker: DesktopWorker, workflow: dict, window) -> None:
    for node in workflow["nodes"]:
        node_type = node["type"]
        params = node.get("params", {})
        if node_type == "desktop.type":
            worker.type_text(window, params["target"], params["value"])
        elif node_type == "desktop.click":
            worker.click(window, params["target"])
        elif node_type == "desktop.doubleClick":
            worker.double_click(window, params["target"])
        elif node_type == "desktop.rightClick":
            worker.right_click(window, params["target"])
        elif node_type == "desktop.keys":
            worker.send_keys(params["keys"], window)
        elif node_type == "desktop.scroll":
            worker.scroll(window, params.get("target"), int(params.get("delta", 0)))
        elif node_type == "desktop.window":
            worker.window_action(window, "focus")


def test_recorder_replays_notepad_typing(tmp_path: Path) -> None:
    if not Path(NOTEPAD).exists():
        pytest.skip("Notepad is not available")
    source = tmp_path / "matrix-recorder.txt"
    source.write_text("seed", encoding="utf-8")

    worker = DesktopWorker()
    worker.start_process(NOTEPAD, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*Notepad")
    pid = window.process_id()
    try:

        def action() -> None:
            worker.window_action(window, "focus")
            document = worker.find_control(window, "control_type=Document")
            document.set_focus()
            time.sleep(0.2)
            send_keys("^{END}")
            time.sleep(0.2)
            document.type_keys("hello recorder", with_spaces=True)

        events = record_actions(action)
    finally:
        worker.stop_process(str(pid))

    workflow = to_workflow(events)
    type_nodes = [node for node in workflow["nodes"] if node["type"] == "desktop.type"]
    assert type_nodes, f"typing was not recorded: {events}"
    assert type_nodes[-1]["params"]["value"] == "hello recorder"
    assert source.name in type_nodes[-1]["params"]["window"]

    replay_source = tmp_path / "matrix-replay.txt"
    replay_source.write_text("seed", encoding="utf-8")
    replay_worker = DesktopWorker()
    replay_worker.start_process(NOTEPAD, args=str(replay_source))
    replay_window = wait_title_re(replay_worker, rf".*{re.escape(replay_source.name)}.*Notepad")
    try:
        replay_nodes(replay_worker, workflow, replay_window)
        assert (
            replay_worker.read_text(replay_window, "control_type=Document") == "seedhello recorder"
        )
    finally:
        replay_worker.stop_process(str(replay_window.process_id()))


def test_recorder_replays_explorer_double_click(tmp_path: Path) -> None:
    folder = tmp_path / "matrix-record-folder"
    folder.mkdir()
    target = folder / "matrix-open.txt"
    target.write_text("opened by replay", encoding="utf-8")

    worker = DesktopWorker()
    subprocess.Popen(["explorer.exe", str(folder)])
    window = wait_title_re(worker, re.escape(folder.name))
    try:

        def action() -> None:
            worker.find_control(
                window, "control_type=ListItem;name=matrix-open.txt"
            ).double_click_input()

        events = record_actions(action)
        double_clicks = [event for event in events if event["kind"] == "desktop.doubleClick"]
        assert double_clicks, f"double click was not recorded: {events}"
        assert "matrix-open.txt" in double_clicks[-1]["target"]
        assert folder.name in double_clicks[-1]["window"]

        opened = wait_title_re(worker, r".*matrix-open\.txt.*Notepad")
        worker.send_keys("^w", opened)

        workflow = to_workflow(events)
        node = next(node for node in workflow["nodes"] if node["type"] == "desktop.doubleClick")
        worker.double_click(window, node["params"]["target"])

        replayed = wait_title_re(worker, r".*matrix-open\.txt.*Notepad")
        assert worker.read_text(replayed, "control_type=Document").strip() == ("opened by replay")
        worker.send_keys("^w", replayed)
    finally:
        close_window(worker, window)


def test_recorder_replays_edge_hyperlink_click(tmp_path: Path) -> None:
    if not Path(EDGE).exists():
        pytest.skip("Microsoft Edge is not available")
    pages = tmp_path / "matrix-record-pages"
    pages.mkdir()
    stamp = str(time.time_ns())
    title_one = f"Record Page One {stamp}"
    title_two = f"Record Page Two {stamp}"
    page_one = pages / "page1.html"
    page_two = pages / "page2.html"
    page_one.write_text(
        f"<html><head><title>{title_one}</title></head><body>"
        '<a href="page2.html">Open second page</a></body></html>',
        encoding="utf-8",
    )
    page_two.write_text(
        f"<html><head><title>{title_two}</title></head><body>done</body></html>",
        encoding="utf-8",
    )

    worker = DesktopWorker()
    worker.start_process(EDGE, args=f'"{page_one.as_uri()}" --new-window')
    window = wait_title_re(worker, rf"{title_one}.*Edge")
    try:
        worker.window_action(window, "focus")
        link_target = "control_type=Hyperlink;name=Open second page"
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                worker.find_control(window, link_target)
                break
            except Exception:
                time.sleep(0.4)
        else:
            raise AssertionError("Edge hyperlink did not appear")

        def action() -> None:
            worker.find_control(window, link_target).click_input()

        events = record_actions(action)
        clicks = [event for event in events if event["kind"] == "desktop.click"]
        assert any("Open second page" in event["target"] for event in clicks), events
        wait_title_re(worker, rf"{title_two}.*Edge")

        workflow = to_workflow(events)
        node = next(node for node in workflow["nodes"] if node["type"] == "desktop.click")
        close_window(worker, worker.find_window(title_re=rf"{title_two}.*Edge"))
        worker.start_process(EDGE, args=f'"{page_one.as_uri()}" --new-window')
        replay_window = wait_title_re(worker, rf"{title_one}.*Edge")
        worker.window_action(replay_window, "focus")
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                worker.find_control(replay_window, node["params"]["target"])
                break
            except Exception:
                time.sleep(0.4)
        else:
            raise AssertionError("replayed Edge hyperlink did not appear")
        worker.click(replay_window, node["params"]["target"])
        wait_title_re(worker, rf"{title_two}.*Edge", 15)
    finally:
        for item in worker.list_windows():
            if stamp in item["title"]:
                close_window(worker, worker.find_window(title=item["title"], found_index=0))


def test_recorder_records_window_relative_coordinates_for_wps(tmp_path: Path) -> None:
    wps = find_wps()
    if not wps:
        pytest.skip("WPS Office is not installed")
    running = any(
        (process.info["name"] or "").lower().removesuffix(".exe") in {"wps", "et", "wpp"}
        for process in psutil.process_iter(["name"])
    )
    if running:
        pytest.skip("WPS is already running; refusing to interfere")

    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ocr-worker"))
    from ocr_worker import recognize

    source = tmp_path / "matrix-wps-record.rtf"
    source.write_text(r"{\rtf1\ansi MATRIX MARKER seed}", encoding="ascii")
    worker = DesktopWorker()
    worker.start_process(wps, args=str(source))
    window = wait_title_re(worker, rf".*{re.escape(source.name)}.*WPS Office", 30)
    pid = window.process_id()
    clicked: tuple[int, int] = (0, 0)
    try:
        worker.window_action(window, "focus")
        time.sleep(1.2)
        before = tmp_path / "wps-before.png"
        worker.screenshot(before, window=window)
        lines = recognize(before)
        row = next(
            (line for line in lines if "MATRIX MARKER" in (line.get("text") or "").upper()),
            None,
        )
        assert row is not None, "WPS document text was not found by OCR"
        box = row["box"]
        center_x = sum(point[0] for point in box) / len(box)
        center_y = sum(point[1] for point in box) / len(box)
        rect = window.rectangle()
        clicked = (round(rect.left + center_x), round(rect.top + center_y))

        def action() -> None:
            worker.click_at(clicked[0], clicked[1])

        events = record_actions(action)
        clicks = [event for event in events if event["kind"] == "desktop.click"]
        assert clicks, f"WPS canvas click was not recorded: {events}"
        event = clicks[-1]
        assert event["target"].startswith("image@0.92=data:image/png;base64,"), event
        assert " || @" in event["target"], event
        assert source.name in event["window"]
        assert abs(event["x"] - clicked[0]) <= 2
        assert abs(event["y"] - clicked[1]) <= 2

        workflow = to_workflow(events)
        node = next(node for node in workflow["nodes"] if node["type"] == "desktop.click")
        template = node["params"]["target"].split(" || ")[0].split("=", 1)[1]

        worker.window_action(window, "restore")
        time.sleep(0.5)
        wrapper = window.wrapper_object()
        ctypes.windll.user32.SetWindowPos(
            wrapper.handle,
            0,
            120,
            80,
            1200,
            820,
            0x0004 | 0x0010,  # SWP_NOZORDER | SWP_NOACTIVATE
        )
        time.sleep(1)
        moved = tmp_path / "wps-moved.png"
        worker.screenshot(moved, window=window)
        hit = worker.locate_image(str(moved), template, 0.9)
        assert hit is not None, "image anchor did not match after moving the window"

        moved_lines = recognize(moved)
        moved_row = next(
            (line for line in moved_lines if "MATRIX MARKER" in (line.get("text") or "").upper()),
            None,
        )
        assert moved_row is not None
        moved_box = moved_row["box"]
        moved_x = sum(point[0] for point in moved_box) / len(moved_box)
        moved_y = sum(point[1] for point in moved_box) / len(moved_box)
        assert abs(hit["x"] - moved_x) <= 15
        assert abs(hit["y"] - moved_y) <= 15
    finally:
        try:
            worker.stop_process(str(pid))
        except Exception:
            pass
