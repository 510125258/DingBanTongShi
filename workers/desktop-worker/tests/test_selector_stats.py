from __future__ import annotations

import os
from pathlib import Path

from selector_stats import rank_strategies, record_strategy, reset_cache, stats_path


def test_ranking_prefers_successful_strategies(tmp_path: Path) -> None:
    os.environ["DINGBANTONGSHI_DESKTOP_SELECTOR_STATS"] = str(tmp_path / "stats.json")
    reset_cache()
    try:
        target = "auto_id=save || name=保存"
        assert rank_strategies(target, ["auto_id=save", "name=保存"]) == [
            "auto_id=save",
            "name=保存",
        ]

        record_strategy(target, "auto_id=save", False)
        record_strategy(target, "name=保存", True)
        assert rank_strategies(target, ["auto_id=save", "name=保存"]) == [
            "name=保存",
            "auto_id=save",
        ]
        assert stats_path().exists()
    finally:
        os.environ.pop("DINGBANTONGSHI_DESKTOP_SELECTOR_STATS", None)
        reset_cache()
