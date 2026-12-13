"""DingBanTongShi Windows desktop worker.

M0 uses pywinauto's UIA backend. Keyboard/mouse and OCR fallbacks are
implemented in later milestones.
"""

from __future__ import annotations

import ctypes
import json
import math
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from ctypes import wintypes
from pathlib import Path
from typing import Any

import psutil
import pywinauto
from pywinauto import Desktop
from pywinauto.keyboard import send_keys
from selector_stats import rank_strategies, record_strategy

ALLOWED_TARGET_KEYS = {
    "title",
    "title_re",
    "auto_id",
    "name",
    "control_type",
    "class_name",
    "framework_id",
    "process",
}


class DesktopWorkerError(RuntimeError):
    """Raised when a desktop action cannot be completed."""


def split_target_strategies(target: str) -> list[str]:
    return [part.strip() for part in re.split(r"\s*\|\|\s*", target) if part.strip()]


def parse_target(target: str) -> dict[str, Any]:
    """Parse a simple UIA target string.

    Examples:
        auto_id=num1Button
        control_type=Button;name=保存
        保存
    """

    if not target or not target.strip():
        raise ValueError("target must not be empty")

    criteria: dict[str, Any] = {}
    for part in target.split(";"):
        item = part.strip()
        if not item:
            continue

        if "=" not in item:
            criteria["name"] = item
            continue

        key, value = item.split("=", 1)
        key = key.strip()
        value = value.strip()
        if key not in ALLOWED_TARGET_KEYS:
            raise ValueError(f"unsupported target key: {key}")
        if not value:
            raise ValueError(f"target key {key} must not be empty")

        criteria[key] = int(value) if key == "process" else value

    if not criteria:
        raise ValueError("target must contain at least one criterion")

    return criteria


NAME_ALIAS_GROUPS = (
    {"close", "关闭", "关闭窗口", "closewindow", "x", "×"},
    {"minimize", "最小化"},
    {"maximize", "最大化", "还原", "restore", "maximize窗口"},
    {"ok", "确定", "确认"},
    {"cancel", "取消"},
)


def normalize_control_name(value: Any) -> str:
    return "".join(str(value or "").strip().lower().split())


def control_name_aliases(value: Any) -> set[str]:
    normalized = normalize_control_name(value)
    for group in NAME_ALIAS_GROUPS:
        if normalized in group:
            return set(group)
    return {normalized} if normalized else set()


def legacy_properties_match(props: dict[str, Any], names: list[str]) -> bool:
    """Matches a UIA LegacyIAccessible element by name, value or description."""
    wanted = [normalize_control_name(name) for name in names if normalize_control_name(name)]
    if not wanted:
        return False
    candidates = [
        normalize_control_name(props.get("Name", props.get("name"))),
        normalize_control_name(props.get("Value", props.get("value"))),
        normalize_control_name(props.get("Description", props.get("description"))),
    ]
    return any(
        candidate and (candidate == name or name in candidate)
        for candidate in candidates
        for name in wanted
    )


def process_is_java(pid: int) -> bool:
    """True for Java processes that only expose controls through Access Bridge."""
    if pid <= 0:
        return False
    try:
        name = (psutil.Process(pid).name() or "").lower()
    except psutil.Error:
        return False
    return name in {"java.exe", "javaw.exe", "javaws.exe"}


SHORTCUT_MODIFIERS = {
    "ctrl": "^",
    "control": "^",
    "alt": "%",
    "shift": "+",
}

SHORTCUT_KEYS = {
    "enter": "ENTER",
    "return": "ENTER",
    "tab": "TAB",
    "esc": "ESC",
    "escape": "ESC",
    "delete": "DELETE",
    "backspace": "BACKSPACE",
    "insert": "INSERT",
    "home": "HOME",
    "end": "END",
    "pageup": "PGUP",
    "pagedown": "PGDN",
    "up": "UP",
    "down": "DOWN",
    "left": "LEFT",
    "right": "RIGHT",
    "space": "SPACE",
    **{f"f{index}": f"F{index}" for index in range(1, 13)},
}


def normalize_shortcut(value: str) -> str:
    """Convert 'Ctrl+Shift+S' / 'Enter' into pywinauto send_keys syntax."""
    text = value.strip()
    if not text:
        raise ValueError("shortcut must not be empty")
    if text.startswith(("^", "%", "+")) or "{" in text:
        return text

    parts = [part.strip().lower() for part in text.split("+") if part.strip()]
    if not parts:
        raise ValueError("shortcut must not be empty")
    key = parts[-1]
    modifiers = parts[:-1]

    unknown = [item for item in modifiers if item not in SHORTCUT_MODIFIERS and item != "win"]
    if unknown:
        raise ValueError(f"unsupported shortcut modifier: {unknown[0]}")
    if "win" in modifiers:
        raise ValueError("Win 快捷键暂不支持，请改用 Ctrl/Alt 组合")

    prefix = "".join(SHORTCUT_MODIFIERS[item] for item in modifiers if item in SHORTCUT_MODIFIERS)
    if key in SHORTCUT_KEYS:
        return f"{prefix}{{{SHORTCUT_KEYS[key]}}}"
    if len(key) == 1:
        return f"{prefix}{key}"
    raise ValueError(f"unsupported shortcut key: {key}")


def pywinauto_version() -> str:
    return getattr(pywinauto, "__version__", "unknown")


def enable_dpi_awareness() -> str:
    """Make UIA coordinates and screenshots use physical pixels."""
    if not sys.platform.startswith("win"):
        return "unsupported"

    user32 = ctypes.windll.user32
    try:
        # PER_MONITOR_AWARE_V2 = -4
        if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):
            return "per-monitor-v2"
    except (AttributeError, OSError):
        pass

    try:
        # PROCESS_PER_MONITOR_DPI_AWARE = 2
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
        return "per-monitor"
    except (AttributeError, OSError):
        pass

    try:
        user32.SetProcessDPIAware()
        return "system"
    except (AttributeError, OSError):
        return "none"


DPI_AWARENESS = enable_dpi_awareness()


def current_dpi() -> int:
    if not sys.platform.startswith("win"):
        raise DesktopWorkerError("desktop worker is only supported on Windows")
    return int(ctypes.windll.user32.GetDpiForSystem())


def dpi_scale_percent() -> int:
    return round(current_dpi() / 96 * 100)


