import sys
from pathlib import Path


def test_python_version() -> None:
    assert sys.version_info >= (3, 10)


def test_workspace_structure() -> None:
    root = Path(__file__).resolve().parents[2]
    for name in ("apps", "packages", "workers"):
        assert (root / name).is_dir()
