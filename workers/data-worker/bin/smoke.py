#!/usr/bin/env python
"""One-shot data worker smoke test."""

from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from data_worker import DataWorker  # noqa: E402


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    started_at = time.time()
    worker = DataWorker()

    with tempfile.TemporaryDirectory(prefix="dingbantongshi-data-") as directory:
        root = Path(directory)
        xlsx_path = root / "smoke.xlsx"
        csv_path = root / "smoke.csv"

        worker.write_xlsx(
            xlsx_path,
            [
                ["order", "amount"],
                ["A-1", 100],
                ["B-2", 200],
            ],
        )
        xlsx_rows = worker.read_xlsx(xlsx_path)

        worker.write_csv(
            csv_path,
            [
                ["订单", "金额"],
                ["A-1", "100"],
            ],
        )
        csv_rows = worker.read_csv(csv_path)

        result = {
            "ok": len(xlsx_rows) == 3 and len(csv_rows) == 2,
            "xlsx_rows": len(xlsx_rows),
            "csv_rows": len(csv_rows),
            "xlsx_filtered": len(worker.filter_rows(xlsx_rows, 1, "100")),
            "duration_ms": round((time.time() - started_at) * 1000),
            **worker.environment_summary(),
        }

    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:  # noqa: BLE001 - smoke reports any failure
        print(f"data smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1)
