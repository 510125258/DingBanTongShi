from __future__ import annotations

import pytest
import pywinauto.mouse as mouse_module
from desktop_worker import DesktopWorker, DesktopWorkerError


def bare_worker() -> DesktopWorker:
    # Mouse methods do not need the UIA desktop; avoid starting pywinauto here.
    return object.__new__(DesktopWorker)


def test_scroll_at_sends_wheel_notches(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, object]] = []
    monkeypatch.setattr(mouse_module, "scroll", lambda **kwargs: calls.append(kwargs))
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)

    bare_worker().scroll_at(10.5, 20.5, 3)

    assert calls == [{"coords": (10, 20), "wheel_dist": 3}]


def test_scroll_rejects_invalid_delta(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)

    with pytest.raises(DesktopWorkerError):
        bare_worker().scroll_at(1, 1, 0)
    with pytest.raises(DesktopWorkerError):
        bare_worker().scroll_at(1, 1, 21)


def test_drag_at_presses_moves_and_releases(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[tuple[str, tuple[int, int]]] = []
    monkeypatch.setattr(
        mouse_module, "move", lambda **kwargs: events.append(("move", kwargs["coords"]))
    )
    monkeypatch.setattr(
        mouse_module, "press", lambda **kwargs: events.append(("press", kwargs["coords"]))
    )
    monkeypatch.setattr(
        mouse_module, "release", lambda **kwargs: events.append(("release", kwargs["coords"]))
    )
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker.time.sleep", lambda _seconds: None)

    bare_worker().drag_at(0, 0, 100, 50, duration_ms=100)

    assert events[0] == ("move", (0, 0))
    assert events[1] == ("press", (0, 0))
    assert events[-1] == ("release", (100, 50))
    assert any(kind == "move" and point not in {(0, 0), (100, 50)} for kind, point in events)


def test_drag_rejects_invalid_coordinates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)

    with pytest.raises(DesktopWorkerError):
        bare_worker().drag_at(0, 0, float("inf"), 10)
    with pytest.raises(DesktopWorkerError):
        bare_worker().drag_at(-1, 0, 10, 10)


def test_set_clipboard_writes_text(monkeypatch: pytest.MonkeyPatch) -> None:
    written: list[str] = []
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        "desktop_worker._write_clipboard_text", lambda text: written.append(text) or True
    )

    bare_worker().set_clipboard("remote text")

    assert written == ["remote text"]


def test_set_clipboard_rejects_empty_or_oversized(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker._write_clipboard_text", lambda _text: True)

    with pytest.raises(DesktopWorkerError):
        bare_worker().set_clipboard("x" * 1_000_001)
    with pytest.raises(DesktopWorkerError):
        bare_worker().set_clipboard(None)  # type: ignore[arg-type]


def test_read_clipboard_returns_text(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker._read_clipboard_text", lambda: "from remote")

    assert bare_worker().read_clipboard() == "from remote"


def test_read_clipboard_fails_when_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr("desktop_worker._read_clipboard_text", lambda: None)

    with pytest.raises(DesktopWorkerError):
        bare_worker().read_clipboard()
