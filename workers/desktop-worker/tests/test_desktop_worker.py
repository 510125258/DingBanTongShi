import sys
from types import SimpleNamespace

import pytest
from desktop_worker import (
    DesktopWorker,
    DesktopWorkerError,
    _write_clipboard_text,
    activate_window,
    current_dpi,
    dpi_scale_percent,
    match_tray_icon,
    monitor_at_point,
    needs_clipboard,
    normalize_shortcut,
    parse_target,
    screen_info,
    session_locked,
    split_target_strategies,
)


def test_open_path_uses_windows_shell(monkeypatch, tmp_path) -> None:
    opened: list[str] = []
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.start_detached", lambda path: opened.append(path))
    worker = object.__new__(DesktopWorker)
    target = tmp_path / "folder"
    target.mkdir()

    worker.open_path(str(target))

    assert opened == [str(target)]


def test_open_path_rejects_missing_path(monkeypatch, tmp_path) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    worker = object.__new__(DesktopWorker)

    with pytest.raises(DesktopWorkerError):
        worker.open_path(str(tmp_path / "missing"))


def test_find_control_matches_uia_name_without_pywinauto_name_kwarg() -> None:
    child = SimpleNamespace(
        element_info=SimpleNamespace(
            name="保存",
            control_type="Button",
            automation_id="",
            class_name="",
            framework_id="",
            process_id=1,
            visible=True,
            rectangle=SimpleNamespace(left=10, top=10, right=100, bottom=40),
        )
    )
    window = SimpleNamespace(descendants=lambda: [child])
    worker = object.__new__(DesktopWorker)

    assert worker.find_control(window, "control_type=Button;name=保存") is child
    assert worker.find_control(window, "保存") is child
    with pytest.raises(DesktopWorkerError):
        worker.find_control(window, "control_type=Button;name=取消")


def test_split_target_strategies_accepts_compact_separator() -> None:
    assert split_target_strategies('control_type=Text;name=保存||保存') == [
        'control_type=Text;name=保存',
        '保存',
    ]
    assert split_target_strategies('a || b') == ['a', 'b']


def test_find_control_falls_back_to_localized_titlebar_name() -> None:
    close_button = SimpleNamespace(
        element_info=SimpleNamespace(
            name="关闭",
            control_type="Button",
            automation_id="",
            class_name="",
            framework_id="",
            process_id=1,
            visible=True,
            rectangle=SimpleNamespace(left=1500, top=10, right=1524, bottom=34),
        )
    )
    window = SimpleNamespace(descendants=lambda: [close_button])
    worker = object.__new__(DesktopWorker)

    assert worker.find_control(window, "control_type=Image;name=close") is close_button


def test_find_control_falls_back_to_name_when_control_type_changed() -> None:
    save = SimpleNamespace(
        element_info=SimpleNamespace(
            name="Save",
            control_type="Button",
            automation_id="",
            class_name="",
            framework_id="",
            process_id=1,
            visible=True,
            rectangle=SimpleNamespace(left=10, top=10, right=100, bottom=40),
        )
    )
    window = SimpleNamespace(descendants=lambda: [save])
    worker = object.__new__(DesktopWorker)

    assert worker.find_control(window, "control_type=Image;name=Save") is save


def test_find_control_rejects_offscreen_only_matches() -> None:
    hidden = SimpleNamespace(
        element_info=SimpleNamespace(
            name="folder-open",
            control_type="Image",
            automation_id="",
            class_name="",
            framework_id="",
            process_id=1,
            visible=True,
            rectangle=SimpleNamespace(left=-30656, top=-31573, right=-30641, bottom=-31558),
        )
    )
    window = SimpleNamespace(descendants=lambda: [hidden])
    worker = object.__new__(DesktopWorker)

    with pytest.raises(DesktopWorkerError, match="not visible on screen"):
        worker.find_control(window, "control_type=Image;name=folder-open")


