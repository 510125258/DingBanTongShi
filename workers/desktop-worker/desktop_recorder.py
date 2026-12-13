"""Windows desktop recorder based on UIA element inspection.

The recorder captures clicks, double/right clicks, typing, shortcuts, wheel
scrolling and drags, resolves clicked controls to stable UIA targets, and turns
the events into readable workflow steps that can be replayed by the engine.
"""

from __future__ import annotations

import ctypes
import sys
import threading
import time
from ctypes import wintypes
from dataclasses import dataclass
from typing import Any, Callable

import win32api
import win32gui
from pywinauto.uia_defines import IUIA, get_elem_interface
from pywinauto.uia_element_info import UIAElementInfo
from pywinauto.win32_hooks import HOOKCB, MSLLHOOKSTRUCT, Hook, KeyboardEvent, MouseEvent


def element_target(info: Any) -> str | None:
    """Build ordered UIA strategies from the control attributes users can understand."""
    automation_id = getattr(info, "automation_id", None)
    control_type = getattr(info, "control_type", None)
    name = getattr(info, "name", None)
    strategies: list[str] = []
    if control_type in {"ListItem", "DataItem", "TreeItem"} and name:
        # Explorer assigns index-like auto ids ("0", "1") to rows; the row name
        # is stable across sessions while the index is not.
        strategies.append(f"control_type={control_type};name={name}")
    if automation_id and control_type not in {"ListItem", "DataItem", "TreeItem"}:
        strategies.append(f"auto_id={automation_id}")
    if control_type and name:
        strategies.append(f"control_type={control_type};name={name}")
    if name:
        strategies.append(str(name))
    if control_type and not name:
        strategies.append(f"control_type={control_type}")
    seen: set[str] = set()
    ordered = [item for item in strategies if not (item in seen or seen.add(item))]
    return "||".join(ordered) if ordered else None


def resolve_click_target(info: Any) -> str | None:
    """Prefer the containing list row when a click lands on a property cell.

    Explorer's details view exposes each column as an Edit such as
    ``auto_id=System.DateModified``. Recording that cell makes the workflow
    ambiguous, so walk up to the ListItem/DataItem/TreeItem that owns it.
    """
    target = element_target(info)
    automation_id = str(getattr(info, "automation_id", "") or "")
    class_name = str(getattr(info, "class_name", "") or "")
    if class_name == "UIProperty" or automation_id.startswith("System."):
        current = getattr(info, "parent", None)
        while current is not None:
            if str(getattr(current, "control_type", "") or "") in {
                "ListItem",
                "DataItem",
                "TreeItem",
            }:
                parent_target = element_target(current)
                if parent_target:
                    return parent_target
            current = getattr(current, "parent", None)
    return target


def window_rect_at(x: int, y: int) -> tuple[int, int, int, int] | None:
    try:
        hwnd = win32gui.WindowFromPoint((x, y))
        root = win32gui.GetAncestor(hwnd, 2) or hwnd  # GA_ROOT
        left, top, right, bottom = win32gui.GetWindowRect(root)
        return int(left), int(top), int(right), int(bottom)
    except Exception:  # noqa: BLE001 - window can disappear between calls
        return None


def is_generic_click(info: Any) -> bool:
    """True when the clicked element has no stable UIA identity of its own."""
    control_type = str(getattr(info, "control_type", "") or "")
    name = str(getattr(info, "name", "") or "")
    automation_id = str(getattr(info, "automation_id", "") or "")
    if automation_id:
        return False
    if control_type in {"Pane", "Custom", "Group", "Image", "Window", "Document"}:
        return not name
    return not name


def coordinate_target(x: int, y: int, rect: tuple[int, int, int, int]) -> str:
    return f"@{x - rect[0]},{y - rect[1]}"


IMAGE_ANCHOR_SIZE = (96, 48)
IMAGE_ANCHOR_THRESHOLD = 0.92
IMAGE_ANCHOR_MIN_STDDEV = 5.0


