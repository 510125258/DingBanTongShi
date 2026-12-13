import os

import pytest
from data_worker import DataWorker

REDIS_URL = os.environ.get("DINGBANTONGSHI_TEST_REDIS_URL")
MONGO_URL = os.environ.get("DINGBANTONGSHI_TEST_MONGO_URL")


@pytest.mark.skipif(not REDIS_URL, reason="DINGBANTONGSHI_TEST_REDIS_URL not configured")
def test_redis_command() -> None:
    worker = DataWorker()
    worker.redis_command(REDIS_URL, "SET", ["dingbantongshi:test", "ok"])
    assert worker.redis_command(REDIS_URL, "GET", ["dingbantongshi:test"]) == "ok"
    assert worker.redis_command(REDIS_URL, "DEL", ["dingbantongshi:test"]) == 1


@pytest.mark.skipif(not MONGO_URL, reason="DINGBANTONGSHI_TEST_MONGO_URL not configured")
def test_mongo_operations() -> None:
    worker = DataWorker()
    worker.mongo_operation(
        MONGO_URL,
        "dingbantongshi_test",
        "items",
        "delete",
        {"filter": {}},
    )
    inserted = worker.mongo_operation(
        MONGO_URL,
        "dingbantongshi_test",
        "items",
        "insert",
        {"document": {"name": "alpha", "amount": 10}},
    )
    assert inserted.get("insertedId")
    rows = worker.mongo_operation(
        MONGO_URL,
        "dingbantongshi_test",
        "items",
        "find",
        {"filter": {"name": "alpha"}},
    )
    assert rows[0]["amount"] == 10
    updated = worker.mongo_operation(
        MONGO_URL,
        "dingbantongshi_test",
        "items",
        "update",
        {"filter": {"name": "alpha"}, "update": {"$set": {"amount": 20}}},
    )
    assert updated["modifiedCount"] == 1
    assert (
        worker.mongo_operation(
            MONGO_URL,
            "dingbantongshi_test",
            "items",
            "count",
            {"filter": {"name": "alpha"}},
        )
        == 1
    )
