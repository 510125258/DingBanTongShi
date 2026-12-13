import base64
import hashlib
import json
import sqlite3
import threading
import time
import zipfile
from datetime import datetime
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote

import data_worker
import pytest
from data_worker import DataWorker, DataWorkerError


def test_xlsx_roundtrip(tmp_path) -> None:
    path = tmp_path / "orders.xlsx"
    worker = DataWorker()

    worker.write_xlsx(path, [["order", "amount"], ["A-1", 100], ["B-2", 200]])

    assert worker.read_xlsx(path) == [
        ["order", "amount"],
        ["A-1", 100],
        ["B-2", 200],
    ]


def test_xlsx_inspect_lists_sheets_headers_and_samples(tmp_path) -> None:
    from openpyxl import Workbook

    path = tmp_path / "inspect.xlsx"
    workbook = Workbook()
    orders = workbook.active
    orders.title = "订单"
    orders.append(["订单号", "金额"])
    orders.append(["A-1", 100])
    orders.append(["A-2", 200])
    summary = workbook.create_sheet("汇总")
    summary.append(["店铺", "净销售额"])
    summary.append(["旗舰店", 300])
    workbook.save(path)

    info = DataWorker().inspect_xlsx(path)

    assert info["active"] == "订单"
    assert [sheet["name"] for sheet in info["sheets"]] == ["订单", "汇总"]
    assert info["sheets"][0]["headers"] == ["订单号", "金额"]
    assert info["sheets"][0]["rows"] == 2
    assert info["sheets"][0]["sample"][:2] == [["订单号", "金额"], ["A-1", 100]]
    assert info["sheets"][1]["headers"] == ["店铺", "净销售额"]


def test_xlsx_read_normalizes_datetime_values(tmp_path) -> None:
    from openpyxl import Workbook

    path = tmp_path / "dated.xlsx"
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.append(["date"])
    worksheet.append([datetime(2026, 11, 1, 8, 30)])
    workbook.save(path)

    assert DataWorker().read_xlsx(path) == [["date"], ["2026-11-01T08:30:00"]]


def test_excel_formula_and_template_styles(tmp_path) -> None:
    from openpyxl import Workbook, load_workbook
    from openpyxl.formatting.rule import CellIsRule
    from openpyxl.styles import Border, Font, PatternFill, Side

    worker = DataWorker()
    data_path = tmp_path / "orders.xlsx"
    worker.write_xlsx(
        data_path,
        [["order", "amount", "total"], ["A-1", 100, None], ["B-2", 200, None]],
    )
    worker.update_xlsx(data_path, "C2", "=SUM(B2:B3)")
    workbook = load_workbook(data_path)
    try:
        assert workbook.active["C2"].value == "=SUM(B2:B3)"
    finally:
        workbook.close()

    template = tmp_path / "template.xlsx"
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Header"
    worksheet.append(["订单", "金额", "合计"])
    for cell in worksheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2563EB")
        cell.border = Border(bottom=Side(style="thin", color="1E40AF"))
    worksheet.column_dimensions["A"].width = 22
    worksheet.row_dimensions[1].height = 30
    worksheet.merge_cells("A1:C1")
    worksheet.conditional_formatting.add(
        "A1:C1",
        CellIsRule(
            operator="greaterThan",
            formula=["0"],
            fill=PatternFill("solid", fgColor="FEE2E2"),
        ),
    )
    workbook.save(template)
    workbook.close()

    worker.apply_xlsx_template(
        template,
        "Header",
        "A1:C1",
        data_path,
        "Sheet1",
        "A1:C3",
        include_values=False,
    )

    workbook = load_workbook(data_path)
    try:
        worksheet = workbook.active
        assert worksheet["A1"].font.bold is True
        assert worksheet["A1"].fill.fgColor.rgb.endswith("2563EB")
        assert worksheet["A1"].border.bottom.style == "thin"
        assert worksheet["A1"].value == "order"
        assert worksheet["A2"].value == "A-1"
        assert worksheet["A2"].font.bold is True
        assert worksheet.column_dimensions["A"].width == 22
        assert worksheet.row_dimensions[2].height == 30
        assert "A1:C1" in {str(merged) for merged in worksheet.merged_cells.ranges}
        conditional_ranges = {
            str(conditional.sqref) for conditional in worksheet.conditional_formatting
        }
        assert "A1:C1" in conditional_ranges
        rules = [
            rule for conditional in worksheet.conditional_formatting for rule in conditional.rules
        ]
        assert any(rule.operator == "greaterThan" for rule in rules)
    finally:
        workbook.close()


def test_multiple_sheets(tmp_path) -> None:
    path = tmp_path / "multi.xlsx"
    worker = DataWorker()

    worker.create_xlsx(
        path,
        {
            "Orders": [["order"], ["A-1"]],
            "Summary": [["total"], [300]],
        },
    )

    assert worker.read_xlsx(path, sheet="Orders") == [["order"], ["A-1"]]
    assert worker.read_xlsx(path, sheet="Summary") == [["total"], [300]]


def test_cell_range(tmp_path) -> None:
    path = tmp_path / "range.xlsx"
    worker = DataWorker()
    worker.write_xlsx(
        path,
        [
            ["a", "b", "c"],
            [1, 2, 3],
            [4, 5, 6],
        ],
    )

    assert worker.read_xlsx(path, cell_range="A1:B2") == [["a", "b"], [1, 2]]


def test_append(tmp_path) -> None:
    path = tmp_path / "append.xlsx"
    worker = DataWorker()
    worker.write_xlsx(path, [["id"], ["A-1"]])

    worker.append_xlsx(path, [["B-2"]])

    assert worker.read_xlsx(path) == [["id"], ["A-1"], ["B-2"]]


def test_excel_delete_sort_and_format(tmp_path) -> None:
    path = tmp_path / "orders.xlsx"
    worker = DataWorker()
    worker.write_xlsx(
        path,
        [["order", "amount"], ["A-1", 100], ["B-2", 200], ["C-3", 50], ["D-4", 300]],
    )

    worker.delete_xlsx_rows(path, "Sheet1", 2, 1)
    assert worker.read_xlsx(path) == [
        ["order", "amount"],
        ["B-2", 200],
        ["C-3", 50],
        ["D-4", 300],
    ]

    worker.sort_xlsx(path, "Sheet1", 1, descending=True)
    assert worker.read_xlsx(path) == [
        ["order", "amount"],
        ["D-4", 300],
        ["B-2", 200],
        ["C-3", 50],
    ]

    worker.format_xlsx_range(
        path,
        "Sheet1",
        "A1:B1",
        number_format="@",
        bold=True,
        fill_color="FFF2CC",
        font_color="000000",
    )
    from openpyxl import load_workbook

    workbook = load_workbook(path)
    cell = workbook["Sheet1"]["A1"]
    assert cell.font.bold is True
    assert cell.number_format == "@"
    assert cell.fill.start_color.rgb.endswith("FFF2CC")
    workbook.close()


