"""Run a user Python snippet in the data worker's embedded interpreter."""

from __future__ import annotations

import json
import math
import os
import re
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path
from typing import Any


def _write(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(
        json.dumps(payload, ensure_ascii=False, default=str),
        encoding="utf-8",
    )


def run_request(request_path: str | Path) -> int:
    request_file = Path(request_path)
    request = json.loads(request_file.read_text(encoding="utf-8"))
    output_path = Path(str(request.get("outputPath")))
    code = str(request.get("code") or "")
    variables = request.get("variables")
    if not isinstance(variables, dict):
        variables = {}

    body = code if code.strip() else "pass"
    indented = "\n".join(f"    {line}" for line in body.splitlines())
    source = f"def __dingbantongshi_main():\n{indented}\n"
    environment: dict[str, Any] = {
        "__name__": "__dingbantongshi_code__",
        "input": request.get("input"),
        "variables": variables,
        "json": json,
        "re": re,
        "datetime": datetime,
        "Path": Path,
        "os": os,
        "math": math,
        "time": time,
    }

    try:
        compiled = compile(source, "<dingbantongshi-code>", "exec")
        exec(compiled, environment)  # noqa: S102 - user-authored local automation code
        result = environment["__dingbantongshi_main"]()
        _write(output_path, {"ok": True, "result": result})
        return 0
    except Exception as error:  # noqa: BLE001 - report all user code errors
        _write(
            output_path,
            {
                "ok": False,
                "error": {
                    "message": str(error),
                    "traceback": traceback.format_exc(limit=8),
                },
            },
        )
        return 1


def main(request_path: str | Path) -> int:
    try:
        return run_request(request_path)
    except Exception as error:  # noqa: BLE001 - protocol must report setup errors
        sys.stdout.write(
            json.dumps(
                {"ok": False, "error": {"message": str(error)}},
                ensure_ascii=False,
            )
            + "\n"
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1] if len(sys.argv) > 1 else "request.json"))