def test_select_item_by_text_and_index(monkeypatch) -> None:
    selected: list[str] = []

    class Item:
        def __init__(self, name: str) -> None:
            self.name = name

        def window_text(self) -> str:
            return self.name

        def select(self) -> None:
            selected.append(self.name)

    class Control:
        def select(self, _value):
            raise TypeError("not a combo box")

        def items(self):
            return [Item("本月"), Item("下月")]

    control = Control()
    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(worker, "find_control", lambda _window, _target: control)

    worker.select_item(object(), "dropdown", "2")
    worker.select_item(object(), "dropdown", "下月")

    assert selected == ["下月", "下月"]


def test_toggle_checkbox_uses_toggle_pattern(monkeypatch) -> None:
    toggled: list[bool] = []

    class Pattern:
        CurrentToggleState = 0

        def Toggle(self) -> None:  # noqa: N802 - UIA API name
            toggled.append(True)

    class Control:
        iface_toggle = Pattern()

    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(worker, "find_control", lambda _window, _target: Control())

    worker.set_checked(object(), "checkbox", True)

    assert toggled == [True]


def test_expand_and_collapse_tree_node(monkeypatch) -> None:
    actions: list[str] = []

    class Control:
        def expand(self) -> None:
            actions.append("expand")

        def collapse(self) -> None:
            actions.append("collapse")

    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(worker, "find_control", lambda _window, _target: Control())

    worker.set_expanded(object(), "tree", True)
    worker.set_expanded(object(), "tree", False)

    assert actions == ["expand", "collapse"]


def test_read_table_from_list_items(monkeypatch) -> None:
    class Item:
        def __init__(self, values: list[str]) -> None:
            self.values = values

        def texts(self) -> list[str]:
            return self.values

    class Control:
        def items(self):
            return [Item(["A-1", "100"]), Item(["B-2", "200"])]

    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr(worker, "find_control", lambda _window, _target: Control())

    assert worker.read_table(object(), "list") == [
        ["A-1", "100"],
        ["B-2", "200"],
    ]


def test_wait_gone_returns_after_control_disappears(monkeypatch) -> None:
    calls = {"count": 0}
    worker = object.__new__(DesktopWorker)

    def find_control(_window, _target):
        calls["count"] += 1
        if calls["count"] > 1:
            raise DesktopWorkerError("gone")
        return object()

    monkeypatch.setattr(worker, "find_control", find_control)

    worker.wait_gone(object(), "loading", timeout_ms=1000)

    assert calls["count"] == 2


def test_clear_clipboard_checks_result(monkeypatch) -> None:
    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker._clear_clipboard", lambda: False)

    with pytest.raises(DesktopWorkerError, match="failed to clear clipboard"):
        worker.clear_clipboard()


def _image_patch(width: int = 64, height: int = 32):
    import numpy as np

    rng = np.random.default_rng(7)
    return rng.integers(0, 256, size=(height, width, 3), dtype=np.uint8)


def test_locate_image_finds_template(monkeypatch, tmp_path) -> None:
    import base64
    import io

    from PIL import Image

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)

    patch = _image_patch()
    screenshot = Image.new("RGB", (400, 240), "white")
    screenshot.paste(Image.fromarray(patch), (120, 80))
    screenshot_path = tmp_path / "screen.png"
    screenshot.save(screenshot_path)

    worker = object.__new__(DesktopWorker)
    hit = worker.locate_image(screenshot_path, str(_save_png(tmp_path, patch)))

    assert hit is not None
    assert abs(hit["x"] - 152) <= 1
    assert abs(hit["y"] - 96) <= 1
    assert hit["score"] >= 0.85

    buffer = io.BytesIO()
    Image.fromarray(patch).save(buffer, format="PNG")
    data_url = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")
    from_url = worker.locate_image(screenshot_path, data_url)
    assert from_url is not None
    assert abs(from_url["x"] - 152) <= 1