def test_convert_image(tmp_path) -> None:
    from PIL import Image

    source = tmp_path / "shot.png"
    target = tmp_path / "out" / "small.jpg"
    Image.new("RGBA", (200, 120), (255, 0, 0, 255)).save(source)
    worker = DataWorker()

    result = worker.convert_image(
        source,
        target,
        image_format="JPEG",
        quality=70,
        max_width=100,
        max_height=100,
    )
    assert result["format"] == "JPEG"
    assert target.exists()
    with Image.open(target) as image:
        assert image.format == "JPEG"
        assert image.width <= 100
        assert image.height <= 100

    with pytest.raises(DataWorkerError, match="already exists"):
        worker.convert_image(source, target, image_format="JPEG")


def test_append_csv(tmp_path) -> None:
    path = tmp_path / "orders.csv"
    worker = DataWorker()
    worker.write_csv(path, [["order", "amount"], ["A-1", 100]])
    worker.append_csv(path, [["B-2", 200]])
    assert worker.read_csv(path) == [["order", "amount"], ["A-1", "100"], ["B-2", "200"]]


def test_save_xlsx_as(tmp_path) -> None:
    worker = DataWorker()
    source = tmp_path / "orders.xlsx"
    target = tmp_path / "backup" / "orders-copy.xlsx"
    worker.write_xlsx(source, [["order"], ["A-1"]])

    worker.save_xlsx_as(source, target)

    assert source.exists()
    assert worker.read_xlsx(target) == [["order"], ["A-1"]]

    with pytest.raises(DataWorkerError, match="target already exists"):
        worker.save_xlsx_as(source, target)

    worker.save_xlsx_as(source, target, overwrite=True)


def test_filter_rows() -> None:
    worker = DataWorker()
    rows = [["order", "amount"], ["A-1", 100], ["B-2", 200]]

    assert worker.filter_rows(rows, 1, 100) == [["A-1", 100]]


def test_update_and_filter_xlsx(tmp_path) -> None:
    path = tmp_path / "orders.xlsx"
    worker = DataWorker()
    worker.write_xlsx(path, [["order", "amount"], ["A-1", 100], ["B-2", 200]], "Orders")

    worker.update_xlsx(path, "B2", 999, sheet="Orders")
    assert worker.read_xlsx(path, sheet="Orders")[1] == ["A-1", 999]
    assert worker.filter_xlsx(path, 1, 200, sheet="Orders") == [["B-2", 200]]


def test_csv_utf8(tmp_path) -> None:
    path = tmp_path / "orders.csv"
    worker = DataWorker()
    worker.write_csv(path, [["订单", "金额"], ["A-1", "100"]])

    assert worker.read_csv(path) == [["订单", "金额"], ["A-1", "100"]]


def test_csv_gbk(tmp_path) -> None:
    path = tmp_path / "gbk.csv"
    worker = DataWorker()
    worker.write_csv(path, [["订单", "金额"], ["A-1", "100"]], encoding="gbk")

    assert worker.read_csv(path) == [["订单", "金额"], ["A-1", "100"]]


def test_csv_delimiter(tmp_path) -> None:
    path = tmp_path / "semicolon.csv"
    worker = DataWorker()
    worker.write_csv(path, [["a", "b"], ["1", "2"]], delimiter=";")

    assert worker.read_csv(path, delimiter=";") == [["a", "b"], ["1", "2"]]


def test_missing_file(tmp_path) -> None:
    worker = DataWorker()

    with pytest.raises(DataWorkerError, match="failed to read xlsx"):
        worker.read_xlsx(tmp_path / "missing.xlsx")


def test_locked_file(tmp_path) -> None:
    win32file = pytest.importorskip("win32file")
    path = tmp_path / "locked.xlsx"
    worker = DataWorker()
    worker.write_xlsx(path, [["value"], [1]])

    handle = win32file.CreateFile(
        str(path),
        win32file.GENERIC_READ | win32file.GENERIC_WRITE,
        0,
        None,
        win32file.OPEN_EXISTING,
        0,
        None,
    )

    try:
        with pytest.raises(DataWorkerError, match="file may be locked"):
            worker.write_xlsx(path, [["value"], [2]])
    finally:
        win32file.CloseHandle(handle)


def test_com_without_running_excel(monkeypatch) -> None:
    win32com_client = pytest.importorskip("win32com.client")

    def not_running(_progid: str):
        raise RuntimeError("not running")

    monkeypatch.setattr(win32com_client, "GetActiveObject", not_running)

    with pytest.raises(DataWorkerError, match="no running Excel instance"):
        DataWorker().com_read_write("anything.xlsx", "A1", "value")


def test_copy_move_rename_file(tmp_path) -> None:
    worker = DataWorker()
    source = tmp_path / "source.txt"
    source.write_text("hello", encoding="utf-8")
    copied = tmp_path / "copied.txt"
    moved = tmp_path / "moved.txt"
    renamed = tmp_path / "renamed.txt"

    worker.copy_file(source, copied)
    worker.move_file(copied, moved)
    worker.rename_file(moved, "renamed.txt")

    assert copied.exists() is False
    assert moved.exists() is False
    assert renamed.read_text(encoding="utf-8") == "hello"


def test_archive_file_by_type(tmp_path) -> None:
    worker = DataWorker()
    source = tmp_path / "invoice.pdf"
    source.write_text("pdf", encoding="utf-8")

    target = Path(worker.archive_file(source, tmp_path / "archive", "byType"))

    assert target == tmp_path / "archive" / "pdf" / "invoice.pdf"
    assert target.exists()


def test_file_system_helpers(tmp_path) -> None:
    worker = DataWorker()
    folder = tmp_path / "nested" / "folder"
    worker.create_directory(folder)
    assert folder.is_dir()

    text_path = folder / "note.txt"
    worker.write_text_file(text_path, "第一行\n")
    worker.write_text_file(text_path, "第二行\n", append=True)
    assert worker.read_text_file(text_path) == "第一行\n第二行\n"

    gbk_path = folder / "gbk.txt"
    worker.write_text_file(gbk_path, "中文内容", encoding="gbk")
    assert worker.read_text_file(gbk_path, encoding="gbk") == "中文内容"

    info = worker.get_file_info(text_path)
    assert info["exists"] is True
    assert info["isDirectory"] is False
    assert info["size"] > 0
    assert worker.get_file_info(folder / "missing.txt")["exists"] is False

    rows = worker.list_directory(folder, "*.txt")
    assert {row[0] for row in rows} == {"note.txt", "gbk.txt"}
    assert rows[0][2] == "file"

    expected = hashlib.sha256("第一行\n第二行\n".encode("utf-8")).hexdigest()
    assert worker.hash_file(text_path) == expected

    permanent = folder / "delete-me.txt"
    permanent.write_text("x", encoding="utf-8")
    worker.delete_path(permanent, recycle=False)
    assert permanent.exists() is False


def test_zip_and_unzip(tmp_path) -> None:
    worker = DataWorker()
    source = tmp_path / "source"
    source.mkdir()
    (source / "a.txt").write_text("A", encoding="utf-8")
    nested = source / "nested"
    nested.mkdir()
    (nested / "b.txt").write_text("B", encoding="utf-8")

    archive_path = tmp_path / "bundle.zip"
    worker.zip_path(source, archive_path)
    extracted = tmp_path / "extracted"
    worker.unzip_path(archive_path, extracted)

    assert (extracted / source.name / "a.txt").read_text(encoding="utf-8") == "A"
    assert (extracted / source.name / "nested" / "b.txt").read_text(encoding="utf-8") == "B"

    malicious = tmp_path / "malicious.zip"
    with zipfile.ZipFile(malicious, "w") as archive:
        archive.writestr("../escape.txt", "bad")
    with pytest.raises(DataWorkerError, match="unsafe zip entry"):
        worker.unzip_path(malicious, tmp_path / "safe")


