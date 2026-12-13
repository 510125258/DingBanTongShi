#!/usr/bin/env python
"""One-shot OCR smoke and accuracy check on synthetic receipts."""

from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ocr_worker import evaluate_samples  # noqa: E402


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    started_at = time.time()
    with tempfile.TemporaryDirectory(prefix="dingbantongshi-ocr-") as directory:
        metrics = evaluate_samples(directory)
        metrics["ok"] = metrics["accuracy"] >= 0.9 and metrics["avg_seconds"] < 3.0
        metrics["duration_ms"] = round((time.time() - started_at) * 1000)

    print(json.dumps(metrics, ensure_ascii=False))
    return 0 if metrics["ok"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:  # noqa: BLE001 - smoke reports any failure
        print(f"ocr smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1)
