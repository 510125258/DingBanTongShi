#!/usr/bin/env python
"""Generate synthetic invoice images for tests and manual checks."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from samples import generate_samples  # noqa: E402


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: generate_samples.py <output-dir>", file=sys.stderr)
        return 2

    output = Path(sys.argv[1])
    output.mkdir(parents=True, exist_ok=True)
    ground_truth = generate_samples(output)
    print(json.dumps({"output": str(output), "samples": ground_truth}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
