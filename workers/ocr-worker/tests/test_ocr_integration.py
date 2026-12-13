import pytest
from ocr_worker import evaluate_samples

pytestmark = pytest.mark.ocr


def test_ocr_accuracy_and_speed(tmp_path) -> None:
    metrics = evaluate_samples(tmp_path)

    print(metrics)
    assert metrics["accuracy"] >= 0.9
    assert metrics["avg_seconds"] < 3.0
