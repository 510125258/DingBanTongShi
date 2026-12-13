from __future__ import annotations

import jab_fallback
from jab_fallback import JabControl, find_jab_control


class FakeInfo:
    def __init__(self, name: str, role: str = "push button", children: int = 0) -> None:
        self.name = name
        self.role = role
        self.role_en_US = role
        self.description = ""
        self.states_en_US = "enabled"
        self.childrenCount = children
        self.x = 10
        self.y = 20
        self.width = 100
        self.height = 30


class FakeWrapper:
    def __init__(self) -> None:
        self.context = "root"
        self.children: dict[str, list[str]] = {"root": ["field", "button"]}
        self.infos = {
            "root": FakeInfo("DingBanTongShi Java Test", "frame", 2),
            "field": FakeInfo("user", "text"),
            "button": FakeInfo("提交订单"),
        }
        self.focused = False
        self.clicked = False

    def switch_window_by_title(self, _title: str) -> int:
        return 1

    def get_context_info(self, context: str) -> FakeInfo:
        return self.infos[context]

    def get_child_context(self, context: str, index: int) -> str:
        return self.children[context][index]

    def request_focus(self, _context: str) -> None:
        self.focused = True

    def get_accessible_actions(self, _context: str):
        class Action:
            name = "click"

        class Actions:
            actionsCount = 1
            actionInfo = [Action()]

        return Actions()

    def do_accessible_actions(self, _context: str, _actions) -> None:
        self.clicked = True


class FakeWindow:
    def window_text(self) -> str:
        return "DingBanTongShi Java Test"


def test_target_criteria_and_jab_lookup(monkeypatch) -> None:
    wrapper = FakeWrapper()
    monkeypatch.setattr(jab_fallback, "_load_wrapper", lambda: wrapper)

    control = find_jab_control(FakeWindow(), "name=提交订单")
    assert isinstance(control, JabControl)
    assert control.window_text() == "提交订单"
    assert control.rectangle().width == 100

    control.invoke()
    assert wrapper.clicked is True

    assert find_jab_control(FakeWindow(), "name=missing") is None


def test_control_focus_and_target_parsing(monkeypatch) -> None:
    wrapper = FakeWrapper()
    control = JabControl(wrapper, "button", wrapper.infos["button"], 1)
    control.set_focus()
    assert wrapper.focused is True

    names, roles = jab_fallback._target_criteria("name=登录;control_type=push button||title=登录")
    assert names == ["登录", "登录"]
    assert roles == ["push button"]
