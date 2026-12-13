import pytest
from data_worker import DataWorker, measure_xlsx

pytestmark = pytest.mark.slow


def test_xlsx_50k_rows(tmp_path) -> None:
    path = tmp_path / "large.xlsx"
    worker = DataWorker()
    rows = [["id", "amount", "note"]]
    rows.extend([[str(index), index, "dingbantongshi"] for index in range(50000)])

    metrics = measure_xlsx(worker, path, rows)

    assert metrics["rows"] == 50001
    print(metrics)
