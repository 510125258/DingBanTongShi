#!/usr/bin/env python
"""One-shot UIA smoke test used by Tauri's dev sidecar check."""

from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktop_worker import (  # noqa: E402
    DesktopWorker,
    DesktopWorkerError,
    dpi_scale_percent,
    environment_summary,
)


def find_calculator(worker: DesktopWorker, timeout_seconds: float = 30.0):
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        for window in worker.list_windows():
            title = window["title"]
            if "Calculator" in title or "计算器" in title:
                return worker.find_window(title=title, found_index=0)
        time.sleep(0.3)

    titles = [window["title"] for window in worker.list_windows()]
    raise DesktopWorkerError(f"calculator window not found (windows: {titles})")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    started_at = time.time()
    worker = DesktopWorker()

    subprocess.Popen(["calc.exe"])
    window = find_calculator(worker)

    for auto_id in ("clearButton", "num1Button", "plusButton", "num2Button", "equalButton"):
        worker.click(window, f"auto_id={auto_id}")
        time.sleep(0.2)

    time.sleep(0.4)
    result = worker.read_text(window, "auto_id=CalculatorResults")

    output = {
        "ok": "3" in result,
        "calculator_result": result,
        "window_count": len(worker.list_windows()),
        "duration_ms": round((time.time() - started_at) * 1000),
        "dpi_scale_percent": dpi_scale_percent(),
        **environment_summary(),
    }

    try:
        window.close()
    except Exception:
        pass

    print(json.dumps(output, ensure_ascii=False))
    return 0 if output["ok"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:  # noqa: BLE001 - smoke reports any failure as text
        print(f"desktop smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1)
