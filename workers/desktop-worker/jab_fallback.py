"""Java Access Bridge fallback for classic Swing/AWT applications.

UIA and MSAA usually see only the Java window frame. When Java Access Bridge is
enabled, this module exposes the Swing control tree so the normal desktop
worker actions can find, focus, click and read Java controls.
"""

from __future__ import annotations

import ctypes
import glob
import os
import re
import time
from pathlib import Path
from typing import Any

from pywinauto.keyboard import send_keys

DLL_NAME = "windowsaccessbridge-64.dll"


class JabControl:
    def __init__(self, wrapper: Any, context: Any, info: Any, pid: int) -> None:
        self._wrapper = wrapper
        self._context = context
        self._info = info
        self.element_info = JabElementInfo(self)

    @property
    def name(self) -> str:
        return str(getattr(self._info, "name", "") or "")

    @property
    def role(self) -> str:
        return str(getattr(self._info, "role_en_US", "") or getattr(self._info, "role", "") or "")

    def window_text(self) -> str:
        return self.name

    def is_visible(self) -> bool:
        return int(getattr(self._info, "width", 0) or 0) > 0 and int(
            getattr(self._info, "height", 0) or 0
        ) > 0

    def is_enabled(self) -> bool:
        states = str(getattr(self._info, "states_en_US", "") or "").lower()
        return "enabled" in states and "disabled" not in states

    def rectangle(self) -> "JabRect":
        return JabRect(
            int(getattr(self._info, "x", 0) or 0),
            int(getattr(self._info, "y", 0) or 0),
            int(getattr(self._info, "width", 0) or 0),
            int(getattr(self._info, "height", 0) or 0),
        )

    def set_focus(self) -> None:
        self._wrapper.request_focus(self._context)

    def _click_at_center(self) -> None:
        rect = self.rectangle()
        if rect.width <= 0 or rect.height <= 0:
            raise RuntimeError("Java control has no clickable rectangle")
        user32 = ctypes.windll.user32
        user32.SetCursorPos(rect.left + rect.width // 2, rect.top + rect.height // 2)
        user32.mouse_event(0x0002, 0, 0, 0, 0)
        user32.mouse_event(0x0004, 0, 0, 0, 0)
        time.sleep(0.05)

    def invoke(self) -> None:
        actions = self._wrapper.get_accessible_actions(self._context)
        for index in range(int(getattr(actions, "actionsCount", 0) or 0)):
            action = actions.actionInfo[index]
            name = str(getattr(action, "name", "") or "").lower()
            if name in {"click", "press", "push"}:
                from JABWrapper.jab_types import AccessibleActionsToDo

                todo = AccessibleActionsToDo()
                todo.actionsCount = 1
                todo.actions[0].name = action.name
                self._wrapper.do_accessible_actions(self._context, todo)
                return
        raise RuntimeError("Java control has no click action")

    def click_input(self) -> None:
        try:
            self.set_focus()
        except Exception:
            pass
        self._click_at_center()

    def double_click_input(self) -> None:
        self.set_focus()
        rect = self.rectangle()
        user32 = ctypes.windll.user32
        user32.SetCursorPos(rect.left + rect.width // 2, rect.top + rect.height // 2)
        for _ in range(2):
            user32.mouse_event(0x0002, 0, 0, 0, 0)
            user32.mouse_event(0x0004, 0, 0, 0, 0)
            time.sleep(0.05)

    def right_click_input(self) -> None:
        self.set_focus()
        rect = self.rectangle()
        user32 = ctypes.windll.user32
        user32.SetCursorPos(rect.left + rect.width // 2, rect.top + rect.height // 2)
        user32.mouse_event(0x0008, 0, 0, 0, 0)
        user32.mouse_event(0x0010, 0, 0, 0, 0)

    def type_keys(self, keys: str, with_spaces: bool = True) -> None:
        del with_spaces
        self.set_focus()
        send_keys(keys)

    @property
    def iface_value(self) -> "JabValue":
        return JabValue(str(getattr(self._info, "description", "") or ""))


class JabRect:
    def __init__(self, x: int, y: int, width: int, height: int) -> None:
        self.left = x
        self.top = y
        self.width = width
        self.height = height
        self.right = x + width
        self.bottom = y + height


class JabValue:
    def __init__(self, value: str) -> None:
        self.CurrentValue = value


class JabElement:
    CurrentHasKeyboardFocus = False


class JabElementInfo:
    def __init__(self, control: JabControl) -> None:
        self.name = control.name
        self.control_type = control.role
        self.class_name = "Java"
        self.process_id = 0
        self.element = JabElement()

    @property
    def rectangle(self) -> "JabRect":
        return JabRect(0, 0, 0, 0)

    @property
    def visible(self) -> bool:
        return True


def _dll_path() -> str | None:
    candidates: list[str] = []
    configured = os.environ.get("RC_JAVA_ACCESS_BRIDGE_DLL", "").strip()
    if configured:
        candidates.append(configured)
    java_home = os.environ.get("JAVA_HOME", "").strip()
    if java_home:
        candidates.append(str(Path(java_home) / "bin" / DLL_NAME))
    for root in (
        r"C:\Program Files\Java",
        r"C:\Program Files\Microsoft",
        r"C:\Program Files\Eclipse Adoptium",
        r"C:\Program Files\Zulu",
    ):
        candidates.extend(glob.glob(str(Path(root) / "*" / "bin" / DLL_NAME)))
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return candidate
    return None


def _load_wrapper() -> Any | None:
    dll = _dll_path()
    if not dll:
        return None
    os.environ.setdefault("ROBOT_ARTIFACTS", os.environ.get("TEMP", str(Path.home())))
    os.environ["RC_JAVA_ACCESS_BRIDGE_DLL"] = dll
    try:
        from JABWrapper.jab_wrapper import JavaAccessBridgeWrapper

        return JavaAccessBridgeWrapper(ignore_callbacks=True)
    except Exception:
        return None


def _normalize(value: Any) -> str:
    return "".join(str(value or "").strip().lower().split())


def _target_criteria(target: str) -> tuple[list[str], list[str]]:
    names: list[str] = []
    roles: list[str] = []
    for part in re.split(r"\s*\|\|\s*", target):
        for field in part.split(";"):
            key, separator, value = field.partition("=")
            if not separator:
                continue
            if key.strip() in {"name", "title"} and value.strip():
                names.append(value.strip())
            if key.strip() in {"control_type", "role"} and value.strip():
                roles.append(value.strip().lower())
    return names, roles


def find_jab_control(window: Any, target: str) -> JabControl | None:
    names, roles = _target_criteria(target)
    if not names and not roles:
        return None
    try:
        title = window.window_text()
    except Exception:
        title = ""
    if not title:
        return None
    wrapper = _load_wrapper()
    if wrapper is None:
        return None
    try:
        wrapper.switch_window_by_title(re.escape(title))
    except Exception:
        return None
    wanted_names = [_normalize(name) for name in names]
    wanted_roles = [role.lower() for role in roles]
    count = 0

    def walk(context: Any, depth: int) -> JabControl | None:
        nonlocal count
        if depth > 20 or count > 2000:
            return None
        count += 1
        try:
            info = wrapper.get_context_info(context)
        except Exception:
            return None
        name = _normalize(info.name)
        role = str(getattr(info, "role_en_US", "") or "").lower()
        name_match = any(wanted and (name == wanted or wanted in name) for wanted in wanted_names)
        role_match = bool(wanted_roles) and role in wanted_roles
        if (wanted_names and name_match) or (not wanted_names and role_match):
            return JabControl(wrapper, context, info, 0)
        children = int(getattr(info, "childrenCount", 0) or 0)
        for index in range(min(children, 200)):
            try:
                child = wrapper.get_child_context(context, index)
            except Exception:
                continue
            found = walk(child, depth + 1)
            if found is not None:
                return found
        return None

    try:
        return walk(wrapper.context, 0)
    except Exception:
        return None
