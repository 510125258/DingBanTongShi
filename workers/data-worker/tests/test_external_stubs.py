from __future__ import annotations

import email
import socketserver
import subprocess
import sys
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import pytest
from data_worker import DataWorker


class _SmtpSink:
    def __init__(self) -> None:
        self.messages: list[bytes] = []


def _start_smtp(sink: _SmtpSink) -> tuple[Any, threading.Thread]:
    import asyncore
    import smtpd

    class SinkServer(smtpd.SMTPServer):
        def process_message(self, peer, mailfrom, rcpttos, data, **kwargs):  # noqa: ANN001
            sink.messages.append(data if isinstance(data, bytes) else data.encode())
            return None

    server = SinkServer(("127.0.0.1", 0), None)
    thread = threading.Thread(
        target=asyncore.loop,
        kwargs={"timeout": 0.1, "use_poll": False},
        daemon=True,
    )
    thread.start()
    return server, thread


def test_send_email_through_local_smtp_stub(tmp_path: Path) -> None:
    sink = _SmtpSink()
    server, thread = _start_smtp(sink)
    try:
        port = server.socket.getsockname()[1]
        DataWorker().send_email(
            host="127.0.0.1",
            port=port,
            from_addr="sender@example.com",
            to=["receiver@example.com"],
            subject="matrix subject",
            body="matrix body",
            use_tls=False,
            use_ssl=False,
        )
        assert sink.messages
        message = email.message_from_bytes(sink.messages[0])
        assert message["Subject"] == "matrix subject"
        assert "matrix body" in message.get_payload()
    finally:
        server.close()
        thread.join(timeout=2)


def test_ftp_upload_list_download_delete(tmp_path: Path) -> None:
    pytest.importorskip("pyftpdlib")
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
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.socket.getsockname()[1]
        connection = f"ftp://user:pass@127.0.0.1:{port}"
        source = tmp_path / "upload.txt"
        source.write_text("ftp matrix", encoding="utf-8")
        worker = DataWorker()

        worker.ftp_upload(connection, source, "remote.txt", overwrite=True)
        listed = worker.ftp_list(connection, "", "*.txt")
        assert any(row[0] == "remote.txt" for row in listed)

        downloaded = tmp_path / "download.txt"
        worker.ftp_download(connection, "remote.txt", downloaded, overwrite=True)
        assert downloaded.read_text(encoding="utf-8") == "ftp matrix"

        worker.ftp_delete(connection, "remote.txt")
        assert not (root / "remote.txt").exists()
    finally:
        server.close_all()
        thread.join(timeout=2)


