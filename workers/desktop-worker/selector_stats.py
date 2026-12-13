"""Persist desktop UIA selector success rates so proven strategies run first."""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from typing import Any

MAX_ENTRIES = 1000
_LOCK = threading.RLock()
_CACHE: dict[str, dict[str, float]] | None = None


def stats_path() -> Path:
    override = os.environ.get("DINGBANTONGSHI_DESKTOP_SELECTOR_STATS", "").strip()
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA", "").strip() or "."
    return Path(base) / "DingBanTongShi" / "desktop-selector-stats.json"


def _load() -> dict[str, dict[str, float]]:
    global _CACHE
    if _CACHE is not None:
        return _CACHE
    _CACHE = {}
    try:
        parsed = json.loads(stats_path().read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            _CACHE = {
                key: value
                for key, value in parsed.items()
                if isinstance(key, str) and isinstance(value, dict)
            }
    except (OSError, ValueError):
        pass
    return _CACHE


def _persist() -> None:
    if _CACHE is None:
        return
    try:
        path = stats_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(_CACHE, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def _key(target: str, strategy: str) -> str:
    return f"{target.strip()}\0{strategy.strip()}"


def _score(entry: dict[str, Any] | None) -> float:
    if not entry:
        return -1.0
    success = float(entry.get("success", 0))
    failure = float(entry.get("failure", 0))
    total = success + failure
    return -1.0 if total <= 0 else success / total


def record_strategy(target: str, strategy: str, success: bool) -> None:
    with _LOCK:
        data = _load()
        entry_key = _key(target, strategy)
        entry = data.get(entry_key) or {"success": 0, "failure": 0, "lastSuccess": 0}
        if success:
            entry["success"] = float(entry.get("success", 0)) + 1
            entry["lastSuccess"] = time.time() * 1000
        else:
            entry["failure"] = float(entry.get("failure", 0)) + 1
        data[entry_key] = entry
        if len(data) > MAX_ENTRIES:
            oldest = sorted(data.items(), key=lambda item: float(item[1].get("lastSuccess", 0)))[
                : len(data) - MAX_ENTRIES
            ]
            for key, _ in oldest:
                data.pop(key, None)
        _persist()


def rank_strategies(target: str, strategies: list[str]) -> list[str]:
    if len(strategies) <= 1:
        return list(strategies)
    with _LOCK:
        data = _load()
    indexed: list[tuple[float, float, int, str]] = []
    for index, strategy in enumerate(strategies):
        entry = data.get(_key(target, strategy))
        indexed.append(
            (
                _score(entry),
                float((entry or {}).get("lastSuccess", 0)),
                index,
                strategy,
            )
        )
    indexed.sort(key=lambda item: (-item[0], -item[1], item[2]))
    return [item[3] for item in indexed]


def reset_cache() -> None:
    global _CACHE
    with _LOCK:
        _CACHE = None
