#!/usr/bin/env python
"""Optional PaddleOCR comparison. Evaluation only, not part of v1."""

from __future__ import annotations

import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ocr_worker import extract_fields  # noqa: E402
from samples import generate_samples  # noqa: E402


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    try:
        from paddleocr import PaddleOCR
    except ImportError:
        print(
            "PaddleOCR is not installed; see requirements-paddle.txt",
            file=sys.stderr,
        )
        return 2

    directory = Path(tempfile.mkdtemp(prefix="dingbantongshi-paddle-"))
    ground_truth = generate_samples(directory)
    ocr = PaddleOCR(use_angle_cls=False, lang="ch", show_log=False)

    fields = ("vendor", "invoice_no", "date", "amount")
    correct = 0
    total = 0
    per_image = []
    started = time.perf_counter()

    for item in ground_truth:
        image_started = time.perf_counter()
        result = ocr.ocr(str(directory / item["file"]), cls=False)
        text = "\n".join(entry[1][0] for entry in (result[0] or []))
        extracted = extract_fields(text)
        elapsed = time.perf_counter() - image_started
        matched = {field: extracted[field] == item[field] for field in fields}
        correct += sum(1 for value in matched.values() if value)
        total += len(fields)
        per_image.append(
            {
                "file": item["file"],
                "seconds": round(elapsed, 3),
                "matched": matched,
                "extracted": extracted,
            }
        )

    duration = time.perf_counter() - started
    print(
        json.dumps(
            {
                "engine": "paddleocr",
                "samples": len(ground_truth),
                "fields": total,
                "correct": correct,
                "accuracy": round(correct / total, 4),
                "avg_seconds": round(duration / len(ground_truth), 3),
                "per_image": per_image,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