class _Rect(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class _MonitorInfo(ctypes.Structure):
    _fields_ = [
        ("cbSize", ctypes.c_ulong),
        ("rcMonitor", _Rect),
        ("rcWork", _Rect),
        ("dwFlags", ctypes.c_ulong),
    ]


def monitor_info() -> list[dict[str, Any]]:
    if not sys.platform.startswith("win"):
        return []

    user32 = ctypes.windll.user32
    monitors: list[dict[str, Any]] = []
    monitor_enum_proc = ctypes.WINFUNCTYPE(
        ctypes.c_int,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.POINTER(_Rect),
        ctypes.c_double,
    )

    def callback(hmonitor, _hdc, _rect, _data):
        info = _MonitorInfo()
        info.cbSize = ctypes.sizeof(_MonitorInfo)
        if not user32.GetMonitorInfoW(hmonitor, ctypes.byref(info)):
            return 1

        dpi = None
        try:
            dpi_x = ctypes.c_uint()
            dpi_y = ctypes.c_uint()
            if (
                ctypes.windll.shcore.GetDpiForMonitor(
                    hmonitor, 0, ctypes.byref(dpi_x), ctypes.byref(dpi_y)
                )
                == 0
            ):
                dpi = int(dpi_x.value)
        except (AttributeError, OSError):
            dpi = None

        monitors.append(
            {
                "x": info.rcMonitor.left,
                "y": info.rcMonitor.top,
                "width": info.rcMonitor.right - info.rcMonitor.left,
                "height": info.rcMonitor.bottom - info.rcMonitor.top,
                "primary": bool(info.dwFlags & 1),
                "dpi": dpi,
                "scale_percent": round(dpi / 96 * 100) if dpi else None,
            }
        )
        return 1

    user32.EnumDisplayMonitors(0, 0, monitor_enum_proc(callback), 0)
    return monitors


def monitor_at_point(
    x: float,
    y: float,
    monitors: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """Return the monitor containing a physical-pixel screen point."""
    for monitor in monitors if monitors is not None else monitor_info():
        if (
            monitor["x"] <= x < monitor["x"] + monitor["width"]
            and monitor["y"] <= y < monitor["y"] + monitor["height"]
        ):
            return monitor
    return None


TRAY_WINDOW_CLASSES = {
    "Shell_TrayWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
}


def tray_icons() -> list[dict[str, Any]]:
    """Best-effort enumeration of UIA buttons in the Windows tray/taskbar."""
    if not sys.platform.startswith("win"):
        return []
    try:
        desktop = Desktop(backend="uia")
        results: list[dict[str, Any]] = []
        seen: set[tuple[str, int, int]] = set()
        for window in desktop.windows():
            try:
                class_name = str(window.element_info.class_name or "")
            except Exception:  # noqa: BLE001
                continue
            if class_name not in TRAY_WINDOW_CLASSES:
                continue
            try:
                buttons = window.descendants(control_type="Button")
            except Exception:  # noqa: BLE001
                continue
            for button in buttons:
                try:
                    name = str(
                        button.window_text() or button.element_info.name or ""
                    ).strip()
                    rect = button.rectangle()
                    if not name or rect.width() <= 0 or rect.height() <= 0:
                        continue
                    key = (name, int(rect.left), int(rect.top))
                    if key in seen:
                        continue
                    seen.add(key)
                    results.append(
                        {
                            "name": name,
                            "class_name": class_name,
                            "x": int(rect.left),
                            "y": int(rect.top),
                            "width": int(rect.width()),
                            "height": int(rect.height()),
                        }
                    )
                except Exception:  # noqa: BLE001
                    continue
        return results
    except Exception:  # noqa: BLE001
        return []


def match_tray_icon(icons: list[dict[str, Any]], name: str) -> dict[str, Any] | None:
    target = name.strip().lower()
    if not target:
        return None
    for icon in icons:
        if str(icon.get("name", "")).strip().lower() == target:
            return icon
    for icon in icons:
        if target in str(icon.get("name", "")).strip().lower():
            return icon
    return None


def screen_info() -> dict[str, Any]:
    if not sys.platform.startswith("win"):
        raise DesktopWorkerError("desktop worker is only supported on Windows")

    user32 = ctypes.windll.user32
    # SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN
    x = int(user32.GetSystemMetrics(76))
    y = int(user32.GetSystemMetrics(77))
    width = int(user32.GetSystemMetrics(78))
    height = int(user32.GetSystemMetrics(79))
    monitors = monitor_info()

    return {
        "dpi": current_dpi(),
        "scale_percent": dpi_scale_percent(),
        "awareness": DPI_AWARENESS,
        "virtual_screen": {"x": x, "y": y, "width": width, "height": height},
        "monitors": monitors,
        "monitor_count": len(monitors),
    }


def control_is_visible_on_screen(info: Any) -> bool:
    try:
        if not info.visible:
            return False
        rect = info.rectangle
        user32 = ctypes.windll.user32
        # SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN
        left = int(user32.GetSystemMetrics(76))
        top = int(user32.GetSystemMetrics(77))
        width = int(user32.GetSystemMetrics(78))
        height = int(user32.GetSystemMetrics(79))
        return (
            rect.right > rect.left
            and rect.bottom > rect.top
            and rect.right > left
            and rect.left < left + width
            and rect.bottom > top
            and rect.top < top + height
        )
    except Exception:  # noqa: BLE001 - element may disappear while checking
        return False


def list_top_level_window_handles() -> list[dict[str, Any]]:
    """Enumerate visible top-level windows, including dialogs owned by an app.

    ``pywinauto.Desktop(backend="uia").windows()`` only returns UIA top-level
    elements, which omits common dialogs owned by an application window. The
    Win32 enumeration below includes them, so file dialogs and owned popups can
    be waited for and located by title.
    """
    user32 = ctypes.windll.user32
    rows: list[dict[str, Any]] = []
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def collect(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        length = int(user32.GetWindowTextLengthW(hwnd))
        title = ""
        if length > 0:
            buffer = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buffer, length + 1)
            title = buffer.value
        class_buffer = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, class_buffer, 256)
        process_id = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(process_id))
        rows.append(
            {
                "handle": int(hwnd),
                "title": title,
                "class_name": class_buffer.value,
                "process_id": int(process_id.value),
            }
        )
        return True

    user32.EnumWindows(callback_type(collect), 0)
    return rows


def session_locked() -> bool:
    """Detect a locked workstation or disconnected RDP session."""
    if not sys.platform.startswith("win"):
        return False

    user32 = ctypes.windll.user32
    # DESKTOP_READOBJECTS = 0x0001, DESKTOP_SWITCHDESKTOP = 0x0100
    handle = user32.OpenInputDesktop(0, False, 0x0101)
    if not handle:
        return True
    user32.CloseDesktop(handle)
    return False


_CURRENT_ELEVATED: bool | None = None


def process_is_elevated(pid: int) -> bool | None:
    """Return whether a process runs elevated, or None when it cannot be read."""
    if not sys.platform.startswith("win") or pid <= 0:
        return None
    kernel32 = ctypes.windll.kernel32
    advapi32 = ctypes.windll.advapi32
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    TOKEN_QUERY = 0x0008
    TokenElevation = 20
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return None
    try:
        token = wintypes.HANDLE()
        if not advapi32.OpenProcessToken(handle, TOKEN_QUERY, ctypes.byref(token)):
            return None
        try:
            elevation = wintypes.DWORD()
            size = wintypes.DWORD()
            if not advapi32.GetTokenInformation(
                token,
                TokenElevation,
                ctypes.byref(elevation),
                ctypes.sizeof(elevation),
                ctypes.byref(size),
            ):
                return None
            return bool(elevation.value)
        finally:
            kernel32.CloseHandle(token)
    finally:
        kernel32.CloseHandle(handle)


def current_process_elevated() -> bool:
    global _CURRENT_ELEVATED
    if _CURRENT_ELEVATED is None:
        _CURRENT_ELEVATED = process_is_elevated(os.getpid()) is True
    return _CURRENT_ELEVATED


def ensure_interactive() -> None:
    if session_locked():
        raise DesktopWorkerError("session is locked or disconnected; unlock the computer and retry")


def _validate_point(x: float, y: float) -> None:
    if (
        isinstance(x, bool)
        or isinstance(y, bool)
        or not isinstance(x, (int, float))
        or not isinstance(y, (int, float))
        or not math.isfinite(x)
        or not math.isfinite(y)
        or not 0 <= x <= 100_000
        or not 0 <= y <= 100_000
    ):
        raise DesktopWorkerError("coordinates must be finite numbers between 0 and 100000")


def needs_clipboard(text: str) -> bool:
    """Non-ASCII text is pasted because type_keys depends on keyboard layout."""
    return any(ord(char) > 127 for char in text)


def _read_clipboard_text() -> str | None:
    try:
        import win32clipboard
        import win32con
    except ImportError:
        return None

    try:
        win32clipboard.OpenClipboard()
        try:
            if win32clipboard.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT):
                return str(win32clipboard.GetClipboardData(win32con.CF_UNICODETEXT))
        finally:
            win32clipboard.CloseClipboard()
    except Exception:
        return None
    return None


def _clear_clipboard() -> bool:
    try:
        import win32clipboard
    except ImportError:
        return False

    for _ in range(5):
        try:
            win32clipboard.OpenClipboard()
            try:
                win32clipboard.EmptyClipboard()
            finally:
                win32clipboard.CloseClipboard()
            return True
        except Exception:
            time.sleep(0.05)
    return False


def _write_clipboard_text(text: str) -> bool:
    try:
        import win32clipboard
        import win32con
    except ImportError:
        return False

    for _ in range(5):
        try:
            win32clipboard.OpenClipboard()
            try:
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardText(text, win32con.CF_UNICODETEXT)
            finally:
                win32clipboard.CloseClipboard()
            return True
        except Exception:
            time.sleep(0.05)
    return False


def activate_window(window: Any) -> None:
    """Restore and focus a window before looking up or clicking controls.

    WebView-based apps often keep their accessibility tree empty until the
    window is foreground. SetForegroundWindow can be denied for background
    processes, so fall back to clicking the title bar once.
    """
    try:
        if window.is_minimized():
            window.restore()
    except Exception:
        pass
    hwnd = 0
    try:
        hwnd = int(getattr(window, "handle", 0) or window.element_info.handle or 0)
    except Exception:
        hwnd = 0
    for _ in range(3):
        try:
            window.set_focus()
            break
        except Exception:
            time.sleep(0.05)
    try:
        if hwnd:
            import win32con
            import win32gui
            import win32process

            if win32gui.IsIconic(hwnd):
                win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
            if win32gui.GetForegroundWindow() != hwnd:
                foreground = win32gui.GetForegroundWindow()
                foreground_thread = (
                    win32process.GetWindowThreadProcessId(foreground)[0] if foreground else 0
                )
                current_thread = win32gui.GetWindowThreadProcessId(hwnd)[0]
                attached = False
                try:
                    if foreground_thread and foreground_thread != current_thread:
                        win32process.AttachThreadInput(current_thread, foreground_thread, True)
                        attached = True
                    win32gui.SetForegroundWindow(hwnd)
                finally:
                    if attached:
                        win32process.AttachThreadInput(current_thread, foreground_thread, False)
            if win32gui.GetForegroundWindow() != hwnd:
                from pywinauto import mouse

                rect = window.rectangle()
                mouse.click(coords=(rect.left + 80, rect.top + 14))
                time.sleep(0.2)
    except Exception:
        pass
    try:
        window.wait("visible ready", timeout=2)
    except Exception:
        pass


