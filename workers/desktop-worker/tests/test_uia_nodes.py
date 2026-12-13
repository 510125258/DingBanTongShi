import re
import shutil
import subprocess
import time

import pytest
from desktop_worker import DesktopWorker
from ocr_worker import recognize

pytestmark = pytest.mark.uia


def wait_until_gone(worker: DesktopWorker, predicate, timeout_seconds: float = 10.0) -> None:
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        if not predicate():
            return
        time.sleep(0.2)
    raise AssertionError("window did not disappear")


def normalize_ocr_text(text: str) -> str:
    return re.sub(r"\s+", "", text).lower()


def find_ocr_hit(lines, expected: str):
    target = normalize_ocr_text(expected)
    best = None
    for line in lines:
        text = normalize_ocr_text(line["text"])
        box = line.get("box")
        if not text or not box:
            continue
        rank = 2 if text == target else 1 if target in text or text in target else 0
        if rank == 0:
            continue
        if best is None or rank > best[0]:
            best = (rank, line)
    return best[1] if best else None


def box_center(box) -> tuple[float, float]:
    return (
        sum(point[0] for point in box) / len(box),
        sum(point[1] for point in box) / len(box),
    )


def test_select_combo_item(app) -> None:
    worker, window, _process = app
    target = "control_type=ComboBox;name=账期"

    worker.select_item(window, target, "下月")

    control = worker.find_control(window, target)
    assert "下月" in control.selected_text()


def test_toggle_checkbox(app) -> None:
    worker, window, _process = app
    target = "control_type=CheckBox;name=记住选项"

    worker.set_checked(window, target, False)
    assert int(worker.find_control(window, target).iface_toggle.CurrentToggleState) == 0

    worker.set_checked(window, target, True)
    assert int(worker.find_control(window, target).iface_toggle.CurrentToggleState) == 1


def test_expand_and_collapse_tree_item(app) -> None:
    worker, window, _process = app
    target = "control_type=TreeItem;name=订单"

    worker.set_expanded(window, target, True)
    assert worker.find_control(window, target).is_expanded() is True

    worker.set_expanded(window, target, False)
    assert worker.find_control(window, target).is_expanded() is False


def test_read_table_from_wpf_list(app) -> None:
    worker, window, _process = app

    rows = worker.read_table(window, "control_type=DataGrid;name=订单列表")

    assert ["A-1", "100"] in rows
    assert ["B-2", "200"] in rows


def test_list_controls_from_wpf_window(app) -> None:
    worker, window, _process = app

    controls = worker.read_controls(window, max_items=200)

    names = {control["name"] for control in controls}
    types = {control["control_type"] for control in controls}
    assert "账期" in names
    assert "订单列表" in names
    assert {"ComboBox", "CheckBox", "TreeItem", "DataGrid"} <= types


def test_wait_window_and_move_mouse(app) -> None:
    worker, window, _process = app

    worker.wait_window("DingBanTongShi UIA Fixture", timeout_ms=2000, appeared=True)
    worker.wait_window("DingBanTongShi Missing Window", timeout_ms=1000, appeared=False)
    worker.move_mouse(
        window=window,
        target="control_type=Button;name=隐藏加载中",
    )
    worker.move_mouse(x=200, y=200)


def test_screenshot_control_and_region(app, tmp_path) -> None:
    worker, window, _process = app
    control_path = tmp_path / "control.png"
    region_path = tmp_path / "region.png"

    worker.screenshot(
        control_path,
        window=window,
        target="control_type=Button;name=隐藏加载中",
    )
    worker.screenshot(region_path, region="0,0,200,150")

    assert control_path.stat().st_size > 0
    assert region_path.stat().st_size > 0


def test_window_maximize_and_restore(app) -> None:
    worker, window, _process = app
    wrapper = window.wrapper_object()

    worker.window_action(window, "maximize")
    assert int(wrapper.iface_window.CurrentWindowVisualState) == 1

    worker.window_action(window, "restore")
    assert int(wrapper.iface_window.CurrentWindowVisualState) == 0