def test_resolve_path_operations(tmp_path) -> None:
    worker = DataWorker()
    path = tmp_path / "folder" / "report.xlsx"

    assert worker.resolve_path(path, "dirname") == str(tmp_path / "folder")
    assert worker.resolve_path(path, "basename") == "report.xlsx"
    assert worker.resolve_path(path, "stem") == "report"
    assert worker.resolve_path(path, "extname") == ".xlsx"
    assert worker.resolve_path(path, "join", "backup") == str(path / "backup")
    with pytest.raises(DataWorkerError):
        worker.resolve_path(path, "unknown")


class _TwilioHandler(BaseHTTPRequestHandler):
    received: list[dict] = []

    def do_POST(self) -> None:  # noqa: N802 - http.server callback name
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        type(self).received.append(
            {
                "path": self.path,
                "headers": dict(self.headers.items()),
                "body": body.decode("utf-8"),
            }
        )
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"sid": "CA123", "status": "queued"}')

    def log_message(self, *_args) -> None:
        return


class _RecordingHandler(BaseHTTPRequestHandler):
    received: list[dict] = []
    response_body = b'{"ok": true}'

    def do_POST(self) -> None:  # noqa: N802 - http.server callback name
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        type(self).received.append(
            {
                "path": self.path,
                "headers": dict(self.headers.items()),
                "body": body.decode("utf-8"),
            }
        )
        if self.path == "/oauth/token":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"access_token": "oauth-token", "token_type": "Bearer"}')
            return
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(type(self).response_body)

    def log_message(self, *_args) -> None:
        return


