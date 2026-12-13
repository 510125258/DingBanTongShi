from __future__ import annotations

from pathlib import Path

import pytest
from desktop_worker import DesktopWorker, DesktopWorkerError


def bare_worker() -> DesktopWorker:
    return object.__new__(DesktopWorker)


def test_wait_image_returns_when_template_appears(monkeypatch) -> None:
    worker = bare_worker()
    hits = [None, {"x": 10, "y": 20, "score": 0.95}]
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        worker,
        "screenshot",
        lambda path, **_kwargs: Path(path).write_bytes(b"png"),
    )
    monkeypatch.setattr(worker, "locate_image", lambda *_args, **_kwargs: hits.pop(0))

    assert worker.wait_image("template.png", "appear", timeout_ms=2000) == {
        "x": 10,
        "y": 20,
        "score": 0.95,
    }


def test_wait_image_returns_when_template_disappears(monkeypatch) -> None:
    worker = bare_worker()
    hits = [{"x": 1, "y": 2}, None]
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        worker,
        "screenshot",
        lambda path, **_kwargs: Path(path).write_bytes(b"png"),
    )
    monkeypatch.setattr(worker, "locate_image", lambda *_args, **_kwargs: hits.pop(0))

    assert worker.wait_image("template.png", "disappear", timeout_ms=2000) is None


def test_wait_image_times_out(monkeypatch) -> None:
    worker = bare_worker()
    monkeypatch.setattr("desktop_worker.ensure_interactive", lambda: None)
    monkeypatch.setattr(
        worker,
        "screenshot",
        lambda path, **_kwargs: Path(path).write_bytes(b"png"),
    )
    monkeypatch.setattr(worker, "locate_image", lambda *_args, **_kwargs: {"x": 1})

    with pytest.raises(DesktopWorkerError, match="image did not disappear"):
        worker.wait_image("template.png", "disappear", timeout_ms=50, interval_ms=10)
