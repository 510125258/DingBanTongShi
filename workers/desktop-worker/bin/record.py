#!/usr/bin/env python
"""Record desktop clicks and print a workflow JSON document."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktop_recorder import record, to_workflow  # noqa: E402


def main() -> int:
    print(
        "桌面录制中：正常点击软件里的按钮，结束后按 Ctrl+Shift+F12。",
        file=sys.stderr,
    )
    events = record()
    workflow = to_workflow(events)
    print(json.dumps({"events": events, "workflow": workflow}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