def test_hover_wait_idle_and_wait_gone(app) -> None:
    worker, window, _process = app

    worker.hover(window, "control_type=Button;name=隐藏加载中")
    worker.wait_until_idle(window, timeout_ms=5000, stable_ms=300)
    worker.wait_gone(
        window,
        "control_type=Text;name=这个控件不存在",
        timeout_ms=1000,
    )


def test_file_dialog_accepts_path(tmp_path) -> None:
    powershell = shutil.which("powershell.exe")
    if not powershell:
        pytest.skip("Windows PowerShell is not available")
    selected = tmp_path / "selected.txt"
    selected.write_text("DingBanTongShi", encoding="utf-8")

    dialog_process = subprocess.Popen(
        [
            powershell,
            "-NoProfile",
            "-STA",
            "-Command",
            (
                "Add-Type -AssemblyName System.Windows.Forms; "
                "$d=New-Object System.Windows.Forms.OpenFileDialog; "
                "$d.Title='DingBanTongShi Open File'; "
                "[void]$d.ShowDialog()"
            ),
        ]
    )
    worker = DesktopWorker()
    try:
        worker.wait_window("DingBanTongShi Open File", timeout_ms=10000, appeared=True)
        worker.file_dialog(
            str(selected),
            mode="open",
            window_title="DingBanTongShi Open File",
        )
        worker.wait_window("DingBanTongShi Open File", timeout_ms=10000, appeared=False)
    finally:
        for item in worker.list_windows():
            if item["class_name"] == "#32770":
                try:
                    worker.find_window(title=item["title"]).close()
                except Exception:
                    pass
        if dialog_process.poll() is None:
            try:
                dialog_process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                dialog_process.kill()
                try:
                    dialog_process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass


@pytest.mark.ocr
def test_ocr_click_calculator_button(tmp_path) -> None:
    worker = DesktopWorker()
    subprocess.Popen(["calc.exe"])

    window = None
    deadline = time.time() + 20
    while time.time() < deadline and window is None:
        for item in worker.list_windows():
            if "Calculator" in item["title"] or "计算器" in item["title"]:
                window = worker.find_window(title=item["title"], found_index=0)
                break
        if window is None:
            time.sleep(0.2)

    try:
        assert window is not None, "calculator window not found"
        worker.click(window, "auto_id=clearButton")

        screenshot = tmp_path / "calculator.png"
        worker.screenshot(screenshot, window=window)
        lines = recognize(screenshot)

        expected = None
        hit = None
        for digit in ("7", "1", "2", "5"):
            hit = find_ocr_hit(lines, digit)
            if hit is not None:
                expected = digit
                break
        assert hit is not None, f"OCR did not find a calculator digit: {lines}"

        x, y = box_center(hit["box"])
        rect = window.rectangle()
        worker.click_at(rect.left + x, rect.top + y)
        time.sleep(0.5)

        assert expected in worker.read_text(window, "auto_id=CalculatorResults")
    finally:
        if window is not None:
            try:
                window.close()
            except Exception:
                pass


def test_start_and_stop_process() -> None:
    worker = DesktopWorker()
    pid = worker.start_process("notepad.exe")
    assert pid > 0

    window = None
    deadline = time.time() + 20
    while time.time() < deadline and window is None:
        for item in worker.list_windows():
            if "Notepad" in item["title"] or "记事本" in item["title"]:
                window = worker.find_window(title=item["title"], found_index=0)
                break
        if window is None:
            time.sleep(0.2)

    try:
        assert window is not None
        process_id = window.process_id()
        assert worker.stop_process(str(process_id)) >= 1
        wait_until_gone(
            worker,
            lambda: any(item["process_id"] == process_id for item in worker.list_windows()),
            timeout_seconds=10,
        )
    finally:
        if window is not None:
            try:
                window.close()
            except Exception:
                pass