def test_locate_image_returns_none_when_missing(monkeypatch, tmp_path) -> None:
    from PIL import Image

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    screenshot = Image.new("RGB", (320, 200), "white")
    screenshot_path = tmp_path / "screen.png"
    screenshot.save(screenshot_path)
    template_path = _save_png(tmp_path, _image_patch())

    worker = object.__new__(DesktopWorker)

    assert worker.locate_image(screenshot_path, str(template_path)) is None


def test_locate_image_rejects_invalid_data_url(monkeypatch, tmp_path) -> None:
    from PIL import Image

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    screenshot = Image.new("RGB", (100, 100), "white")
    screenshot_path = tmp_path / "screen.png"
    screenshot.save(screenshot_path)
    worker = object.__new__(DesktopWorker)

    with pytest.raises(DesktopWorkerError, match="invalid image data URL"):
        worker.locate_image(screenshot_path, "data:image/png;base64,!!!not-base64!!!")


def _save_png(tmp_path, array):
    from PIL import Image

    path = tmp_path / "template.png"
    Image.fromarray(array).save(path)
    return path


def test_screenshot_rejects_invalid_region(monkeypatch, tmp_path) -> None:
    worker = object.__new__(DesktopWorker)
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)

    with pytest.raises(DesktopWorkerError, match="region must be"):
        worker.screenshot(tmp_path / "shot.png", region="10,20")


def test_wait_until_idle_returns_when_window_is_stable(monkeypatch) -> None:
    rect = SimpleNamespace(left=0, top=0, right=100, bottom=40)
    info = SimpleNamespace(
        control_type="Button",
        name="保存",
        visible=True,
        rectangle=rect,
    )
    window = SimpleNamespace(descendants=lambda: [SimpleNamespace(element_info=info)])
    worker = object.__new__(DesktopWorker)

    worker.wait_until_idle(window, timeout_ms=1000, stable_ms=100)


def test_file_dialog_fills_path_and_confirms(monkeypatch) -> None:
    keys: list[str] = []
    pasted: list[str] = []
    edit = SimpleNamespace(
        click_input=lambda: None,
        type_keys=lambda value: keys.append(value),
    )
    dialog = SimpleNamespace(
        window_text=lambda: "打开",
        element_info=SimpleNamespace(class_name="#32770"),
        set_focus=lambda: None,
        type_keys=lambda value: keys.append(value),
    )
    desktop = SimpleNamespace(windows=lambda: [dialog], window=lambda handle: dialog)
    worker = object.__new__(DesktopWorker)
    worker.desktop = desktop
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        "desktop_worker.list_top_level_window_handles",
        lambda: [{"handle": 1, "title": "打开", "class_name": "#32770"}],
    )
    monkeypatch.setattr(worker, "find_control", lambda _window, _target: edit)
    monkeypatch.setattr(worker, "_paste_text", lambda _control, text: pasted.append(text))

    worker.file_dialog("C:\\DingBanTongShi\\invoice.pdf", mode="open")

    assert pasted == ["C:\\DingBanTongShi\\invoice.pdf"]
    assert keys == ["^a", "{ENTER}"]


def test_start_process_builds_argv(monkeypatch, tmp_path) -> None:
    executable = tmp_path / "app.exe"
    executable.write_text("", encoding="utf-8")
    captured: list[str] = []

    class Process:
        pid = 4321

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        "desktop_worker.subprocess.Popen",
        lambda argv, **_: captured.append(argv) or Process(),
    )
    worker = object.__new__(DesktopWorker)

    pid = worker.start_process(str(executable), '--name "Flow Pilot"')

    assert pid == 4321
    assert captured == [f'{executable} --name "Flow Pilot"']


def test_stop_process_by_name(monkeypatch) -> None:
    stopped: list[int] = []

    class Process:
        def __init__(self, pid: int, name: str) -> None:
            self.pid = pid
            self.info = {"pid": pid, "name": name}

        def terminate(self) -> None:
            stopped.append(self.pid)

    processes = [Process(1, "notepad.exe"), Process(2, "other.exe")]

    class PsutilError(Exception):
        pass

    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.psutil.process_iter", lambda _fields: processes)
    monkeypatch.setattr("desktop_worker.psutil.wait_procs", lambda procs, timeout: (procs, []))
    monkeypatch.setattr("desktop_worker.psutil.Error", PsutilError)
    worker = object.__new__(DesktopWorker)

    count = worker.stop_process("notepad")

    assert count == 1
    assert stopped == [1]


