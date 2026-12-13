#!/usr/bin/env python
"""Long-lived JSON-line OCR worker server."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ocr_worker import extract_fields, recognize, recognize_text  # noqa: E402


def send(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(command: dict[str, Any]) -> Any:
    action = command.get("action")
    params = command.get("params") or {}

    if action == "recognize":
        return recognize(params.get("path"))
    if action == "recognize_text":
        return recognize_text(params.get("path"))
    if action == "extract_fields":
        return extract_fields(params.get("text") or "")
    if action == "extract_file":
        text = recognize_text(params.get("path"))
        return {"text": text, "fields": extract_fields(text)}
    if action == "close":
        return None

    raise ValueError(f"unsupported action: {action}")


def main() -> int:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    send({"type": "ready"})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        try:
            command = json.loads(line)
        except Exception as error:  # noqa: BLE001 - protocol reports parse errors
            send({"id": None, "ok": False, "error": {"message": str(error)}})
            continue

        try:
            result = handle(command)
            send({"id": command.get("id"), "ok": True, "result": result})
            if command.get("action") == "close":
                break
        except Exception as error:  # noqa: BLE001 - protocol reports all errors
            send({"id": command.get("id"), "ok": False, "error": {"message": str(error)}})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
