from __future__ import annotations

import pytest
from desktop_worker import DesktopWorker, DesktopWorkerError


class FakeControl:
    def __init__(
        self, enabled: bool = True, visible: bool = True, checked: bool = False, text: str = ""
    ):
        self.enabled = enabled
        self.visible = visible
        self.text = text
        self.iface_toggle = None
        self._checked = checked

    def is_enabled(self) -> bool:
        return self.enabled

    def is_visible(self) -> bool:
        return self.visible

    def is_checked(self) -> bool:
        return self._checked


def worker_with(control: FakeControl) -> DesktopWorker:
    worker = object.__new__(DesktopWorker)
    worker.find_control = lambda _window, _target: control  # type: ignore[method-assign]
    worker.read_text = lambda _window, _target: control.text  # type: ignore[method-assign]
    return worker


def test_assert_exists_and_enabled() -> None:
    worker = worker_with(FakeControl(enabled=True))
    worker.assert_control(None, "auto_id=ok", "exists", None, 0)
    worker.assert_control(None, "auto_id=ok", "enabled", "true", 0)

    with pytest.raises(DesktopWorkerError, match="assertion failed"):
        worker_with(FakeControl(enabled=False)).assert_control(
            None, "auto_id=ok", "enabled", "true", 0
        )


def test_assert_text_and_checked() -> None:
    worker_with(FakeControl(text="保存成功")).assert_control(
        None, "auto_id=status", "text", "成功", 0
    )
    worker_with(FakeControl(checked=True)).assert_control(
        None, "auto_id=agree", "checked", "true", 0
    )
    worker_with(FakeControl(checked=False)).assert_control(
        None, "auto_id=agree", "checked", "false", 0
    )

    with pytest.raises(DesktopWorkerError):
        worker_with(FakeControl(checked=False)).assert_control(
            None, "auto_id=agree", "checked", "true", 0
        )


def test_assert_rejects_unknown_kind() -> None:
    with pytest.raises(DesktopWorkerError):
        worker_with(FakeControl()).assert_control(None, "auto_id=ok", "colour", None, 0)
