#!/usr/bin/env python
"""Long-lived JSON-line data worker server."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from code_runner import main as run_code  # noqa: E402
from data_worker import DataWorker  # noqa: E402


def send(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(worker: DataWorker, command: dict[str, Any]) -> Any:
    action = command.get("action")
    params = command.get("params") or {}

    if action == "excel.read":
        return worker.read_xlsx(
            params.get("path"),
            sheet=params.get("sheet"),
            cell_range=params.get("range"),
        )
    if action == "excel.inspect":
        return worker.inspect_xlsx(params.get("path"))
    if action == "excel.write":
        return worker.write_xlsx(
            params.get("path"),
            params.get("values") or [],
            sheet=params.get("sheet") or "Sheet1",
        )
    if action == "excel.save_as":
        return worker.save_xlsx_as(
            params.get("path"),
            params.get("saveTo"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "excel.append":
        return worker.append_xlsx(
            params.get("path"),
            params.get("values") or [],
            sheet=params.get("sheet") or "Sheet1",
        )
    if action == "excel.update":
        return worker.update_xlsx(
            params.get("path"),
            params.get("cell"),
            params.get("value"),
            sheet=params.get("sheet") or "Sheet1",
        )
    if action == "excel.filter":
        return worker.filter_xlsx(
            params.get("path"),
            int(params.get("columnIndex")),
            params.get("value"),
            sheet=params.get("sheet"),
        )
    if action == "excel.create":
        return worker.create_xlsx(
            params.get("path"),
            params.get("sheets") or {},
        )
    if action == "excel.delete_rows":
        return worker.delete_xlsx_rows(
            params.get("path"),
            params.get("sheet") or "Sheet1",
            int(params.get("startRow") or 1),
            int(params.get("count") or 1),
        )
    if action == "excel.sort":
        return worker.sort_xlsx(
            params.get("path"),
            params.get("sheet") or "Sheet1",
            int(params.get("columnIndex") or 0),
            descending=bool(params.get("descending")),
            has_header=bool(params.get("hasHeader", True)),
        )
    if action == "excel.format":
        return worker.format_xlsx_range(
            params.get("path"),
            params.get("sheet") or "Sheet1",
            params.get("range") or "A1",
            number_format=params.get("numberFormat"),
            bold=bool(params.get("bold")),
            fill_color=params.get("fillColor"),
            font_color=params.get("fontColor"),
        )
    if action == "excel.template":
        return worker.apply_xlsx_template(
            params.get("templatePath"),
            params.get("templateSheet") or "Sheet1",
            params.get("templateRange") or "A1",
            params.get("path"),
            params.get("sheet") or "Sheet1",
            params.get("range") or "A1",
            include_values=bool(params.get("includeValues")),
            copy_layout=bool(params.get("copyLayout", True)),
            copy_merged=bool(params.get("copyMerged", True)),
            copy_conditional=bool(params.get("copyConditional", True)),
        )
    if action == "csv.append":
        return worker.append_csv(
            params.get("path"),
            params.get("values") or [],
            encoding=params.get("encoding") or "utf-8",
            delimiter=params.get("delimiter") or ",",
        )
    if action == "redis.command":
        return worker.redis_command(
            params.get("url"),
            params.get("command"),
            params.get("args") or [],
        )
    if action == "mongo.operation":
        return worker.mongo_operation(
            params.get("url"),
            params.get("database"),
            params.get("collection"),
            params.get("operation"),
            payload=params.get("payload"),
            limit=int(params.get("limit", 100)),
        )
    if action == "csv.read":
        return worker.read_csv(params.get("path"), delimiter=params.get("delimiter") or ",")
    if action == "csv.write":
        return worker.write_csv(
            params.get("path"),
            params.get("values") or [],
            encoding=params.get("encoding") or "utf-8-sig",
            delimiter=params.get("delimiter") or ",",
        )
    if action == "image.compare":
        return worker.compare_images(
            params.get("actual"),
            params.get("baseline"),
            threshold=float(params.get("threshold") or 0.01),
            diff_path=params.get("diffPath"),
        )
    if action == "image.convert":
        return worker.convert_image(
            params.get("path"),
            params.get("saveTo"),
            image_format=params.get("format") or "PNG",
            quality=int(params.get("quality") or 85),
            max_width=params.get("maxWidth"),
            max_height=params.get("maxHeight"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "file.copy":
        return worker.copy_file(
            params.get("from"),
            params.get("to"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "file.move":
        return worker.move_file(
            params.get("from"),
            params.get("to"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "file.rename":
        return worker.rename_file(params.get("path"), params.get("newName"))
    if action == "file.archive":
        return worker.archive_file(
            params.get("path"),
            params.get("archiveDir"),
            rule=params.get("rule") or "none",
        )
    if action == "file.delete":
        return worker.delete_path(
            params.get("path"),
            recycle=bool(params.get("recycle", True)),
        )
    if action == "file.mkdir":
        return worker.create_directory(params.get("path"))
    if action == "file.list":
        return worker.list_directory(
            params.get("path"),
            pattern=params.get("pattern"),
            max_entries=int(params.get("maxEntries", 2000)),
        )
    if action == "file.info":
        return worker.get_file_info(params.get("path"))
    if action == "file.read_text":
        return worker.read_text_file(
            params.get("path"),
            encoding=params.get("encoding") or "auto",
        )
    if action == "file.write_text":
        return worker.write_text_file(
            params.get("path"),
            params.get("text") or "",
            append=bool(params.get("append")),
            encoding=params.get("encoding") or "utf-8",
        )
    if action == "file.hash":
        return worker.hash_file(params.get("path"), algorithm=params.get("algorithm") or "sha256")
    if action == "file.zip":
        return worker.zip_path(
            params.get("source"),
            params.get("destination"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "file.unzip":
        return worker.unzip_path(
            params.get("path"),
            params.get("destination"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "file.reveal":
        return worker.reveal_path(params.get("path"))
    if action == "file.path":
        return worker.resolve_path(
            params.get("path"),
            params.get("operation"),
            other=params.get("other"),
        )
    if action == "sftp.upload":
        return worker.sftp_upload(
            params.get("connection"),
            params.get("localPath"),
            params.get("remotePath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "sftp.download":
        return worker.sftp_download(
            params.get("connection"),
            params.get("remotePath"),
            params.get("localPath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "sftp.list":
        return worker.sftp_list(
            params.get("connection"),
            remote_path=params.get("remotePath") or ".",
            pattern=params.get("pattern"),
            max_entries=int(params.get("maxEntries", 2000)),
        )
    if action == "sftp.delete":
        return worker.sftp_delete(
            params.get("connection"),
            params.get("remotePath"),
            recursive=bool(params.get("recursive")),
        )
    if action == "ftp.upload":
        return worker.ftp_upload(
            params.get("connection"),
            params.get("localPath"),
            params.get("remotePath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "ftp.download":
        return worker.ftp_download(
            params.get("connection"),
            params.get("remotePath"),
            params.get("localPath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "ftp.list":
        return worker.ftp_list(
            params.get("connection"),
            remote_path=params.get("remotePath") or ".",
            pattern=params.get("pattern"),
            max_entries=int(params.get("maxEntries", 2000)),
        )
    if action == "ftp.delete":
        return worker.ftp_delete(
            params.get("connection"),
            params.get("remotePath"),
            recursive=bool(params.get("recursive")),
        )
    if action == "cloud.upload":
        return worker.cloud_upload(
            params.get("connection"),
            params.get("localPath"),
            params.get("remotePath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "cloud.download":
        return worker.cloud_download(
            params.get("connection"),
            params.get("remotePath"),
            params.get("localPath"),
            overwrite=bool(params.get("overwrite")),
        )
    if action == "cloud.list":
        return worker.cloud_list(
            params.get("connection"),
            remote_path=params.get("remotePath") or "",
            max_entries=int(params.get("maxEntries", 2000)),
        )
    if action == "cloud.delete":
        return worker.cloud_delete(
            params.get("connection"),
            params.get("remotePath"),
            recursive=bool(params.get("recursive")),
        )
    if action == "voice.send":
        return worker.send_voice(
            params.get("connection"),
            params.get("phoneNumbers") or [],
            params.get("templateCode") or "",
            template_params=params.get("templateParams") or {},
            play_times=int(params.get("playTimes") or 1),
            called_show_number=params.get("calledShowNumber"),
        )
    if action == "xml.get":
        return worker.xml_get(
            params.get("source"),
            path=params.get("path") or "",
        )
    if action == "qr.generate":
        return worker.generate_qr(
            params.get("text") or "",
            params.get("path"),
            size=int(params.get("size") or 512),
            error_correction=params.get("errorCorrection") or "M",
            overwrite=bool(params.get("overwrite")),
        )
    if action == "qr.decode":
        return worker.decode_qr(
            params.get("path"),
            allow_empty=bool(params.get("allowEmpty")),
            max_results=int(params.get("maxResults") or 50),
        )
    if action == "sms.send":
        return worker.send_sms(
            params.get("connection"),
            params.get("phoneNumbers") or [],
            params.get("signName") or "",
            params.get("templateCode") or "",
            template_params=params.get("templateParams") or {},
        )
    if action == "http.request":
        return worker.http_request(
            params.get("method") or "POST",
            params.get("url"),
            headers=params.get("headers"),
            body=params.get("body"),
            json_body=params.get("jsonBody"),
            form=params.get("form"),
            cookies=params.get("cookies"),
            username=params.get("username"),
            password=params.get("password"),
            bearer_token=params.get("bearerToken"),
            api_key=params.get("apiKey"),
            api_key_name=params.get("apiKeyName"),
            api_key_in=params.get("apiKeyIn"),
            oauth2=params.get("oauth2"),
            timeout=float(params.get("timeoutMs") or 30000) / 1000,
            save_to=params.get("saveTo"),
            fail_on_error=bool(params.get("failOnError")),
        )
    if action == "email.send":
        return worker.send_email(
            params.get("host"),
            int(params.get("port") or 587),
            params.get("from"),
            params.get("to") or [],
            params.get("subject") or "",
            params.get("body") or "",
            username=params.get("username"),
            password=params.get("password"),
            use_tls=bool(params.get("useTls", True)),
            use_ssl=bool(params.get("useSsl")),
            html=bool(params.get("html")),
        )
    if action == "email.read":
        return worker.read_emails(
            params.get("connection"),
            limit=int(params.get("limit") or 10),
            unread_only=bool(params.get("unreadOnly")),
        )
    if action == "email.attachments":
        return worker.read_email_attachments(
            params.get("connection"),
            limit=int(params.get("limit") or 10),
            unread_only=bool(params.get("unreadOnly")),
            save_to=params.get("saveTo") or "",
            subject_filter=params.get("subjectFilter") or "",
            from_filter=params.get("fromFilter") or "",
        )
    if action == "file.wait":
        return worker.wait_for_file(
            params.get("path"),
            event=params.get("event") or "exists",
            timeout_seconds=float(params.get("timeoutMs") or 60000) / 1000,
        )
    if action == "db.query":
        return worker.query_database(
            params.get("database"),
            params.get("query"),
            params=params.get("params") or [],
            driver=params.get("driver") or "sqlite",
        )
    if action == "db.execute":
        return worker.execute_database(
            params.get("database"),
            params.get("query"),
            params=params.get("params") or [],
            driver=params.get("driver") or "sqlite",
        )
    if action == "db.transaction":
        return worker.transaction_database(
            params.get("database"),
            params.get("statements") or [],
            driver=params.get("driver") or "sqlite",
        )
    if action == "ssh.exec":
        return worker.ssh_exec(
            params.get("connection"),
            params.get("command") or "",
            timeout=float(params.get("timeoutMs") or 30000) / 1000,
        )
    if action == "im.send":
        return worker.send_im(
            params.get("webhook"),
            params.get("message") or "",
            provider=params.get("provider"),
            title=params.get("title"),
        )
    if action == "close":
        return None

    raise ValueError(f"unsupported action: {action}")


def main() -> int:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    worker = DataWorker()
    send({"type": "ready"})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        try:
            command = json.loads(line)
        except Exception as error:  # noqa: BLE001 - protocol reports parse errors
            send({"id": None, "ok": False, "error": {"message": str(error)}})
            continue

        try:
            result = handle(worker, command)
            send({"id": command.get("id"), "ok": True, "result": result})
            if command.get("action") == "close":
                break
        except Exception as error:  # noqa: BLE001 - protocol reports all errors
            send({"id": command.get("id"), "ok": False, "error": {"message": str(error)}})

    return 0


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--run-code":
        raise SystemExit(run_code(sys.argv[2]))
    raise SystemExit(main())
