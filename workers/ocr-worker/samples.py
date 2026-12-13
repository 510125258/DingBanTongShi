"""Generate synthetic, redacted receipt samples for OCR evaluation."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/simhei.ttf",
    "C:/Windows/Fonts/simsun.ttc",
    "C:/Windows/Fonts/arial.ttf",
]

RECEIPTS: list[dict[str, Any]] = [
    {
        "vendor": "上海云帆贸易有限公司",
        "invoice_no": "INV-2026-0001",
        "date": "2026-12-07",
        "amount": "1280.50",
    },
    {
        "vendor": "深圳星河科技有限公司",
        "invoice_no": "INV-2026-0002",
        "date": "2026-12-08",
        "amount": "860.00",
    },
    {
        "vendor": "北京远山咨询有限公司",
        "invoice_no": "INV-2026-0003",
        "date": "2026-12-09",
        "amount": "2450.75",
    },
    {
        "vendor": "杭州青禾电商有限公司",
        "invoice_no": "INV-2026-0004",
        "date": "2026-12-10",
        "amount": "399.99",
    },
    {
        "vendor": "广州南风物流有限公司",
        "invoice_no": "INV-2026-0005",
        "date": "2026-12-11",
        "amount": "1780.20",
    },
    {
        "vendor": "成都锦里文化有限公司",
        "invoice_no": "INV-2026-0006",
        "date": "2026-12-12",
        "amount": "520.00",
    },
    {
        "vendor": "苏州明远制造有限公司",
        "invoice_no": "INV-2026-0007",
        "date": "2026-12-13",
        "amount": "9920.10",
    },
    {
        "vendor": "南京云杉供应链有限公司",
        "invoice_no": "INV-2026-0008",
        "date": "2026-12-14",
        "amount": "76.50",
    },
]


def _font_path() -> str:
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return candidate
    raise FileNotFoundError("no Chinese font found for sample generation")


def _draw_receipt(
    path: Path,
    item: dict[str, Any],
    font_path: str,
    alternate: bool,
) -> None:
    image = Image.new("RGB", (900, 620), "white")
    draw = ImageDraw.Draw(image)
    title_font = ImageFont.truetype(font_path, 36)
    label_font = ImageFont.truetype(font_path, 26)
    value_font = ImageFont.truetype(font_path, 26)
    small_font = ImageFont.truetype(font_path, 21)

    draw.text((40, 28), "电子发票", font=title_font, fill="black")
    draw.line((40, 82, 860, 82), fill="black", width=2)

    left = 40 if not alternate else 70
    draw.text((left, 105), f"销售方：{item['vendor']}", font=label_font, fill="black")
    draw.text((left, 150), f"发票号码：{item['invoice_no']}", font=label_font, fill="black")
    draw.text((left, 195), f"开票日期：{item['date']}", font=label_font, fill="black")

    draw.text((left, 260), "项目", font=small_font, fill="black")
    draw.text((left + 420, 260), "金额", font=small_font, fill="black")
    draw.line((left, 292, 860, 292), fill="black", width=1)

    items = [
        ("办公用品", "680.00"),
        ("物流服务", "420.00"),
        ("其他", "180.50"),
    ]
    y = 310
    for name, value in items:
        draw.text((left, y), name, font=value_font, fill="black")
        draw.text((left + 420, y), value, font=value_font, fill="black")
        y += 45

    draw.line((left, y + 10, 860, y + 10), fill="black", width=1)
    draw.text((left, y + 30), f"合计金额：￥{item['amount']}", font=label_font, fill="black")
    draw.text(
        (left, y + 78),
        "备注：顶班同事 合成测试票据，无真实数据",
        font=small_font,
        fill="#444444",
    )

    image.save(path)


def generate_samples(output_dir: str | Path) -> list[dict[str, Any]]:
    directory = Path(output_dir)
    directory.mkdir(parents=True, exist_ok=True)
    font_path = _font_path()
    ground_truth: list[dict[str, Any]] = []

    for index, item in enumerate(RECEIPTS, start=1):
        filename = f"sample-{index:02d}.png"
        _draw_receipt(directory / filename, item, font_path, alternate=index % 2 == 0)
        ground_truth.append({"file": filename, **item})

    (directory / "ground_truth.json").write_text(
        json.dumps(ground_truth, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return ground_truth