def test_http_request_and_im(tmp_path) -> None:
    _RecordingHandler.received.clear()
    server = HTTPServer(("127.0.0.1", 0), _RecordingHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{server.server_port}/hook"
    worker = DataWorker()

    try:
        result = worker.http_request("POST", url, json_body={"order": "A-1"})
        assert result["status"] == 201
        assert result["json"] == {"ok": True}
        assert json.loads(_RecordingHandler.received[0]["body"]) == {"order": "A-1"}

        worker.send_im(url, "完成", provider="wecom")
        assert json.loads(_RecordingHandler.received[1]["body"]) == {
            "msgtype": "text",
            "text": {"content": "完成"},
        }

        worker.http_request(
            "POST",
            url,
            form={"order": "A-1", "status": "new"},
            cookies={"token": "abc123"},
            username="user",
            password="pass",
        )
        form_request = _RecordingHandler.received[2]
        assert form_request["body"] == "order=A-1&status=new"
        assert form_request["headers"]["Content-Type"] == "application/x-www-form-urlencoded"
        assert form_request["headers"]["Cookie"] == "token=abc123"
        assert form_request["headers"]["Authorization"] == "Basic dXNlcjpwYXNz"

        worker.http_request("POST", url, bearer_token="bearer-123")
        assert _RecordingHandler.received[3]["headers"]["Authorization"] == "Bearer bearer-123"

        worker.http_request(
            "POST",
            url,
            api_key="key-123",
            api_key_name="X-API-Key",
            api_key_in="query",
        )
        assert _RecordingHandler.received[4]["path"] == "/hook?X-API-Key=key-123"

        token_url = f"http://127.0.0.1:{server.server_port}/oauth/token"
        worker.http_request(
            "POST",
            url,
            oauth2={
                "tokenUrl": token_url,
                "clientId": "client",
                "clientSecret": "secret",
                "scope": "orders.read",
            },
        )
        token_request = _RecordingHandler.received[5]
        assert token_request["path"] == "/oauth/token"
        assert "grant_type=client_credentials" in token_request["body"]
        assert _RecordingHandler.received[6]["headers"]["Authorization"] == "Bearer oauth-token"

        saved = tmp_path / "response.json"
        worker.http_request("GET", url, save_to=saved)
        assert saved.exists()
    finally:
        server.shutdown()
        server.server_close()


def test_twilio_sms_and_voice() -> None:
    _TwilioHandler.received.clear()
    server = HTTPServer(("127.0.0.1", 0), _TwilioHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    connection = (
        # secretlint-disable-next-line
        "twilio://AC123:token@api.twilio.com?from=%2B15550001111"
        f"&baseUrl=http://127.0.0.1:{server.server_port}"
    )
    worker = DataWorker()

    try:
        sms = worker.send_sms(
            connection,
            ["13800138000"],
            "",
            "订单 {order} 已完成",
            {"order": "A-1"},
        )
        assert sms["provider"] == "twilio"
        assert sms["messageIds"] == ["CA123"]
        sms_request = _TwilioHandler.received[0]
        assert sms_request["path"] == "/2010-04-01/Accounts/AC123/Messages.json"
        assert sms_request["headers"]["Authorization"] == "Basic " + base64.b64encode(
            b"AC123:token"
        ).decode("ascii")
        sms_form = parse_qs(sms_request["body"])
        assert sms_form["From"] == ["+15550001111"]
        assert sms_form["To"] == ["+8613800138000"]
        assert sms_form["Body"] == ["订单 A-1 已完成"]

        voice = worker.send_voice(
            connection,
            ["+15551234567"],
            "金额 {amount} 元",
            {"amount": "100"},
            play_times=2,
        )
        assert voice["messageIds"] == ["CA123"]
        voice_request = _TwilioHandler.received[1]
        assert voice_request["path"] == "/2010-04-01/Accounts/AC123/Calls.json"
        voice_form = parse_qs(voice_request["body"])
        assert voice_form["To"] == ["+15551234567"]
        assert voice_form["Twiml"] == [
            '<Response><Say language="zh-CN" loop="2">金额 100 元</Say></Response>'
        ]
    finally:
        server.shutdown()
        server.server_close()


def test_generic_webhook_sms_and_voice() -> None:
    _TwilioHandler.received.clear()
    server = HTTPServer(("127.0.0.1", 0), _TwilioHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/gateway"
    worker = DataWorker()

    try:
        sms = worker.send_sms(url, ["13800138000"], "签名", "模板", {"code": "1"})
        assert sms["provider"] == "generic"
        sms_body = json.loads(_TwilioHandler.received[0]["body"])
        assert sms_body["type"] == "sms"
        assert sms_body["phoneNumbers"] == ["13800138000"]
        assert sms_body["signName"] == "签名"
        assert sms_body["templateParams"] == {"code": "1"}

        voice = worker.send_voice(url, ["13900139000"], "语音模板", {"code": "2"}, play_times=2)
        assert voice["provider"] == "generic"
        voice_body = json.loads(_TwilioHandler.received[1]["body"])
        assert voice_body["type"] == "voice"
        assert voice_body["playTimes"] == 2
        assert voice_body["phoneNumbers"] == ["13900139000"]
    finally:
        server.shutdown()
        server.server_close()


def test_wait_for_file(tmp_path) -> None:
    worker = DataWorker()
    path = tmp_path / "ready.txt"
    thread = threading.Thread(target=lambda: (time.sleep(0.1), path.write_text("ok")), daemon=True)
    thread.start()

    result = worker.wait_for_file(path, timeout_seconds=2)

    assert result["found"] is True
    assert path.read_text() == "ok"


def test_query_sqlite_database(tmp_path) -> None:
    database = tmp_path / "dingbantongshi.db"
    connection = sqlite3.connect(database)
    connection.execute("create table orders (id text primary key, amount integer)")
    connection.execute("insert into orders values (?, ?)", ("A-1", 100))
    connection.commit()
    connection.close()

    worker = DataWorker()
    result = worker.query_database(database, "select id, amount from orders where id = ?", ["A-1"])

    assert result == {
        "columns": ["id", "amount"],
        "rows": [["A-1", 100]],
        "affectedRows": 0,
    }


def test_execute_sqlite_database(tmp_path) -> None:
    database = tmp_path / "dingbantongshi.db"
    connection = sqlite3.connect(database)
    connection.execute("create table orders (id text primary key, status text)")
    connection.commit()
    connection.close()

    worker = DataWorker()
    inserted = worker.execute_database(
        database,
        "insert into orders values (?, ?)",
        ["A-1", "new"],
    )
    updated = worker.execute_database(
        database,
        "update orders set status = ? where id = ?",
        ["done", "A-1"],
    )
    rows = worker.query_database(database, "select id, status from orders")

    assert inserted["affectedRows"] == 1
    assert updated["affectedRows"] == 1
    assert rows["rows"] == [["A-1", "done"]]


def test_database_transaction_commits_and_rolls_back(tmp_path) -> None:
    database = tmp_path / "dingbantongshi.db"
    connection = sqlite3.connect(database)
    connection.execute("create table orders (id text primary key, status text)")
    connection.commit()
    connection.close()

    worker = DataWorker()
    committed = worker.transaction_database(
        database,
        [
            {"query": "insert into orders values (?, ?)", "params": ["A-1", "new"]},
            {"query": "update orders set status = ? where id = ?", "params": ["done", "A-1"]},
        ],
    )

    assert committed["affectedRows"] == 2
    assert worker.query_database(database, "select status from orders")["rows"] == [["done"]]

    with pytest.raises(DataWorkerError):
        worker.transaction_database(
            database,
            [
                {"query": "insert into orders values (?, ?)", "params": ["B-2", "new"]},
                {"query": "insert into missing_table values (1)"},
            ],
        )

    assert worker.query_database(database, "select id from orders")["rows"] == [["A-1"]]


class _FakeSftpAttributes:
    def __init__(self, filename: str, mode: int, size: int = 0) -> None:
        self.filename = filename
        self.st_mode = mode
        self.st_size = size
        self.st_mtime = 1767225600


class _FakeSftp:
    def __init__(self) -> None:
        import stat

        self.dir_mode = stat.S_IFDIR | 0o755
        self.file_mode = stat.S_IFREG | 0o644
        self.directories = {"/", "/upload", "/upload/orders"}
        self.files: dict[str, bytes] = {"/upload/orders/old.txt": b"old"}
        self.closed = False

    def stat(self, path: str):
        import posixpath

        if path in self.directories:
            return _FakeSftpAttributes(posixpath.basename(path), self.dir_mode)
        if path in self.files:
            return _FakeSftpAttributes(
                posixpath.basename(path), self.file_mode, len(self.files[path])
            )
        raise FileNotFoundError(path)

    def mkdir(self, path: str) -> None:
        self.directories.add(path)

    def put(self, local: str, remote: str) -> None:
        self.files[remote] = Path(local).read_bytes()

    def get(self, remote: str, local: str) -> None:
        Path(local).write_bytes(self.files[remote])

    def listdir_attr(self, path: str):
        prefix = path.rstrip("/") + "/"
        rows = []
        for directory in self.directories:
            if directory.startswith(prefix) and "/" not in directory[len(prefix) :]:
                rows.append(_FakeSftpAttributes(directory[len(prefix) :], self.dir_mode))
        for file_path, content in self.files.items():
            if file_path.startswith(prefix) and "/" not in file_path[len(prefix) :]:
                rows.append(
                    _FakeSftpAttributes(file_path[len(prefix) :], self.file_mode, len(content))
                )
        return rows

    def remove(self, path: str) -> None:
        del self.files[path]

    def rmdir(self, path: str) -> None:
        self.directories.remove(path)

    def close(self) -> None:
        self.closed = True


class _FakeSshClient:
    def __init__(self) -> None:
        self.closed = False

    def close(self) -> None:
        self.closed = True


def test_sftp_connection_parsing() -> None:
    worker = DataWorker()
    info = worker._parse_sftp_connection(
        "sftp://user:p%40ss@host:2222/upload?key=C%3A%5Ckey.pem&passphrase=secret"
        "&knownHosts=C%3A%5Cknown_hosts"
    )

    assert info["host"] == "host"
    assert info["port"] == 2222
    assert info["username"] == "user"
    assert info["password"] == "p@ss"
    assert info["basePath"] == "/upload"
    assert info["key"] == "C:\\key.pem"
    assert info["passphrase"] == "secret"
    assert info["knownHosts"] == "C:\\known_hosts"
    assert worker._resolve_sftp_path(info, "orders/a.txt") == "/upload/orders/a.txt"
    assert worker._resolve_sftp_path(info, "/tmp/a.txt") == "/tmp/a.txt"


def test_sftp_upload_download_list_and_delete(monkeypatch, tmp_path) -> None:
    worker = DataWorker()
    sftp = _FakeSftp()
    client = _FakeSshClient()
    info = {"basePath": "/upload"}
    monkeypatch.setattr(
        worker,
        "_connect_sftp",
        lambda _connection: (client, sftp, info),
    )
    source = tmp_path / "report.txt"
    source.write_text("report", encoding="utf-8")

    uploaded = worker.sftp_upload(
        "sftp://user:pass@host/upload",
        source,
        "orders/report.txt",
        overwrite=True,
    )
    assert uploaded["remotePath"] == "/upload/orders/report.txt"
    assert sftp.files["/upload/orders/report.txt"] == b"report"
    assert client.closed and sftp.closed

    target = tmp_path / "download" / "old.txt"
    downloaded = worker.sftp_download(
        "sftp://user:pass@host/upload",
        "orders/old.txt",
        target,
        overwrite=True,
    )
    assert downloaded["bytes"] == 3
    assert target.read_bytes() == b"old"

    rows = worker.sftp_list(
        "sftp://user:pass@host/upload",
        "orders",
        pattern="*.txt",
        max_entries=10,
    )
    assert [row[0] for row in rows] == ["old.txt", "report.txt"]
    assert rows[1][1] == "/upload/orders/report.txt"

    deleted = worker.sftp_delete("sftp://user:pass@host/upload", "orders/report.txt")
    assert deleted["deleted"] is True
    assert "/upload/orders/report.txt" not in sftp.files

    with pytest.raises(DataWorkerError, match="directory"):
        worker.sftp_delete("sftp://user:pass@host/upload", "orders")
    with pytest.raises(DataWorkerError, match="already exists"):
        worker.sftp_upload(
            "sftp://user:pass@host/upload",
            target,
            "orders/old.txt",
            overwrite=False,
        )


def test_ftp_connection_parsing() -> None:
    worker = DataWorker()
    info = worker._parse_ftp_connection(
        "ftps://user:p%40ss@ftp.example.com:2121/upload?passive=false&timeout=45&encoding=gbk"
    )
    assert info["scheme"] == "ftps"
    assert info["host"] == "ftp.example.com"
    assert info["port"] == 2121
    assert info["username"] == "user"
    assert info["password"] == "p@ss"
    assert info["basePath"] == "/upload"
    assert info["passive"] is False
    assert info["timeout"] == 45
    assert info["encoding"] == "gbk"
    assert worker._resolve_ftp_path(info, "orders/a.txt") == "/upload/orders/a.txt"
    assert worker._resolve_ftp_path(info, "/tmp/a.txt") == "/tmp/a.txt"


def test_ftp_upload_download_list_and_delete(tmp_path) -> None:
    from pyftpdlib.authorizers import DummyAuthorizer
    from pyftpdlib.handlers import FTPHandler
    from pyftpdlib.servers import FTPServer

    root = tmp_path / "ftp-root"
    root.mkdir()
    authorizer = DummyAuthorizer()
    authorizer.add_user("user", "pass", str(root), perm="elradfmwMT")
    handler = FTPHandler
    handler.authorizer = authorizer
    server = FTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(
        target=server.serve_forever,
        kwargs={"timeout": 0.05},
        daemon=True,
    )
    thread.start()
    port = server.socket.getsockname()[1]
    # secretlint-disable-next-line
    connection = f"ftp://user:pass@127.0.0.1:{port}"
    worker = DataWorker()
    source = tmp_path / "report.txt"
    source.write_text("report", encoding="utf-8")

    try:
        uploaded = worker.ftp_upload(connection, source, "orders/report.txt", overwrite=True)
        assert uploaded["remotePath"] == "/orders/report.txt"
        assert (root / "orders" / "report.txt").read_text(encoding="utf-8") == "report"

        target = tmp_path / "download" / "report.txt"
        downloaded = worker.ftp_download(
            connection,
            "orders/report.txt",
            target,
            overwrite=True,
        )
        assert downloaded["bytes"] == 6
        assert target.read_text(encoding="utf-8") == "report"

        rows = worker.ftp_list(connection, "orders", pattern="*.txt", max_entries=10)
        assert [row[0] for row in rows] == ["report.txt"]
        assert rows[0][1] == "/orders/report.txt"
        assert rows[0][2] == "file"
        assert rows[0][3] == 6

        with pytest.raises(DataWorkerError, match="already exists"):
            worker.ftp_upload(connection, source, "orders/report.txt", overwrite=False)

        worker.ftp_delete(connection, "orders/report.txt")
        assert not (root / "orders" / "report.txt").exists()
        with pytest.raises(DataWorkerError, match="directory"):
            worker.ftp_delete(connection, "orders")
        worker.ftp_delete(connection, "orders", recursive=True)
        assert not (root / "orders").exists()

        with pytest.raises(DataWorkerError, match="not found"):
            worker.ftp_download(connection, "missing.txt", tmp_path / "missing.txt")
    finally:
        server.close_all()
        thread.join(timeout=2)


def test_cloud_connection_parsing() -> None:
    worker = DataWorker()

    s3 = worker._parse_cloud_connection(
        "s3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio.example.com"
        "&region=us-east-1&pathStyle=true"
    )
    assert s3 == {
        "provider": "s3",
        "bucket": "bucket",
        "prefix": "prefix",
        "accessKey": "access",
        "secretKey": "secret",
        "endpoint": "https://minio.example.com",
        "region": "us-east-1",
        "pathStyle": True,
    }

    webdav = worker._parse_cloud_connection("webdavs://user:p%40ss@dav.example.com/base")
    assert webdav["provider"] == "webdav"
    assert webdav["baseUrl"] == "https://dav.example.com/base"
    assert webdav["basePath"] == "/base"
    assert webdav["password"] == "p@ss"

    with pytest.raises(DataWorkerError, match="endpoint"):
        worker._parse_cloud_connection("oss://access:secret@bucket")

    info = {"prefix": "prefix"}
    assert worker._s3_key(info, "orders/") == "prefix/orders"
    assert worker._s3_key(info, "orders/", local_name="report.xlsx") == (
        "prefix/orders/report.xlsx"
    )
    assert worker._s3_folder_prefix(info, "orders") == "prefix/orders/"


class _FakePaginator:
    def __init__(self, client) -> None:
        self.client = client

    def paginate(self, **kwargs):
        prefix = str(kwargs.get("Prefix") or "")
        delimiter = kwargs.get("Delimiter")
        keys = [key for key in self.client.objects if key.startswith(prefix)]
        page: dict = {"Contents": [], "CommonPrefixes": []}
        folders = set()
        for key in keys:
            remaining = key[len(prefix) :]
            if delimiter and delimiter in remaining:
                folders.add(prefix + remaining.split(delimiter, 1)[0] + delimiter)
                continue
            content, modified = self.client.objects[key]
            page["Contents"].append(
                {
                    "Key": key,
                    "Size": len(content),
                    "LastModified": modified,
                }
            )
        page["CommonPrefixes"] = [{"Prefix": folder} for folder in sorted(folders)]
        return iter([page])


class _FakeS3Client:
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, datetime]] = {}
        self.modified = datetime(2026, 12, 8, 12, 0, 0)

    def head_object(self, Bucket: str, Key: str):
        if Key not in self.objects:
            from botocore.exceptions import ClientError

            raise ClientError(
                {"Error": {"Code": "404"}, "ResponseMetadata": {"HTTPStatusCode": 404}},
                "HeadObject",
            )
        return {"ContentLength": len(self.objects[Key][0])}

    def upload_file(self, local: str, bucket: str, key: str) -> None:
        self.objects[key] = (Path(local).read_bytes(), self.modified)

    def download_file(self, bucket: str, key: str, local: str) -> None:
        Path(local).write_bytes(self.objects[key][0])

    def delete_object(self, Bucket: str, Key: str) -> None:
        del self.objects[Key]

    def delete_objects(self, Bucket: str, Delete: dict) -> None:
        for item in Delete.get("Objects", []):
            self.objects.pop(item["Key"], None)

    def get_paginator(self, _name: str):
        return _FakePaginator(self)


def test_s3_cloud_upload_download_list_and_delete(monkeypatch, tmp_path) -> None:
    worker = DataWorker()
    client = _FakeS3Client()
    monkeypatch.setattr(worker, "_s3_client", lambda _info: client)
    connection = "s3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio"
    source = tmp_path / "report.txt"
    source.write_text("report", encoding="utf-8")

    uploaded = worker.cloud_upload(connection, source, "orders/", overwrite=True)
    assert uploaded["remotePath"] == "prefix/orders/report.txt"
    assert client.objects["prefix/orders/report.txt"][0] == b"report"

    target = tmp_path / "download" / "report.txt"
    downloaded = worker.cloud_download(
        connection,
        "orders/report.txt",
        target,
        overwrite=True,
    )
    assert downloaded["bytes"] == 6
    assert target.read_text(encoding="utf-8") == "report"

    client.objects["prefix/orders/2026/archive.txt"] = (b"archive", client.modified)
    rows = worker.cloud_list(connection, "orders", max_entries=10)
    assert rows == [
        ["2026", "prefix/orders/2026", "folder", 0, ""],
        [
            "report.txt",
            "prefix/orders/report.txt",
            "file",
            6,
            "2026-12-08T12:00:00",
        ],
    ]

    worker.cloud_delete(connection, "orders/report.txt")
    assert "prefix/orders/report.txt" not in client.objects

    with pytest.raises(DataWorkerError, match="not found"):
        worker.cloud_delete(connection, "orders")

    deleted = worker.cloud_delete(connection, "orders", recursive=True)
    assert deleted["deleted"] == 1
    assert not client.objects


class _WebDavHandler(BaseHTTPRequestHandler):
    files: dict[str, bytes] = {}
    directories: set[str] = {"/dav"}

    def _authorized(self) -> bool:
        return self.headers.get("Authorization") == "Basic dXNlcjpwYXNz"

    def _send(self, status: int, body: bytes = b"") -> None:
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self) -> None:
        if not self._authorized():
            self._send(401)
            return
        path = unquote(self.path)
        self._send(200 if path in self.files or path in self.directories else 404)

    def do_PUT(self) -> None:
        if not self._authorized():
            self._send(401)
            return
        path = unquote(self.path)
        length = int(self.headers.get("Content-Length", "0"))
        self.files[path] = self.rfile.read(length)
        parts = path.rsplit("/", 1)[0]
        while parts and parts not in self.directories:
            self.directories.add(parts)
            parts = parts.rsplit("/", 1)[0]
        self._send(201)

    def do_GET(self) -> None:
        if not self._authorized():
            self._send(401)
            return
        path = unquote(self.path)
        if path not in self.files:
            self._send(404)
            return
        self._send(200, self.files[path])

    def do_DELETE(self) -> None:
        if not self._authorized():
            self._send(401)
            return
        path = unquote(self.path)
        if path in self.files:
            del self.files[path]
            self._send(204)
            return
        if path in self.directories:
            prefix = path.rstrip("/") + "/"
            for key in list(self.files):
                if key.startswith(prefix):
                    del self.files[key]
            for directory in list(self.directories):
                if directory == path or directory.startswith(prefix):
                    self.directories.remove(directory)
            self._send(204)
            return
        self._send(404)

    def do_PROPFIND(self) -> None:
        if not self._authorized():
            self._send(401)
            return
        path = unquote(self.path)
        depth = self.headers.get("Depth", "0")
        entries: list[tuple[str, bool, int]] = []
        if path in self.files:
            entries.append((path, False, len(self.files[path])))
        elif path in self.directories:
            entries.append((path.rstrip("/") + "/", True, 0))
            if depth != "0":
                prefix = path.rstrip("/") + "/"
                for directory in sorted(self.directories):
                    if directory.startswith(prefix) and directory != path:
                        remaining = directory[len(prefix) :]
                        if "/" not in remaining:
                            entries.append((directory + "/", True, 0))
                for file_path, content in sorted(self.files.items()):
                    if file_path.startswith(prefix):
                        remaining = file_path[len(prefix) :]
                        if "/" not in remaining:
                            entries.append((file_path, False, len(content)))
        body = ['<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">']
        for entry_path, is_directory, size in entries:
            resource = (
                "<d:resourcetype><d:collection/></d:resourcetype>"
                if is_directory
                else ("<d:resourcetype/>")
            )
            body.append(
                "<d:response><d:href>"
                + escape(entry_path)
                + "</d:href><d:propstat><d:prop>"
                + resource
                + f"<d:getcontentlength>{size}</d:getcontentlength>"
                + "<d:getlastmodified>Tue, 08 Dec 2026 12:00:00 GMT</d:getlastmodified>"
                + "</d:prop></d:propstat></d:response>"
            )
        body.append("</d:multistatus>")
        self._send(207, "".join(body).encode("utf-8"))

    def log_message(self, *_args) -> None:
        return