def start_detached(path: str) -> int:
    """Open a file/app without inheriting the worker's stdio pipes.

    ShellExecute inherits the caller's handles. When the worker is piped to
    the runner, the launched GUI app would keep the pipe open after the run
    finishes, so launch through a short-lived, windowless helper instead.
    """
    flags = (
        getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    )
    interpreter = Path(sys.executable)
    pythonw = interpreter.with_name("pythonw.exe")
    if pythonw.exists():
        interpreter = pythonw
    helper = subprocess.Popen(
        [str(interpreter), "-c", "import os,sys; os.startfile(sys.argv[1])", str(path)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
        creationflags=flags,
    )
    return int(helper.pid)


def window_title_aliases(title: str) -> list[str]:
    """Stable fallbacks for titles that carry a changing document name."""
    aliases: list[str] = []
    for separator in (" - ", " – ", " — "):
        if separator in title:
            suffix = title.rsplit(separator, 1)[-1].strip()
            if len(suffix) >= 2 and suffix.lower() not in {alias.lower() for alias in aliases}:
                aliases.append(suffix)
    return aliases


def window_summary(window: Any) -> dict[str, Any]:
    info = window.element_info
    return {
        "title": window.window_text(),
        "control_type": info.control_type,
        "automation_id": info.automation_id,
        "class_name": info.class_name,
        "process_id": window.process_id(),
    }


class DesktopWorker:
    def __init__(self) -> None:
        if not sys.platform.startswith("win"):
            raise DesktopWorkerError("desktop worker is only supported on Windows")
        self.desktop = Desktop(backend="uia")
        self.win32_desktop = Desktop(backend="win32")

    def list_windows(self) -> list[dict[str, Any]]:
        rows = [window_summary(window) for window in self.desktop.windows()]
        known = {(row["title"], row["class_name"]) for row in rows}
        for item in list_top_level_window_handles():
            if item["class_name"] != "#32770" or (item["title"], item["class_name"]) in known:
                continue
            try:
                wrapper = self.desktop.window(handle=item["handle"]).wrapper_object()
            except Exception:
                continue
            rows.append(window_summary(wrapper))
        return rows

    def find_window(
        self,
        title: str | None = None,
        title_re: str | None = None,
        found_index: int | None = 0,
        process: int | None = None,
    ) -> Any:
        if process:
            handles = [
                item
                for item in list_top_level_window_handles()
                if item.get("process_id") == process and item.get("title")
            ]
            if not handles:
                raise DesktopWorkerError(f"no visible window for process {process}")
            return self.desktop.window(handle=handles[0]["handle"])
        if not title and not title_re:
            return self.desktop.top_window()

        specification = (
            self.desktop.window(title=title, found_index=found_index)
            if title
            else self.desktop.window(title_re=title_re, found_index=found_index)
        )
        try:
            specification.wrapper_object()
            return specification
        except Exception:
            pass

        # Common dialogs are owned by the application window, so the UIA
        # top-level enumeration above cannot resolve them. Look them up by
        # their Win32 handle and wrap the matching window through UIA.
        pattern = re.compile(title_re) if title_re else None
        handles = list_top_level_window_handles()
        if pattern is not None:
            matches = [item for item in handles if pattern.search(item["title"])]
        else:
            matches = [
                item for item in handles if (title or "").lower() in item["title"].lower()
            ]
            if not matches and title:
                aliases = [alias.lower() for alias in window_title_aliases(title)]
                matches = [
                    item
                    for item in handles
                    if any(alias in item["title"].lower() for alias in aliases)
                ]
        index = found_index if isinstance(found_index, int) and found_index >= 0 else 0
        if index < len(matches):
            return self.desktop.window(handle=matches[index]["handle"])
        return specification

    def _find_control_by_name(self, window: Any, names: list[str]) -> Any:
        wanted = [name for name in names if normalize_control_name(name)]
        if not wanted:
            return None
        exact: list[Any] = []
        aliased: list[Any] = []
        for child in window.descendants():
            info = child.element_info
            child_name = normalize_control_name(getattr(info, "name", None))
            if not child_name:
                continue
            if not control_is_visible_on_screen(info):
                continue
            if any(child_name == normalize_control_name(name) for name in wanted):
                exact.append(child)
            elif any(child_name in control_name_aliases(name) for name in wanted):
                aliased.append(child)
        for bucket in (exact, aliased):
            for child in bucket:
                if getattr(child.element_info, "control_type", None) in {
                    "Button",
                    "MenuItem",
                    "Hyperlink",
                    "Image",
                }:
                    return child
            if bucket:
                return bucket[0]
        return None

    def _find_win32_control(self, window: Any, target: str) -> Any:
        """Fallback for classic Win32 controls that have no UIA tree."""
        try:
            hwnd = int(getattr(window, "handle", 0) or window.element_info.handle or 0)
            if not hwnd:
                return None
            root = self.win32_desktop.window(handle=hwnd).wrapper_object()
        except Exception:
            return None

        names: set[str] = set()
        classes: set[str] = set()
        for strategy in split_target_strategies(target):
            try:
                criteria = parse_target(strategy)
            except Exception:
                continue
            for key in ("name", "title"):
                if criteria.get(key):
                    names.add(normalize_control_name(str(criteria[key])))
            if criteria.get("class_name"):
                classes.add(str(criteria["class_name"]).lower())

        def walk(control: Any, depth: int = 0) -> Any:
            if depth > 16:
                return None
            try:
                children = control.children()
            except Exception:
                return None
            for child in children:
                try:
                    text = normalize_control_name(child.window_text())
                    class_name = str(child.element_info.class_name or "").lower()
                    visible = child.is_visible()
                except Exception:
                    continue
                if visible and (
                    (names and any(text == name or name in text for name in names))
                    or (classes and class_name in classes)
                ):
                    return child
                found = walk(child, depth + 1)
                if found is not None:
                    return found
            return None

        return walk(root)

    def _find_legacy_accessible_control(self, window: Any, target: str) -> Any:
        """Fallback for legacy controls whose name only exists on the MSAA side.

        UIA exposes those elements through LegacyIAccessible; matching its
        Name/Value/Description keeps clicks on the normal UIA path.
        """
        names: list[str] = []
        for strategy in split_target_strategies(target):
            try:
                criteria = parse_target(strategy)
            except Exception:
                continue
            for key in ("name", "title"):
                if criteria.get(key):
                    names.append(str(criteria[key]))
        if not names:
            return None
        try:
            descendants = window.descendants()
        except Exception:
            return None
        for child in descendants:
            try:
                if not control_is_visible_on_screen(child.element_info):
                    continue
                properties = child.legacy_properties()
            except Exception:
                continue
            if legacy_properties_match(properties, names):
                return child
        return None

    def find_control(self, window: Any, target: str) -> Any:
        attribute_map = {
            "name": "name",
            "title": "name",
            "auto_id": "automation_id",
            "control_type": "control_type",
            "class_name": "class_name",
            "framework_id": "framework_id",
            "process": "process_id",
        }
        last_error: Exception | None = None
        had_matches = False
        attempts: list[str] = []
        for strategy in rank_strategies(target, split_target_strategies(target)):
            try:
                criteria = parse_target(strategy)
            except Exception as error:
                last_error = error
                record_strategy(target, strategy, False)
                attempts.append(f"{strategy} (invalid)")
                continue
            matches = [
                child
                for child in window.descendants()
                if all(
                    getattr(child.element_info, attribute_map[key], None) == value
                    for key, value in criteria.items()
                )
            ]
            if matches:
                had_matches = True
            visible = [
                child for child in matches if control_is_visible_on_screen(child.element_info)
            ]
            if visible:
                record_strategy(target, strategy, True)
                return visible[0]
            record_strategy(target, strategy, False)
            attempts.append(f"{strategy} ({'hidden' if matches else 'no match'})")
        requested_names: list[str] = []
        for strategy in split_target_strategies(target):
            try:
                criteria = parse_target(strategy)
            except Exception:
                continue
            name = criteria.get("name")
            if name:
                requested_names.append(str(name))
        fallback = self._find_control_by_name(window, requested_names)
        if fallback is not None:
            record_strategy(target, "name-fallback", True)
            return fallback
        legacy = self._find_win32_control(window, target)
        if legacy is not None:
            record_strategy(target, "win32-fallback", True)
            return legacy
        legacy_accessible = self._find_legacy_accessible_control(window, target)
        if legacy_accessible is not None:
            record_strategy(target, "uia-legacy-fallback", True)
            return legacy_accessible
        try:
            pid = int(getattr(window.element_info, "process_id", 0) or 0)
            if process_is_java(pid):
                from jab_fallback import find_jab_control

                jab_control = find_jab_control(window, target)
                if jab_control is not None:
                    record_strategy(target, "java-access-bridge", True)
                    return jab_control
        except Exception:
            pass
        suffix = f"; strategies: {'; '.join(attempts)}" if attempts else ""
        elevation_hint = ""
        try:
            pid = int(getattr(window.element_info, "process_id", 0) or 0)
            if process_is_elevated(pid) and not current_process_elevated():
                elevation_hint = (
                    " The target window is running elevated; start DingBanTongShi as administrator."
                )
            if process_is_java(pid):
                elevation_hint += (
                    " This is a Java application; enable Java Access Bridge (jabswitch -enable)"
                    " and restart the application."
                )
        except Exception:
            pass
        if had_matches:
            raise DesktopWorkerError(
                f"control exists but is not visible on screen: {target}{suffix}{elevation_hint}"
            ) from last_error
        raise DesktopWorkerError(
            f"control not found: {target}{suffix}{elevation_hint}"
        ) from last_error

    def click(self, window: Any, target: str) -> None:
        ensure_interactive()
        # WebView-based apps often stop exposing accessibility nodes while
        # their window is in the background, so focus before searching.
        activate_window(window)
        control = self.find_control(window, target)
        try:
            control.invoke()
            return
        except Exception:
            pass
        control.click_input()

    def double_click(self, window: Any, target: str) -> None:
        ensure_interactive()
        activate_window(window)
        control = self.find_control(window, target)
        control.double_click_input()

    def right_click(self, window: Any, target: str) -> None:
        ensure_interactive()
        activate_window(window)
        control = self.find_control(window, target)
        control.right_click_input()

    def scroll(self, window: Any, target: str | None, delta: int) -> None:
        ensure_interactive()
        from pywinauto import mouse

        activate_window(window)
        if target:
            rect = self.find_control(window, target).rectangle()
        else:
            rect = window.rectangle()
        x = (rect.left + rect.right) // 2
        y = (rect.top + rect.bottom) // 2
        mouse.scroll(coords=(x, y), wheel_dist=int(delta))

    def drag(self, window: Any, target: str, dx: int, dy: int) -> None:
        ensure_interactive()
        from pywinauto import mouse

        rect = self.find_control(window, target).rectangle()
        activate_window(window)
        start_x = (rect.left + rect.right) // 2
        start_y = (rect.top + rect.bottom) // 2
        mouse.press(coords=(start_x, start_y))
        for step in range(1, 6):
            mouse.move(
                coords=(
                    start_x + int(dx * step / 5),
                    start_y + int(dy * step / 5),
                )
            )
            time.sleep(0.03)
        mouse.release(coords=(start_x + dx, start_y + dy))

    def _paste_text(self, control: Any, text: str) -> None:
        previous = _read_clipboard_text()
        if not _write_clipboard_text(text):
            raise DesktopWorkerError("failed to put text on the clipboard")
        try:
            control.type_keys("^v")
            time.sleep(0.1)
        finally:
            if previous is not None:
                _write_clipboard_text(previous)

    def type_text(self, window: Any, target: str, text: str) -> None:
        ensure_interactive()
        activate_window(window)
        control = self.find_control(window, target)
        # Clicking a control clears an active text selection. When a preceding
        # Ctrl+A selected the field (recorded workflows), keep that selection so
        # the typed value replaces the old content.
        focused = False
        try:
            focused = bool(control.element_info.element.CurrentHasKeyboardFocus)
        except Exception:  # noqa: BLE001 - provider may not expose keyboard focus
            focused = False
        if not focused:
            try:
                # Focusing without a click keeps the caret where the app left it
                # and preserves any active selection.
                control.set_focus()
            except Exception:  # noqa: BLE001 - some providers only accept a click
                control.click_input()
        if needs_clipboard(text):
            self._paste_text(control, text)
        else:
            control.type_keys(text, with_spaces=True)

    def assert_control(
        self,
        window: Any,
        target: str,
        kind: str,
        expected: str | None = None,
        timeout_ms: int = 10000,
    ) -> None:
        kind = (kind or "exists").strip()
        if kind not in {"exists", "enabled", "visible", "checked", "text"}:
            raise DesktopWorkerError(f"unsupported desktop assertion: {kind}")
        expected_bool = (expected or "true").strip().lower() not in {"0", "false", "no", "off"}
        deadline = time.time() + max(0, timeout_ms) / 1000
        last: str = ""
        while True:
            try:
                control = self.find_control(window, target)
                if kind == "exists":
                    return
                if kind == "enabled":
                    actual = bool(control.is_enabled())
                    last = f"enabled={actual}"
                    if actual == expected_bool:
                        return
                elif kind == "visible":
                    actual = bool(control.is_visible())
                    last = f"visible={actual}"
                    if actual == expected_bool:
                        return
                elif kind == "checked":
                    pattern = getattr(control, "iface_toggle", None)
                    actual = False
                    if pattern is not None:
                        actual = int(pattern.CurrentToggleState) == 1
                    elif hasattr(control, "is_checked"):
                        actual = bool(control.is_checked())
                    last = f"checked={actual}"
                    if actual == expected_bool:
                        return
                else:
                    actual = self.read_text(window, target)
                    last = f"text={actual}"
                    if (expected or "") in actual:
                        return
            except DesktopWorkerError as error:
                last = str(error)
            if time.time() > deadline:
                raise DesktopWorkerError(
                    f"desktop assertion failed for {target}: {kind} {last}".strip()
                )
            time.sleep(0.2)

    def wait_for(self, window: Any, target: str, timeout_ms: int = 10000) -> None:
        deadline = time.time() + max(0, timeout_ms) / 1000
        while time.time() <= deadline:
            try:
                self.find_control(window, target)
                return
            except DesktopWorkerError:
                time.sleep(0.2)
        raise DesktopWorkerError(f"control did not appear: {target}")

    def write_clipboard(self, value: str) -> None:
        ensure_interactive()
        if not _write_clipboard_text(value):
            raise DesktopWorkerError("failed to write clipboard")

    def clear_clipboard(self) -> None:
        ensure_interactive()
        if not _clear_clipboard():
            raise DesktopWorkerError("failed to clear clipboard")

    def read_text(self, window: Any, target: str) -> str:
        control = self.find_control(window, target)
        text = control.window_text()
        if text:
            return text

        try:
            value = str(control.iface_value.CurrentValue)
            if value:
                return value
        except Exception:  # noqa: BLE001 - UIA wrappers raise various errors
            pass

        # Terminal windows often expose their buffer only through TextPattern.
        try:
            texts = [str(item).strip() for item in control.texts()]
            joined = "\n".join(item for item in texts if item)
            if joined:
                return joined
        except Exception:  # noqa: BLE001
            pass

        try:
            return str(control.iface_text.DocumentRange.GetText(-1))
        except Exception as error:  # noqa: BLE001
            raise DesktopWorkerError(f"failed to read text: {error}") from error

    def select_item(self, window: Any, target: str, value: str) -> None:
        ensure_interactive()
        activate_window(window)
        control = self.find_control(window, target)
        text = str(value).strip()
        if not text:
            raise DesktopWorkerError("select value must not be empty")

        try:
            control.select(text)
            return
        except TypeError:
            pass
        except Exception:
            pass

        items: list[Any] = []
        try:
            items = list(control.items())
        except Exception:
            items = [
                child
                for child in control.descendants()
                if child.element_info.control_type
                in {"ListItem", "TreeItem", "RadioButton", "DataItem"}
            ]

        match = None
        if text.isdigit():
            index = int(text) - 1
            if 0 <= index < len(items):
                match = items[index]
        if match is None:
            for item in items:
                names: list[str] = []
                try:
                    names.append(item.window_text())
                except Exception:
                    pass
                try:
                    names.append(item.element_info.name or "")
                except Exception:
                    pass
                if text in names:
                    match = item
                    break
        if match is None:
            raise DesktopWorkerError(f"item not found in {target}: {text}")

        try:
            match.select()
        except Exception:
            match.click_input()

    def set_checked(self, window: Any, target: str, checked: bool) -> None:
        ensure_interactive()
        control = self.find_control(window, target)
        pattern = getattr(control, "iface_toggle", None)
        if pattern is not None:
            try:
                state = int(pattern.CurrentToggleState)
                desired = 1 if checked else 0
                if state != desired:
                    pattern.Toggle()
                return
            except Exception:
                pass
        if hasattr(control, "is_checked"):
            try:
                if bool(control.is_checked()) == checked:
                    return
            except Exception:
                pass
        control.click_input()

    def set_expanded(self, window: Any, target: str, expanded: bool) -> None:
        ensure_interactive()
        control = self.find_control(window, target)
        action = control.expand if expanded else control.collapse
        try:
            action()
            return
        except Exception:
            pass
        pattern = getattr(control, "iface_expand_collapse", None)
        if pattern is None:
            raise DesktopWorkerError(f"control cannot expand or collapse: {target}")
        if expanded:
            pattern.Expand()
        else:
            pattern.Collapse()

    def wait_gone(self, window: Any, target: str, timeout_ms: int = 10000) -> None:
        deadline = time.time() + max(0, timeout_ms) / 1000
        while time.time() <= deadline:
            try:
                self.find_control(window, target)
            except DesktopWorkerError:
                return
            time.sleep(0.2)
        raise DesktopWorkerError(f"control did not disappear: {target}")

    def wait_window(
        self,
        title: str,
        timeout_ms: int = 15000,
        appeared: bool = True,
        title_re: str | None = None,
    ) -> None:
        ensure_interactive()
        pattern = re.compile(title_re) if title_re else None
        deadline = time.time() + max(0, timeout_ms) / 1000
        while time.time() <= deadline:
            handles = list_top_level_window_handles()
            if pattern is not None:
                found = any(bool(pattern.search(item["title"])) for item in handles)
            else:
                found = any(title.lower() in item["title"].lower() for item in handles)
                if not found and title:
                    aliases = [alias.lower() for alias in window_title_aliases(title)]
                    found = any(
                        any(alias in item["title"].lower() for alias in aliases)
                        for item in handles
                    )
            if found == appeared:
                return
            time.sleep(0.2)
        state = "appear" if appeared else "disappear"
        raise DesktopWorkerError(f"window did not {state}: {title_re or title}")

    def hover(self, window: Any, target: str) -> None:
        ensure_interactive()
        from pywinauto import mouse

        activate_window(window)
        rect = self.find_control(window, target).rectangle()
        mouse.move(coords=((rect.left + rect.right) // 2, (rect.top + rect.bottom) // 2))

    def move_mouse(
        self,
        window: Any = None,
        target: str | None = None,
        x: float | None = None,
        y: float | None = None,
    ) -> None:
        ensure_interactive()
        from pywinauto import mouse

        if target:
            if window is None:
                window = self.desktop.top_window()
            rect = self.find_control(window, target).rectangle()
            activate_window(window)
            mouse.move(coords=((rect.left + rect.right) // 2, (rect.top + rect.bottom) // 2))
            return
        if x is None or y is None:
            raise DesktopWorkerError("move_mouse requires a target or x/y coordinates")
        mouse.move(coords=(int(x), int(y)))

    def read_table(self, window: Any, target: str, max_rows: int = 500) -> list[list[str]]:
        control = self.find_control(window, target)
        rows: list[list[str]] = []

        try:
            items = list(control.items())
        except Exception:
            items = []

        for item in items[:max_rows]:
            try:
                texts = item.texts()
                if texts:
                    rows.append([str(value) for value in texts])
                    continue
            except Exception:
                pass

            cells = [
                child.element_info.name
                for child in item.descendants()
                if child.element_info.control_type in {"Text", "DataItem", "Edit"}
                and child.element_info.name
            ]
            rows.append(cells or [item.window_text()])

        if rows:
            return rows

        for child in control.descendants():
            info = child.element_info
            if info.control_type not in {"ListItem", "DataItem", "TreeItem"}:
                continue
            cells = [
                grandchild.element_info.name
                for grandchild in child.descendants()
                if grandchild.element_info.control_type in {"Text", "DataItem", "Edit"}
                and grandchild.element_info.name
            ]
            rows.append(cells or [info.name or ""])
            if len(rows) >= max_rows:
                break
        if not rows:
            raise DesktopWorkerError(f"no table rows found: {target}")
        return rows

    def window_rect(self, window: Any) -> dict[str, int]:
        rect = window.rectangle()
        return {
            "left": int(rect.left),
            "top": int(rect.top),
            "width": int(rect.width()),
            "height": int(rect.height()),
        }

    def window_info(self, window: Any) -> dict[str, Any]:
        rect = self.window_rect(window)
        info = window.element_info
        result: dict[str, Any] = {
            "title": window.window_text(),
            "class_name": str(getattr(info, "class_name", "") or ""),
            "process_id": int(getattr(info, "process_id", 0) or 0),
            "visible": bool(getattr(info, "visible", True)),
            **rect,
        }
        monitor = monitor_at_point(
            rect["left"] + rect["width"] / 2,
            rect["top"] + rect["height"] / 2,
        )
        if monitor:
            result["monitor"] = monitor
            result["dpi"] = monitor["dpi"]
            result["scale_percent"] = monitor["scale_percent"]
        try:
            result["minimized"] = bool(window.is_minimized())
        except Exception:
            result["minimized"] = False
        try:
            result["maximized"] = bool(window.is_maximized())
        except Exception:
            result["maximized"] = False
        elevated = process_is_elevated(result["process_id"])
        if elevated is not None:
            result["elevated"] = elevated
        result["worker_elevated"] = current_process_elevated()
        return result

    def window_move(
        self,
        window: Any,
        x: int | None = None,
        y: int | None = None,
        width: int | None = None,
        height: int | None = None,
    ) -> None:
        ensure_interactive()
        rect = window.rectangle()
        left = int(rect.left) if x is None else int(x)
        top = int(rect.top) if y is None else int(y)
        new_width = int(rect.width()) if width is None else int(width)
        new_height = int(rect.height()) if height is None else int(height)
        if new_width <= 0 or new_height <= 0:
            raise DesktopWorkerError("window width and height must be positive")
        hwnd = int(getattr(window, "handle", 0) or window.element_info.handle or 0)
        if not hwnd:
            raise DesktopWorkerError("cannot resolve the window handle")
        SWP_NOZORDER = 0x0004
        SWP_NOACTIVATE = 0x0010
        if not ctypes.windll.user32.SetWindowPos(
            hwnd, None, left, top, new_width, new_height, SWP_NOZORDER | SWP_NOACTIVATE
        ):
            raise DesktopWorkerError("failed to move or resize the window")

    def window_action(self, window: Any, action: str) -> None:
        ensure_interactive()
        if action == "focus":
            activate_window(window)
        elif action == "wait":
            window.wait("exists ready", timeout=10)
        elif action == "close":
            window.close()
        elif action == "maximize":
            window.maximize()
        elif action == "minimize":
            window.minimize()
        elif action == "restore":
            window.restore()
        else:
            raise ValueError(f"unsupported window action: {action}")

    def read_controls(self, window: Any, max_items: int = 50) -> list[dict[str, Any]]:
        controls: list[dict[str, Any]] = []
        for child in window.descendants():
            info = child.element_info
            controls.append(
                {
                    "control_type": info.control_type,
                    "name": info.name,
                    "automation_id": info.automation_id,
                    "class_name": info.class_name,
                }
            )
            if len(controls) >= max_items:
                break
        return controls

    def send_keys(self, keys: str, window: Any = None) -> None:
        ensure_interactive()
        if window is not None:
            activate_window(window)
        try:
            send_keys(normalize_shortcut(keys))
            return
        except ValueError:
            if any(token in keys for token in ("+", "{", "}")):
                raise
        # No UIA control is required: paste literal text into whatever the
        # application has focused, which covers Tk, Qt and custom-drawn UIs.
        self._paste_text_to_focused(keys)

    def open_path(self, path: str) -> None:
        ensure_interactive()
        target = Path(path)
        if not target.exists():
            raise DesktopWorkerError(f"path not found: {path}")
        start_detached(str(target))

    def launch_app(self, path: str, timeout_ms: int = 15000) -> dict[str, Any]:
        """Open a file/app and return the title of the window it created.

        Used by ``desktop.launchApp`` so later nodes can reference the window
        title as a workflow variable instead of hard-coding it at design time.
        """
        ensure_interactive()
        target = Path(path)
        if not target.exists():
            raise DesktopWorkerError(f"path not found: {path}")
        before = {(item["title"], item["process_id"]) for item in self.list_windows()}
        helper_pid = start_detached(str(target))
        deadline = time.time() + max(0, timeout_ms) / 1000
        while time.time() <= deadline:
            for item in self.list_windows():
                title = str(item.get("title") or "")
                if not title or item.get("process_id") == helper_pid:
                    continue
                if title.lower().endswith(("python.exe", "pythonw.exe")):
                    continue
                key = (title, item.get("process_id"))
                if key not in before:
                    return {
                        "title": title,
                        "processId": item.get("process_id"),
                    }
            time.sleep(0.2)
        raise DesktopWorkerError(f"window did not appear after launching: {path}")

    def screenshot(
        self,
        path: str | Path,
        all_screens: bool = True,
        window: Any = None,
        target: str | None = None,
        region: str | None = None,
    ) -> str:
        ensure_interactive()
        from PIL import ImageGrab

        bbox = None
        if target:
            if window is None:
                window = self.desktop.top_window()
            rect = self.find_control(window, target).rectangle()
            bbox = (rect.left, rect.top, rect.right, rect.bottom)
        elif region:
            parts = [part.strip() for part in region.replace("x", ",").split(",") if part.strip()]
            if len(parts) != 4:
                raise DesktopWorkerError("region must be x,y,width,height")
            x, y, width, height = (int(value) for value in parts)
            bbox = (x, y, x + width, y + height)
        elif window is not None:
            rect = window.rectangle()
            bbox = (rect.left, rect.top, rect.right, rect.bottom)

        destination = Path(path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            image = ImageGrab.grab(bbox=bbox, all_screens=all_screens)
            image.save(destination)
        except OSError as error:
            raise DesktopWorkerError(f"failed to capture screen: {error}") from error
        return str(destination)

    def click_tray(self, name: str) -> dict[str, Any]:
        ensure_interactive()
        icon = match_tray_icon(tray_icons(), name)
        if icon is None:
            raise DesktopWorkerError(f"tray icon not found: {name}")
        self.click_at(
            icon["x"] + icon["width"] / 2,
            icon["y"] + icon["height"] / 2,
        )
        return icon

    def click_at(self, x: float, y: float, button: str = "left") -> None:
        ensure_interactive()
        from pywinauto import mouse

        px = int(x)
        py = int(y)
        try:
            user32 = ctypes.windll.user32
            point = wintypes.POINT(px, py)
            window = user32.WindowFromPoint(point)
            root = user32.GetAncestor(window, 2)  # GA_ROOT
            if root:
                user32.SetForegroundWindow(root)
                time.sleep(0.05)
        except (AttributeError, OSError, ValueError):
            pass
        mouse.click(button=button, coords=(px, py))

    def double_click_at(self, x: float, y: float) -> None:
        ensure_interactive()
        from pywinauto import mouse

        mouse.double_click(button="left", coords=(int(x), int(y)))

    def scroll_at(self, x: float, y: float, delta: int) -> None:
        ensure_interactive()
        _validate_point(x, y)
        if not isinstance(delta, int) or delta == 0 or abs(delta) > 20:
            raise DesktopWorkerError("scroll delta must be a non-zero integer between -20 and 20")
        from pywinauto import mouse

        mouse.scroll(coords=(int(x), int(y)), wheel_dist=delta)

    def drag_at(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        duration_ms: int = 300,
    ) -> None:
        ensure_interactive()
        _validate_point(x1, y1)
        _validate_point(x2, y2)
        duration = max(50, min(int(duration_ms), 2000))
        from pywinauto import mouse

        start = (int(x1), int(y1))
        end = (int(x2), int(y2))
        steps = max(1, min(60, duration // 15))
        mouse.move(coords=start)
        mouse.press(button="left", coords=start)
        try:
            for index in range(1, steps + 1):
                ratio = index / steps
                point = (
                    int(start[0] + (end[0] - start[0]) * ratio),
                    int(start[1] + (end[1] - start[1]) * ratio),
                )
                mouse.move(coords=point)
                time.sleep(duration / steps / 1000)
        finally:
            mouse.release(button="left", coords=end)

    def move_at(self, x: float, y: float) -> None:
        ensure_interactive()
        from pywinauto import mouse

        mouse.move(coords=(int(x), int(y)))

    def set_clipboard(self, text: str) -> None:
        ensure_interactive()
        if not isinstance(text, str) or len(text) > 1_000_000:
            raise DesktopWorkerError("clipboard text must be a string under 1000000 characters")
        if not _write_clipboard_text(text):
            raise DesktopWorkerError("failed to write clipboard")

    def read_clipboard(self) -> str:
        ensure_interactive()
        value = _read_clipboard_text()
        if value is None:
            raise DesktopWorkerError("failed to read clipboard")
        return value

    def locate_image(
        self,
        screenshot: str | Path,
        template: str,
        threshold: float = 0.85,
        scales: list[float] | None = None,
    ) -> dict[str, Any] | None:
        """Locate a template image (data URL or file path) in a screenshot."""
        ensure_interactive()
        import base64
        import binascii

        import cv2
        import numpy as np

        source = Path(screenshot)
        if not source.exists():
            raise DesktopWorkerError(f"screenshot not found: {screenshot}")

        screen = cv2.imread(str(source), cv2.IMREAD_GRAYSCALE)
        if screen is None:
            raise DesktopWorkerError(f"failed to read screenshot: {screenshot}")

        if template.startswith("data:"):
            try:
                encoded = template.split(",", 1)[1]
                payload = base64.b64decode(encoded, validate=True)
            except (IndexError, ValueError, binascii.Error) as error:
                raise DesktopWorkerError(f"invalid image data URL: {error}") from error
            buffer = np.frombuffer(payload, dtype=np.uint8)
            decoded = cv2.imdecode(buffer, cv2.IMREAD_GRAYSCALE)
        else:
            decoded = cv2.imread(template, cv2.IMREAD_GRAYSCALE)
        if decoded is None:
            raise DesktopWorkerError(f"failed to read template image: {template[:80]}")

        score_threshold = min(max(float(threshold), 0.0), 1.0)
        scale_list = scales or [1.0, 0.9, 1.1, 0.8, 1.2, 0.67, 0.75, 1.33, 1.5]
        screen_height, screen_width = screen.shape[:2]
        best: dict[str, Any] | None = None

        for scale in scale_list:
            if scale <= 0:
                continue
            width = max(1, round(decoded.shape[1] * scale))
            height = max(1, round(decoded.shape[0] * scale))
            if width > screen_width or height > screen_height:
                continue
            resized = cv2.resize(decoded, (width, height), interpolation=cv2.INTER_AREA)
            result = cv2.matchTemplate(screen, resized, cv2.TM_CCOEFF_NORMED)
            _min_value, max_value, _min_location, max_location = cv2.minMaxLoc(result)
            if max_value < score_threshold:
                continue
            if best is None or max_value > best["score"]:
                best = {
                    "x": round(max_location[0] + width / 2, 2),
                    "y": round(max_location[1] + height / 2, 2),
                    "score": round(float(max_value), 4),
                    "scale": scale,
                    "width": width,
                    "height": height,
                }
                if max_value >= 0.98:
                    return best

        return best

    def wait_image(
        self,
        template: str,
        state: str = "appear",
        timeout_ms: int = 10000,
        threshold: float = 0.85,
        interval_ms: int = 300,
    ) -> dict[str, Any] | None:
        """Wait until a template image appears or disappears on screen."""
        ensure_interactive()
        if not isinstance(template, str) or not template.strip():
            raise DesktopWorkerError("image template must not be empty")
        wanted = state != "disappear"
        deadline = time.time() + max(0, timeout_ms) / 1000
        import tempfile

        directory = Path(tempfile.gettempdir()) / "dingbantongshi-image-wait"
        directory.mkdir(parents=True, exist_ok=True)
        last_error: Exception | None = None

        while True:
            screenshot = directory / f"wait-{os.getpid()}-{int(time.time() * 1000)}.png"
            captured = False
            hit: dict[str, Any] | None = None
            try:
                self.screenshot(screenshot, all_screens=True)
                captured = True
                hit = self.locate_image(screenshot, template, threshold)
            except DesktopWorkerError as error:
                last_error = error
            finally:
                try:
                    screenshot.unlink(missing_ok=True)
                except OSError:
                    pass
            if captured:
                if wanted and hit:
                    return hit
                if not wanted and not hit:
                    return None
            if time.time() >= deadline:
                break
            time.sleep(max(50, interval_ms) / 1000)

        label = "appear" if wanted else "disappear"
        detail = f": {last_error}" if last_error else ""
        raise DesktopWorkerError(f"image did not {label} within {timeout_ms}ms{detail}")

    def wait_until_idle(
        self,
        window: Any,
        timeout_ms: int = 10000,
        stable_ms: int = 500,
    ) -> None:
        deadline = time.time() + max(0, timeout_ms) / 1000
        last: tuple[Any, ...] | None = None
        stable_since = time.time()

        while time.time() <= deadline:
            snapshot: list[Any] = []
            try:
                for child in window.descendants():
                    info = child.element_info
                    if not control_is_visible_on_screen(info):
                        continue
                    rect = info.rectangle
                    snapshot.append(
                        (
                            info.control_type,
                            info.name,
                            rect.left,
                            rect.top,
                            rect.right,
                            rect.bottom,
                        )
                    )
            except Exception:  # noqa: BLE001 - UI can change while enumerating
                snapshot = []

            current = tuple(snapshot)
            if current == last:
                if (time.time() - stable_since) * 1000 >= max(0, stable_ms):
                    return
            else:
                last = current
                stable_since = time.time()
            time.sleep(0.15)

        raise DesktopWorkerError("window did not become idle in time")

    def _paste_text_to_focused(self, text: str) -> None:
        previous = _read_clipboard_text()
        if not _write_clipboard_text(text):
            raise DesktopWorkerError("failed to put path on the clipboard")
        try:
            send_keys("^v")
            time.sleep(0.1)
        finally:
            if previous is not None:
                _write_clipboard_text(previous)

    def file_dialog(
        self,
        path: str,
        mode: str = "open",
        window_title: str | None = None,
    ) -> None:
        ensure_interactive()
        keywords = (
            ("另存为", "保存", "save as", "save")
            if mode == "save"
            else ("打开", "选择", "open", "select")
        )
        deadline = time.time() + 5
        dialog = None
        while time.time() <= deadline and dialog is None:
            for item in list_top_level_window_handles():
                title = item["title"]
                class_name = item["class_name"]
                if window_title and window_title.lower() not in title.lower():
                    continue
                if class_name == "#32770" or any(
                    keyword.lower() in title.lower() for keyword in keywords
                ):
                    try:
                        dialog = self.desktop.window(handle=item["handle"])
                        dialog.window_text()
                    except Exception:
                        dialog = None
                        continue
                    break
            if dialog is None:
                time.sleep(0.2)
        if dialog is None:
            raise DesktopWorkerError("file dialog not found")

        dialog.set_focus()
        edit = None
        for target in (
            "control_type=Edit;auto_id=1148",
            # Explorer-style save dialog (Windows 10/11) names the edit 1001.
            "control_type=Edit;auto_id=1001",
            "control_type=Edit;name=文件名",
            "control_type=Edit;name=File name",
        ):
            try:
                edit = self.find_control(dialog, target)
                break
            except DesktopWorkerError:
                continue

        if edit is not None:
            edit.click_input()
            # Save dialogs prefill the previous file name; replace it entirely.
            edit.type_keys("^a")
            self._paste_text(edit, path)
        else:
            dialog.type_keys("^a")
            self._paste_text_to_focused(path)
        time.sleep(0.1)
        dialog.type_keys("{ENTER}")

    def start_process(
        self,
        path: str,
        args: str = "",
        env: str | dict[str, str] | None = None,
        cwd: str = "",
    ) -> int:
        ensure_interactive()
        expanded = os.path.expandvars(path.strip())
        executable = expanded if Path(expanded).exists() else shutil.which(expanded)
        if not executable:
            raise DesktopWorkerError(f"executable not found: {path}")
        command_line = subprocess.list2cmdline([executable])
        if args.strip():
            command_line = f"{command_line} {args.strip()}"
        environment = os.environ.copy()
        if isinstance(env, str) and env.strip():
            try:
                parsed = json.loads(env)
            except json.JSONDecodeError as error:
                raise DesktopWorkerError(f"process env must be a JSON object: {error}") from error
            if not isinstance(parsed, dict):
                raise DesktopWorkerError("process env must be a JSON object")
            environment.update({str(key): str(value) for key, value in parsed.items()})
        elif isinstance(env, dict):
            environment.update({str(key): str(value) for key, value in env.items()})
        workdir = os.path.expandvars(cwd.strip()) if cwd else ""
        if workdir and not Path(workdir).is_dir():
            raise DesktopWorkerError(f"working directory not found: {cwd}")
        try:
            flags = getattr(subprocess, "DETACHED_PROCESS", 0x00000008) | getattr(
                subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200
            )
            process = subprocess.Popen(
                command_line,
                env=environment,
                cwd=workdir or None,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                creationflags=flags,
            )
        except OSError as error:
            raise DesktopWorkerError(f"failed to start process: {error}") from error
        return int(process.pid)

    def run_process(
        self,
        path: str,
        args: str = "",
        env: str | dict[str, str] | None = None,
        cwd: str = "",
        timeout_ms: int = 60000,
        expect_path: str = "",
    ) -> dict[str, Any]:
        """Runs an external tool to completion and captures its output.

        Used as the bridge for document converters such as LibreOffice or a
        customer-provided command line tool. The process never inherits the
        console window, so headless conversions do not flash a terminal.
        """
        ensure_interactive()
        expanded = os.path.expandvars(path.strip())
        executable = expanded if Path(expanded).exists() else shutil.which(expanded)
        if not executable:
            raise DesktopWorkerError(f"executable not found: {path}")
        command_line = subprocess.list2cmdline([executable])
        if args.strip():
            command_line = f"{command_line} {args.strip()}"
        environment = os.environ.copy()
        if isinstance(env, str) and env.strip():
            try:
                parsed = json.loads(env)
            except json.JSONDecodeError as error:
                raise DesktopWorkerError(f"process env must be a JSON object: {error}") from error
            if not isinstance(parsed, dict):
                raise DesktopWorkerError("process env must be a JSON object")
            environment.update({str(key): str(value) for key, value in parsed.items()})
        elif isinstance(env, dict):
            environment.update({str(key): str(value) for key, value in env.items()})
        workdir = os.path.expandvars(cwd.strip()) if cwd else ""
        if workdir and not Path(workdir).is_dir():
            raise DesktopWorkerError(f"working directory not found: {cwd}")
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        try:
            process = subprocess.Popen(
                command_line,
                env=environment,
                cwd=workdir or None,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                close_fds=True,
                creationflags=flags,
            )
            try:
                stdout, stderr = process.communicate(timeout=max(1, timeout_ms) / 1000)
                timed_out = False
            except subprocess.TimeoutExpired:
                process.kill()
                stdout, stderr = process.communicate()
                timed_out = True
        except OSError as error:
            raise DesktopWorkerError(f"failed to run process: {error}") from error
        expected = os.path.expandvars(expect_path.strip()) if expect_path else ""
        output_exists = bool(expected) and Path(expected).is_file()
        output_size = Path(expected).stat().st_size if output_exists else 0
        return {
            "pid": int(process.pid),
            "exitCode": int(process.returncode) if process.returncode is not None else None,
            "stdout": (stdout or "")[-20000:],
            "stderr": (stderr or "")[-20000:],
            "timedOut": timed_out,
            "outputPath": expected,
            "outputExists": output_exists,
            "outputSize": output_size,
        }

    def stop_process(self, target: str) -> int:
        ensure_interactive()
        value = target.strip()
        if not value:
            raise DesktopWorkerError("process target must not be empty")

        if value.isdigit():
            try:
                processes = [psutil.Process(int(value))]
            except psutil.Error as error:
                raise DesktopWorkerError(f"process not found: {value}") from error
        else:
            expected = value.lower().removesuffix(".exe")
            processes = [
                process
                for process in psutil.process_iter(["name"])
                if (process.info["name"] or "").lower().removesuffix(".exe") == expected
            ]
        if not processes:
            raise DesktopWorkerError(f"process not found: {value}")

        for process in processes:
            try:
                process.terminate()
            except psutil.Error:
                pass
        _, alive = psutil.wait_procs(processes, timeout=3)
        for process in alive:
            try:
                process.kill()
            except psutil.Error:
                pass
        return len(processes)

    def list_processes(self, name_filter: str = "", max_items: int = 500) -> list[dict[str, Any]]:
        needle = name_filter.strip().lower()
        rows: list[dict[str, Any]] = []
        for process in psutil.process_iter(["pid", "name", "exe", "memory_info", "create_time"]):
            info = process.info
            name = str(info.get("name") or "")
            if needle and needle not in name.lower():
                continue
            memory = info.get("memory_info")
            rows.append(
                {
                    "pid": int(info.get("pid") or 0),
                    "name": name,
                    "exe": str(info.get("exe") or ""),
                    "memoryBytes": int(getattr(memory, "rss", 0) or 0),
                    "createTime": float(info.get("create_time") or 0),
                }
            )
            if len(rows) >= max(1, max_items):
                break
        rows.sort(key=lambda row: row["memoryBytes"], reverse=True)
        return rows

    def wait_process(self, target: str, timeout_ms: int = 30000) -> dict[str, Any]:
        value = target.strip()
        if not value.isdigit():
            raise DesktopWorkerError("waiting for a process requires a numeric PID")
        try:
            process = psutil.Process(int(value))
        except psutil.Error as error:
            raise DesktopWorkerError(f"process not found: {value}") from error
        try:
            code = process.wait(timeout=max(0, timeout_ms) / 1000)
            return {"exited": True, "exitCode": int(code) if code is not None else None}
        except psutil.TimeoutExpired:
            return {"exited": False}

    def system_action(self, action: str, times: int = 1) -> None:
        ensure_interactive()
        if not sys.platform.startswith("win"):
            raise DesktopWorkerError("system actions are only supported on Windows")
        user32 = ctypes.windll.user32
        key_up = 0x0002
        volume_up = 0xAF
        volume_down = 0xAE
        volume_mute = 0xAD
        left_win = 0x5B
        key_d = 0x44

        def tap(key: int) -> None:
            user32.keybd_event(key, 0, 0, 0)
            user32.keybd_event(key, 0, key_up, 0)

        if action == "lock":
            if not user32.LockWorkStation():
                raise DesktopWorkerError("failed to lock the workstation")
            return
        if action == "mute":
            tap(volume_mute)
            return
        if action in ("volumeUp", "volumeDown"):
            key = volume_up if action == "volumeUp" else volume_down
            for _ in range(max(1, min(50, int(times)))):
                tap(key)
            return
        if action == "screenOff":
            user32.SendMessageW(0xFFFF, 0x0112, 0xF170, 2)
            return
        if action == "showDesktop":
            user32.keybd_event(left_win, 0, 0, 0)
            tap(key_d)
            user32.keybd_event(left_win, 0, key_up, 0)
            return
        if action == "taskManager":
            subprocess.Popen(
                ["taskmgr.exe"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return
        raise DesktopWorkerError(f"unsupported system action: {action}")

    def _powershell(self, script: str, env_extra: dict[str, str] | None = None) -> str:
        environment = os.environ.copy()
        if env_extra:
            environment.update(env_extra)
        completed = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            text=True,
            timeout=60,
            env=environment,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if completed.returncode != 0:
            detail = (completed.stderr or completed.stdout).strip()
            raise DesktopWorkerError(f"PowerShell failed: {detail}")
        return completed.stdout.strip()

    def environment_info(self) -> dict[str, Any]:
        memory = psutil.virtual_memory()
        disks: list[dict[str, Any]] = []
        for partition in psutil.disk_partitions(all=False):
            try:
                usage = psutil.disk_usage(partition.mountpoint)
            except Exception:
                continue
            disks.append(
                {
                    "device": partition.device,
                    "mountpoint": partition.mountpoint,
                    "filesystem": partition.fstype,
                    "totalBytes": int(usage.total),
                    "freeBytes": int(usage.free),
                    "usedPercent": float(usage.percent),
                }
            )
        return {
            "platform": platform.platform(),
            "system": platform.system(),
            "release": platform.release(),
            "machine": platform.machine(),
            "hostname": platform.node(),
            "user": os.environ.get("USERNAME") or "",
            "elevated": current_process_elevated(),
            "python": platform.python_version(),
            "cpu": {
                "logical": psutil.cpu_count(logical=True) or 0,
                "physical": psutil.cpu_count(logical=False) or 0,
                "percent": psutil.cpu_percent(interval=0.1),
            },
            "memory": {
                "totalBytes": int(memory.total),
                "availableBytes": int(memory.available),
                "usedPercent": float(memory.percent),
            },
            "disks": disks,
            "uptimeSeconds": max(0, int(time.time() - psutil.boot_time())),
        }

    def service_action(
        self,
        action: str,
        name: str = "",
        filter_text: str = "",
        max_items: int = 500,
    ) -> Any:
        if action == "list":
            script = (
                "Get-Service | Select-Object Name,DisplayName,"
                "@{Name='Status';Expression={$_.Status.ToString()}} | ConvertTo-Json -Compress"
            )
            output = self._powershell(script)
            if not output:
                return []
            parsed = json.loads(output)
            rows = parsed if isinstance(parsed, list) else [parsed]
            needle = filter_text.strip().lower()
            filtered = [
                {
                    "name": str(row.get("Name") or ""),
                    "displayName": str(row.get("DisplayName") or ""),
                    "status": str(row.get("Status") or ""),
                }
                for row in rows
                if not needle
                or needle in str(row.get("Name") or "").lower()
                or needle in str(row.get("DisplayName") or "").lower()
            ]
            return filtered[: max(1, int(max_items))]
        service = name.strip()
        if not service:
            raise DesktopWorkerError("service action requires a service name")
        if not re.fullmatch(r"[A-Za-z0-9_.\- ]+", service):
            raise DesktopWorkerError(f"invalid service name: {name}")
        if action not in ("status", "start", "stop", "restart"):
            raise DesktopWorkerError(f"unsupported service action: {action}")
        if action == "restart":
            command = (
                "Restart-Service -Name $env:DINGBANTONGSHI_SERVICE_NAME "
                "-Force -ErrorAction Stop"
            )
        elif action == "start":
            command = "Start-Service -Name $env:DINGBANTONGSHI_SERVICE_NAME -ErrorAction Stop"
        elif action == "stop":
            command = "Stop-Service -Name $env:DINGBANTONGSHI_SERVICE_NAME -Force -ErrorAction Stop"
        else:
            command = "$null = Get-Service -Name $env:DINGBANTONGSHI_SERVICE_NAME -ErrorAction Stop"
        script = (
            f"{command}; "
            "(Get-Service -Name $env:DINGBANTONGSHI_SERVICE_NAME).Status.ToString()"
        )
        status = self._powershell(script, {"DINGBANTONGSHI_SERVICE_NAME": service})
        return {"name": service, "status": status}

    def scheduled_task_action(
        self,
        action: str,
        name: str = "",
        filter_text: str = "",
        command: str = "",
        arguments: str = "",
        start_time: str = "09:00",
        max_items: int = 500,
    ) -> Any:
        if action == "list":
            script = (
                "Get-ScheduledTask | Select-Object TaskName,TaskPath,"
                "@{Name='State';Expression={$_.State.ToString()}} | ConvertTo-Json -Compress"
            )
            output = self._powershell(script)
            if not output:
                return []
            parsed = json.loads(output)
            rows = parsed if isinstance(parsed, list) else [parsed]
            needle = filter_text.strip().lower()
            filtered = [
                {
                    "name": str(row.get("TaskName") or ""),
                    "path": str(row.get("TaskPath") or ""),
                    "state": str(row.get("State") or ""),
                }
                for row in rows
                if not needle
                or needle in str(row.get("TaskName") or "").lower()
                or needle in str(row.get("TaskPath") or "").lower()
            ]
            return filtered[: max(1, int(max_items))]
        task = name.strip()
        if not task:
            raise DesktopWorkerError("scheduled task action requires a task name")
        if action not in ("status", "run", "enable", "disable", "create", "delete"):
            raise DesktopWorkerError(f"unsupported scheduled task action: {action}")
        env = {"DINGBANTONGSHI_TASK_NAME": task}
        if action == "create":
            executable = command.strip()
            if not executable:
                raise DesktopWorkerError("creating a scheduled task requires a command")
            env.update(
                {
                    "DINGBANTONGSHI_TASK_COMMAND": executable,
                    "DINGBANTONGSHI_TASK_ARGUMENTS": arguments,
                    "DINGBANTONGSHI_TASK_TIME": start_time or "09:00",
                }
            )
            script = (
                "$action = New-ScheduledTaskAction -Execute $env:DINGBANTONGSHI_TASK_COMMAND "
                "-Argument $env:DINGBANTONGSHI_TASK_ARGUMENTS; "
                "$trigger = New-ScheduledTaskTrigger -Daily -At $env:DINGBANTONGSHI_TASK_TIME; "
                "Register-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                "-Action $action -Trigger $trigger -Force | Out-Null; "
                "(Get-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME).State.ToString()"
            )
        else:
            commands = {
                "status": (
                    "$null = Get-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                    "-ErrorAction Stop"
                ),
                "run": (
                    "Start-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                    "-ErrorAction Stop"
                ),
                "enable": (
                    "Enable-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                    "-ErrorAction Stop | Out-Null"
                ),
                "disable": (
                    "Disable-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                    "-ErrorAction Stop | Out-Null"
                ),
                "delete": (
                    "Unregister-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME "
                    "-Confirm:$false"
                ),
            }
            command_text = commands[action]
            if action == "delete":
                script = f"{command_text}; 'Deleted'"
            else:
                script = (
                    f"{command_text}; "
                    "(Get-ScheduledTask -TaskName $env:DINGBANTONGSHI_TASK_NAME).State.ToString()"
                )
        status = self._powershell(script, env)
        return {"name": task, "status": status}

    def registry_action(
        self,
        action: str,
        hive: str = "HKCU",
        key: str = "",
        name: str = "",
        value: str = "",
        value_type: str = "string",
    ) -> dict[str, Any]:
        try:
            import winreg
        except ImportError as error:
            raise DesktopWorkerError("the Windows registry is unavailable") from error
        hives = {
            "HKCU": winreg.HKEY_CURRENT_USER,
            "HKLM": winreg.HKEY_LOCAL_MACHINE,
            "HKCR": winreg.HKEY_CLASSES_ROOT,
            "HKU": winreg.HKEY_USERS,
            "HKCC": winreg.HKEY_CURRENT_CONFIG,
        }
        root = hives.get(hive.upper())
        if root is None:
            raise DesktopWorkerError(f"unsupported registry hive: {hive}")
        key_path = key.strip()
        if not key_path:
            raise DesktopWorkerError("registry key must not be empty")
        types = {
            "string": winreg.REG_SZ,
            "expandString": winreg.REG_EXPAND_SZ,
            "dword": winreg.REG_DWORD,
            "qword": winreg.REG_QWORD,
            "multiString": winreg.REG_MULTI_SZ,
        }
        names = {winreg.REG_SZ: "string", winreg.REG_EXPAND_SZ: "expandString"}
        names.update(
            {
                winreg.REG_DWORD: "dword",
                winreg.REG_QWORD: "qword",
                winreg.REG_MULTI_SZ: "multiString",
                winreg.REG_BINARY: "binary",
            }
        )
        try:
            if action == "read":
                with winreg.OpenKey(root, key_path, 0, winreg.KEY_READ) as handle:
                    raw, kind = winreg.QueryValueEx(handle, name)
                return {
                    "name": name,
                    "value": raw if not isinstance(raw, bytes) else raw.hex(),
                    "type": names.get(kind, str(kind)),
                }
            if action == "list":
                values: list[dict[str, Any]] = []
                subkeys: list[str] = []
                with winreg.OpenKey(root, key_path, 0, winreg.KEY_READ) as handle:
                    index = 0
                    while True:
                        try:
                            value_name, raw, kind = winreg.EnumValue(handle, index)
                        except OSError:
                            break
                        values.append(
                            {
                                "name": value_name,
                                "value": raw if not isinstance(raw, bytes) else raw.hex(),
                                "type": names.get(kind, str(kind)),
                            }
                        )
                        index += 1
                    index = 0
                    while True:
                        try:
                            subkeys.append(winreg.EnumKey(handle, index))
                        except OSError:
                            break
                        index += 1
                return {"key": key_path, "values": values, "subkeys": subkeys}
            if action == "write":
                if not name.strip():
                    raise DesktopWorkerError("registry write requires a value name")
                kind = types.get(value_type)
                if kind is None:
                    raise DesktopWorkerError(f"unsupported registry value type: {value_type}")
                raw: Any
                if kind == winreg.REG_DWORD:
                    raw = int(value)
                elif kind == winreg.REG_QWORD:
                    raw = int(value)
                elif kind == winreg.REG_MULTI_SZ:
                    raw = [item for item in value.split("\n") if item]
                else:
                    raw = value
                with winreg.CreateKeyEx(
                    root, key_path, 0, winreg.KEY_SET_VALUE
                ) as handle:
                    winreg.SetValueEx(handle, name, 0, kind, raw)
                return {"key": key_path, "name": name, "written": True}
            if action == "delete":
                if not name.strip():
                    raise DesktopWorkerError("registry delete requires a value name")
                with winreg.OpenKey(root, key_path, 0, winreg.KEY_SET_VALUE) as handle:
                    winreg.DeleteValue(handle, name)
                return {"key": key_path, "name": name, "deleted": True}
            raise DesktopWorkerError(f"unsupported registry action: {action}")
        except FileNotFoundError as error:
            raise DesktopWorkerError(f"registry key not found: {key_path}") from error
        except OSError as error:
            raise DesktopWorkerError(f"registry operation failed: {error}") from error

    def power_action(
        self,
        action: str,
        delay_seconds: int = 60,
        force: bool = False,
    ) -> dict[str, Any]:
        if action == "sleep":
            if not ctypes.windll.powrprof.SetSuspendState(0, 1, 0):
                raise DesktopWorkerError("the system refused to sleep")
            return {"action": action, "status": "sleeping"}
        if action == "hibernate":
            completed = subprocess.run(
                ["shutdown.exe", "/h"],
                capture_output=True,
                text=True,
                timeout=30,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        elif action in ("shutdown", "restart", "abort"):
            args = ["shutdown.exe"]
            if action == "shutdown":
                args += ["/s", "/t", str(max(0, min(86400, int(delay_seconds))))]
            elif action == "restart":
                args += ["/r", "/t", str(max(0, min(86400, int(delay_seconds))))]
            else:
                args.append("/a")
            if force and action in ("shutdown", "restart"):
                args.append("/f")
            completed = subprocess.run(
                args,
                capture_output=True,
                text=True,
                timeout=30,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        else:
            raise DesktopWorkerError(f"unsupported power action: {action}")
        output = (completed.stdout or completed.stderr or "").strip()
        result: dict[str, Any] = {
            "action": action,
            "status": "aborted" if action == "abort" else "scheduled",
            "exitCode": int(completed.returncode),
        }
        if output:
            result["output"] = output
        return result

    def screen_info(self) -> dict[str, Any]:
        return screen_info()

    def close(self) -> None:
        # Desktop is stateless; kept for a uniform worker lifecycle.
        return None


def environment_summary() -> dict[str, Any]:
    return {
        "python": platform.python_version(),
        "pywinauto": pywinauto_version(),
        "dpi": current_dpi(),
        "dpi_scale_percent": dpi_scale_percent(),
        "dpi_awareness": DPI_AWARENESS,
        "elevated": current_process_elevated(),
        "screen": screen_info(),
    }
