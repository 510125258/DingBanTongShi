import json

from samples import generate_samples


def test_generate_samples(tmp_path) -> None:
    ground_truth = generate_samples(tmp_path)

    assert len(ground_truth) == 8
    assert (tmp_path / "sample-01.png").exists()
    assert (tmp_path / "sample-08.png").exists()

    saved = json.loads((tmp_path / "ground_truth.json").read_text(encoding="utf-8"))
    assert saved[0]["vendor"] == "上海云帆贸易有限公司"
    assert saved[0]["amount"] == "1280.50"
