"""Real-window execution matrix for desktop actions not covered by node tests."""

import time

import pytest
from desktop_worker import DesktopWorker

pytestmark = pytest.mark.uia

FIXTURE_TITLE = "DingBanTongShi UIA Fixture"


def status_text(worker: DesktopWorker, window) -> str:
    return worker.read_text(window, "auto_id=statusText")


def wait_until(predicate, timeout_seconds: float = 5.0) -> bool:
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.1)
    return False


def test_click_invokes_button(app) -> None:
    worker, window, _process = app

    worker.click(window, "auto_id=digitButton")

    assert status_text(worker, window) == "数字7"


def test_double_click_raises_mouse_event(app) -> None:
    worker, window, _process = app

    worker.double_click(window, "auto_id=doubleClickButton")

    assert wait_until(lambda: status_text(worker, window) == "双击成功")


def test_right_click_raises_mouse_event(app) -> None:
    worker, window, _process = app

    worker.right_click(window, "auto_id=statusText")

    assert wait_until(lambda: status_text(worker, window) == "右键成功")


def test_scroll_moves_list_view(app) -> None:
    worker, window, _process = app
    target = "auto_id=ordersList"

    before = worker.find_control(window, target).iface_scroll.CurrentVerticalScrollPercent
    worker.scroll(window, target, -6)
    after = worker.find_control(window, target).iface_scroll.CurrentVerticalScrollPercent

    assert after > before


def test_drag_moves_slider(app) -> None:
    worker, window, _process = app
    target = "control_type=Slider;name=音量滑块"

    before = float(worker.find_control(window, target).iface_range_value.CurrentValue)
    worker.drag(window, target, -40, 0)
    after = float(worker.find_control(window, target).iface_range_value.CurrentValue)

    assert after < before


def test_type_and_read_text(app) -> None:
    worker, window, _process = app
    target = "auto_id=notesInput"

    worker.type_text(window, target, "矩阵输入")

    assert worker.read_text(window, target) == "矩阵输入"


def test_keys_replace_selection(app) -> None:
    worker, window, _process = app
    target = "auto_id=notesInput"

    worker.type_text(window, target, "first value")
    worker.send_keys("^a", window)
    worker.send_keys("替换", window)

    assert wait_until(lambda: worker.read_text(window, target) == "替换")


def test_assert_kinds(app) -> None:
    worker, window, _process = app

    worker.assert_control(window, "auto_id=digitButton", "exists")
    worker.assert_control(window, "auto_id=digitButton", "enabled", "true")
    worker.assert_control(window, "auto_id=digitButton", "visible", "true")
    worker.set_checked(window, "auto_id=rememberCheck", True)
    worker.assert_control(window, "auto_id=rememberCheck", "checked", "true")
    worker.click(window, "auto_id=digitButton")
    worker.assert_control(window, "auto_id=statusText", "text", "数字7")


def test_wait_for_existing_control(app) -> None:
    worker, window, _process = app

    worker.wait_for(window, "auto_id=statusText", timeout_ms=2000)


def test_wait_gone_after_hiding_control(app) -> None:
    worker, window, _process = app

    worker.click(window, "auto_id=hideLoadingButton")
    worker.wait_gone(window, "auto_id=loadingText", timeout_ms=5000)

    worker.click(window, "auto_id=showLoadingButton")
    worker.wait_for(window, "auto_id=loadingText", timeout_ms=5000)


def test_list_windows_contains_fixture(app) -> None:
    worker, _window, _process = app

    titles = [item["title"] for item in worker.list_windows()]

    assert FIXTURE_TITLE in titles
    assert all(
        {"title", "control_type", "automation_id", "class_name", "process_id"} <= set(item)
        for item in worker.list_windows()
    )


def test_window_focus_and_wait(app) -> None:
    worker, window, _process = app

    worker.window_action(window, "focus")
    worker.window_action(window, "wait")


def test_wait_image_marks_button(app, tmp_path) -> None:
    worker, window, _process = app
    template = tmp_path / "digit-button.png"

    worker.window_action(window, "focus")
    worker.screenshot(template, window=window, target="auto_id=digitButton")
    hit = worker.wait_image(str(template), state="appear", timeout_ms=5000, threshold=0.9)

    assert hit is not None
    assert hit["score"] >= 0.9


def test_file_dialog_selects_path(app, tmp_path) -> None:
    worker, window, _process = app
    selected = tmp_path / "matrix.txt"
    selected.write_text("matrix", encoding="utf-8")

    worker.click(window, "auto_id=openDialogButton")
    worker.wait_window("DingBanTongShi Fixture Open", timeout_ms=10000, appeared=True)
    assert "DingBanTongShi Fixture Open" in [item["title"] for item in worker.list_windows()]
    assert worker.find_window(title="DingBanTongShi Fixture Open") is not None
    worker.file_dialog(str(selected), mode="open", window_title="DingBanTongShi Fixture Open")
    worker.wait_window("DingBanTongShi Fixture Open", timeout_ms=10000, appeared=False)

    assert wait_until(lambda: status_text(worker, window) == str(selected), 10.0)


def test_clipboard_round_trip() -> None:
    worker = DesktopWorker()
    previous = worker.read_clipboard()
    try:
        worker.write_clipboard("矩阵剪贴板")
        assert worker.read_clipboard() == "矩阵剪贴板"
        worker.clear_clipboard()
    finally:
        if previous:
            worker.write_clipboard(previous)
        else:
            worker.clear_clipboard()


def test_open_path_launches_notepad(tmp_path) -> None:
    worker = DesktopWorker()
    target = tmp_path / "desktop-matrix.txt"
    target.write_text("desktop matrix", encoding="utf-8")

    worker.open_path(str(target))
    try:
        worker.wait_window("desktop-matrix", timeout_ms=15000, appeared=True)
    finally:
        for item in worker.list_windows():
            if "desktop-matrix" in item["title"]:
                try:
                    worker.find_window(title=item["title"], found_index=0).close()
                except Exception:
                    pass
