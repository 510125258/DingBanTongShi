import json
from pathlib import Path

from code_runner import run_request


def _run(tmp_path: Path, code: str, payload=None, variables=None) -> dict:
    request = tmp_path / "request.json"
    output = tmp_path / "output.json"
    request.write_text(
        json.dumps(
            {
                "code": code,
                "input": payload or {},
                "variables": variables or {},
                "outputPath": str(output),
            }
        ),
        encoding="utf-8",
    )
    run_request(request)
    return json.loads(output.read_text(encoding="utf-8"))


def test_python_code_reads_input_and_variables(tmp_path) -> None:
    result = _run(
        tmp_path,
        'return {"total": input["a"] + input["b"], "name": variables["name"]}',
        {"a": 2, "b": 3},
        {"name": "DingBanTongShi"},
    )

    assert result["ok"] is True
    assert result["result"] == {"total": 5, "name": "DingBanTongShi"}


def test_python_code_reports_errors(tmp_path) -> None:
    result = _run(tmp_path, 'raise ValueError("boom")')

    assert result["ok"] is False
    assert "boom" in result["error"]["message"]
