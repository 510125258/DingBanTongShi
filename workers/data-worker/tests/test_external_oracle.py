from __future__ import annotations

import os

import pytest
from data_worker import DataWorker

ORACLE_DSN = os.getenv("DINGBANTONGSHI_ORACLE_DSN", "").strip()


@pytest.mark.skipif(not ORACLE_DSN, reason="set DINGBANTONGSHI_ORACLE_DSN to run against Oracle")
def test_oracle_select_from_dual() -> None:
    worker = DataWorker()
    result = worker.query_database(
        ORACLE_DSN,
        "select 1 as value from dual",
        [],
        "oracle",
    )

    assert result["columns"] == ["VALUE"]
    assert result["rows"] == [[1]]