def test_normalize_shortcut() -> None:
    assert normalize_shortcut("Ctrl+S") == "^s"
    assert normalize_shortcut("ctrl+shift+s") == "^+s"
    assert normalize_shortcut("Alt+F4") == "%{F4}"
    assert normalize_shortcut("Enter") == "{ENTER}"
    assert normalize_shortcut("Ctrl+Enter") == "^{ENTER}"
    assert normalize_shortcut("^n") == "^n"
    assert normalize_shortcut("{TAB}") == "{TAB}"


def test_normalize_shortcut_rejects_unsupported() -> None:
    with pytest.raises(ValueError):
        normalize_shortcut("")
    with pytest.raises(ValueError):
        normalize_shortcut("Win+E")
    with pytest.raises(ValueError):
        normalize_shortcut("Hyper+X")


def test_parse_auto_id() -> None:
    assert parse_target("auto_id=num1Button") == {"auto_id": "num1Button"}


def test_parse_multiple_criteria() -> None:
    assert parse_target("control_type=Button;name=保存") == {
        "control_type": "Button",
        "name": "保存",
    }


def test_parse_name_only() -> None:
    assert parse_target("保存") == {"name": "保存"}


def test_parse_process_as_int() -> None:
    assert parse_target("process=1234") == {"process": 1234}


def test_reject_empty_target() -> None:
    with pytest.raises(ValueError, match="target must not be empty"):
        parse_target("   ")


def test_reject_unknown_key() -> None:
    with pytest.raises(ValueError, match="unsupported target key"):
        parse_target("foo=bar")


def test_reject_empty_value() -> None:
    with pytest.raises(ValueError, match="must not be empty"):
        parse_target("name=")


def test_current_dpi() -> None:
    assert current_dpi() > 0


def test_dpi_scale_percent() -> None:
    assert dpi_scale_percent() >= 100


def test_needs_clipboard() -> None:
    assert needs_clipboard("hello") is False
    assert needs_clipboard("张三") is True
    assert needs_clipboard("DingBanTongShi 2026") is False
    assert needs_clipboard("￥1,280.50") is True


def test_screen_info() -> None:
    info = screen_info()

    assert info["dpi"] > 0
    assert info["scale_percent"] >= 100
    assert info["virtual_screen"]["width"] > 0
    assert info["virtual_screen"]["height"] > 0
    assert info["monitor_count"] >= 1
    assert len(info["monitors"]) == info["monitor_count"]
    assert all(monitor["width"] > 0 and monitor["height"] > 0 for monitor in info["monitors"])
    assert info["awareness"] in {"per-monitor-v2", "per-monitor", "system", "none"}


def test_matches_tray_icons_by_exact_name_then_substring() -> None:
    icons = [
        {"name": "WeChat", "x": 1, "y": 2, "width": 3, "height": 4},
        {"name": "WeChat Work", "x": 5, "y": 6, "width": 7, "height": 8},
    ]
    assert match_tray_icon(icons, "wechat")["name"] == "WeChat"
    assert match_tray_icon(icons, "work")["name"] == "WeChat Work"
    assert match_tray_icon(icons, "missing") is None


def test_read_text_falls_back_to_uia_text_pattern() -> None:
    worker = object.__new__(DesktopWorker)

    class Control:
        def window_text(self) -> str:
            return ""

        @property
        def iface_value(self):
            raise AttributeError("no value pattern")

        def texts(self) -> list[str]:
            return ["line one", "", "line two"]

    worker.find_control = lambda *_args: Control()  # type: ignore[method-assign]
    assert worker.read_text(None, "terminal") == "line one\nline two"


