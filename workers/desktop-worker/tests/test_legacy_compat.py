from __future__ import annotations

from desktop_worker import DesktopWorker, legacy_properties_match, process_is_java


def test_legacy_properties_match_name_value_and_description() -> None:
    assert legacy_properties_match({"Name": "Legacy Button"}, ["legacy button"])
    assert legacy_properties_match({"Value": "订单号"}, ["订单"])
    assert legacy_properties_match({"Description": "Submit order"}, ["submit"])
    assert not legacy_properties_match({"Name": "Other"}, ["missing"])
    assert not legacy_properties_match({}, ["missing"])


class FakeChild:
    def __init__(self, properties: dict[str, str]) -> None:
        self.element_info = object()
        self._properties = properties

    def legacy_properties(self) -> dict[str, str]:
        return self._properties


class FakeWindow:
    def __init__(self, children: list[FakeChild]) -> None:
        self._children = children

    def descendants(self) -> list[FakeChild]:
        return self._children


def test_finds_control_through_legacy_accessible_properties(monkeypatch) -> None:
    monkeypatch.setattr("desktop_worker.control_is_visible_on_screen", lambda _info: True)
    wanted = FakeChild({"Name": "旧版提交按钮"})
    other = FakeChild({"Name": "取消"})
    worker = object.__new__(DesktopWorker)

    found = worker._find_legacy_accessible_control(
        FakeWindow([other, wanted]),
        "name=旧版提交按钮",
    )

    assert found is wanted


class FakeProcess:
    def __init__(self, name: str) -> None:
        self._name = name

    def name(self) -> str:
        return self._name


def test_detects_java_processes_only(monkeypatch) -> None:
    monkeypatch.setattr("desktop_worker.psutil.Process", lambda _pid: FakeProcess("java.exe"))
    assert process_is_java(1234) is True

    monkeypatch.setattr("desktop_worker.psutil.Process", lambda _pid: FakeProcess("notepad.exe"))
    assert process_is_java(1234) is False
    assert process_is_java(0) is False
