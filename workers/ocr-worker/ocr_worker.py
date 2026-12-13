"""DingBanTongShi OCR worker for receipts and screenshots."""

from __future__ import annotations

import importlib.metadata
import re
import time
from pathlib import Path
from typing import Any

from samples import generate_samples


class OcrWorkerError(RuntimeError):
    """Raised when OCR cannot be completed."""


def _engine_version() -> str:
    for package in ("rapidocr_onnxruntime", "rapidocr"):
        try:
            return importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            continue
    return "unknown"


_engine: Any = None


def get_engine() -> Any:
    global _engine
    if _engine is not None:
        return _engine

    try:
        from rapidocr_onnxruntime import RapidOCR
    except ImportError:
        try:
            from rapidocr import RapidOCR
        except ImportError as error:
            raise OcrWorkerError(
                "OCR engine is not installed; install rapidocr_onnxruntime"
            ) from error

    _engine = RapidOCR()
    return _engine


def _normalize_box(box: Any) -> list[list[float]] | None:
    if box is None:
        return None
    try:
        return [[float(point[0]), float(point[1])] for point in box]
    except (TypeError, ValueError, IndexError):
        return None


def _normalize_result(result: Any) -> list[dict[str, Any]]:
    lines: list[dict[str, Any]] = []

    # RapidOCR 1.x: (items, elapsed) where item = [box, text, score]
    if isinstance(result, tuple) and len(result) == 2:
        items = result[0]
    else:
        items = result

    # Newer RapidOCR result object: .txts, .boxes, .scores
    if hasattr(items, "txts"):
        texts = items.txts or []
        scores = getattr(items, "scores", None) or []
        boxes = getattr(items, "boxes", None) or []
        for index, text in enumerate(texts):
            score = scores[index] if index < len(scores) else None
            box = boxes[index] if index < len(boxes) else None
            lines.append(
                {
                    "text": str(text),
                    "score": float(score) if score is not None else None,
                    "box": _normalize_box(box),
                }
            )
        return lines

    if not items:
        return lines

    for item in items:
        if not isinstance(item, (list, tuple)) or len(item) < 2:
            continue
        text = item[1]
        score = item[2] if len(item) > 2 else None
        box = item[0] if len(item) > 0 else None
        lines.append(
            {
                "text": str(text),
                "score": float(score) if score is not None else None,
                "box": _normalize_box(box),
            }
        )

    return lines


def recognize(path: str | Path) -> list[dict[str, Any]]:
    engine = get_engine()
    try:
        result = engine(str(path))
    except Exception as error:  # noqa: BLE001 - engine errors vary
        raise OcrWorkerError(f"OCR failed: {error}") from error
    return _normalize_result(result)


def recognize_text(path: str | Path) -> str:
    return "\n".join(line["text"] for line in recognize(path))


def _compact(text: str) -> str:
    return re.sub(r"[ \t]+", "", text)


def _normalize_date(year: str, month: str, day: str) -> str:
    return f"{int(year):04d}-{int(month):02d}-{int(day):02d}"


def _normalize_amount(value: str) -> str:
    return f"{float(value.replace(',', '')):.2f}"


def extract_fields(text: str) -> dict[str, str | None]:
    compact = _compact(text)

    vendor_match = re.search(r"(?:销售方|供应商|商家)[:：]\s*([^\n]+)", compact)
    invoice_match = re.search(
        r"(?:发票号码|发票号|单号|编号)[:：]\s*([A-Za-z0-9_-]+)",
        compact,
    )
    date_match = re.search(
        r"(?:开票日期|日期)[:：]\s*(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})",
        compact,
    )
    amount_match = re.search(
        r"(?:合计金额|合计|金额|总计)[:：]?\s*[￥¥]?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)",
        compact,
    )

    return {
        "vendor": vendor_match.group(1).strip() if vendor_match else None,
        "invoice_no": invoice_match.group(1).strip() if invoice_match else None,
        "date": _normalize_date(*date_match.groups()) if date_match else None,
        "amount": _normalize_amount(amount_match.group(1)) if amount_match else None,
    }


def evaluate_samples(samples_dir: str | Path) -> dict[str, Any]:
    directory = Path(samples_dir)
    ground_truth = generate_samples(directory)

    fields = ("vendor", "invoice_no", "date", "amount")
    correct = 0
    total = 0
    per_image: list[dict[str, Any]] = []
    started = time.perf_counter()

    for item in ground_truth:
        image_started = time.perf_counter()
        text = recognize_text(directory / item["file"])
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
    return {
        "engine": _engine_version(),
        "samples": len(ground_truth),
        "fields": total,
        "correct": correct,
        "accuracy": round(correct / total, 4) if total else 0.0,
        "avg_seconds": round(duration / len(ground_truth), 3) if ground_truth else 0.0,
        "per_image": per_image,
    }