def test_monitor_at_point_handles_negative_and_secondary_origins() -> None:
    monitors = [
        {"x": 0, "y": 0, "width": 1920, "height": 1080, "primary": True, "dpi": 96},
        {"x": -1280, "y": 0, "width": 1280, "height": 1024, "primary": False, "dpi": 144},
    ]

    assert monitor_at_point(100, 100, monitors)["primary"] is True
    assert monitor_at_point(-100, 100, monitors)["dpi"] == 144
    assert monitor_at_point(5000, 100, monitors) is None


def test_session_locked_is_boolean() -> None:
    assert isinstance(session_locked(), bool)


def test_split_target_strategies():
    assert split_target_strategies("auto_id=save || control_type=Button;name=保存") == [
        "auto_id=save",
        "control_type=Button;name=保存",
    ]


def test_window_rect_reports_screen_bounds() -> None:
    class FakeRect:
        left = 10
        top = 20
        right = 210
        bottom = 120

        def width(self) -> int:
            return self.right - self.left

        def height(self) -> int:
            return self.bottom - self.top

    worker = object.__new__(DesktopWorker)
    rect = worker.window_rect(SimpleNamespace(rectangle=lambda: FakeRect()))

    assert rect == {"left": 10, "top": 20, "width": 200, "height": 100}


def test_activate_window_restores_and_focuses() -> None:
    calls: list[str] = []

    class FakeWindow:
        def is_minimized(self) -> bool:
            calls.append("minimized")
            return True

        def restore(self) -> None:
            calls.append("restore")

        def set_focus(self) -> None:
            calls.append("focus")

        def wait(self, *_args, **_kwargs) -> None:
            calls.append("wait")

    activate_window(FakeWindow())

    assert calls[:3] == ["minimized", "restore", "focus"]


def test_send_keys_types_literal_text_without_uia(monkeypatch) -> None:
    calls: list[tuple[str, str]] = []
    monkeypatch.setattr(
        "desktop_worker.send_keys",
        lambda value: calls.append(("shortcut", value)),
    )
    monkeypatch.setattr(
        DesktopWorker,
        "_paste_text_to_focused",
        lambda _self, text: calls.append(("text", text)),
    )
    worker = object.__new__(DesktopWorker)

    worker.send_keys("Alice")
    worker.send_keys("ctrl+s")

    assert calls == [("text", "Alice"), ("shortcut", "^s")]


def test_send_keys_rejects_unknown_shortcut_with_modifier() -> None:
    worker = object.__new__(DesktopWorker)

    with pytest.raises(ValueError, match="unsupported shortcut key"):
        worker.send_keys("ctrl+foo")


def test_write_clipboard_uses_unicode_helper(monkeypatch) -> None:
    calls: list[tuple] = []
    clipboard = SimpleNamespace(
        OpenClipboard=lambda: calls.append(("open",)),
        EmptyClipboard=lambda: calls.append(("empty",)),
        SetClipboardText=lambda text, fmt: calls.append(("text", text, fmt)),
        CloseClipboard=lambda: calls.append(("close",)),
    )
    monkeypatch.setitem(sys.modules, "win32clipboard", clipboard)
    monkeypatch.setitem(sys.modules, "win32con", SimpleNamespace(CF_UNICODETEXT=13))

    assert _write_clipboard_text("测试100") is True
    assert calls == [
        ("open",),
        ("empty",),
        ("text", "测试100", 13),
        ("close",),
    ]


def test_registry_roundtrip() -> None:
    worker = object.__new__(DesktopWorker)
    key = "Software\\DingBanTongShiRegistryTest"
    name = "Smoke"

    written = worker.registry_action(
        "write", "HKCU", key, name, "hello", "string"
    )
    assert written["written"] is True
    assert worker.registry_action("read", "HKCU", key, name) == {
        "name": name,
        "value": "hello",
        "type": "string",
    }
    listed = worker.registry_action("list", "HKCU", key)
    assert any(item["name"] == name for item in listed["values"])
    assert worker.registry_action("delete", "HKCU", key, name)["deleted"] is True