def capture_image_anchor(x: int, y: int, rect: tuple[int, int, int, int]) -> str | None:
    """Crop a small, non-blank region around the click as an image data URL.

    Blank or nearly uniform crops match everywhere and would mislead replays,
    so they are skipped and the recorded coordinate remains the fallback.
    """
    try:
        import base64
        import io

        from PIL import ImageGrab, ImageStat
    except ImportError:
        return None

    width, height = IMAGE_ANCHOR_SIZE
    left = max(rect[0], x - width // 2)
    top = max(rect[1], y - height // 2)
    right = min(rect[2], left + width)
    bottom = min(rect[3], top + height)
    if right - left < 16 or bottom - top < 16:
        return None
    for attempt in range(2):
        try:
            image = ImageGrab.grab(bbox=(left, top, right, bottom), all_screens=True)
            if ImageStat.Stat(image.convert("L")).stddev[0] >= IMAGE_ANCHOR_MIN_STDDEV:
                buffer = io.BytesIO()
                image.save(buffer, format="PNG")
                encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
                return f"data:image/png;base64,{encoded}"
        except Exception:  # noqa: BLE001 - capture can fail on locked/secure desktops
            pass
        if attempt == 0:
            time.sleep(0.05)
    return None


def anchor_target(
    image_url: str | None,
    x: int,
    y: int,
    rect: tuple[int, int, int, int],
) -> str:
    relative = coordinate_target(x, y, rect)
    if image_url:
        return f"image@{IMAGE_ANCHOR_THRESHOLD}={image_url} || {relative}"
    return relative


def window_title_at(x: int, y: int) -> str:
    try:
        top = UIAElementInfo.top_from_point(x, y)
        return str(top.name or "")
    except Exception:  # noqa: BLE001 - element inspection can fail at any layer
        return ""


def foreground_window_title() -> str:
    try:
        handle = win32gui.GetForegroundWindow()
        if not handle:
            return ""
        return str(win32gui.GetWindowText(handle) or "")
    except Exception:  # noqa: BLE001 - the window can disappear between calls
        return ""


def toggle_state(info: Any) -> bool | None:
    """Read the post-click TogglePattern state for checkboxes and radio buttons."""
    try:
        toggle = get_elem_interface(info.element, "Toggle")
        state = int(toggle.CurrentToggleState)
    except Exception:  # noqa: BLE001 - most controls do not expose TogglePattern
        return None
    if state == 1:
        return True
    if state == 0:
        return False
    return None


def _is_select_all(event: dict[str, Any]) -> bool:
    return event.get("kind") == "desktop.keys" and str(event.get("keys", "")).lower() == "ctrl+a"


def _window_key(title: Any) -> str:
    return str(title or "").strip().strip("*").strip()


def _same_type_field(left: dict[str, Any], right: dict[str, Any]) -> bool:
    return (
        left.get("kind") == "desktop.type"
        and right.get("kind") == "desktop.type"
        and bool(left.get("target"))
        and left.get("target") == right.get("target")
        and bool(left.get("window"))
        and bool(right.get("window"))
    )


def clean_events(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove input steps that are fully replaced by a later Ctrl+A + input."""
    cleaned = [dict(event) for event in events]

    changed = True
    while changed:
        changed = False
        for index, event in enumerate(cleaned):
            if not _is_select_all(event) or index == 0 or index + 1 >= len(cleaned):
                continue
            if _same_type_field(cleaned[index - 1], cleaned[index + 1]):
                del cleaned[index - 1]
                changed = True
                break

    merged: list[dict[str, Any]] = []
    for event in cleaned:
        if (
            merged
            and event.get("kind") == "desktop.window"
            and merged[-1].get("kind") == "desktop.type"
            and _window_key(event.get("title")) == _window_key(merged[-1].get("window"))
        ):
            # Title updates ("*untitled - Notepad") during typing are not a
            # window switch and must not split the input step.
            continue
        if merged and event.get("kind") == "desktop.type" and _same_type_field(merged[-1], event):
            # Focus polling can split one typing session into several deltas;
            # keep the full text instead of the last fragment.
            merged[-1] = {
                **event,
                "value": str(merged[-1].get("value", "")) + str(event.get("value", "")),
            }
            continue
        merged.append(event)

    result: list[dict[str, Any]] = []
    for event in merged:
        if result and _is_select_all(event) and _is_select_all(result[-1]):
            continue
        result.append(event)
    return result


DOUBLE_CLICK_SECONDS = 0.5
DOUBLE_CLICK_DISTANCE = 8


def is_double_click(
    previous: dict[str, Any] | None,
    previous_time: float,
    now: float,
    x: int,
    y: int,
) -> bool:
    if not previous or now - previous_time > DOUBLE_CLICK_SECONDS:
        return False
    return (
        abs(x - int(previous.get("x", 0))) <= DOUBLE_CLICK_DISTANCE
        and abs(y - int(previous.get("y", 0))) <= DOUBLE_CLICK_DISTANCE
    )


def describe_event(event: dict[str, Any]) -> str:
    kind = event.get("kind")
    if kind == "desktop.click":
        label = event.get("label") or event.get("target", "")
        return f"在「{event.get('window', '')}」点击「{label}」"
    if kind == "desktop.doubleClick":
        label = event.get("label") or event.get("target", "")
        return f"在「{event.get('window', '')}」双击「{label}」"
    if kind == "desktop.rightClick":
        label = event.get("label") or event.get("target", "")
        return f"在「{event.get('window', '')}」右键点击「{label}」"
    if kind == "desktop.toggle":
        label = event.get("label") or event.get("target", "")
        action = "勾选" if event.get("checked") else "取消勾选"
        return f"在「{event.get('window', '')}」{action}「{label}」"
    if kind == "desktop.scroll":
        delta = int(event.get("delta", 0))
        direction = "向上" if delta > 0 else "向下"
        return f"在「{event.get('window', '')}」{direction}滚动 {abs(delta)} 格"
    if kind == "desktop.drag":
        label = event.get("label") or event.get("target", "")
        return f"在「{event.get('window', '')}」拖动「{label}」"
    if kind == "desktop.type":
        return f"在「{event.get('window', '')}」输入文字"
    if kind == "desktop.keys":
        label = event.get("label") or event.get("keys", "")
        window = event.get("window", "")
        return f"在「{window}」按「{label}」" if window else f"按「{label}」"
    if kind == "desktop.window":
        return f"切换到「{event.get('title', '')}」窗口"
    return "未知操作"


def to_workflow(events: list[dict[str, Any]], name: str = "录制的新任务") -> dict[str, Any]:
    nodes: list[dict[str, Any]] = []

    for index, event in enumerate(clean_events(events)):
        kind = event.get("kind")
        if kind in ("desktop.click", "desktop.doubleClick", "desktop.rightClick"):
            node_type = kind
            title = describe_event(event)
            params = {"target": event.get("target"), "window": event.get("window")}
        elif kind == "desktop.toggle":
            node_type = "desktop.toggle"
            title = describe_event(event)
            params = {
                "target": event.get("target"),
                "window": event.get("window"),
                "checked": bool(event.get("checked")),
            }
        elif kind == "desktop.scroll":
            node_type = "desktop.scroll"
            title = describe_event(event)
            params = {
                "target": event.get("target"),
                "window": event.get("window"),
                "delta": int(event.get("delta", 0)),
            }
        elif kind == "desktop.drag":
            node_type = "desktop.drag"
            title = describe_event(event)
            params = {
                "target": event.get("target"),
                "window": event.get("window"),
                "dx": int(event.get("dx", 0)),
                "dy": int(event.get("dy", 0)),
            }
        elif kind == "desktop.type":
            node_type = "desktop.type"
            title = describe_event(event)
            params = {
                "target": event.get("target"),
                "value": event.get("value", ""),
                "window": event.get("window"),
            }
        elif kind == "desktop.keys":
            node_type = "desktop.keys"
            title = describe_event(event)
            params = {"keys": event.get("keys", "")}
            if event.get("window"):
                params["window"] = event.get("window")
        elif kind == "desktop.window":
            node_type = "desktop.window"
            title = describe_event(event)
            params = {"action": "focus", "title": event.get("title")}
        else:
            continue

        nodes.append(
            {
                "id": f"step-{index + 1}",
                "type": node_type,
                "title": title,
                "params": params,
            }
        )

    return {
        "schemaVersion": "0.1",
        "workflowId": f"desktop-recorded-{int(time.time() * 1000)}",
        "name": name,
        "description": "由 顶班同事 桌面录制器生成",
        "nodes": nodes,
        "edges": [
            {"from": nodes[index]["id"], "to": nodes[index + 1]["id"]}
            for index in range(len(nodes) - 1)
        ],
    }


@dataclass
class FocusSnapshot:
    signature: tuple[Any, ...]
    target: str
    window: str
    label: str
    text: str | None
    password: bool


def _window_title_for(info: Any) -> str:
    """Return the nearest named Window ancestor, not the desktop root."""
    current = info
    try:
        while current is not None:
            if str(getattr(current, "control_type", "") or "") == "Window" and getattr(
                current, "name", ""
            ):
                return str(current.name)
            current = current.parent
    except Exception:  # noqa: BLE001 - UIA tree can change while walking
        pass
    return ""


MODIFIER_KEYS = {
    "lcontrol": "ctrl",
    "rcontrol": "ctrl",
    "control": "ctrl",
    "lmenu": "alt",
    "rmenu": "alt",
    "menu": "alt",
    "lshift": "shift",
    "rshift": "shift",
    "shift": "shift",
    "lwin": "win",
    "rwin": "win",
    "win": "win",
}
STANDALONE_KEYS = {
    "enter",
    "tab",
    "esc",
    "delete",
    *{f"f{index}" for index in range(1, 13)},
}
CLIPBOARD_SHORTCUTS = {("ctrl", "c"), ("ctrl", "v"), ("ctrl", "x")}
KEY_LABELS = {
    "enter": "Enter",
    "tab": "Tab",
    "esc": "Esc",
    "delete": "Delete",
    "insert": "Insert",
    "home": "Home",
    "end": "End",
    "pageup": "PageUp",
    "pagedown": "PageDown",
    "up": "↑",
    "down": "↓",
    "left": "←",
    "right": "→",
    "space": "Space",
}


def normalize_key_name(value: Any) -> str:
    key = str(value or "").strip().lower()
    if key == "return":
        return "enter"
    if key == "escape":
        return "esc"
    return MODIFIER_KEYS.get(key, key)


def _shortcut_key(current_key: Any, pressed_keys: list[Any] | None) -> tuple[list[str], str] | None:
    key = normalize_key_name(current_key)
    if not key or key in ("ctrl", "alt", "shift", "win"):
        return None

    modifiers: list[str] = []
    for raw in pressed_keys or []:
        modifier = MODIFIER_KEYS.get(str(raw).strip().lower())
        if modifier and modifier not in modifiers:
            modifiers.append(modifier)

    ordered = [item for item in ("ctrl", "alt", "shift", "win") if item in modifiers]
    if "win" in ordered:
        return None
    if not ({"ctrl", "alt"} & set(ordered)) and key not in STANDALONE_KEYS:
        return None
    if ("ctrl", key) in CLIPBOARD_SHORTCUTS:
        return None
    return ordered, key


def format_shortcut(modifiers: list[str], key: str) -> str:
    labels = {"ctrl": "Ctrl", "alt": "Alt", "shift": "Shift", "win": "Win"}
    parts = [labels[item] for item in modifiers]
    parts.append(KEY_LABELS.get(key, key.upper() if len(key) == 1 else key))
    return "+".join(parts)


def shortcut_string(modifiers: list[str], key: str) -> str:
    return "+".join([*modifiers, key])


def focused_window_title() -> str:
    try:
        element = IUIA().iuia.GetFocusedElement()
        if element is None:
            return ""
        return _window_title_for(UIAElementInfo(element))
    except Exception:  # noqa: BLE001 - focus can vanish
        return ""


def _read_control_text(info: Any) -> str | None:
    try:
        value = get_elem_interface(info.element, "Value")
        current = value.CurrentValue
        if current is not None:
            return str(current)
    except Exception:  # noqa: BLE001 - control may not expose ValuePattern
        pass
    try:
        text = get_elem_interface(info.element, "Text")
        current = text.DocumentRange.GetText(-1)
        if current is not None:
            return str(current)
    except Exception:  # noqa: BLE001 - control may not expose TextPattern
        pass
    return None


class TypingCapture:
    """Turn focused-control value changes into one desktop.type step per field."""

    def __init__(self) -> None:
        self._previous_signature: tuple[Any, ...] | None = None
        self._previous_last = ""
        self._reset()

    def _reset(self) -> None:
        self.signature: tuple[Any, ...] | None = None
        self.target = ""
        self.window = ""
        self.label = ""
        self.baseline = ""
        self.last = ""
        self.password = False

    def _capture_focus(self) -> FocusSnapshot | None:
        try:
            element = IUIA().iuia.GetFocusedElement()
            if element is None:
                return None
            info = UIAElementInfo(element)
            target = element_target(info)
            window = _window_title_for(info)
            if not target or not window:
                return None
            if window.casefold().startswith("dingbantongshi"):
                return None
            try:
                password = bool(info.element.CurrentIsPassword)
            except Exception:  # noqa: BLE001 - not every provider exposes the property
                password = False
            runtime_id = info.runtime_id
            try:
                signature = (info.process_id, tuple(runtime_id))
            except TypeError:
                signature = (info.process_id, runtime_id)
            return FocusSnapshot(
                signature=signature,
                target=target,
                window=window,
                label=str(getattr(info, "name", "") or ""),
                text=None if password else _read_control_text(info),
                password=password,
            )
        except Exception:  # noqa: BLE001 - focus can vanish between calls
            return None

    def _start(self, snapshot: FocusSnapshot) -> None:
        self.signature = snapshot.signature
        self.target = snapshot.target
        self.window = snapshot.window
        self.label = snapshot.label
        baseline = snapshot.text or ""
        # Typing can begin before the first poll after a flushed action. If the
        # same field was already active, the last known value is the real
        # baseline so the delta keeps the first characters.
        if (
            self._previous_signature == snapshot.signature
            and baseline.startswith(self._previous_last)
            and self._previous_last
        ):
            baseline = self._previous_last
        self.baseline = baseline
        self.last = snapshot.text if snapshot.text is not None else baseline
        self.password = snapshot.password

    def poll(self) -> list[dict[str, Any]]:
        snapshot = self._capture_focus()
        if snapshot is None:
            # UIA can fail transiently while the user types; do not split one
            # typing session into fragments on a single failed focus read.
            return []
        if self.signature != snapshot.signature:
            flushed = self.flush()
            self._start(snapshot)
            return flushed
        if not snapshot.password and snapshot.text is not None:
            self.last = snapshot.text
        return []

    def flush(self) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        value = typed_value(self.baseline, self.last)
        if self.target and self.window and not self.password and value:
            events.append(
                {
                    "kind": "desktop.type",
                    "target": self.target,
                    "value": value,
                    "window": self.window,
                    "label": self.label,
                }
            )
        if self.signature is not None:
            self._previous_signature = self.signature
            self._previous_last = self.last
        self._reset()
        return events


def typed_value(baseline: str, final: str) -> str:
    """Return the text the user added to a prefilled field.

    The recorder observes the field value, not individual keystrokes. Replaying
    the whole final value would duplicate pre-existing text, so record only the
    appended suffix when typing continues at the end of the field.
    """
    if baseline and final.startswith(baseline):
        return final[len(baseline) :]
    return final


class WheelRecorder:
    """Capture WM_MOUSEWHEEL deltas, which pywinauto's hook discards."""

    WH_MOUSE_LL = 14
    WM_MOUSEWHEEL = 0x020A
    WM_MOUSEHWHEEL = 0x020E
    WM_QUIT = 0x0012
    HOOKPROC = ctypes.CFUNCTYPE(
        ctypes.c_ssize_t,
        ctypes.c_int,
        ctypes.c_uint,
        ctypes.c_ssize_t,
    )

    def __init__(self, on_wheel: Callable[[int, int, int, bool], None]) -> None:
        self.on_wheel = on_wheel
        self.thread: threading.Thread | None = None
        self.thread_id = 0
        self.hook_id: int | None = None
        self.proc: Any = None
        self.ready = threading.Event()

    def start(self) -> None:
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        self.ready.wait(2)

    def stop(self) -> None:
        if self.thread_id:
            ctypes.windll.user32.PostThreadMessageW(self.thread_id, self.WM_QUIT, 0, 0)
        if self.thread:
            self.thread.join(timeout=2)

    def _run(self) -> None:
        user32 = ctypes.windll.user32
        user32.SetWindowsHookExW.restype = ctypes.c_void_p
        user32.CallNextHookEx.restype = ctypes.c_ssize_t
        self.thread_id = win32api.GetCurrentThreadId()
        self.proc = HOOKCB(self._handle)
        self.hook_id = user32.SetWindowsHookExW(
            self.WH_MOUSE_LL,
            self.proc,
            win32api.GetModuleHandle(None),
            0,
        )
        self.ready.set()
        message = wintypes.MSG()
        try:
            while user32.GetMessageW(ctypes.byref(message), 0, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(message))
                user32.DispatchMessageW(ctypes.byref(message))
        finally:
            if self.hook_id:
                user32.UnhookWindowsHookEx(self.hook_id)

    def _handle(self, ncode: int, wparam: int, lparam: int) -> int:
        user32 = ctypes.windll.user32
        if ncode == 0 and wparam in (self.WM_MOUSEWHEEL, self.WM_MOUSEHWHEEL):
            data = MSLLHOOKSTRUCT.from_address(lparam)
            delta = ctypes.c_short((data.mouseData >> 16) & 0xFFFF).value
            self.on_wheel(
                int(data.pt.x),
                int(data.pt.y),
                int(delta),
                wparam == self.WM_MOUSEHWHEEL,
            )
        return int(user32.CallNextHookEx(None, ncode, wparam, lparam))


PICK_IGNORE_PREFIXES = ("顶班同事", "dingbantongshi", "dingbantongshi")


def pick_control(
    timeout_seconds: float = 60.0,
    ignore_prefixes: tuple[str, ...] = PICK_IGNORE_PREFIXES,
    window_title: str | None = None,
) -> dict[str, Any]:
    """Wait for the next left click and return the UIA control under the cursor.

    The browser picker can capture clicks inside the embedded page; desktop
    controls belong to other native windows, so the equivalent is a global
    one-shot mouse hook that resolves the clicked point through UIA.
    """
    hook = Hook()
    result: dict[str, Any] = {}
    done = threading.Event()

    def finish(payload: dict[str, Any]) -> None:
        if done.is_set():
            return
        result.update(payload)
        done.set()
        hook.stop()

    def on_event(args: Any) -> None:
        if done.is_set():
            return
        if isinstance(args, KeyboardEvent):
            if args.event_type == "key down" and normalize_key_name(args.current_key) == "esc":
                finish({"ok": False, "error": "cancelled"})
            return
        if not isinstance(args, MouseEvent):
            return
        if args.current_key != "LButton" or args.event_type != "key up":
            return
        x = int(args.mouse_x or 0)
        y = int(args.mouse_y or 0)
        window = window_title_at(x, y)
        if not window:
            return
        if any(window.casefold().startswith(prefix.casefold()) for prefix in ignore_prefixes):
            return
        expected_window = (window_title or "").strip()
        if expected_window and expected_window.casefold() not in window.casefold():
            return
        try:
            info = UIAElementInfo.from_point(x, y)
        except Exception as error:  # noqa: BLE001 - element may vanish
            finish({"ok": False, "error": f"failed to inspect the clicked control: {error}"})
            return
        target = resolve_click_target(info)
        label = str(getattr(info, "name", "") or "")
        if is_generic_click(info):
            rect = window_rect_at(x, y)
            if rect is not None:
                target = anchor_target(capture_image_anchor(x, y, rect), x, y, rect)
                label = label or "image anchor"
        finish(
            {
                "ok": True,
                "window": window,
                "target": target,
                "label": label,
                "control_type": str(getattr(info, "control_type", "") or ""),
                "name": str(getattr(info, "name", "") or ""),
                "automation_id": str(getattr(info, "automation_id", "") or ""),
                "class_name": str(getattr(info, "class_name", "") or ""),
                "x": x,
                "y": y,
            }
        )

    hook.handler = on_event
    hook_thread = threading.Thread(
        target=lambda: hook.hook(keyboard=True, mouse=True),
        daemon=True,
    )
    hook_thread.start()
    deadline = time.time() + max(1.0, timeout_seconds)
    while not done.is_set() and time.time() < deadline:
        time.sleep(0.05)
    if not done.is_set():
        hook.stop()
        result = {"ok": False, "error": "timeout"}
    hook_thread.join(timeout=2)
    return result


def record(
    callback: Callable[[dict[str, Any]], None] | None = None,
    min_click_interval: float = 0.35,
    stop_on_stdin: bool = False,
    on_ready: Callable[[], None] | None = None,
) -> list[dict[str, Any]]:
    """Record clicks and typing until Ctrl+Shift+F12 or a line on stdin."""
    events: list[dict[str, Any]] = []
    hook = Hook()
    last_click = 0.0
    last_click_event: dict[str, Any] | None = None
    last_click_time = 0.0
    down_keys: set[str] = set()
    typing = TypingCapture()
    event_lock = threading.RLock()
    stop_poll = threading.Event()
    stop_requested = threading.Event()
    last_scroll_event: dict[str, Any] | None = None
    last_scroll_time = 0.0
    drag_start: dict[str, Any] | None = None

    def emit_locked(event: dict[str, Any]) -> None:
        events.append(event)
        if callback is not None:
            callback(event)

    def flush_before_action_locked() -> None:
        events = typing.poll()
        for event in events:
            emit_locked(event)
        # If focus changed, poll already flushed the old field and started the
        # new one. Do not reset the new baseline by flushing it immediately.
        if not events:
            for event in typing.flush():
                emit_locked(event)

    def flush_final_locked() -> None:
        for event in typing.poll():
            emit_locked(event)
        for event in typing.flush():
            emit_locked(event)

    def handle_wheel(x: int, y: int, raw_delta: int, horizontal: bool) -> None:
        nonlocal last_scroll_event, last_scroll_time
        if horizontal or raw_delta == 0:
            return
        notches = int(raw_delta / 120) if abs(raw_delta) >= 120 else (1 if raw_delta > 0 else -1)
        if notches == 0:
            return
        try:
            info = UIAElementInfo.from_point(x, y)
        except Exception:  # noqa: BLE001 - point may leave the UIA tree
            return
        target = resolve_click_target(info)
        window = window_title_at(x, y)
        if not target or not window or window.casefold().startswith("dingbantongshi"):
            return
        label = str(getattr(info, "name", "") or "")
        now = time.time()
        with event_lock:
            if (
                last_scroll_event is not None
                and events
                and events[-1] is last_scroll_event
                and now - last_scroll_time < 0.6
                and last_scroll_event.get("target") == target
                and last_scroll_event.get("window") == window
            ):
                last_scroll_event["delta"] = int(last_scroll_event.get("delta", 0)) + notches
            else:
                flush_before_action_locked()
                event = {
                    "kind": "desktop.scroll",
                    "target": target,
                    "window": window,
                    "delta": notches,
                    "label": label,
                }
                emit_locked(event)
                last_scroll_event = event
            last_scroll_time = now

    def on_event(args: Any) -> None:
        nonlocal last_click, last_click_event, last_click_time, drag_start

        if isinstance(args, KeyboardEvent):
            pressed = args.pressed_key or []
            key = normalize_key_name(args.current_key)
            if args.event_type == "key up":
                down_keys.discard(key)
                return
            if args.event_type != "key down":
                return
            if args.current_key == "F12" and "Lcontrol" in pressed and "Lshift" in pressed:
                stop_requested.set()
                hook.stop()
                return
            if key in down_keys:
                return
            down_keys.add(key)
            if key in ("ctrl", "alt", "shift", "win"):
                return

            shortcut = _shortcut_key(args.current_key, pressed)
            if shortcut is None:
                return
            modifiers, shortcut_key = shortcut
            window = focused_window_title()
            if window.casefold().startswith("dingbantongshi"):
                return
            event = {
                "kind": "desktop.keys",
                "keys": shortcut_string(modifiers, shortcut_key),
                "label": format_shortcut(modifiers, shortcut_key),
                "window": window,
            }
            with event_lock:
                flush_before_action_locked()
                emit_locked(event)
            return

        if not isinstance(args, MouseEvent):
            return

        now = time.time()
        x = int(args.mouse_x or 0)
        y = int(args.mouse_y or 0)

        if args.current_key == "RButton" and args.event_type == "key down":
            with event_lock:
                flush_before_action_locked()
            try:
                info = UIAElementInfo.from_point(x, y)
            except Exception:  # noqa: BLE001 - context menu may close instantly
                return
            target = resolve_click_target(info)
            label = str(getattr(info, "name", "") or "")
            window = window_title_at(x, y)
            if is_generic_click(info):
                rect = window_rect_at(x, y)
                if rect is not None:
                    target = anchor_target(capture_image_anchor(x, y, rect), x, y, rect)
                    label = "图像锚点" if target.startswith("image@") else f"坐标 {target[1:]}"
            if not target or not window or window.casefold().startswith("dingbantongshi"):
                return
            event = {
                "kind": "desktop.rightClick",
                "target": target,
                "label": label,
                "window": window,
                "x": x,
                "y": y,
            }
            with event_lock:
                emit_locked(event)
            return

        if args.current_key == "LButton" and args.event_type == "key up":
            if drag_start is not None:
                dx = x - int(drag_start.get("x", x))
                dy = y - int(drag_start.get("y", y))
                if abs(dx) > 6 or abs(dy) > 6:
                    with event_lock:
                        if events and events[-1] is drag_start.get("event"):
                            events[-1] = {
                                **events[-1],
                                "kind": "desktop.drag",
                                "dx": dx,
                                "dy": dy,
                            }
                            last_click_event = None
                drag_start = None
            return

        if args.current_key != "LButton" or args.event_type != "key down":
            return

        if is_double_click(last_click_event, last_click_time, now, x, y):
            with event_lock:
                if events and events[-1] is last_click_event:
                    events[-1] = {
                        **events[-1],
                        "kind": "desktop.doubleClick",
                    }
            last_click_event = None
            last_click_time = 0.0
            last_click = now
            drag_start = None
            return

        if now - last_click < min_click_interval:
            return
        last_click = now

        with event_lock:
            flush_before_action_locked()
        try:
            info = UIAElementInfo.from_point(x, y)
        except Exception:  # noqa: BLE001 - element inspection can fail at any layer
            return

        target = resolve_click_target(info)
        window = window_title_at(x, y)
        label = str(getattr(info, "name", "") or "")
        control_type = str(getattr(info, "control_type", "") or "")
        if is_generic_click(info):
            rect = window_rect_at(x, y)
            if rect is not None:
                target = anchor_target(capture_image_anchor(x, y, rect), x, y, rect)
                label = "图像锚点" if target.startswith("image@") else f"坐标 {target[1:]}"
        if not target or not window:
            return
        if window.casefold().startswith("dingbantongshi"):
            return

        checked = toggle_state(info) if control_type in ("CheckBox", "RadioButton") else None
        event = {
            "kind": "desktop.toggle" if checked is not None else "desktop.click",
            "target": target,
            "label": label,
            "window": window,
            "x": x,
            "y": y,
        }
        if checked is not None:
            event["checked"] = checked
        with event_lock:
            emit_locked(event)
        last_click_event = event
        last_click_time = now
        drag_start = {"event": event, "x": x, "y": y, "time": now}

    def poll_typing() -> None:
        try:
            import comtypes

            comtypes.CoInitialize()
        except Exception:  # noqa: BLE001 - COM may already be initialized
            comtypes = None  # type: ignore[assignment]
        try:
            while not stop_poll.wait(0.2):
                with event_lock:
                    for event in typing.poll():
                        emit_locked(event)
        finally:
            if comtypes is not None:
                try:
                    comtypes.CoUninitialize()
                except Exception:  # noqa: BLE001 - best-effort cleanup
                    pass

    hook.handler = on_event
    try:
        typing.poll()
    except Exception:  # noqa: BLE001 - baseline is best-effort
        pass
    threading.Thread(target=poll_typing, daemon=True).start()

    last_foreground = {"title": foreground_window_title()}

    def poll_foreground() -> None:
        while not stop_poll.wait(0.25):
            title = foreground_window_title()
            if not title or title.casefold().startswith("dingbantongshi"):
                continue
            if title == last_foreground["title"]:
                continue
            last_foreground["title"] = title
            with event_lock:
                if events and (
                    events[-1].get("window") == title or events[-1].get("title") == title
                ):
                    continue
                flush_before_action_locked()
                emit_locked({"kind": "desktop.window", "title": title})

    threading.Thread(target=poll_foreground, daemon=True).start()

    if stop_on_stdin:

        def watch_stdin() -> None:
            try:
                sys.stdin.readline()
            except Exception:  # noqa: BLE001 - stdin may close during shutdown
                pass
            finally:
                stop_requested.set()
                hook.stop()

        threading.Thread(target=watch_stdin, daemon=True).start()

    wheel_recorder = WheelRecorder(handle_wheel)
    wheel_recorder.start()
    hook_thread = threading.Thread(
        target=lambda: hook.hook(keyboard=True, mouse=True),
        daemon=True,
    )
    hook_thread.start()
    ready_deadline = time.time() + 5
    while not hook.is_hooked() and time.time() < ready_deadline:
        time.sleep(0.01)
    # SetWindowsHookEx runs immediately after the flags are set.
    time.sleep(0.1)
    if stop_requested.is_set():
        hook.stop()
    if on_ready is not None:
        on_ready()
    hook_thread.join()
    wheel_recorder.stop()
    stop_poll.set()
    with event_lock:
        flush_final_locked()
    return events
