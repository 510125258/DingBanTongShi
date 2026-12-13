from ocr_worker import _normalize_amount, _normalize_date, _normalize_result, extract_fields


def test_extract_receipt_fields() -> None:
    text = """
电子发票
销售方：上海云帆贸易有限公司
发票号码：INV-2026-0001
开票日期：2026-12-07
合计金额：￥1,280.50
"""

    assert extract_fields(text) == {
        "vendor": "上海云帆贸易有限公司",
        "invoice_no": "INV-2026-0001",
        "date": "2026-12-07",
        "amount": "1280.50",
    }


def test_extract_with_fullwidth_colon_and_chinese_date() -> None:
    text = "供应商：深圳星河科技有限公司\n单号：INV-2026-0002\n日期：2026年12月8日\n金额：860.00"

    assert extract_fields(text) == {
        "vendor": "深圳星河科技有限公司",
        "invoice_no": "INV-2026-0002",
        "date": "2026-12-08",
        "amount": "860.00",
    }


def test_extract_missing_fields() -> None:
    assert extract_fields("没有任何字段") == {
        "vendor": None,
        "invoice_no": None,
        "date": None,
        "amount": None,
    }


def test_normalize_date() -> None:
    assert _normalize_date("2026", "1", "2") == "2026-01-02"


def test_normalize_amount() -> None:
    assert _normalize_amount("1,280.5") == "1280.50"


def test_normalize_result_keeps_box() -> None:
    lines = _normalize_result(
        (
            [
                [
                    [[0, 0], [10, 0], [10, 5], [0, 5]],
                    "保存",
                    0.9,
                ]
            ],
            0.1,
        )
    )

    assert lines == [
        {
            "text": "保存",
            "score": 0.9,
            "box": [[0.0, 0.0], [10.0, 0.0], [10.0, 5.0], [0.0, 5.0]],
        }
    ]
