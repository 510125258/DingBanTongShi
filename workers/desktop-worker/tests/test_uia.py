import subprocess
import time

import pytest
from desktop_worker import DesktopWorker, current_dpi
from pywinauto import Desktop

pytestmark = pytest.mark.uia


def find_calculator(worker: DesktopWorker, timeout_seconds: float = 20.0):
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        for window in worker.list_windows():
            title = window["title"]
            if "Calculator" in title or "计算器" in title:
                return worker.find_window(title=title, found_index=0)
        time.sleep(0.3)
    raise AssertionError("calculator window not found")


def test_list_windows() -> None:
    worker = DesktopWorker()
    windows = worker.list_windows()

    assert windows
    assert {"title", "control_type", "automation_id", "class_name", "process_id"} <= set(
        windows[0]
    )


def test_calculator_click_and_read() -> None:
    worker = DesktopWorker()
    subprocess.Popen(["calc.exe"])
    window = find_calculator(worker)

    for auto_id in ("clearButton", "num1Button", "plusButton", "num2Button", "equalButton"):
        worker.click(window, f"auto_id={auto_id}")
        time.sleep(0.2)

    time.sleep(0.4)
    assert "3" in worker.read_text(window, "auto_id=CalculatorResults")

    try:
        window.close()
    except Exception:
        pass


def test_current_dpi() -> None:
    assert current_dpi() > 0


def test_explorer_controls() -> None:
    worker = DesktopWorker()
    explorer_windows = [
        window
        for window in worker.list_windows()
        if window["class_name"] in {"CabinetWClass", "ExploreWClass"}
    ]

    launched = False
    if not explorer_windows:
        subprocess.Popen(["explorer.exe"])
        time.sleep(2)
        launched = True
        explorer_windows = [
            window
            for window in worker.list_windows()
            if window["class_name"] in {"CabinetWClass", "ExploreWClass"}
        ]

    if not explorer_windows:
        pytest.skip("Explorer window is not available")

    window = worker.find_window(title=explorer_windows[0]["title"], found_index=0)
    controls = worker.read_controls(window, max_items=200)

    assert controls
    assert any(control["control_type"] == "ListItem" for control in controls)

    if launched:
        try:
            window.close()
        except Exception:
            pass


def test_notepad_read_write() -> None:
    worker = DesktopWorker()
    desktop = Desktop(backend="uia")

    notepad_windows = [
        window for window in desktop.windows() if "Notepad" in window.window_text()
    ]
    if notepad_windows:
        notepad_windows[0].set_focus()
    else:
        subprocess.Popen(["notepad.exe"])
        time.sleep(2)

    worker.send_keys("^n")
    time.sleep(1)

    titles = [window["title"] for window in worker.list_windows()]
    if "无标题 - Notepad" not in titles:
        pytest.skip("blank Notepad tab is not available")

    try:
        window = worker.find_window(title="无标题 - Notepad")
        document = window.child_window(control_type="Document").wrapper_object()
    except Exception as error:  # noqa: BLE001 - UIA wrappers raise various errors
        pytest.skip(f"Notepad document is not accessible: {error}")

    text = f"DingBanTongShi UIA {time.time_ns()}"
    document.click_input()
    document.type_keys(text, with_spaces=True)
    time.sleep(0.4)

    assert text in document.window_text()

    document.type_keys("^z")
    time.sleep(0.2)
    worker.send_keys("^w")


def test_notepad_chinese_input() -> None:
    worker = DesktopWorker()
    desktop = Desktop(backend="uia")

    notepad_windows = [
        window for window in desktop.windows() if "Notepad" in window.window_text()
    ]
    if notepad_windows:
        notepad_windows[0].set_focus()
    else:
        subprocess.Popen(["notepad.exe"])
        time.sleep(2)

    worker.send_keys("^n")
    time.sleep(1)

    try:
        window = worker.find_window(title="无标题 - Notepad")
        document = window.child_window(control_type="Document").wrapper_object()
    except Exception as error:  # noqa: BLE001 - UIA wrappers raise various errors
        pytest.skip(f"Notepad document is not accessible: {error}")

    text = f"中文输入 {time.time_ns()}"
    worker.type_text(window, "control_type=Document", text)
    time.sleep(0.4)

    assert text in document.window_text()

    document.type_keys("^z")
    time.sleep(0.2)
    worker.send_keys("^w")