class _S3Handler(BaseHTTPRequestHandler):
    objects: dict[str, bytes] = {}

    def log_message(self, *_args: Any) -> None:
        return

    def _key(self) -> str:
        path = unquote(urlparse(self.path).path).lstrip("/")
        return path.split("/", 1)[1] if "/" in path else ""

    def do_PUT(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        self.objects[self._key()] = self.rfile.read(length)
        self.send_response(200)
        self.send_header("ETag", '"matrix"')
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        key = self._key()
        if not key:
            self._list()
            return
        payload = self.objects.get(key)
        if payload is None:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Content-Type", "application/octet-stream")
        self.end_headers()
        self.wfile.write(payload)

    def do_HEAD(self) -> None:  # noqa: N802
        payload = self.objects.get(self._key())
        self.send_response(200 if payload is not None else 404)
        if payload is not None:
            self.send_header("Content-Length", str(len(payload)))
        self.end_headers()

    def do_DELETE(self) -> None:  # noqa: N802
        self.objects.pop(self._key(), None)
        self.send_response(204)
        self.end_headers()

    def _list(self) -> None:
        query = parse_qs(urlparse(self.path).query)
        prefix = (query.get("prefix") or [""])[0]
        rows = "".join(
            f"<Contents><Key>{key}</Key><LastModified>2026-12-10T00:00:00.000Z</LastModified>"
            f"<ETag>&quot;matrix&quot;</ETag><Size>{len(payload)}</Size>"
            f"<StorageClass>STANDARD</StorageClass></Contents>"
            for key, payload in sorted(self.objects.items())
            if key.startswith(prefix)
        )
        body = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
            f"<Name>matrix</Name><Prefix>{prefix}</Prefix><KeyCount>"
            f"{len(self.objects)}</KeyCount><MaxKeys>1000</MaxKeys>"
            f"<IsTruncated>false</IsTruncated>{rows}</ListBucketResult>"
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/xml")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def test_cloud_upload_list_download_delete_with_s3_stub(tmp_path: Path) -> None:
    pytest.importorskip("boto3")
    server = ThreadingHTTPServer(("127.0.0.1", 0), _S3Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.server_address[1]
        endpoint = f"http%3A%2F%2F127.0.0.1%3A{port}"
        connection = f"s3://matrix:secret@bucket?endpoint={endpoint}&pathStyle=1"
        worker = DataWorker()
        source = tmp_path / "matrix.txt"
        source.write_text("s3 matrix", encoding="utf-8")

        worker.cloud_upload(connection, source, "folder/matrix.txt", overwrite=True)
        listed = worker.cloud_list(connection, "folder")
        assert any("matrix.txt" in str(row) for row in listed)

        downloaded = tmp_path / "s3-download.txt"
        worker.cloud_download(connection, "folder/matrix.txt", downloaded, overwrite=True)
        assert downloaded.read_text(encoding="utf-8") == "s3 matrix"

        worker.cloud_delete(connection, "folder/matrix.txt")
        assert "folder/matrix.txt" not in _S3Handler.objects
    finally:
        server.shutdown()
        thread.join(timeout=2)


class _RedisHandler(socketserver.StreamRequestHandler):
    store: dict[str, str] = {}

    def _read_command(self) -> list[str] | None:
        line = self.rfile.readline()
        if not line:
            return None
        text = line.decode().strip()
        if not text.startswith("*"):
            return text.split()
        count = int(text[1:])
        parts: list[str] = []
        for _ in range(count):
            length_line = self.rfile.readline().decode().strip()
            length = int(length_line[1:])
            parts.append(self.rfile.read(length).decode())
            self.rfile.read(2)
        return parts

    def handle(self) -> None:
        while True:
            parts = self._read_command()
            if not parts:
                return
            command = parts[0].upper()
            if command == "PING":
                self.wfile.write(b"+PONG\r\n")
            elif command == "SET":
                self.store[parts[1]] = parts[2]
                self.wfile.write(b"+OK\r\n")
            elif command == "GET":
                value = self.store.get(parts[1])
                if value is None:
                    self.wfile.write(b"$-1\r\n")
                else:
                    payload = value.encode()
                    self.wfile.write(f"${len(payload)}\r\n".encode() + payload + b"\r\n")
            elif command == "DEL":
                removed = 1 if self.store.pop(parts[1], None) is not None else 0
                self.wfile.write(f":{removed}\r\n".encode())
            elif command in {"CLIENT", "SELECT"}:
                self.wfile.write(b"+OK\r\n")
            else:
                self.wfile.write(b"+OK\r\n")


def test_redis_commands_against_local_stub() -> None:
    pytest.importorskip("redis")
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _RedisHandler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"redis://127.0.0.1:{server.server_address[1]}/0?protocol=2"
        worker = DataWorker()
        assert worker.redis_command(url, "PING") is True
        assert worker.redis_command(url, "SET", ["matrix", "1"]) is True
        assert worker.redis_command(url, "GET", ["matrix"]) == "1"
        assert worker.redis_command(url, "DEL", ["matrix"]) == 1
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


@contextmanager
def _start_sftp(root: Path):
    pytest.importorskip("paramiko")
    script = Path(__file__).with_name("stubs") / "sftp_server.py"
    process = subprocess.Popen(
        [sys.executable, str(script), "--root", str(root), "--port", "0"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        line = process.stdout.readline().strip() if process.stdout else ""
        if not line.startswith("PORT "):
            stderr = process.stderr.read() if process.stderr else ""
            raise RuntimeError(f"SFTP stub failed to start: {line} {stderr}".strip())
        yield int(line.split()[1])
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


@contextmanager
def _start_ssh():
    pytest.importorskip("paramiko")
    script = Path(__file__).with_name("stubs") / "ssh_server.py"
    process = subprocess.Popen(
        [sys.executable, str(script)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        line = process.stdout.readline().strip() if process.stdout else ""
        if not line.startswith("PORT "):
            stderr = process.stderr.read() if process.stderr else ""
            raise RuntimeError(f"SSH stub failed to start: {line} {stderr}".strip())
        yield int(line.split()[1])
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def test_sftp_upload_list_download_delete(tmp_path: Path) -> None:
    root = tmp_path / "sftp-root"
    root.mkdir()
    with _start_sftp(root) as port:
        connection = f"sftp://user:pass@127.0.0.1:{port}/"
        source = tmp_path / "upload.txt"
        source.write_text("sftp matrix", encoding="utf-8")
        worker = DataWorker()

        worker.sftp_upload(connection, source, "remote.txt", overwrite=True)
        listed = worker.sftp_list(connection, "", "*.txt")
        assert any(row[0] == "remote.txt" for row in listed)

        downloaded = tmp_path / "download.txt"
        worker.sftp_download(connection, "remote.txt", downloaded, overwrite=True)
        assert downloaded.read_text(encoding="utf-8") == "sftp matrix"

        worker.sftp_delete(connection, "remote.txt")
        assert not (root / "remote.txt").exists()


def test_ssh_exec_runs_a_remote_command() -> None:
    with _start_ssh() as port:
        worker = DataWorker()
        result = worker.ssh_exec(
            f"ssh://user:pass@127.0.0.1:{port}/",
            "uptime",
            timeout=5,
        )
        assert result["exitCode"] == 0
        assert result["stdout"] == "ran: uptime\n"
        assert result["stderr"] == ""


class _ImapHandler(socketserver.StreamRequestHandler):
    messages: list[bytes] = []
    unseen: set[int] = set()

    def _reply(self, tag: str, text: str) -> None:
        self.wfile.write(f"{tag} {text}\r\n".encode())

    def handle(self) -> None:
        self.wfile.write(b"* OK stub IMAP4rev1 ready\r\n")
        while True:
            line = self.rfile.readline()
            if not line:
                return
            tag, _, rest = line.decode("utf-8", errors="replace").rstrip("\r\n").partition(" ")
            command, _, argument = rest.partition(" ")
            command = command.upper()
            if command == "CAPABILITY":
                self.wfile.write(b"* CAPABILITY IMAP4rev1\r\n")
                self._reply(tag, "OK CAPABILITY completed")
            elif command in {"LOGIN", "AUTHENTICATE"}:
                self._reply(tag, "OK LOGIN completed")
            elif command in {"SELECT", "EXAMINE"}:
                self.wfile.write(f"* {len(self.messages)} EXISTS\r\n".encode())
                self.wfile.write(b"* 0 RECENT\r\n")
                self.wfile.write(b"* FLAGS (\\Seen)\r\n")
                self.wfile.write(b"* OK [UIDVALIDITY 1] UIDs valid\r\n")
                self._reply(tag, "OK [READ-WRITE] SELECT completed")
            elif command == "SEARCH":
                criteria = argument.strip().upper()
                ids = [
                    str(index)
                    for index in range(1, len(self.messages) + 1)
                    if criteria != "UNSEEN" or index in self.unseen
                ]
                self.wfile.write(f"* SEARCH {' '.join(ids)}\r\n".encode())
                self._reply(tag, "OK SEARCH completed")
            elif command == "FETCH":
                sequence = argument.split(" ", 1)[0]
                ids = self._sequence(sequence)
                for message_id in ids:
                    raw = self.messages[message_id - 1]
                    self.wfile.write(f"* {message_id} FETCH (RFC822 {{{len(raw)}}}\r\n".encode())
                    self.wfile.write(raw)
                    self.wfile.write(b")\r\n")
                self._reply(tag, "OK FETCH completed")
            elif command == "LOGOUT":
                self.wfile.write(b"* BYE stub closing\r\n")
                self._reply(tag, "OK LOGOUT completed")
                return
            elif command in {"NOOP", "CLOSE", "CHECK"}:
                self._reply(tag, "OK completed")
            else:
                self._reply(tag, f"BAD unsupported {command}")

    def _sequence(self, sequence: str) -> list[int]:
        if ":" not in sequence:
            return [int(sequence)]
        start, _, end = sequence.partition(":")
        return list(range(int(start), int(end) + 1))


def _imap_message(subject: str, body: str) -> bytes:
    return (
        "From: sender@example.com\r\n"
        "To: receiver@example.com\r\n"
        f"Subject: {subject}\r\n"
        "Date: Wed, 10 Dec 2026 10:00:00 +0800\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        "\r\n"
        f"{body}"
    ).encode("utf-8")


def test_read_emails_through_local_imap_stub() -> None:
    _ImapHandler.messages = [
        _imap_message("matrix one", "first body"),
        _imap_message("matrix two", "second body"),
    ]
    _ImapHandler.unseen = {1}
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _ImapHandler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        url = f"imap://user:pass@127.0.0.1:{server.server_address[1]}/INBOX"
        worker = DataWorker()

        unread = worker.read_emails(url, limit=10, unread_only=True)
        assert [row[2] for row in unread] == ["matrix one"]

        everything = worker.read_emails(url, limit=10)
        assert [row[2] for row in everything] == ["matrix one", "matrix two"]
        assert everything[0][1] == "sender@example.com"
        assert everything[0][4] == "first body"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_mongo_operations_against_wire_protocol_stub() -> None:
    mockupdb = pytest.importorskip("mockupdb")
    from concurrent.futures import ThreadPoolExecutor

    def call(
        server,
        operation: str,
        payload: dict[str, Any],
        expected: str,
        reply: dict[str, Any],
    ) -> Any:
        worker = DataWorker()
        pool = ThreadPoolExecutor(max_workers=1)
        future = pool.submit(
            worker.mongo_operation,
            server.uri,
            "matrix",
            "orders",
            operation,
            payload,
            10,
        )
        try:
            request = server.receives(timeout=10)
            assert request.command_name == expected, request.command_name
            request.reply(reply)
            return future.result(timeout=10)
        except BaseException:
            # Unblock a client still waiting for a reply before tearing the
            # worker thread down, so a failed assertion cannot hang pytest.
            server.stop()
            pool.shutdown(wait=False, cancel_futures=True)
            raise
        else:
            pool.shutdown(wait=True)

    cursor = {"id": 0, "ns": "matrix.orders", "nextBatch": []}
    server = mockupdb.MockupDB(auto_ismaster=True, max_wire_version=13)
    server.run()
    try:
        inserted = call(
            server,
            "insert",
            {"document": {"name": "matrix"}},
            "insert",
            {"ok": 1, "n": 1},
        )
        assert inserted["insertedId"]

        rows = call(
            server,
            "find",
            {"filter": {"name": "matrix"}},
            "find",
            {
                "ok": 1,
                "cursor": {**cursor, "firstBatch": [{"_id": 1, "name": "matrix"}]},
            },
        )
        assert rows == [{"_id": 1, "name": "matrix"}]

        updated = call(
            server,
            "update",
            {"filter": {"name": "matrix"}, "update": {"$set": {"name": "done"}}},
            "update",
            {"ok": 1, "n": 1, "nModified": 1},
        )
        assert updated == {"matchedCount": 1, "modifiedCount": 1, "upsertedId": None}

        deleted = call(server, "delete", {"filter": {"name": "done"}}, "delete", {"ok": 1, "n": 1})
        assert deleted == {"deletedCount": 1}

        # pymongo 4 counts documents with an aggregation pipeline.
        counted = call(
            server,
            "count",
            {"filter": {}},
            "aggregate",
            {"ok": 1, "cursor": {**cursor, "firstBatch": [{"n": 3}]}},
        )
        assert counted == 3

        grouped = call(
            server,
            "aggregate",
            {"pipeline": [{"$match": {}}]},
            "aggregate",
            {"ok": 1, "cursor": {**cursor, "firstBatch": [{"name": "matrix"}]}},
        )
        assert grouped == [{"name": "matrix"}]
    finally:
        server.stop()