def test_webdav_cloud_operations(tmp_path) -> None:
    _WebDavHandler.files = {"/dav/existing.txt": b"existing"}
    _WebDavHandler.directories = {"/dav"}
    server = ThreadingHTTPServer(("127.0.0.1", 0), _WebDavHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    # secretlint-disable-next-line
    connection = f"webdav://user:pass@127.0.0.1:{server.server_port}/dav"
    worker = DataWorker()
    source = tmp_path / "report.txt"
    source.write_text("report", encoding="utf-8")

    try:
        uploaded = worker.cloud_upload(connection, source, "orders/", overwrite=True)
        assert uploaded["remotePath"] == "orders/report.txt"
        assert _WebDavHandler.files["/dav/orders/report.txt"] == b"report"

        target = tmp_path / "download" / "report.txt"
        downloaded = worker.cloud_download(
            connection,
            "orders/report.txt",
            target,
            overwrite=True,
        )
        assert downloaded["bytes"] == 6
        assert target.read_text(encoding="utf-8") == "report"

        rows = worker.cloud_list(connection, "orders", max_entries=10)
        assert rows == [
            [
                "report.txt",
                "orders/report.txt",
                "file",
                6,
                "Tue, 08 Dec 2026 12:00:00 GMT",
            ]
        ]

        worker.cloud_delete(connection, "orders/report.txt")
        assert "/dav/orders/report.txt" not in _WebDavHandler.files

        with pytest.raises(DataWorkerError, match="recursive"):
            worker.cloud_delete(connection, "orders")
        worker.cloud_delete(connection, "orders", recursive=True)
        assert "/dav/orders" not in _WebDavHandler.directories

        with pytest.raises(DataWorkerError):
            worker.cloud_download(connection, "missing.txt", tmp_path / "missing.txt")
    finally:
        server.shutdown()
        server.server_close()


class _FakeHttpResponse:
    def __init__(self, payload: dict) -> None:
        self.payload = payload

    def read(self) -> bytes:
        return json.dumps(self.payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None


def test_sms_connections_and_aliyun_request(monkeypatch) -> None:
    worker = DataWorker()
    captured: dict = {}

    def fake_urlopen(request, timeout):
        captured["url"] = request.full_url
        captured["timeout"] = timeout
        captured["body"] = parse_qs(request.data.decode("utf-8"))
        return _FakeHttpResponse(
            {"Code": "OK", "RequestId": "req-1", "BizId": "biz-1", "Message": "OK"}
        )

    monkeypatch.setattr(data_worker.urllib.request, "urlopen", fake_urlopen)
    result = worker.send_sms(
        "aliyun://access:secret@cn-hangzhou",
        ["13800138000", "+8613900139000"],
        "DingBanTongShi",
        "SMS_123456",
        {"code": "123456", "minutes": "5"},
    )

    assert result == {
        "provider": "aliyun",
        "requestId": "req-1",
        "messageIds": ["biz-1"],
    }
    assert captured["url"] == "https://dysmsapi.aliyuncs.com/"
    assert captured["timeout"] == 30
    body = captured["body"]
    assert body["AccessKeyId"] == ["access"]
    assert body["Action"] == ["SendSms"]
    assert body["RegionId"] == ["cn-hangzhou"]
    assert body["PhoneNumbers"] == ["13800138000,13900139000"]
    assert body["SignName"] == ["DingBanTongShi"]
    assert body["TemplateCode"] == ["SMS_123456"]
    assert json.loads(body["TemplateParam"][0]) == {"code": "123456", "minutes": "5"}
    assert body["Signature"][0]

    with pytest.raises(DataWorkerError, match="Tencent SMS connection"):
        worker._parse_sms_connection("tencent://id:secret@ap-guangzhou")


def test_tencent_sms_request(monkeypatch) -> None:
    worker = DataWorker()
    captured: dict = {}

    def fake_urlopen(request, timeout):
        captured["headers"] = {key.lower(): value for key, value in request.header_items()}
        captured["payload"] = json.loads(request.data.decode("utf-8"))
        captured["timeout"] = timeout
        return _FakeHttpResponse(
            {
                "Response": {
                    "SendStatusSet": [{"Code": "Ok", "SerialNo": "serial-1"}],
                    "RequestId": "req-2",
                }
            }
        )

    monkeypatch.setattr(data_worker.urllib.request, "urlopen", fake_urlopen)
    result = worker.send_sms(
        "tencent://secret-id:secret-key@ap-guangzhou?sdkAppId=1400000000",
        ["13800138000"],
        "DingBanTongShi",
        "123456",
        {"code": "123456", "minutes": "5"},
    )

    assert result == {
        "provider": "tencent",
        "requestId": "req-2",
        "messageIds": ["serial-1"],
    }
    assert captured["payload"] == {
        "PhoneNumberSet": ["+8613800138000"],
        "SmsSdkAppId": "1400000000",
        "SignName": "DingBanTongShi",
        "TemplateId": "123456",
        "TemplateParamSet": ["123456", "5"],
    }
    assert captured["headers"]["x-tc-action"] == "SendSms"
    assert captured["headers"]["x-tc-region"] == "ap-guangzhou"
    assert captured["headers"]["authorization"].startswith("TC3-HMAC-SHA256 Credential=secret-id/")
    assert "/sms/tc3_request" in captured["headers"]["authorization"]


def test_aliyun_sms_error_response(monkeypatch) -> None:
    worker = DataWorker()

    def fake_urlopen(_request, timeout):
        del timeout
        return _FakeHttpResponse(
            {
                "Code": "isv.BUSINESS_LIMIT_CONTROL",
                "Message": "触发分钟级流控",
                "RequestId": "req-3",
            }
        )

    monkeypatch.setattr(data_worker.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(DataWorkerError, match="BUSINESS_LIMIT_CONTROL"):
        worker.send_sms(
            "aliyun://access:secret@cn-hangzhou",
            ["13800138000"],
            "DingBanTongShi",
            "SMS_123456",
        )


def test_generate_and_decode_qr(tmp_path) -> None:
    worker = DataWorker()
    path = tmp_path / "qr" / "order.png"
    text = "https://example.com/order/A-1"

    generated = worker.generate_qr(text, path, size=256, error_correction="H")
    assert generated == {"path": str(path), "text": text, "size": 256}
    assert path.exists()

    rows = worker.decode_qr(path)
    assert rows[0][0] == "QRCode"
    assert rows[0][1] == text
    assert rows[0][4] > 0 and rows[0][5] > 0

    with pytest.raises(DataWorkerError, match="already exists"):
        worker.generate_qr(text, path)
    worker.generate_qr(text, path, overwrite=True)

    blank = tmp_path / "blank.png"
    from PIL import Image

    Image.new("RGB", (100, 100), "white").save(blank)
    with pytest.raises(DataWorkerError, match="no QR code"):
        worker.decode_qr(blank)
    assert worker.decode_qr(blank, allow_empty=True) == []


def test_compare_images_reports_differences(tmp_path) -> None:
    from PIL import Image

    baseline = tmp_path / "baseline.png"
    current = tmp_path / "current.png"
    diff = tmp_path / "diff.png"
    Image.new("RGB", (20, 20), "white").save(baseline)
    Image.new("RGB", (20, 20), "white").save(current)

    worker = DataWorker()
    same = worker.compare_images(current, baseline, threshold=0)
    assert same["match"] is True
    assert same["changedPixels"] == 0
    assert same["differenceRatio"] == 0

    image = Image.open(current)
    image.putpixel((0, 0), (0, 0, 0))
    image.save(current)
    different = worker.compare_images(current, baseline, threshold=0, diff_path=diff)
    assert different["match"] is False
    assert different["changedPixels"] == 1
    assert different["diffPath"] == str(diff)
    assert diff.exists()

    other_size = tmp_path / "other.png"
    Image.new("RGB", (10, 10), "white").save(other_size)
    mismatch = worker.compare_images(other_size, baseline, threshold=1)
    assert mismatch["match"] is False
    assert mismatch["reason"] == "size-mismatch"


def test_aliyun_voice_request(monkeypatch) -> None:
    worker = DataWorker()
    captured: list[dict] = []
    call_ids = iter(["call-1", "call-2"])
    request_ids = iter(["req-v1", "req-v2"])

    def fake_urlopen(request, timeout):
        del timeout
        captured.append(parse_qs(request.data.decode("utf-8")))
        return _FakeHttpResponse(
            {
                "Code": "OK",
                "Message": "OK",
                "RequestId": next(request_ids),
                "CallId": next(call_ids),
            }
        )

    monkeypatch.setattr(data_worker.urllib.request, "urlopen", fake_urlopen)
    result = worker.send_voice(
        "aliyun://access:secret@cn-hangzhou",
        ["13800138000", "13900139000"],
        "TTS_123456",
        {"code": "123456"},
        play_times=2,
        called_show_number="057100001111",
    )

    assert result == {
        "provider": "aliyun",
        "requestId": "req-v2",
        "messageIds": ["call-1", "call-2"],
    }
    assert len(captured) == 2
    first = captured[0]
    assert first["Action"] == ["SingleCallByTts"]
    assert first["CalledNumber"] == ["13800138000"]
    assert first["TtsCode"] == ["TTS_123456"]
    assert first["CalledShowNumber"] == ["057100001111"]
    assert first["PlayTimes"] == ["2"]
    assert json.loads(first["TtsParam"][0]) == {"code": "123456"}
    assert first["Signature"][0]
    assert captured[1]["CalledNumber"] == ["13900139000"]

    with pytest.raises(DataWorkerError, match="voiceSdkAppId"):
        worker._parse_voice_connection("tencent://id:secret@ap-guangzhou")


def test_tencent_voice_request(monkeypatch) -> None:
    worker = DataWorker()
    captured: list[dict] = []

    def fake_urlopen(request, timeout):
        del timeout
        captured.append(
            {
                "headers": {key.lower(): value for key, value in request.header_items()},
                "payload": json.loads(request.data.decode("utf-8")),
            }
        )
        return _FakeHttpResponse(
            {
                "Response": {
                    "SendStatus": {"Code": "Ok", "SerialNo": "voice-serial-1"},
                    "RequestId": "req-voice",
                }
            }
        )

    monkeypatch.setattr(data_worker.urllib.request, "urlopen", fake_urlopen)
    result = worker.send_voice(
        "tencent://secret-id:secret-key@ap-guangzhou?voiceSdkAppId=1400000000",
        ["13800138000"],
        "123456",
        {"code": "123456", "minutes": "5"},
        play_times=2,
    )

    assert result == {
        "provider": "tencent",
        "requestId": "req-voice",
        "messageIds": ["voice-serial-1"],
    }
    request = captured[0]
    assert request["payload"] == {
        "CalledNumber": "+8613800138000",
        "TemplateId": "123456",
        "VoiceSdkAppid": "1400000000",
        "TemplateParamSet": ["123456", "5"],
        "PlayTimes": 2,
    }
    assert request["headers"]["x-tc-action"] == "SendTtsVoice"
    assert "/vms/tc3_request" in request["headers"]["authorization"]


def test_reads_xml_paths_and_attributes(tmp_path) -> None:
    worker = DataWorker()
    xml = (
        "<root><items>"
        '<item id="A-1"><name>第一单</name></item>'
        '<item id="B-2"><name>第二单</name></item>'
        "</items></root>"
    )

    assert worker.xml_get(xml, "root/items/item[1]/name") == "第二单"
    assert worker.xml_get(xml, "root/items/item[0]/@id") == "A-1"
    assert worker.xml_get(xml, "root/missing") is None

    path = tmp_path / "data.xml"
    path.write_text(xml, encoding="utf-8")
    assert worker.xml_get(path, "items/item[0]/name") == "第一单"

    with pytest.raises(DataWorkerError, match="invalid XML"):
        worker.xml_get("<root>", "")


def test_database_connection_urls(monkeypatch) -> None:
    worker = DataWorker()
    captured: dict[str, dict] = {}

    import psycopg2
    import pymysql
    import pyodbc

    class Connection:
        def close(self):
            return None

    def fake_mysql(**kwargs):
        captured["mysql"] = kwargs
        return Connection()

    def fake_postgres(**kwargs):
        captured["postgres"] = kwargs
        return Connection()

    def fake_odbc(value):
        captured["sqlserver"] = {"connection": value}
        return Connection()

    monkeypatch.setattr(pymysql, "connect", fake_mysql)
    monkeypatch.setattr(psycopg2, "connect", fake_postgres)
    monkeypatch.setattr(pyodbc, "connect", fake_odbc)

    _, kind = worker._connect_database("mysql://user:p%40ss@db.example:3307/orders")
    assert kind == "mysql"
    assert captured["mysql"] == {
        "host": "db.example",
        "port": 3307,
        "user": "user",
        "password": "p@ss",
        "database": "orders",
        "charset": "utf8mb4",
    }

    _, kind = worker._connect_database("postgresql://user:secret@pg.example:5433/report")
    assert kind == "postgres"
    assert captured["postgres"] == {
        "host": "pg.example",
        "port": 5433,
        "user": "user",
        "password": "secret",
        "dbname": "report",
    }

    _, kind = worker._connect_database("sqlserver://sa:secret@sql.example:1433/master")
    assert kind == "sqlserver"
    assert "SERVER=sql.example,1433" in captured["sqlserver"]["connection"]
    assert captured["sqlserver"]["connection"].startswith("DRIVER={ODBC Driver 18 for SQL Server};")


def test_read_emails_with_fake_imap(monkeypatch) -> None:
    import imaplib

    message = (
        b"From: Orders <orders@example.com>\r\n"
        b"Subject: =?UTF-8?B?5paw6K6i5Y2V?=\r\n"
        b"Date: Tue, 08 Dec 2026 10:00:00 +0800\r\n"
        b"Content-Type: text/plain; charset=utf-8\r\n\r\n"
        b"order ready"
    )

    class FakeIMAP:
        def __init__(self, _host, _port):
            self.mailbox = None
            self.logged_out = False

        def login(self, username, password):
            assert (username, password) == ("user", "pass")

        def select(self, mailbox):
            self.mailbox = mailbox
            return "OK", [b"1"]

        def search(self, _charset, _query):
            return "OK", [b"1"]

        def fetch(self, _message_id, _parts):
            return "OK", [(b"1 (RFC822 {10}", message)]

        def logout(self):
            self.logged_out = True

    monkeypatch.setattr(imaplib, "IMAP4_SSL", FakeIMAP)
    rows = DataWorker().read_emails(
        # secretlint-disable-next-line
        "imaps://user:pass@imap.example.com:993/INBOX",
        limit=5,
        unread_only=True,
    )
    assert rows == [
        ["1", "Orders <orders@example.com>", "新订单", "2026-12-08T10:00:00+08:00", "order ready"]
    ]


def test_read_email_attachments_with_fake_imap(monkeypatch, tmp_path) -> None:
    import imaplib

    message = (
        b"From: Orders <orders@example.com>\r\n"
        b"Subject: Daily statement\r\n"
        b"MIME-Version: 1.0\r\n"
        b"Content-Type: multipart/mixed; boundary=\"b\"\r\n\r\n"
        b"--b\r\n"
        b"Content-Type: text/plain; charset=utf-8\r\n\r\n"
        b"see attachment\r\n"
        b"--b\r\n"
        b"Content-Type: application/pdf; name=\"report.pdf\"\r\n"
        b"Content-Disposition: attachment; filename=\"report.pdf\"\r\n"
        b"Content-Transfer-Encoding: base64\r\n\r\n"
        b"JVBERi0xLjQ=\r\n"
        b"--b--\r\n"
    )

    class FakeIMAP:
        def __init__(self, _host, _port):
            pass

        def login(self, username, password):
            assert (username, password) == ("user", "pass")

        def select(self, _mailbox):
            return "OK", [b"1"]

        def search(self, _charset, _query):
            return "OK", [b"1"]

        def fetch(self, _message_id, _parts):
            return "OK", [(b"1 (RFC822 {10}", message)]

        def logout(self):
            pass

    monkeypatch.setattr(imaplib, "IMAP4_SSL", FakeIMAP)
    attachments = DataWorker().read_email_attachments(
        # secretlint-disable-next-line
        "imaps://user:pass@imap.example.com:993/INBOX",
        limit=5,
        save_to=tmp_path,
        subject_filter="statement",
    )
    assert len(attachments) == 1
    assert attachments[0]["filename"] == "report.pdf"
    assert attachments[0]["subject"] == "Daily statement"
    path = Path(attachments[0]["path"])
    assert path.exists()
    assert path.read_bytes() == b"%PDF-1.4"


def test_send_email(monkeypatch) -> None:
    sent: dict = {}

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            sent["host"] = host
            sent["port"] = port
            sent["timeout"] = timeout

        def starttls(self):
            sent["tls"] = True

        def login(self, username, password):
            sent["login"] = (username, password)

        def send_message(self, message):
            sent["message"] = message

        def quit(self):
            sent["quit"] = True

    monkeypatch.setattr(data_worker.smtplib, "SMTP", FakeSMTP)
    worker = DataWorker()

    worker.send_email(
        "smtp.example.com",
        587,
        "bot@example.com",
        ["a@example.com", "b@example.com"],
        "任务完成",
        "订单已处理",
        username="bot",
        password="secret",
    )

    assert sent["host"] == "smtp.example.com"
    assert sent["port"] == 587
    assert sent["tls"] is True
    assert sent["login"] == ("bot", "secret")
    assert sent["message"]["To"] == "a@example.com, b@example.com"
    assert sent["quit"] is True


def test_environment_summary() -> None:
    summary = DataWorker().environment_summary()

    assert summary["python"]
    assert summary["openpyxl"]
    assert isinstance(summary["excel_installed"], bool)
