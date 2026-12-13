"""DingBanTongShi data worker for Excel, CSV and file operations."""

from __future__ import annotations

import base64
import csv
import ctypes
import fnmatch
import ftplib
import hashlib
import hmac
import io
import json
import os
import platform
import posixpath
import re
import shutil
import smtplib
import sqlite3
import ssl
import stat as stat_module
import subprocess
import time
import tracemalloc
import urllib.error
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
from copy import copy
from ctypes import wintypes
from datetime import date, datetime
from decimal import Decimal
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Iterable, Sequence
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlparse
from xml.sax.saxutils import escape as xml_escape

import openpyxl
from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException

try:
    import winreg
except ImportError:  # pragma: no cover - non-Windows fallback
    winreg = None  # type: ignore[assignment]


class DataWorkerError(RuntimeError):
    """Raised when a data operation fails."""


class _SHFileOpStructW(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("wFunc", wintypes.UINT),
        ("pFrom", wintypes.LPCWSTR),
        ("pTo", wintypes.LPCWSTR),
        ("fFlags", wintypes.WORD),
        ("fAnyOperationsAborted", wintypes.BOOL),
        ("hNameMappings", ctypes.c_void_p),
        ("lpszProgressTitle", wintypes.LPCWSTR),
    ]


def _ensure_parent(path: str | Path) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)


def _as_rows(rows: Iterable[Sequence[Any]]) -> list[list[Any]]:
    return [list(row) for row in rows]


class DataWorker:
    def write_xlsx(
        self,
        path: str | Path,
        rows: Iterable[Sequence[Any]],
        sheet: str = "Sheet1",
        write_only: bool = False,
    ) -> str:
        _ensure_parent(path)
        try:
            if write_only:
                workbook = Workbook(write_only=True)
                worksheet = workbook.create_sheet(title=sheet)
                for row in rows:
                    worksheet.append(list(row))
            else:
                workbook = Workbook()
                worksheet = workbook.active
                worksheet.title = sheet
                for row in rows:
                    worksheet.append(list(row))
            workbook.save(path)
        except (OSError, ValueError) as error:
            raise DataWorkerError(f"failed to write xlsx (file may be locked): {error}") from error
        return str(path)

    def create_xlsx(self, path: str | Path, sheets: dict[str, Iterable[Sequence[Any]]]) -> str:
        _ensure_parent(path)
        workbook = Workbook()
        default = workbook.active
        first = True

        try:
            for name, rows in sheets.items():
                worksheet = default if first else workbook.create_sheet(title=name)
                worksheet.title = name
                first = False
                for row in rows:
                    worksheet.append(list(row))
            workbook.save(path)
        except (OSError, ValueError) as error:
            raise DataWorkerError(f"failed to create xlsx (file may be locked): {error}") from error

        return str(path)

    def read_xlsx(
        self,
        path: str | Path,
        sheet: str | None = None,
        cell_range: str | None = None,
        read_only: bool = True,
    ) -> list[list[Any]]:
        workbook = None
        try:
            use_read_only = read_only and cell_range is None
            workbook = load_workbook(path, read_only=use_read_only, data_only=True)
            worksheet = workbook[sheet] if sheet else workbook.active

            if cell_range:
                values = worksheet[cell_range]
                if hasattr(values, "value"):
                    return [[self._json_safe_value(values.value)]]
                if values and isinstance(values[0], tuple):
                    return [
                        [self._json_safe_value(cell.value) for cell in row] for row in values
                    ]
                return [[self._json_safe_value(cell.value) for cell in values]]

            return [
                [self._json_safe_value(value) for value in row]
                for row in worksheet.iter_rows(values_only=True)
            ]
        except (
            FileNotFoundError,
            PermissionError,
            KeyError,
            InvalidFileException,
            OSError,
        ) as error:
            raise DataWorkerError(f"failed to read xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()

    def inspect_xlsx(self, path: str | Path) -> dict[str, Any]:
        """Return sheet names, headers and a small sample for pickers."""
        workbook = None
        try:
            workbook = load_workbook(path, read_only=True, data_only=True)
            active = workbook.active.title if workbook.active is not None else None
            sheets: list[dict[str, Any]] = []
            for name in workbook.sheetnames:
                worksheet = workbook[name]
                max_columns = min(int(worksheet.max_column or 0), 64)
                rows = list(
                    worksheet.iter_rows(
                        min_row=1,
                        max_row=5,
                        max_col=max(max_columns, 1),
                        values_only=True,
                    )
                )
                headers: list[Any] = []
                if rows:
                    headers = [
                        self._json_safe_value(value) if value is not None else ''
                        for value in rows[0]
                    ]
                    while headers and str(headers[-1]).strip() == '':
                        headers.pop()
                sample = [
                    [self._json_safe_value(value) if value is not None else '' for value in row]
                    for row in rows
                ]
                sheets.append(
                    {
                        "name": name,
                        "headers": headers,
                        "columns": len(headers),
                        "rows": max(int(worksheet.max_row or 0) - 1, 0),
                        "sample": sample,
                    }
                )
            return {"active": active, "sheets": sheets}
        except (
            FileNotFoundError,
            PermissionError,
            KeyError,
            InvalidFileException,
            OSError,
        ) as error:
            raise DataWorkerError(f"failed to inspect xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()

    def save_xlsx_as(
        self,
        path: str | Path,
        save_to: str | Path,
        overwrite: bool = False,
    ) -> str:
        source = Path(path)
        destination = Path(save_to)
        _ensure_parent(destination)
        if not source.exists():
            raise DataWorkerError(f"source file does not exist: {source}")
        if destination.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {destination}")
        try:
            shutil.copy2(source, destination)
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to save xlsx as: {error}") from error
        return str(destination)

    def append_xlsx(
        self,
        path: str | Path,
        rows: Iterable[Sequence[Any]],
        sheet: str = "Sheet1",
    ) -> str:
        workbook = None
        try:
            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            for row in rows:
                worksheet.append(list(row))
            workbook.save(path)
        except (FileNotFoundError, PermissionError, KeyError, OSError) as error:
            raise DataWorkerError(f"failed to append xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()
        return str(path)

    def update_xlsx(
        self,
        path: str | Path,
        cell: str,
        value: Any,
        sheet: str = "Sheet1",
    ) -> str:
        workbook = None
        try:
            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            worksheet[cell] = value
            workbook.save(path)
        except (FileNotFoundError, PermissionError, KeyError, ValueError, OSError) as error:
            raise DataWorkerError(f"failed to update xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()
        return str(path)

    def filter_xlsx(
        self,
        path: str | Path,
        column_index: int,
        value: Any,
        sheet: str | None = None,
    ) -> list[list[Any]]:
        rows = self.read_xlsx(path, sheet=sheet)
        return self.filter_rows(rows, column_index, value)

    def filter_rows(
        self,
        rows: Iterable[Sequence[Any]],
        column_index: int,
        value: Any,
    ) -> list[list[Any]]:
        expected = str(value)
        return [
            list(row)
            for row in rows
            if len(row) > column_index and str(row[column_index]) == expected
        ]

    def delete_xlsx_rows(
        self,
        path: str | Path,
        sheet: str,
        start_row: int,
        count: int = 1,
    ) -> str:
        workbook = None
        try:
            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            worksheet.delete_rows(max(1, int(start_row)), max(0, int(count)))
            workbook.save(path)
        except (FileNotFoundError, PermissionError, KeyError, ValueError, OSError) as error:
            raise DataWorkerError(f"failed to delete xlsx rows: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()
        return str(path)

    def sort_xlsx(
        self,
        path: str | Path,
        sheet: str,
        column_index: int,
        descending: bool = False,
        has_header: bool = True,
    ) -> str:
        workbook = None
        try:
            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            rows = list(worksheet.iter_rows(values_only=True))
            header = rows[:1] if has_header else []
            data = rows[1:] if has_header else rows

            def key(row: Sequence[Any]) -> tuple[int, Any]:
                value = row[column_index] if len(row) > column_index else None
                if value is None:
                    return (2, "")
                if isinstance(value, (int, float, Decimal)):
                    return (0, float(value))
                return (1, str(value).lower())

            data = sorted(data, key=key, reverse=descending)
            worksheet.delete_rows(1, max(1, worksheet.max_row))
            for row in header + data:
                worksheet.append(list(row))
            workbook.save(path)
        except (
            FileNotFoundError,
            PermissionError,
            KeyError,
            ValueError,
            IndexError,
            OSError,
        ) as error:
            raise DataWorkerError(f"failed to sort xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()
        return str(path)

    def format_xlsx_range(
        self,
        path: str | Path,
        sheet: str,
        cell_range: str,
        number_format: str | None = None,
        bold: bool = False,
        fill_color: str | None = None,
        font_color: str | None = None,
    ) -> str:
        workbook = None
        try:
            from openpyxl.styles import PatternFill

            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            for row in worksheet[cell_range]:
                for cell in row:
                    if number_format:
                        cell.number_format = number_format
                    if bold or font_color:
                        font = copy(cell.font)
                        if bold:
                            font.bold = True
                        if font_color:
                            font.color = font_color.replace("#", "")
                        cell.font = font
                    if fill_color:
                        cell.fill = PatternFill(
                            start_color=fill_color.replace("#", ""),
                            end_color=fill_color.replace("#", ""),
                            fill_type="solid",
                        )
            workbook.save(path)
        except (
            FileNotFoundError,
            PermissionError,
            KeyError,
            ValueError,
            OSError,
        ) as error:
            raise DataWorkerError(f"failed to format xlsx: {error}") from error
        finally:
            if workbook is not None:
                workbook.close()
        return str(path)

    def apply_xlsx_template(
        self,
        template_path: str | Path,
        template_sheet: str,
        template_range: str,
        path: str | Path,
        sheet: str,
        cell_range: str,
        include_values: bool = False,
        copy_layout: bool = True,
        copy_merged: bool = True,
        copy_conditional: bool = True,
    ) -> str:
        from openpyxl.utils import get_column_letter, range_boundaries

        template_workbook = None
        workbook = None
        try:
            template_workbook = load_workbook(template_path)
            template_worksheet = (
                template_workbook[template_sheet] if template_sheet else template_workbook.active
            )
            source_rows = list(template_worksheet[template_range])
            if not source_rows or not source_rows[0]:
                raise ValueError("template range is empty")

            workbook = load_workbook(path)
            worksheet = workbook[sheet] if sheet else workbook.active
            target_rows = list(worksheet[cell_range])
            if not target_rows or not target_rows[0]:
                raise ValueError("target range is empty")

            source_min_col, source_min_row, source_max_col, source_max_row = range_boundaries(
                template_range
            )
            target_min_col, target_min_row, target_max_col, target_max_row = range_boundaries(
                cell_range
            )

            for row_index, target_row in enumerate(target_rows):
                for column_index, target_cell in enumerate(target_row):
                    source_cell = source_rows[row_index % len(source_rows)][
                        column_index % len(source_rows[0])
                    ]
                    target_cell.font = copy(source_cell.font)
                    target_cell.fill = copy(source_cell.fill)
                    target_cell.border = copy(source_cell.border)
                    target_cell.alignment = copy(source_cell.alignment)
                    target_cell.protection = copy(source_cell.protection)
                    target_cell.number_format = source_cell.number_format
                    if include_values:
                        target_cell.value = source_cell.value

            if copy_layout:
                source_widths: list[float | None] = []
                source_heights: list[float | None] = []
                for offset in range(source_max_col - source_min_col + 1):
                    dimension = template_worksheet.column_dimensions.get(
                        get_column_letter(source_min_col + offset)
                    )
                    source_widths.append(dimension.width if dimension else None)
                for source_row in source_rows:
                    dimension = template_worksheet.row_dimensions.get(source_row[0].row)
                    source_heights.append(dimension.height if dimension else None)
                if any(width is not None for width in source_widths):
                    for offset in range(target_max_col - target_min_col + 1):
                        width = source_widths[offset % len(source_widths)]
                        if width is not None:
                            worksheet.column_dimensions[
                                get_column_letter(target_min_col + offset)
                            ].width = width
                if any(height is not None for height in source_heights):
                    for offset, target_row in enumerate(target_rows):
                        height = source_heights[offset % len(source_heights)]
                        if height is not None:
                            worksheet.row_dimensions[target_row[0].row].height = height

            if copy_merged:
                for merged in list(template_worksheet.merged_cells.ranges):
                    if (
                        merged.min_col < source_min_col
                        or merged.min_row < source_min_row
                        or merged.max_col > source_max_col
                        or merged.max_row > source_max_row
                    ):
                        continue
                    target_min_merge_col = target_min_col + (merged.min_col - source_min_col)
                    target_min_merge_row = target_min_row + (merged.min_row - source_min_row)
                    target_max_merge_col = target_min_col + (merged.max_col - source_min_col)
                    target_max_merge_row = target_min_row + (merged.max_row - source_min_row)
                    if (
                        target_max_merge_col > target_max_col
                        or target_max_merge_row > target_max_row
                    ):
                        continue
                    for existing in list(worksheet.merged_cells.ranges):
                        if not (
                            existing.max_col < target_min_merge_col
                            or existing.min_col > target_max_merge_col
                            or existing.max_row < target_min_merge_row
                            or existing.min_row > target_max_merge_row
                        ):
                            worksheet.unmerge_cells(str(existing))
                    worksheet.merge_cells(
                        start_row=target_min_merge_row,
                        start_column=target_min_merge_col,
                        end_row=target_max_merge_row,
                        end_column=target_max_merge_col,
                    )

            if copy_conditional:
                for conditional in template_worksheet.conditional_formatting:
                    for source_range in conditional.sqref.ranges:
                        if (
                            source_range.min_col < source_min_col
                            or source_range.min_row < source_min_row
                            or source_range.max_col > source_max_col
                            or source_range.max_row > source_max_row
                        ):
                            continue
                        target_cf_min_col = target_min_col + (source_range.min_col - source_min_col)
                        target_cf_min_row = target_min_row + (source_range.min_row - source_min_row)
                        target_cf_max_col = target_min_col + (source_range.max_col - source_min_col)
                        target_cf_max_row = target_min_row + (source_range.max_row - source_min_row)
                        if target_cf_max_col > target_max_col or target_cf_max_row > target_max_row:
                            continue
                        start = f"{get_column_letter(target_cf_min_col)}{target_cf_min_row}"
                        end = f"{get_column_letter(target_cf_max_col)}{target_cf_max_row}"
                        target_range_text = start if start == end else f"{start}:{end}"
                        for rule in conditional.rules:
                            worksheet.conditional_formatting.add(target_range_text, copy(rule))

            workbook.save(path)
        except (
            FileNotFoundError,
            PermissionError,
            KeyError,
            ValueError,
            OSError,
            InvalidFileException,
        ) as error:
            raise DataWorkerError(f"failed to apply xlsx template: {error}") from error
        finally:
            if template_workbook is not None:
                template_workbook.close()
            if workbook is not None:
                workbook.close()
        return str(path)

    def read_csv(self, path: str | Path, delimiter: str = ",") -> list[list[str]]:
        try:
            raw = Path(path).read_bytes()
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to read csv: {error}") from error

        text = self._decode_csv(raw)
        return [row for row in csv.reader(io.StringIO(text), delimiter=delimiter)]

    def _decode_csv(self, raw: bytes) -> str:
        for encoding in ("utf-8-sig", "utf-8", "gbk"):
            try:
                return raw.decode(encoding)
            except UnicodeDecodeError:
                continue
        raise DataWorkerError("failed to decode csv; unsupported encoding")

    def write_csv(
        self,
        path: str | Path,
        rows: Iterable[Sequence[Any]],
        encoding: str = "utf-8-sig",
        delimiter: str = ",",
    ) -> str:
        _ensure_parent(path)
        try:
            with open(path, "w", newline="", encoding=encoding) as file:
                writer = csv.writer(file, delimiter=delimiter)
                writer.writerows(rows)
        except (OSError, UnicodeError) as error:
            raise DataWorkerError(f"failed to write csv: {error}") from error
        return str(path)

    def append_csv(
        self,
        path: str | Path,
        rows: Iterable[Sequence[Any]],
        encoding: str = "utf-8",
        delimiter: str = ",",
    ) -> str:
        _ensure_parent(path)
        target = Path(path)
        try:
            with open(
                target,
                "a",
                newline="",
                encoding=encoding if target.exists() else "utf-8-sig",
            ) as file:
                writer = csv.writer(file, delimiter=delimiter)
                writer.writerows(rows)
        except (OSError, UnicodeError) as error:
            raise DataWorkerError(f"failed to append csv: {error}") from error
        return str(target)

    def copy_file(
        self,
        source: str | Path,
        target: str | Path,
        overwrite: bool = False,
    ) -> str:
        destination = Path(target)
        _ensure_parent(destination)
        if destination.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {destination}")
        try:
            shutil.copy2(source, destination)
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to copy file: {error}") from error
        return str(destination)

    def move_file(
        self,
        source: str | Path,
        target: str | Path,
        overwrite: bool = False,
    ) -> str:
        destination = Path(target)
        _ensure_parent(destination)
        if destination.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {destination}")
        try:
            if destination.exists():
                destination.unlink()
            shutil.move(str(source), str(destination))
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to move file: {error}") from error
        return str(destination)

    def rename_file(self, path: str | Path, new_name: str) -> str:
        source = Path(path)
        target = source.with_name(new_name)
        if target.exists():
            raise DataWorkerError(f"target already exists: {target}")
        try:
            source.rename(target)
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to rename file: {error}") from error
        return str(target)

    def archive_file(
        self,
        path: str | Path,
        archive_dir: str | Path,
        rule: str = "none",
    ) -> str:
        source = Path(path)
        base = Path(archive_dir)

        if rule == "byDate":
            modified = datetime.fromtimestamp(source.stat().st_mtime)
            target_dir = base / modified.strftime("%Y-%m-%d")
        elif rule == "byType":
            suffix = source.suffix.lstrip(".") or "other"
            target_dir = base / suffix
        else:
            target_dir = base

        target_dir.mkdir(parents=True, exist_ok=True)
        target = target_dir / source.name
        if target.exists():
            raise DataWorkerError(f"target already exists: {target}")

        try:
            shutil.move(str(source), str(target))
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to archive file: {error}") from error
        return str(target)

    def delete_path(self, path: str | Path, recycle: bool = True) -> str:
        target = Path(path)
        if not target.exists():
            raise DataWorkerError(f"path does not exist: {target}")
        if recycle:
            if os.name != "nt":
                raise DataWorkerError("recycle bin is only supported on Windows")
            operation = _SHFileOpStructW()
            operation.hwnd = None
            operation.wFunc = 3  # FO_DELETE
            operation.pFrom = str(target.resolve()) + "\0"
            operation.pTo = None
            # FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI
            operation.fFlags = 0x0040 | 0x0010 | 0x0004 | 0x0400
            result = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operation))
            if result != 0 or operation.fAnyOperationsAborted:
                raise DataWorkerError(f"failed to move to recycle bin: {target}")
            return str(target)
        try:
            if target.is_dir():
                shutil.rmtree(target)
            else:
                target.unlink()
        except (PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to delete: {error}") from error
        return str(target)

    def create_directory(self, path: str | Path) -> str:
        target = Path(path)
        try:
            target.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            raise DataWorkerError(f"failed to create directory: {error}") from error
        return str(target)

    def list_directory(
        self,
        path: str | Path,
        pattern: str | None = None,
        max_entries: int = 2000,
    ) -> list[list[Any]]:
        base = Path(path)
        if not base.exists():
            raise DataWorkerError(f"path does not exist: {base}")
        if base.is_file():
            entries = [base]
        else:
            entries = sorted(
                base.glob(pattern or "*"),
                key=lambda item: (not item.is_dir(), item.name.lower()),
            )
        rows = []
        for entry in entries[: max(1, max_entries)]:
            try:
                stat = entry.stat()
                modified = datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds")
            except OSError:
                modified = ""
                stat = None
            rows.append(
                [
                    entry.name,
                    str(entry),
                    "folder" if entry.is_dir() else "file",
                    0 if entry.is_dir() or stat is None else stat.st_size,
                    modified,
                ]
            )
        return rows

    def get_file_info(self, path: str | Path) -> dict[str, Any]:
        target = Path(path)
        try:
            stat = target.stat()
        except OSError:
            return {
                "path": str(target),
                "exists": False,
                "isDirectory": False,
                "size": 0,
                "modified": "",
            }
        return {
            "path": str(target),
            "exists": True,
            "isDirectory": target.is_dir(),
            "size": 0 if target.is_dir() else stat.st_size,
            "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
        }

    def read_text_file(self, path: str | Path, encoding: str = "auto") -> str:
        try:
            raw = Path(path).read_bytes()
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to read text file: {error}") from error
        encodings = [encoding] if encoding and encoding != "auto" else ["utf-8-sig", "utf-8", "gbk"]
        for candidate in encodings:
            try:
                return raw.decode(candidate)
            except (UnicodeDecodeError, LookupError):
                continue
        raise DataWorkerError("failed to decode text file; unsupported encoding")

    def write_text_file(
        self,
        path: str | Path,
        text: str,
        append: bool = False,
        encoding: str = "utf-8",
    ) -> str:
        target = Path(path)
        _ensure_parent(target)
        try:
            with open(target, "a" if append else "w", encoding=encoding, newline="") as file:
                file.write(text)
        except (OSError, UnicodeError, LookupError) as error:
            raise DataWorkerError(f"failed to write text file: {error}") from error
        return str(target)

    def hash_file(self, path: str | Path, algorithm: str = "sha256") -> str:
        try:
            digest = hashlib.new(algorithm)
        except ValueError as error:
            raise DataWorkerError(f"unsupported hash algorithm: {algorithm}") from error
        try:
            with open(path, "rb") as file:
                while chunk := file.read(1024 * 1024):
                    digest.update(chunk)
        except (FileNotFoundError, PermissionError, OSError) as error:
            raise DataWorkerError(f"failed to hash file: {error}") from error
        return digest.hexdigest()

    def zip_path(
        self,
        source: str | Path,
        destination: str | Path,
        overwrite: bool = False,
    ) -> str:
        origin = Path(source)
        target = Path(destination)
        if not origin.exists():
            raise DataWorkerError(f"source does not exist: {origin}")
        _ensure_parent(target)
        if target.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {target}")
        try:
            with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
                if origin.is_file():
                    archive.write(origin, origin.name)
                else:
                    for file in origin.rglob("*"):
                        if file.is_file():
                            archive.write(file, file.relative_to(origin.parent))
        except (OSError, zipfile.BadZipFile) as error:
            raise DataWorkerError(f"failed to create zip: {error}") from error
        return str(target)

    def unzip_path(
        self,
        zip_path: str | Path,
        destination: str | Path,
        overwrite: bool = False,
    ) -> str:
        target = Path(destination)
        target.mkdir(parents=True, exist_ok=True)
        root = target.resolve()
        try:
            with zipfile.ZipFile(zip_path) as archive:
                for member in archive.infolist():
                    output = (target / member.filename).resolve()
                    try:
                        output.relative_to(root)
                    except ValueError as error:
                        raise DataWorkerError(f"unsafe zip entry: {member.filename}") from error
                    if output.exists() and not member.is_dir() and not overwrite:
                        raise DataWorkerError(f"target already exists: {output}")
                    archive.extract(member, target)
        except DataWorkerError:
            raise
        except (FileNotFoundError, PermissionError, OSError, zipfile.BadZipFile) as error:
            raise DataWorkerError(f"failed to extract zip: {error}") from error
        return str(target)

    def reveal_path(self, path: str | Path) -> str:
        target = Path(path)
        if not target.exists():
            raise DataWorkerError(f"path does not exist: {target}")
        try:
            if target.is_dir():
                subprocess.Popen(["explorer", str(target.resolve())])
            else:
                subprocess.Popen(["explorer", "/select,", str(target.resolve())])
        except OSError as error:
            raise DataWorkerError(f"failed to reveal path: {error}") from error
        return str(target)

    def convert_image(
        self,
        path: str | Path,
        save_to: str | Path,
        image_format: str = "PNG",
        quality: int = 85,
        max_width: int | None = None,
        max_height: int | None = None,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        target = Path(save_to)
        if target.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {target}")
        _ensure_parent(target)
        normalized = str(image_format or "PNG").upper()
        if normalized not in {"PNG", "JPEG", "JPG", "WEBP"}:
            raise DataWorkerError(f"unsupported image format: {image_format}")
        try:
            from PIL import Image
        except ImportError as error:
            raise DataWorkerError("Pillow is not installed") from error
        try:
            with Image.open(path) as source:
                image = source.copy()
                if max_width or max_height:
                    image.thumbnail(
                        (
                            max(1, int(max_width or image.width)),
                            max(1, int(max_height or image.height)),
                        )
                    )
                if normalized in {"JPEG", "JPG"} and image.mode not in {"RGB", "L"}:
                    image = image.convert("RGB")
                options: dict[str, Any] = {}
                if normalized in {"JPEG", "JPG", "WEBP"}:
                    options["quality"] = max(1, min(100, int(quality or 85)))
                image.save(target, format=normalized, **options)
        except (OSError, ValueError) as error:
            raise DataWorkerError(f"failed to convert image: {error}") from error
        return {"path": str(target), "format": normalized, "bytes": target.stat().st_size}

    def resolve_path(
        self,
        path: str | Path,
        operation: str,
        other: str | None = None,
    ) -> str:
        target = Path(path)
        if operation == "dirname":
            return str(target.parent)
        if operation == "basename":
            return target.name
        if operation == "stem":
            return target.stem
        if operation == "extname":
            return target.suffix
        if operation == "absolute":
            return str(target.resolve())
        if operation == "join":
            if not other:
                raise DataWorkerError("path join requires a child path")
            return str(target / other)
        raise DataWorkerError(f"unsupported path operation: {operation}")

    def _parse_sftp_connection(self, connection: str) -> dict[str, Any]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("SFTP connection must not be empty")
        parsed = urlparse(text)
        if parsed.scheme.lower() not in {"sftp", "ssh"} or not parsed.hostname:
            raise DataWorkerError(
                "connection must use sftp:// or ssh://user:password@host:22"
            )
        try:
            port = parsed.port or 22
        except ValueError as error:
            raise DataWorkerError(f"invalid SFTP port: {error}") from error

        base_path = unquote(parsed.path or "/")
        base_path = posixpath.normpath(base_path if base_path.startswith("/") else f"/{base_path}")
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        return {
            "host": parsed.hostname,
            "port": port,
            "username": unquote(parsed.username or ""),
            "password": unquote(parsed.password or ""),
            "basePath": base_path,
            "key": query.get("key") or query.get("privateKey"),
            "passphrase": query.get("passphrase"),
            "knownHosts": query.get("knownHosts") or query.get("known_hosts"),
            "timeout": float(query.get("timeout") or 30),
        }

    def _connect_ssh(self, connection: str):
        info = self._parse_sftp_connection(connection)
        try:
            import paramiko
        except ImportError as error:
            raise DataWorkerError("paramiko is not installed") from error

        client = paramiko.SSHClient()
        if info["knownHosts"]:
            client.load_host_keys(str(info["knownHosts"]))
            client.set_missing_host_key_policy(paramiko.RejectPolicy())
        else:
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())

        kwargs: dict[str, Any] = {
            "hostname": info["host"],
            "port": info["port"],
            "timeout": info["timeout"],
        }
        if info["username"]:
            kwargs["username"] = info["username"]
        if info["password"]:
            kwargs["password"] = info["password"]
        if info["key"]:
            kwargs["key_filename"] = info["key"]
            if info["passphrase"]:
                kwargs["passphrase"] = info["passphrase"]
        if info["password"] or info["key"]:
            kwargs["allow_agent"] = False
            kwargs["look_for_keys"] = False

        try:
            client.connect(**kwargs)
            return client, info
        except Exception as error:
            client.close()
            raise DataWorkerError(f"SSH connection failed: {error}") from error

    def _connect_sftp(self, connection: str):
        client, info = self._connect_ssh(connection)
        try:
            return client, client.open_sftp(), info
        except Exception as error:
            client.close()
            raise DataWorkerError(f"SFTP connection failed: {error}") from error

    def ssh_exec(self, connection: str, command: str, timeout: float = 30) -> dict[str, Any]:
        client, _info = self._connect_ssh(connection)
        try:
            _stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
            exit_code = stdout.channel.recv_exit_status()
            return {
                "exitCode": int(exit_code),
                "stdout": stdout.read().decode("utf-8", "replace"),
                "stderr": stderr.read().decode("utf-8", "replace"),
            }
        except Exception as error:
            raise DataWorkerError(f"SSH command failed: {error}") from error
        finally:
            client.close()

    @staticmethod
    def _close_sftp(client, sftp) -> None:
        try:
            sftp.close()
        except Exception:
            pass
        try:
            client.close()
        except Exception:
            pass

    @staticmethod
    def _resolve_sftp_path(info: dict[str, Any], remote_path: str | None) -> str:
        raw = str(remote_path or "").strip()
        if not raw or raw == ".":
            resolved = info["basePath"]
        elif raw.startswith("/"):
            resolved = raw
        else:
            resolved = posixpath.join(info["basePath"], raw)
        normalized = posixpath.normpath(resolved)
        return normalized if normalized.startswith("/") else f"/{normalized}"

    @staticmethod
    def _sftp_mkdirs(sftp, directory: str) -> None:
        if not directory or directory == "/":
            return
        current = "/" if directory.startswith("/") else ""
        for part in [item for item in directory.split("/") if item]:
            current = posixpath.join(current, part) if current else part
            try:
                sftp.stat(current)
            except OSError:
                sftp.mkdir(current)

    @staticmethod
    def _sftp_remove_tree(sftp, remote_path: str) -> None:
        for entry in sftp.listdir_attr(remote_path):
            child = posixpath.join(remote_path, entry.filename)
            if stat_module.S_ISDIR(entry.st_mode):
                DataWorker._sftp_remove_tree(sftp, child)
            else:
                sftp.remove(child)
        sftp.rmdir(remote_path)

    def sftp_upload(
        self,
        connection: str,
        local_path: str | Path,
        remote_path: str,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        local = Path(local_path)
        if not local.is_file():
            raise DataWorkerError(f"local file does not exist: {local}")

        client = sftp = None
        try:
            client, sftp, info = self._connect_sftp(connection)
            remote = self._resolve_sftp_path(info, remote_path)
            self._sftp_mkdirs(sftp, posixpath.dirname(remote))
            exists = True
            try:
                sftp.stat(remote)
            except OSError:
                exists = False
            if exists and not overwrite:
                raise DataWorkerError(f"remote file already exists: {remote}")
            sftp.put(str(local), remote)
            return {
                "localPath": str(local),
                "remotePath": remote,
                "bytes": local.stat().st_size,
            }
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"SFTP upload failed: {error}") from error
        finally:
            if client is not None and sftp is not None:
                self._close_sftp(client, sftp)

    def sftp_download(
        self,
        connection: str,
        remote_path: str,
        local_path: str | Path,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        local = Path(local_path)
        client = sftp = None
        try:
            client, sftp, info = self._connect_sftp(connection)
            remote = self._resolve_sftp_path(info, remote_path)
            attributes = sftp.stat(remote)
            if stat_module.S_ISDIR(attributes.st_mode):
                raise DataWorkerError(f"remote path is a directory: {remote}")
            if local.exists() and not overwrite:
                raise DataWorkerError(f"local file already exists: {local}")
            _ensure_parent(local)
            sftp.get(remote, str(local))
            return {
                "remotePath": remote,
                "localPath": str(local),
                "bytes": local.stat().st_size,
            }
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"SFTP download failed: {error}") from error
        finally:
            if client is not None and sftp is not None:
                self._close_sftp(client, sftp)

    def sftp_list(
        self,
        connection: str,
        remote_path: str = ".",
        pattern: str | None = None,
        max_entries: int = 2000,
    ) -> list[list[Any]]:
        client = sftp = None
        try:
            client, sftp, info = self._connect_sftp(connection)
            remote = self._resolve_sftp_path(info, remote_path)
            rows = []
            entries = [
                entry
                for entry in sftp.listdir_attr(remote)
                if not pattern or fnmatch.fnmatch(entry.filename, pattern)
            ]
            entries.sort(
                key=lambda entry: (not stat_module.S_ISDIR(entry.st_mode), entry.filename.lower())
            )
            for entry in entries[: max(1, max_entries)]:
                full_path = posixpath.join(remote, entry.filename)
                is_directory = stat_module.S_ISDIR(entry.st_mode)
                modified = ""
                if entry.st_mtime:
                    modified = datetime.fromtimestamp(entry.st_mtime).isoformat(timespec="seconds")
                rows.append(
                    [
                        entry.filename,
                        full_path,
                        "folder" if is_directory else "file",
                        0 if is_directory else int(entry.st_size or 0),
                        modified,
                    ]
                )
            return rows
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"SFTP list failed: {error}") from error
        finally:
            if client is not None and sftp is not None:
                self._close_sftp(client, sftp)

    def sftp_delete(
        self,
        connection: str,
        remote_path: str,
        recursive: bool = False,
    ) -> dict[str, Any]:
        client = sftp = None
        try:
            client, sftp, info = self._connect_sftp(connection)
            remote = self._resolve_sftp_path(info, remote_path)
            attributes = sftp.stat(remote)
            if stat_module.S_ISDIR(attributes.st_mode):
                if not recursive:
                    raise DataWorkerError(f"remote path is a directory: {remote}")
                self._sftp_remove_tree(sftp, remote)
            else:
                sftp.remove(remote)
            return {"remotePath": remote, "deleted": True}
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"SFTP delete failed: {error}") from error
        finally:
            if client is not None and sftp is not None:
                self._close_sftp(client, sftp)

    def _parse_ftp_connection(self, connection: str) -> dict[str, Any]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("FTP connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if scheme not in {"ftp", "ftps"} or not parsed.hostname:
            raise DataWorkerError(
                "FTP connection must use ftp://user:password@host:21/folder or ftps://..."
            )
        try:
            port = parsed.port or 21
        except ValueError as error:
            raise DataWorkerError(f"invalid FTP port: {error}") from error
        base_path = unquote(parsed.path or "/")
        base_path = posixpath.normpath(base_path if base_path.startswith("/") else f"/{base_path}")
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        return {
            "scheme": scheme,
            "host": parsed.hostname,
            "port": port,
            "username": unquote(parsed.username or "anonymous"),
            "password": unquote(parsed.password or "anonymous@"),
            "basePath": base_path,
            "passive": str(query.get("passive", "true")).lower() not in {"0", "false", "no"},
            "timeout": float(query.get("timeout") or 30),
            "encoding": query.get("encoding") or "utf-8",
            "insecure": str(query.get("insecure", "false")).lower() in {"1", "true", "yes"},
        }

    def _connect_ftp(self, connection: str):
        info = self._parse_ftp_connection(connection)
        client = None
        try:
            if info["scheme"] == "ftps":
                context = ssl.create_default_context()
                if info["insecure"]:
                    context.check_hostname = False
                    context.verify_mode = ssl.CERT_NONE
                client = ftplib.FTP_TLS(context=context)
            else:
                client = ftplib.FTP()
            client.encoding = info["encoding"]
            client.connect(info["host"], info["port"], timeout=info["timeout"])
            client.login(info["username"], info["password"])
            if info["scheme"] == "ftps":
                client.prot_p()
            client.set_pasv(info["passive"])
            client.voidcmd("TYPE I")
            return client, info
        except Exception as error:
            if client is not None:
                try:
                    client.close()
                except Exception:
                    pass
            raise DataWorkerError(f"FTP connection failed: {error}") from error

    @staticmethod
    def _close_ftp(client) -> None:
        try:
            client.quit()
        except Exception:
            try:
                client.close()
            except Exception:
                pass

    @staticmethod
    def _resolve_ftp_path(info: dict[str, Any], remote_path: str | None) -> str:
        raw = str(remote_path or "").strip()
        if not raw or raw == ".":
            resolved = info["basePath"]
        elif raw.startswith("/"):
            resolved = raw
        else:
            resolved = posixpath.join(info["basePath"], raw)
        normalized = posixpath.normpath(resolved)
        return normalized if normalized.startswith("/") else f"/{normalized}"

    @staticmethod
    def _ftp_file_exists(client, remote_path: str) -> bool:
        try:
            client.size(remote_path)
            return True
        except ftplib.error_perm:
            return False

    @staticmethod
    def _ftp_mkdirs(client, directory: str) -> None:
        if not directory or directory == "/":
            return
        current = "/" if directory.startswith("/") else ""
        for part in [item for item in directory.split("/") if item]:
            current = posixpath.join(current, part) if current else part
            try:
                client.mkd(current)
            except ftplib.error_perm:
                continue

    @staticmethod
    def _ftp_modified(facts: dict[str, str]) -> str:
        value = facts.get("modify") or facts.get("create") or ""
        if len(value) >= 14 and value[:14].isdigit():
            try:
                parsed = datetime.strptime(value[:14], "%Y%m%d%H%M%S")
                return parsed.isoformat(timespec="seconds")
            except ValueError:
                return ""
        return value

    @staticmethod
    def _ftp_remove_tree(client, remote_path: str) -> None:
        for name, facts in client.mlsd(remote_path):
            if name in {".", ".."}:
                continue
            child = posixpath.join(remote_path, name)
            if facts.get("type") == "dir":
                DataWorker._ftp_remove_tree(client, child)
            else:
                client.delete(child)
        client.rmd(remote_path)

    def ftp_upload(
        self,
        connection: str,
        local_path: str | Path,
        remote_path: str,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        local = Path(local_path)
        if not local.is_file():
            raise DataWorkerError(f"local file does not exist: {local}")
        client = None
        try:
            client, info = self._connect_ftp(connection)
            remote = self._resolve_ftp_path(info, remote_path)
            self._ftp_mkdirs(client, posixpath.dirname(remote))
            if self._ftp_file_exists(client, remote) and not overwrite:
                raise DataWorkerError(f"remote file already exists: {remote}")
            with local.open("rb") as handle:
                client.storbinary(f"STOR {remote}", handle)
            return {
                "localPath": str(local),
                "remotePath": remote,
                "bytes": local.stat().st_size,
            }
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"FTP upload failed: {error}") from error
        finally:
            if client is not None:
                self._close_ftp(client)

    def ftp_download(
        self,
        connection: str,
        remote_path: str,
        local_path: str | Path,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        local = Path(local_path)
        client = None
        try:
            client, info = self._connect_ftp(connection)
            remote = self._resolve_ftp_path(info, remote_path)
            if not self._ftp_file_exists(client, remote):
                raise DataWorkerError(f"remote file not found: {remote}")
            if local.exists() and not overwrite:
                raise DataWorkerError(f"local file already exists: {local}")
            _ensure_parent(local)
            with local.open("wb") as handle:
                client.retrbinary(f"RETR {remote}", handle.write)
            return {
                "remotePath": remote,
                "localPath": str(local),
                "bytes": local.stat().st_size,
            }
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"FTP download failed: {error}") from error
        finally:
            if client is not None:
                self._close_ftp(client)

    def ftp_list(
        self,
        connection: str,
        remote_path: str = ".",
        pattern: str | None = None,
        max_entries: int = 2000,
    ) -> list[list[Any]]:
        client = None
        try:
            client, info = self._connect_ftp(connection)
            remote = self._resolve_ftp_path(info, remote_path)
            entries = [
                (name, facts)
                for name, facts in client.mlsd(remote)
                if name not in {".", ".."} and (not pattern or fnmatch.fnmatch(name, pattern))
            ]
            entries.sort(key=lambda item: (item[1].get("type") != "dir", item[0].lower()))
            rows = []
            for name, facts in entries[: max(1, max_entries)]:
                is_directory = facts.get("type") == "dir"
                rows.append(
                    [
                        name,
                        posixpath.join(remote, name),
                        "folder" if is_directory else "file",
                        0 if is_directory else int(facts.get("size") or 0),
                        self._ftp_modified(facts),
                    ]
                )
            return rows
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"FTP list failed: {error}") from error
        finally:
            if client is not None:
                self._close_ftp(client)

    def ftp_delete(
        self,
        connection: str,
        remote_path: str,
        recursive: bool = False,
    ) -> dict[str, Any]:
        client = None
        try:
            client, info = self._connect_ftp(connection)
            remote = self._resolve_ftp_path(info, remote_path)
            is_directory = True
            try:
                list(client.mlsd(remote))
            except ftplib.error_perm:
                is_directory = False
            if is_directory:
                if not recursive:
                    raise DataWorkerError(f"remote path is a directory: {remote}")
                self._ftp_remove_tree(client, remote)
            else:
                client.delete(remote)
            return {"remotePath": remote, "deleted": True}
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"FTP delete failed: {error}") from error
        finally:
            if client is not None:
                self._close_ftp(client)

    def _parse_cloud_connection(self, connection: str) -> dict[str, Any]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("cloud connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if not parsed.hostname:
            raise DataWorkerError("cloud connection must include a host")
        try:
            port = parsed.port
        except ValueError as error:
            raise DataWorkerError(f"invalid cloud port: {error}") from error
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))

        s3_schemes = {"s3", "s3a", "oss", "cos", "minio", "r2", "obs"}
        if scheme in s3_schemes:
            endpoint = unquote(query.get("endpoint") or "")
            if scheme != "s3" and not endpoint:
                raise DataWorkerError(
                    "object storage connection must include ?endpoint=https%3A%2F%2F..."
                )
            path_style = query.get("pathStyle")
            if path_style is None:
                path_style = scheme == "minio"
            else:
                path_style = path_style.lower() in {"1", "true", "yes"}
            return {
                "provider": "s3",
                "bucket": parsed.hostname,
                "prefix": unquote(parsed.path or "").strip("/"),
                "accessKey": unquote(parsed.username or ""),
                "secretKey": unquote(parsed.password or ""),
                "endpoint": endpoint or None,
                "region": query.get("region") or None,
                "pathStyle": path_style,
            }

        if scheme in {"webdav", "webdavs"}:
            host = parsed.hostname
            if ":" in host and not host.startswith("["):
                host = f"[{host}]"
            authority = f"{host}:{port}" if port else host
            base_url = f"{'https' if scheme == 'webdavs' else 'http'}://{authority}"
            base_url += parsed.path.rstrip("/")
            return {
                "provider": "webdav",
                "baseUrl": base_url,
                "basePath": unquote(parsed.path or "").rstrip("/"),
                "username": unquote(parsed.username or ""),
                "password": unquote(parsed.password or ""),
                "timeout": float(query.get("timeout") or 60),
            }

        raise DataWorkerError(f"unsupported cloud provider: {scheme}")

    @staticmethod
    def _s3_key(
        info: dict[str, Any],
        remote_path: str | None,
        local_name: str | None = None,
    ) -> str:
        text = str(remote_path or "").strip()
        raw = text.strip("/")
        if info["prefix"]:
            key = posixpath.join(info["prefix"], raw) if raw else info["prefix"]
        else:
            key = raw
        if local_name and (not raw or text.endswith("/")):
            key = posixpath.join(key, local_name)
        return key.strip("/")

    @staticmethod
    def _s3_folder_prefix(info: dict[str, Any], remote_path: str | None) -> str:
        key = DataWorker._s3_key(info, remote_path)
        return f"{key}/" if key else ""

    def _s3_client(self, info: dict[str, Any]):
        try:
            import boto3
            from botocore.config import Config
        except ImportError as error:
            raise DataWorkerError("boto3 is not installed") from error

        kwargs: dict[str, Any] = {
            "config": Config(
                connect_timeout=30,
                read_timeout=600,
                retries={"max_attempts": 3},
                s3={"addressing_style": "path" if info["pathStyle"] else "auto"},
            )
        }
        if info["endpoint"]:
            kwargs["endpoint_url"] = info["endpoint"]
        if info["region"]:
            kwargs["region_name"] = info["region"]
        if info["accessKey"]:
            kwargs["aws_access_key_id"] = info["accessKey"]
            kwargs["aws_secret_access_key"] = info["secretKey"]
        return boto3.client("s3", **kwargs)

    @staticmethod
    def _s3_exists(client, bucket: str, key: str) -> bool:
        from botocore.exceptions import ClientError

        try:
            client.head_object(Bucket=bucket, Key=key)
            return True
        except ClientError as error:
            response = getattr(error, "response", {})
            status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            code = str(response.get("Error", {}).get("Code", ""))
            if status == 404 or code in {"404", "NoSuchKey", "NotFound"}:
                return False
            raise DataWorkerError(f"S3 request failed: {error}") from error

    def _s3_upload(
        self,
        info: dict[str, Any],
        local_path: str | Path,
        remote_path: str,
        overwrite: bool,
    ) -> dict[str, Any]:
        local = Path(local_path)
        if not local.is_file():
            raise DataWorkerError(f"local file does not exist: {local}")
        key = self._s3_key(info, remote_path, local_name=local.name)
        if not key:
            raise DataWorkerError("cloud object path must not be empty")
        client = self._s3_client(info)
        if self._s3_exists(client, info["bucket"], key) and not overwrite:
            raise DataWorkerError(f"cloud object already exists: {key}")
        client.upload_file(str(local), info["bucket"], key)
        return {
            "provider": "s3",
            "localPath": str(local),
            "remotePath": key,
            "bytes": local.stat().st_size,
        }

    def _s3_download(
        self,
        info: dict[str, Any],
        remote_path: str,
        local_path: str | Path,
        overwrite: bool,
    ) -> dict[str, Any]:
        key = self._s3_key(info, remote_path)
        if not key:
            raise DataWorkerError("cloud object path must not be empty")
        local = Path(local_path)
        if local.exists() and not overwrite:
            raise DataWorkerError(f"local file already exists: {local}")
        client = self._s3_client(info)
        if not self._s3_exists(client, info["bucket"], key):
            raise DataWorkerError(f"cloud object not found: {key}")
        _ensure_parent(local)
        client.download_file(info["bucket"], key, str(local))
        return {
            "provider": "s3",
            "remotePath": key,
            "localPath": str(local),
            "bytes": local.stat().st_size,
        }

    def _s3_list(
        self,
        info: dict[str, Any],
        remote_path: str,
        max_entries: int,
    ) -> list[list[Any]]:
        prefix = self._s3_folder_prefix(info, remote_path)
        client = self._s3_client(info)
        rows: list[list[Any]] = []
        paginator = client.get_paginator("list_objects_v2")
        pages = paginator.paginate(
            Bucket=info["bucket"],
            Prefix=prefix,
            Delimiter="/",
            PaginationConfig={"PageSize": min(1000, max(1, max_entries))},
        )
        for page in pages:
            for item in page.get("CommonPrefixes", []):
                key = str(item.get("Prefix", "")).rstrip("/")
                if not key:
                    continue
                rows.append([key.rsplit("/", 1)[-1], key, "folder", 0, ""])
            for item in page.get("Contents", []):
                key = str(item.get("Key", ""))
                if not key or key == prefix or key.endswith("/"):
                    continue
                modified = item.get("LastModified")
                rows.append(
                    [
                        key.rsplit("/", 1)[-1],
                        key,
                        "file",
                        int(item.get("Size") or 0),
                        modified.isoformat() if modified else "",
                    ]
                )
            if len(rows) >= max_entries:
                break
        rows.sort(key=lambda row: (row[2] != "folder", str(row[1]).lower()))
        return rows[: max(1, max_entries)]

    def _s3_delete(
        self,
        info: dict[str, Any],
        remote_path: str,
        recursive: bool,
    ) -> dict[str, Any]:
        key = self._s3_key(info, remote_path)
        if not key:
            raise DataWorkerError("cloud object path must not be empty")
        client = self._s3_client(info)
        if self._s3_exists(client, info["bucket"], key):
            client.delete_object(Bucket=info["bucket"], Key=key)
            return {"provider": "s3", "remotePath": key, "deleted": 1}

        if not recursive:
            raise DataWorkerError(f"cloud object not found: {key}")
        prefix = f"{key.rstrip('/')}/"
        keys: list[dict[str, str]] = []
        paginator = client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=info["bucket"], Prefix=prefix):
            for item in page.get("Contents", []):
                object_key = str(item.get("Key", ""))
                if object_key:
                    keys.append({"Key": object_key})
        if not keys:
            raise DataWorkerError(f"cloud object or prefix not found: {key}")
        for start in range(0, len(keys), 1000):
            client.delete_objects(
                Bucket=info["bucket"],
                Delete={"Objects": keys[start : start + 1000], "Quiet": True},
            )
        return {"provider": "s3", "remotePath": prefix, "deleted": len(keys)}

    @staticmethod
    def _xml_local_name(tag: str) -> str:
        return tag.rsplit("}", 1)[-1]

    @staticmethod
    def _webdav_url(info: dict[str, Any], remote_path: str | None) -> str:
        raw = str(remote_path or "").strip().strip("/")
        if not raw:
            return info["baseUrl"]
        encoded = "/".join(quote(segment, safe="") for segment in raw.split("/"))
        return f"{info['baseUrl']}/{encoded}"

    def _webdav_open(
        self,
        info: dict[str, Any],
        method: str,
        remote_path: str | None,
        data=None,
        headers: dict[str, str] | None = None,
    ):
        request_headers = {"User-Agent": "DingBanTongShi/1.0"}
        if info["username"]:
            credentials = f"{info['username']}:{info['password']}".encode("utf-8")
            request_headers["Authorization"] = "Basic " + base64.b64encode(credentials).decode(
                "ascii"
            )
        if headers:
            request_headers.update(headers)
        request = urllib.request.Request(
            self._webdav_url(info, remote_path),
            data=data,
            method=method,
            headers=request_headers,
        )
        attempts = 3 if method in {"GET", "HEAD", "PROPFIND"} else 1
        for attempt in range(attempts):
            try:
                return urllib.request.urlopen(request, timeout=info["timeout"])
            except urllib.error.HTTPError as error:
                body = error.read(2048).decode("utf-8", errors="replace")
                raise DataWorkerError(
                    f"WebDAV {method} failed with HTTP {error.code}: {body.strip()}"
                ) from error
            except (urllib.error.URLError, ConnectionError) as error:
                if attempt + 1 < attempts:
                    time.sleep(0.15)
                    continue
                reason = getattr(error, "reason", error)
                raise DataWorkerError(f"WebDAV {method} failed: {reason}") from error
        raise DataWorkerError(f"WebDAV {method} failed")

    def _webdav_exists(self, info: dict[str, Any], remote_path: str | None) -> bool:
        try:
            response = self._webdav_open(info, "HEAD", remote_path)
            response.close()
            return True
        except DataWorkerError as error:
            text = str(error)
            if "HTTP 404" in text or "HTTP 410" in text:
                return False
            raise

    def _webdav_propfind(
        self,
        info: dict[str, Any],
        remote_path: str | None,
        depth: str,
    ) -> ET.Element:
        body = (
            b'<?xml version="1.0" encoding="utf-8"?>'
            b'<d:propfind xmlns:d="DAV:"><d:prop><d:displayname/>'
            b"<d:getcontentlength/><d:getlastmodified/><d:resourcetype/>"
            b"</d:prop></d:propfind>"
        )
        response = self._webdav_open(
            info,
            "PROPFIND",
            remote_path,
            data=body,
            headers={"Depth": depth, "Content-Type": "application/xml; charset=utf-8"},
        )
        try:
            text = response.read()
        finally:
            response.close()
        try:
            return ET.fromstring(text)
        except ET.ParseError as error:
            raise DataWorkerError(f"WebDAV returned invalid XML: {error}") from error

    def _webdav_entries(
        self,
        info: dict[str, Any],
        remote_path: str | None,
        depth: str,
    ) -> list[dict[str, Any]]:
        root = self._webdav_propfind(info, remote_path, depth)
        base_path = info["basePath"].rstrip("/")
        entries = []
        for response in root.iter():
            if self._xml_local_name(response.tag) != "response":
                continue
            href = ""
            is_collection = False
            size = 0
            modified = ""
            for element in response.iter():
                name = self._xml_local_name(element.tag)
                if name == "href" and element.text:
                    href = element.text.strip()
                elif name == "collection":
                    is_collection = True
                elif name == "getcontentlength" and element.text:
                    size = int(element.text.strip() or 0)
                elif name == "getlastmodified" and element.text:
                    modified = element.text.strip()
            parsed_path = unquote(urlparse(href).path)
            if base_path and parsed_path.startswith(base_path):
                relative = parsed_path[len(base_path) :].strip("/")
            else:
                relative = parsed_path.strip("/")
            if not relative:
                continue
            entries.append(
                {
                    "name": relative.rsplit("/", 1)[-1],
                    "path": relative,
                    "isDirectory": is_collection,
                    "size": 0 if is_collection else size,
                    "modified": modified,
                }
            )
        return entries

    def _webdav_is_collection(self, info: dict[str, Any], remote_path: str) -> bool:
        entries = self._webdav_entries(info, remote_path, "0")
        return any(entry["isDirectory"] for entry in entries)

    def _webdav_upload(
        self,
        info: dict[str, Any],
        local_path: str | Path,
        remote_path: str,
        overwrite: bool,
    ) -> dict[str, Any]:
        local = Path(local_path)
        if not local.is_file():
            raise DataWorkerError(f"local file does not exist: {local}")
        target = str(remote_path or "").strip()
        if not target or target.endswith("/"):
            target = f"{target}{local.name}"
        if self._webdav_exists(info, target) and not overwrite:
            raise DataWorkerError(f"cloud file already exists: {target}")
        with local.open("rb") as handle:
            response = self._webdav_open(
                info,
                "PUT",
                target,
                data=handle,
                headers={
                    "Content-Length": str(local.stat().st_size),
                    "Content-Type": "application/octet-stream",
                },
            )
            response.close()
        return {
            "provider": "webdav",
            "localPath": str(local),
            "remotePath": target.strip("/"),
            "bytes": local.stat().st_size,
        }

    def _webdav_download(
        self,
        info: dict[str, Any],
        remote_path: str,
        local_path: str | Path,
        overwrite: bool,
    ) -> dict[str, Any]:
        if not str(remote_path or "").strip():
            raise DataWorkerError("cloud file path must not be empty")
        local = Path(local_path)
        if local.exists() and not overwrite:
            raise DataWorkerError(f"local file already exists: {local}")
        _ensure_parent(local)
        response = self._webdav_open(info, "GET", remote_path)
        written = 0
        try:
            with local.open("wb") as handle:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    handle.write(chunk)
                    written += len(chunk)
        finally:
            response.close()
        return {
            "provider": "webdav",
            "remotePath": str(remote_path).strip("/"),
            "localPath": str(local),
            "bytes": written,
        }

    def _webdav_list(
        self,
        info: dict[str, Any],
        remote_path: str,
        max_entries: int,
    ) -> list[list[Any]]:
        entries = self._webdav_entries(info, remote_path, "1")
        requested = str(remote_path or "").strip("/")
        entries = [entry for entry in entries if entry["path"] != requested]
        entries.sort(key=lambda entry: (not entry["isDirectory"], entry["name"].lower()))
        return [
            [
                entry["name"],
                entry["path"],
                "folder" if entry["isDirectory"] else "file",
                entry["size"],
                entry["modified"],
            ]
            for entry in entries[: max(1, max_entries)]
        ]

    def _webdav_delete(
        self,
        info: dict[str, Any],
        remote_path: str,
        recursive: bool,
    ) -> dict[str, Any]:
        if not str(remote_path or "").strip():
            raise DataWorkerError("cloud path must not be empty")
        if self._webdav_is_collection(info, remote_path) and not recursive:
            raise DataWorkerError("cloud path is a folder; set recursive to delete it")
        response = self._webdav_open(info, "DELETE", remote_path)
        response.close()
        return {
            "provider": "webdav",
            "remotePath": str(remote_path).strip("/"),
            "deleted": 1,
        }

    def cloud_upload(
        self,
        connection: str,
        local_path: str | Path,
        remote_path: str,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        info = self._parse_cloud_connection(connection)
        if info["provider"] == "s3":
            return self._s3_upload(info, local_path, remote_path, overwrite)
        return self._webdav_upload(info, local_path, remote_path, overwrite)

    def cloud_download(
        self,
        connection: str,
        remote_path: str,
        local_path: str | Path,
        overwrite: bool = False,
    ) -> dict[str, Any]:
        info = self._parse_cloud_connection(connection)
        if info["provider"] == "s3":
            return self._s3_download(info, remote_path, local_path, overwrite)
        return self._webdav_download(info, remote_path, local_path, overwrite)

    def cloud_list(
        self,
        connection: str,
        remote_path: str = "",
        max_entries: int = 2000,
    ) -> list[list[Any]]:
        info = self._parse_cloud_connection(connection)
        if info["provider"] == "s3":
            return self._s3_list(info, remote_path, max_entries)
        return self._webdav_list(info, remote_path, max_entries)

    def cloud_delete(
        self,
        connection: str,
        remote_path: str,
        recursive: bool = False,
    ) -> dict[str, Any]:
        info = self._parse_cloud_connection(connection)
        if info["provider"] == "s3":
            return self._s3_delete(info, remote_path, recursive)
        return self._webdav_delete(info, remote_path, recursive)

    def excel_installed(self) -> bool:
        if winreg is None:
            return False
        try:
            key = winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, "Excel.Application")
            winreg.CloseKey(key)
            return True
        except OSError:
            return False

    def excel_version(self) -> str | None:
        try:
            import pythoncom
            import win32com.client
        except ImportError:
            return None

        pythoncom.CoInitialize()
        app = None
        try:
            app = win32com.client.GetActiveObject("Excel.Application")
            return str(app.Version)
        except Exception:
            return None
        finally:
            app = None
            pythoncom.CoUninitialize()

    def com_read_write(self, workbook_path: str | Path, cell: str, value: Any) -> dict[str, Any]:
        try:
            import pythoncom
            import win32com.client
        except ImportError as error:
            raise DataWorkerError("pywin32 is not installed") from error

        target = str(Path(workbook_path).resolve())
        app = None
        workbook = None
        worksheet = None
        opened = False
        pythoncom.CoInitialize()

        try:
            try:
                app = win32com.client.GetActiveObject("Excel.Application")
            except Exception as error:
                raise DataWorkerError("no running Excel instance") from error

            for book in app.Workbooks:
                if str(Path(book.FullName).resolve()).lower() == target.lower():
                    workbook = book
                    break

            if workbook is None:
                workbook = app.Workbooks.Open(target)
                opened = True

            worksheet = workbook.Worksheets(1)
            old_value = worksheet.Range(cell).Value
            worksheet.Range(cell).Value = value
            new_value = worksheet.Range(cell).Value

            if opened:
                workbook.Close(SaveChanges=False)

            return {"cell": cell, "old": old_value, "new": new_value}
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"failed to read/write Excel via COM: {error}") from error
        finally:
            worksheet = None
            workbook = None
            app = None
            pythoncom.CoUninitialize()

    def _fetch_oauth2_token(
        self,
        token_url: str,
        client_id: str,
        client_secret: str,
        scope: str | None = None,
    ) -> str:
        if not token_url or not client_id or not client_secret:
            raise DataWorkerError("oauth2 tokenUrl, clientId and clientSecret are required")
        form = {
            "grant_type": "client_credentials",
            "client_id": client_id,
            "client_secret": client_secret,
        }
        if scope:
            form["scope"] = scope
        request = urllib.request.Request(
            token_url,
            data=urlencode(form).encode("utf-8"),
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
            raise DataWorkerError(f"failed to fetch oauth2 token: {error}") from error
        token = payload.get("access_token") if isinstance(payload, dict) else None
        if not isinstance(token, str) or not token:
            raise DataWorkerError("oauth2 token response did not contain access_token")
        return token

    def http_request(
        self,
        method: str,
        url: str,
        headers: dict[str, str] | None = None,
        body: str | None = None,
        json_body: Any = None,
        form: dict[str, Any] | None = None,
        cookies: dict[str, Any] | None = None,
        username: str | None = None,
        password: str | None = None,
        bearer_token: str | None = None,
        api_key: str | None = None,
        api_key_name: str | None = None,
        api_key_in: str | None = None,
        oauth2: dict[str, Any] | None = None,
        timeout: float = 30,
        save_to: str | Path | None = None,
        fail_on_error: bool = False,
    ) -> dict[str, Any]:
        data = None
        request_headers = dict(headers or {})
        if form is not None:
            data = urlencode(form, doseq=True).encode("utf-8")
            request_headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
        elif json_body is not None:
            data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            request_headers.setdefault("Content-Type", "application/json")
        elif body is not None:
            data = body.encode("utf-8")
        if cookies:
            request_headers.setdefault(
                "Cookie", "; ".join(f"{key}={value}" for key, value in cookies.items())
            )
        if oauth2:
            token = self._fetch_oauth2_token(
                str(oauth2.get("tokenUrl") or ""),
                str(oauth2.get("clientId") or ""),
                str(oauth2.get("clientSecret") or ""),
                str(oauth2.get("scope") or "") or None,
            )
            request_headers.setdefault("Authorization", f"Bearer {token}")
        elif bearer_token:
            request_headers.setdefault("Authorization", f"Bearer {bearer_token}")
        if api_key:
            key_name = api_key_name or "X-API-Key"
            if (api_key_in or "header").lower() == "query":
                parts = urlparse(url)
                query = parse_qsl(parts.query, keep_blank_values=True)
                query.append((key_name, str(api_key)))
                url = parts._replace(query=urlencode(query)).geturl()
            else:
                request_headers.setdefault(key_name, str(api_key))
        if username is not None:
            credentials = f"{username}:{password or ''}".encode("utf-8")
            request_headers.setdefault(
                "Authorization",
                "Basic " + base64.b64encode(credentials).decode("ascii"),
            )

        request = urllib.request.Request(
            url,
            data=data,
            headers=request_headers,
            method=method.upper(),
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                status = response.status
                response_headers = dict(response.headers.items())
                raw = response.read()
        except urllib.error.HTTPError as error:
            status = error.code
            response_headers = dict(error.headers.items()) if error.headers else {}
            raw = error.read()
            if fail_on_error:
                raise DataWorkerError(f"http request failed: {status}") from error
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            raise DataWorkerError(f"http request failed: {error}") from error

        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("gbk", errors="replace")

        if save_to:
            destination = Path(save_to)
            _ensure_parent(destination)
            destination.write_bytes(raw)

        parsed: Any = None
        try:
            parsed = json.loads(text)
        except (ValueError, TypeError):
            parsed = None

        return {
            "status": status,
            "headers": response_headers,
            "body": text,
            "json": parsed,
            "savedTo": str(save_to) if save_to else None,
        }

    def send_email(
        self,
        host: str,
        port: int,
        from_addr: str,
        to: Iterable[str],
        subject: str,
        body: str,
        username: str | None = None,
        password: str | None = None,
        use_tls: bool = True,
        use_ssl: bool = False,
        html: bool = False,
    ) -> None:
        recipients = [item.strip() for item in to if item.strip()]
        if not recipients:
            raise DataWorkerError("email requires at least one recipient")

        message = EmailMessage()
        message["From"] = from_addr
        message["To"] = ", ".join(recipients)
        message["Subject"] = subject
        if html:
            message.set_content(body, subtype="html")
        else:
            message.set_content(body)

        try:
            if use_ssl:
                client = smtplib.SMTP_SSL(host, port, timeout=30)
            else:
                client = smtplib.SMTP(host, port, timeout=30)
                if use_tls:
                    client.starttls()
            try:
                if username:
                    client.login(username, password or "")
                client.send_message(message)
            finally:
                client.quit()
        except (smtplib.SMTPException, OSError) as error:
            raise DataWorkerError(f"failed to send email: {error}") from error

    def read_emails(
        self,
        connection: str,
        limit: int = 10,
        unread_only: bool = False,
    ) -> list[list[Any]]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("IMAP connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if scheme not in {"imap", "imaps"} or not parsed.hostname:
            raise DataWorkerError("IMAP connection must use imap:// or imaps://")
        username = unquote(parsed.username or "")
        password = unquote(parsed.password or "")
        mailbox = unquote(parsed.path.lstrip("/")) or "INBOX"
        port = parsed.port or (993 if scheme == "imaps" else 143)
        try:
            import imaplib
            from email import message_from_bytes
            from email.header import decode_header
            from email.utils import parsedate_to_datetime
        except ImportError as error:
            raise DataWorkerError("standard email libraries are unavailable") from error

        client = None
        try:
            client = (
                imaplib.IMAP4_SSL(parsed.hostname, port)
                if scheme == "imaps"
                else imaplib.IMAP4(parsed.hostname, port)
            )
            client.login(username, password)
            client.select(mailbox)
            status, data = client.search(None, "UNSEEN" if unread_only else "ALL")
            if status != "OK":
                return []
            ids = (data[0] or b"").split()
            selected = ids[-max(1, int(limit)) :]
            rows: list[list[Any]] = []
            for message_id in selected:
                fetch_status, fetch_data = client.fetch(message_id, "(RFC822)")
                if fetch_status != "OK":
                    continue
                raw = next(
                    (item[1] for item in fetch_data if isinstance(item, tuple)),
                    None,
                )
                if raw is None:
                    continue
                message = message_from_bytes(raw)

                def decode_header_value(value: str | None) -> str:
                    if not value:
                        return ""
                    parts = []
                    for chunk, charset in decode_header(value):
                        if isinstance(chunk, bytes):
                            parts.append(chunk.decode(charset or "utf-8", errors="replace"))
                        else:
                            parts.append(chunk)
                    return "".join(parts)

                body = ""
                if message.is_multipart():
                    for part in message.walk():
                        if part.get_content_type() == "text/plain":
                            payload = part.get_payload(decode=True) or b""
                            body = payload.decode(
                                part.get_content_charset() or "utf-8",
                                errors="replace",
                            )
                            break
                else:
                    payload = message.get_payload(decode=True) or b""
                    body = payload.decode(
                        message.get_content_charset() or "utf-8",
                        errors="replace",
                    )
                try:
                    received = parsedate_to_datetime(message.get("Date", "")).isoformat()
                except (TypeError, ValueError, AttributeError):
                    received = message.get("Date", "")
                rows.append(
                    [
                        message_id.decode("ascii", errors="ignore"),
                        decode_header_value(message.get("From")),
                        decode_header_value(message.get("Subject")),
                        received,
                        body,
                    ]
                )
            return rows
        except Exception as error:
            raise DataWorkerError(f"IMAP read failed: {error}") from error
        finally:
            if client is not None:
                try:
                    client.logout()
                except Exception:
                    pass

    def read_email_attachments(
        self,
        connection: str,
        limit: int = 10,
        unread_only: bool = False,
        save_to: str | Path = "",
        subject_filter: str = "",
        from_filter: str = "",
    ) -> list[dict[str, Any]]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("IMAP connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if scheme not in {"imap", "imaps"} or not parsed.hostname:
            raise DataWorkerError("IMAP connection must use imap:// or imaps://")
        if not str(save_to).strip():
            raise DataWorkerError("email attachments require a save folder")
        target = Path(save_to)
        username = unquote(parsed.username or "")
        password = unquote(parsed.password or "")
        mailbox = unquote(parsed.path.lstrip("/")) or "INBOX"
        port = parsed.port or (993 if scheme == "imaps" else 143)
        try:
            import imaplib
            from email import message_from_bytes
            from email.header import decode_header
        except ImportError as error:
            raise DataWorkerError("standard email libraries are unavailable") from error

        def decode_header_value(value: str | None) -> str:
            if not value:
                return ""
            parts = []
            for chunk, charset in decode_header(value):
                if isinstance(chunk, bytes):
                    parts.append(chunk.decode(charset or "utf-8", errors="replace"))
                else:
                    parts.append(chunk)
            return "".join(parts)

        subject_needle = subject_filter.strip().lower()
        from_needle = from_filter.strip().lower()
        client = None
        attachments: list[dict[str, Any]] = []
        try:
            client = (
                imaplib.IMAP4_SSL(parsed.hostname, port)
                if scheme == "imaps"
                else imaplib.IMAP4(parsed.hostname, port)
            )
            client.login(username, password)
            client.select(mailbox)
            status, data = client.search(None, "UNSEEN" if unread_only else "ALL")
            if status != "OK":
                return []
            ids = (data[0] or b"").split()
            selected = ids[-max(1, int(limit)) :]
            for message_id in selected:
                fetch_status, fetch_data = client.fetch(message_id, "(RFC822)")
                if fetch_status != "OK":
                    continue
                raw = next(
                    (item[1] for item in fetch_data if isinstance(item, tuple)),
                    None,
                )
                if raw is None:
                    continue
                message = message_from_bytes(raw)
                sender = decode_header_value(message.get("From"))
                subject = decode_header_value(message.get("Subject"))
                if subject_needle and subject_needle not in subject.lower():
                    continue
                if from_needle and from_needle not in sender.lower():
                    continue
                for part in message.walk():
                    filename = part.get_filename()
                    if not filename:
                        continue
                    decoded_name = decode_header_value(filename).strip() or "attachment"
                    payload = part.get_payload(decode=True)
                    if payload is None:
                        continue
                    safe_name = (
                        re.sub(r'[\\/:*?"<>|\r\n]+', "_", decoded_name).strip() or "attachment"
                    )
                    destination = target / f"{message_id.decode('ascii', 'ignore')}-{safe_name}"
                    _ensure_parent(destination)
                    destination.write_bytes(payload)
                    attachments.append(
                        {
                            "emailId": message_id.decode("ascii", errors="ignore"),
                            "from": sender,
                            "subject": subject,
                            "filename": decoded_name,
                            "path": str(destination),
                            "size": len(payload),
                            "contentType": str(part.get_content_type() or ""),
                        }
                    )
            return attachments
        except Exception as error:
            raise DataWorkerError(f"IMAP attachment read failed: {error}") from error
        finally:
            if client is not None:
                try:
                    client.logout()
                except Exception:
                    pass

    def wait_for_file(
        self,
        path: str | Path,
        event: str = "exists",
        timeout_seconds: float = 60,
        poll_seconds: float = 0.5,
    ) -> dict[str, Any]:
        target = Path(path)
        baseline: tuple[int, float] | None = None
        if event == "changed" and target.exists():
            stat = target.stat()
            baseline = (stat.st_size, stat.st_mtime)

        deadline = time.monotonic() + max(0.1, timeout_seconds)
        while time.monotonic() <= deadline:
            if target.exists():
                if event == "exists":
                    return {"path": str(target), "event": event, "found": True}
                if event == "changed":
                    stat = target.stat()
                    current = (stat.st_size, stat.st_mtime)
                    if baseline is None or current != baseline:
                        return {"path": str(target), "event": event, "found": True}
            time.sleep(max(0.05, poll_seconds))

        raise DataWorkerError(f"file wait timed out: {target} ({event})")

    def _connect_database(self, database: str | Path, driver: str | None = None):
        text = str(database).strip()
        if not text:
            raise DataWorkerError("database connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()

        if scheme in {"mysql", "postgres", "postgresql", "sqlserver", "mssql", "oracle"}:
            username = unquote(parsed.username or "")
            password = unquote(parsed.password or "")
            host = parsed.hostname or "127.0.0.1"
            database_name = parsed.path.lstrip("/")
            if scheme == "oracle":
                try:
                    import oracledb
                except ImportError as error:
                    raise DataWorkerError("oracledb is not installed") from error
                dsn = f"{host}:{parsed.port or 1521}/{database_name}"
                return (
                    oracledb.connect(
                        user=username or None,
                        password=password or None,
                        dsn=dsn,
                    ),
                    "oracle",
                )
            if scheme == "mysql":
                try:
                    import pymysql
                except ImportError as error:
                    raise DataWorkerError("pymysql is not installed") from error
                return (
                    pymysql.connect(
                        host=host,
                        port=parsed.port or 3306,
                        user=username,
                        password=password,
                        database=database_name,
                        charset="utf8mb4",
                    ),
                    "mysql",
                )
            if scheme in {"postgres", "postgresql"}:
                try:
                    import psycopg2
                except ImportError as error:
                    raise DataWorkerError("psycopg2 is not installed") from error
                return (
                    psycopg2.connect(
                        host=host,
                        port=parsed.port or 5432,
                        user=username,
                        password=password,
                        dbname=database_name,
                    ),
                    "postgres",
                )
            try:
                import pyodbc
            except ImportError as error:
                raise DataWorkerError("pyodbc is not installed") from error
            server = f"{host},{parsed.port}" if parsed.port else host
            connection_string = (
                "DRIVER={ODBC Driver 18 for SQL Server};"
                f"SERVER={server};DATABASE={database_name};"
                f"UID={username};PWD={password};TrustServerCertificate=yes;"
            )
            return pyodbc.connect(connection_string), "sqlserver"

        if scheme == "sqlite":
            path = text[len("sqlite:") :]
            if path.startswith("//"):
                path = parsed.path.lstrip("/")
            return sqlite3.connect(unquote(path)), "sqlite"

        if driver == "sqlserver" or "DRIVER=" in text.upper():
            try:
                import pyodbc
            except ImportError as error:
                raise DataWorkerError("pyodbc is not installed") from error
            return pyodbc.connect(text), "sqlserver"
        if driver == "mysql":
            raise DataWorkerError(
                "mysql connection must use mysql://user:password@host:3306/database"
            )
        if driver == "postgres":
            try:
                import psycopg2
            except ImportError as error:
                raise DataWorkerError("psycopg2 is not installed") from error
            return psycopg2.connect(text), "postgres"
        if driver == "oracle":
            raise DataWorkerError(
                "oracle connection must use oracle://user:password@host:1521/service"
            )
        if driver == "sqlite" or driver is None:
            return sqlite3.connect(text), "sqlite"
        raise DataWorkerError(f"unsupported database driver: {driver}")

    @staticmethod
    def _json_safe_value(value: Any) -> Any:
        if value is None or isinstance(value, (str, int, float, bool)):
            return value
        if isinstance(value, Decimal):
            return float(value)
        if isinstance(value, (datetime, date)):
            return value.isoformat()
        if isinstance(value, bytes):
            return value.hex()
        return str(value)

    @classmethod
    def _json_safe_recursive(cls, value: Any) -> Any:
        if isinstance(value, dict):
            return {str(key): cls._json_safe_recursive(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [cls._json_safe_recursive(item) for item in value]
        return cls._json_safe_value(value)

    def redis_command(
        self,
        url: str,
        command: str,
        args: Iterable[Any] | None = None,
    ) -> Any:
        try:
            import redis

            client = redis.Redis.from_url(
                url,
                decode_responses=True,
                socket_timeout=15,
                socket_connect_timeout=10,
            )
            normalized = command.strip().lower()
            call_args = list(args or [])
            if not normalized:
                raise DataWorkerError("Redis command must not be empty")
            result = client.execute_command(normalized, *call_args)
            client.close()
            return self._json_safe_recursive(result)
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"Redis command failed: {error}") from error

    def mongo_operation(
        self,
        url: str,
        database: str,
        collection: str,
        operation: str,
        payload: Any = None,
        limit: int = 100,
    ) -> Any:
        try:
            from pymongo import MongoClient

            client = MongoClient(url, serverSelectionTimeoutMS=10000)
            target = client[database][collection]
            op = operation.strip().lower()
            body = payload if isinstance(payload, dict) else {}
            if op == "find":
                rows = list(target.find(body.get("filter") or {}).limit(max(1, min(10000, limit))))
                result: Any = [self._json_safe_recursive(row) for row in rows]
            elif op == "count":
                result = target.count_documents(body.get("filter") or {})
            elif op == "insert":
                documents = body.get("documents")
                if isinstance(documents, list):
                    inserted = target.insert_many(documents)
                    result = {"insertedIds": [str(item) for item in inserted.inserted_ids]}
                else:
                    document = body.get("document")
                    if not isinstance(document, dict):
                        raise DataWorkerError("MongoDB insert requires document or documents")
                    inserted = target.insert_one(document)
                    result = {"insertedId": str(inserted.inserted_id)}
            elif op == "update":
                update = body.get("update")
                if not isinstance(update, dict):
                    raise DataWorkerError("MongoDB update requires an update object")
                if body.get("many"):
                    updated = target.update_many(
                        body.get("filter") or {},
                        update,
                        upsert=bool(body.get("upsert")),
                    )
                else:
                    updated = target.update_one(
                        body.get("filter") or {},
                        update,
                        upsert=bool(body.get("upsert")),
                    )
                result = {
                    "matchedCount": updated.matched_count,
                    "modifiedCount": updated.modified_count,
                    "upsertedId": str(updated.upserted_id) if updated.upserted_id else None,
                }
            elif op == "delete":
                if body.get("many"):
                    deleted = target.delete_many(body.get("filter") or {})
                else:
                    deleted = target.delete_one(body.get("filter") or {})
                result = {"deletedCount": deleted.deleted_count}
            elif op == "aggregate":
                pipeline = body.get("pipeline")
                if not isinstance(pipeline, list):
                    raise DataWorkerError("MongoDB aggregate requires a pipeline array")
                result = [self._json_safe_recursive(row) for row in target.aggregate(pipeline)]
            else:
                raise DataWorkerError(f"unsupported MongoDB operation: {operation}")
            client.close()
            return result
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"MongoDB operation failed: {error}") from error

    def _run_database(
        self,
        database: str | Path,
        query: str,
        params: Iterable[Any] | None,
        driver: str | None,
        commit: bool,
    ) -> dict[str, Any]:
        try:
            connection, _kind = self._connect_database(database, driver)
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"database connection failed: {error}") from error

        try:
            cursor = connection.cursor()
            try:
                cursor.execute(query, tuple(params or []))
                if cursor.description:
                    columns = [item[0] for item in cursor.description]
                    rows = [
                        [self._json_safe_value(value) for value in row] for row in cursor.fetchall()
                    ]
                    affected = 0
                else:
                    columns = []
                    rows = []
                    affected = max(0, cursor.rowcount or 0)
                if commit or not cursor.description:
                    connection.commit()
                return {
                    "columns": columns,
                    "rows": rows,
                    "affectedRows": affected,
                }
            finally:
                cursor.close()
        except Exception as error:
            try:
                connection.rollback()
            except Exception:
                pass
            raise DataWorkerError(f"database query failed: {error}") from error
        finally:
            connection.close()

    def query_database(
        self,
        database: str | Path,
        query: str,
        params: Iterable[Any] | None = None,
        driver: str | None = "sqlite",
    ) -> dict[str, Any]:
        return self._run_database(database, query, params, driver, commit=False)

    def execute_database(
        self,
        database: str | Path,
        query: str,
        params: Iterable[Any] | None = None,
        driver: str | None = "sqlite",
    ) -> dict[str, Any]:
        return self._run_database(database, query, params, driver, commit=True)

    def transaction_database(
        self,
        database: str | Path,
        statements: list[dict[str, Any]],
        driver: str | None = "sqlite",
    ) -> dict[str, Any]:
        if not isinstance(statements, list) or not statements:
            raise DataWorkerError("database transaction requires at least one statement")
        try:
            connection, _kind = self._connect_database(database, driver)
        except DataWorkerError:
            raise
        except Exception as error:
            raise DataWorkerError(f"database connection failed: {error}") from error

        cursor = None
        try:
            cursor = connection.cursor()
            results: list[dict[str, Any]] = []
            affected_total = 0
            for statement in statements:
                query = str(statement.get("query") or "")
                if not query.strip():
                    raise DataWorkerError("database transaction contains an empty statement")
                values = statement.get("params") or []
                cursor.execute(query, tuple(values))
                if cursor.description:
                    columns = [item[0] for item in cursor.description]
                    rows = [
                        [self._json_safe_value(value) for value in row]
                        for row in cursor.fetchall()
                    ]
                    affected = 0
                else:
                    columns = []
                    rows = []
                    affected = max(0, cursor.rowcount or 0)
                affected_total += affected
                results.append(
                    {"columns": columns, "rows": rows, "affectedRows": affected}
                )
            connection.commit()
            return {"results": results, "affectedRows": affected_total}
        except Exception as error:
            try:
                connection.rollback()
            except Exception:
                pass
            raise DataWorkerError(f"database transaction failed: {error}") from error
        finally:
            try:
                if cursor is not None:
                    cursor.close()
            finally:
                connection.close()

    def send_im(
        self,
        webhook: str,
        message: str,
        provider: str | None = None,
        title: str | None = None,
    ) -> dict[str, Any]:
        selected = provider or self._im_provider(webhook)
        if selected == "wecom":
            payload: dict[str, Any] = {"msgtype": "text", "text": {"content": message}}
        elif selected == "dingtalk":
            payload = {"msgtype": "text", "text": {"content": message}}
        elif selected == "feishu":
            payload = {"msg_type": "text", "content": {"text": message}}
        else:
            raise DataWorkerError(f"unsupported IM provider: {selected}")
        if title:
            payload["title"] = title
        return self.http_request("POST", webhook, json_body=payload, timeout=30)

    def _im_provider(self, webhook: str) -> str:
        lowered = webhook.lower()
        if "qyapi.weixin.qq.com" in lowered:
            return "wecom"
        if "oapi.dingtalk.com" in lowered:
            return "dingtalk"
        if "open.feishu.cn" in lowered or "larksuite.com" in lowered:
            return "feishu"
        return "wecom"

    @staticmethod
    def _parse_sms_connection(connection: str) -> dict[str, Any]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("SMS connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if scheme in {"http", "https"}:
            netloc = parsed.hostname or ""
            if parsed.port:
                netloc = f"{netloc}:{parsed.port}"
            return {
                "provider": "generic",
                "url": parsed._replace(netloc=netloc).geturl(),
                "username": unquote(parsed.username) if parsed.username else None,
                "password": unquote(parsed.password) if parsed.password else None,
            }
        if scheme not in {"aliyun", "tencent", "twilio"}:
            raise DataWorkerError(
                "SMS connection must use aliyun://ACCESS:SECRET@region, "
                "tencent://SECRET_ID:SECRET_KEY@region?sdkAppId=..., "
                # secretlint-disable-next-line
                "twilio://AccountSid:AuthToken@api.twilio.com?from=+1..., or "
                "https://your-gateway/sms"
            )
        access_key = unquote(parsed.username or "")
        secret_key = unquote(parsed.password or "")
        if not access_key or not secret_key:
            raise DataWorkerError("SMS connection must include access key and secret")
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        region = query.get("region") or unquote(parsed.hostname or "")
        if scheme == "twilio":
            from_number = query.get("from") or query.get("fromNumber")
            if not from_number:
                raise DataWorkerError("Twilio SMS connection must include ?from=+1...")
            return {
                "provider": "twilio",
                "accountSid": access_key,
                "authToken": secret_key,
                "from": from_number,
                "baseUrl": (query.get("baseUrl") or "https://api.twilio.com").rstrip("/"),
            }
        if scheme == "aliyun":
            return {
                "provider": "aliyun",
                "accessKey": access_key,
                "secretKey": secret_key,
                "region": region or "cn-hangzhou",
            }
        sdk_app_id = query.get("sdkAppId") or query.get("sdk_app_id")
        if not sdk_app_id:
            raise DataWorkerError("Tencent SMS connection must include ?sdkAppId=...")
        return {
            "provider": "tencent",
            "accessKey": access_key,
            "secretKey": secret_key,
            "region": region or "ap-guangzhou",
            "sdkAppId": sdk_app_id,
        }

    @staticmethod
    def _aliyun_percent_encode(value: Any) -> str:
        return quote(str(value), safe="~")

    @staticmethod
    def _aliyun_phone(phone: str) -> str:
        text = str(phone).strip().replace(" ", "").replace("-", "")
        if text.startswith("+86"):
            return text[3:]
        if text.startswith("0086"):
            return text[4:]
        return text

    @staticmethod
    def _tencent_phone(phone: str) -> str:
        text = str(phone).strip().replace(" ", "").replace("-", "")
        if text.startswith("00"):
            return f"+{text[2:]}"
        if text.startswith("+"):
            return text
        if text.isdigit() and len(text) == 11:
            return f"+86{text}"
        return f"+{text}"

    def _aliyun_rpc(
        self,
        endpoint: str,
        access_key: str,
        secret_key: str,
        action: str,
        version: str,
        region: str,
        params: dict[str, Any],
        label: str,
    ) -> dict[str, Any]:
        parameters: dict[str, Any] = {
            "AccessKeyId": access_key,
            "Action": action,
            "Format": "JSON",
            "RegionId": region,
            "SignatureMethod": "HMAC-SHA1",
            "SignatureNonce": str(uuid.uuid4()),
            "SignatureVersion": "1.0",
            "Timestamp": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "Version": version,
        }
        parameters.update(params)
        canonical = "&".join(
            f"{self._aliyun_percent_encode(key)}={self._aliyun_percent_encode(value)}"
            for key, value in sorted(parameters.items())
        )
        string_to_sign = f"POST&%2F&{self._aliyun_percent_encode(canonical)}"
        digest = hmac.new(
            f"{secret_key}&".encode("utf-8"),
            string_to_sign.encode("utf-8"),
            hashlib.sha1,
        ).digest()
        parameters["Signature"] = base64.b64encode(digest).decode("ascii")
        body = "&".join(
            f"{self._aliyun_percent_encode(key)}={self._aliyun_percent_encode(value)}"
            for key, value in parameters.items()
        )
        request = urllib.request.Request(
            endpoint,
            data=body.encode("utf-8"),
            method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded; charset=utf-8"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read().decode("utf-8"))
        except Exception as error:
            raise DataWorkerError(f"{label} request failed: {error}") from error

    def _send_aliyun_sms(
        self,
        info: dict[str, Any],
        phone_numbers: list[str],
        sign_name: str,
        template_code: str,
        template_params: dict[str, Any],
    ) -> dict[str, Any]:
        payload = self._aliyun_rpc(
            "https://dysmsapi.aliyuncs.com/",
            info["accessKey"],
            info["secretKey"],
            "SendSms",
            "2017-05-25",
            info["region"],
            {
                "PhoneNumbers": ",".join(self._aliyun_phone(phone) for phone in phone_numbers),
                "SignName": sign_name,
                "TemplateCode": template_code,
                "TemplateParam": json.dumps(
                    template_params,
                    ensure_ascii=False,
                    separators=(",", ":"),
                ),
            },
            "Aliyun SMS",
        )
        if payload.get("Code") != "OK":
            raise DataWorkerError(
                f"Aliyun SMS failed: {payload.get('Code')} {payload.get('Message')}"
            )
        return {
            "provider": "aliyun",
            "requestId": str(payload.get("RequestId") or ""),
            "messageIds": [str(payload.get("BizId") or "")],
        }

    def _tencent_rpc(
        self,
        access_key: str,
        secret_key: str,
        region: str,
        service: str,
        host: str,
        action: str,
        version: str,
        payload: dict[str, Any],
        label: str,
    ) -> dict[str, Any]:
        timestamp = int(time.time())
        date = datetime.utcfromtimestamp(timestamp).strftime("%Y-%m-%d")
        payload_bytes = json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
        canonical_headers = f"content-type:application/json; charset=utf-8\nhost:{host}\n"
        canonical_request = (
            "POST\n/\n\n"
            + canonical_headers
            + "\ncontent-type;host\n"
            + hashlib.sha256(payload_bytes).hexdigest()
        )
        credential_scope = f"{date}/{service}/tc3_request"
        string_to_sign = (
            "TC3-HMAC-SHA256\n"
            f"{timestamp}\n"
            f"{credential_scope}\n" + hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
        )

        def sign(key: bytes, message: str) -> bytes:
            return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()

        secret_date = sign(f"TC3{secret_key}".encode("utf-8"), date)
        secret_service = sign(secret_date, service)
        secret_signing = sign(secret_service, "tc3_request")
        signature = hmac.new(
            secret_signing,
            string_to_sign.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()
        authorization = (
            "TC3-HMAC-SHA256 "
            f"Credential={access_key}/{credential_scope}, "
            "SignedHeaders=content-type;host, "
            f"Signature={signature}"
        )
        request = urllib.request.Request(
            f"https://{host}/",
            data=payload_bytes,
            method="POST",
            headers={
                "Authorization": authorization,
                "Content-Type": "application/json; charset=utf-8",
                "Host": host,
                "X-TC-Action": action,
                "X-TC-Timestamp": str(timestamp),
                "X-TC-Version": version,
                "X-TC-Region": region,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read().decode("utf-8")).get("Response", {})
        except Exception as error:
            raise DataWorkerError(f"{label} request failed: {error}") from error

    def _send_tencent_sms(
        self,
        info: dict[str, Any],
        phone_numbers: list[str],
        sign_name: str,
        template_code: str,
        template_params: dict[str, Any],
    ) -> dict[str, Any]:
        result = self._tencent_rpc(
            info["accessKey"],
            info["secretKey"],
            info["region"],
            "sms",
            "sms.tencentcloudapi.com",
            "SendSms",
            "2021-01-11",
            {
                "PhoneNumberSet": [self._tencent_phone(phone) for phone in phone_numbers],
                "SmsSdkAppId": str(info["sdkAppId"]),
                "SignName": sign_name,
                "TemplateId": template_code,
                "TemplateParamSet": [str(value) for value in template_params.values()],
            },
            "Tencent SMS",
        )
        if result.get("Error"):
            error = result["Error"]
            raise DataWorkerError(f"Tencent SMS failed: {error.get('Code')} {error.get('Message')}")
        statuses = result.get("SendStatusSet") or []
        failed = [status for status in statuses if status.get("Code") != "Ok"]
        if failed:
            first = failed[0]
            raise DataWorkerError(f"Tencent SMS failed: {first.get('Code')} {first.get('Message')}")
        return {
            "provider": "tencent",
            "requestId": str(result.get("RequestId") or ""),
            "messageIds": [str(status.get("SerialNo") or "") for status in statuses],
        }

    @staticmethod
    def _twilio_phone(phone: str) -> str:
        text = str(phone).strip().replace(" ", "").replace("-", "")
        if text.startswith("00"):
            return f"+{text[2:]}"
        if text.startswith("+"):
            return text
        if len(text) == 11 and text.startswith("1"):
            return f"+86{text}"
        if text.startswith("86") and len(text) == 13:
            return f"+{text}"
        return text

    @staticmethod
    def _twilio_text(template_code: str, template_params: dict[str, Any]) -> str:
        text = str(template_code)
        for key, value in template_params.items():
            text = text.replace("{{" + str(key) + "}}", str(value))
            text = text.replace("{" + str(key) + "}", str(value))
        return text

    def _twilio_request(
        self,
        info: dict[str, Any],
        resource: str,
        form: dict[str, Any],
        label: str,
    ) -> dict[str, Any]:
        account_sid = quote(str(info["accountSid"]), safe="")
        request = urllib.request.Request(
            f"{info['baseUrl']}/2010-04-01/Accounts/{account_sid}/{resource}",
            data=urlencode(form).encode("utf-8"),
            method="POST",
            headers={
                "Authorization": "Basic "
                + base64.b64encode(
                    f"{info['accountSid']}:{info['authToken']}".encode("utf-8")
                ).decode("ascii"),
                "Content-Type": "application/x-www-form-urlencoded",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            raise DataWorkerError(f"{label} failed: {error.code} {detail}") from error
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
            raise DataWorkerError(f"{label} request failed: {error}") from error
        if not isinstance(payload, dict) or not payload.get("sid"):
            raise DataWorkerError(f"{label} response did not contain a message SID")
        return payload

    def _send_twilio_sms(
        self,
        info: dict[str, Any],
        phone_numbers: list[str],
        template_code: str,
        template_params: dict[str, Any],
    ) -> dict[str, Any]:
        body = self._twilio_text(template_code, template_params)
        message_ids = []
        for phone in phone_numbers:
            payload = self._twilio_request(
                info,
                "Messages.json",
                {
                    "From": info["from"],
                    "To": self._twilio_phone(phone),
                    "Body": body,
                },
                "Twilio SMS",
            )
            message_ids.append(str(payload.get("sid") or ""))
        return {
            "provider": "twilio",
            "requestId": message_ids[-1] if message_ids else "",
            "messageIds": message_ids,
        }

    def _send_twilio_voice(
        self,
        info: dict[str, Any],
        phone: str,
        template_code: str,
        template_params: dict[str, Any],
        play_times: int,
    ) -> tuple[str, str]:
        text = self._twilio_text(template_code, template_params)
        twiml = (
            '<Response><Say language="zh-CN" loop="'
            + str(play_times)
            + '">'
            + xml_escape(text)
            + "</Say></Response>"
        )
        payload = self._twilio_request(
            info,
            "Calls.json",
            {
                "From": info["from"],
                "To": self._twilio_phone(phone),
                "Twiml": twiml,
            },
            "Twilio voice",
        )
        call_id = str(payload.get("sid") or "")
        return call_id, call_id

    def _send_generic_sms(
        self,
        info: dict[str, Any],
        phone_numbers: list[str],
        sign_name: str,
        template_code: str,
        template_params: dict[str, Any],
    ) -> dict[str, Any]:
        response = self.http_request(
            "POST",
            info["url"],
            json_body={
                "provider": "generic",
                "type": "sms",
                "phoneNumbers": phone_numbers,
                "signName": sign_name,
                "templateCode": template_code,
                "templateParams": template_params,
            },
            username=info.get("username"),
            password=info.get("password"),
            fail_on_error=True,
        )
        payload = response.get("json")
        message_ids = payload.get("messageIds") if isinstance(payload, dict) else None
        return {
            "provider": "generic",
            "requestId": str(payload.get("requestId") or "") if isinstance(payload, dict) else "",
            "messageIds": (
                [str(item) for item in message_ids] if isinstance(message_ids, list) else []
            ),
        }

    def _send_generic_voice(
        self,
        info: dict[str, Any],
        phone_numbers: list[str],
        template_code: str,
        template_params: dict[str, Any],
        play_times: int,
    ) -> dict[str, Any]:
        response = self.http_request(
            "POST",
            info["url"],
            json_body={
                "provider": "generic",
                "type": "voice",
                "phoneNumbers": phone_numbers,
                "templateCode": template_code,
                "templateParams": template_params,
                "playTimes": play_times,
            },
            username=info.get("username"),
            password=info.get("password"),
            fail_on_error=True,
        )
        payload = response.get("json")
        message_ids = payload.get("messageIds") if isinstance(payload, dict) else None
        return {
            "provider": "generic",
            "requestId": str(payload.get("requestId") or "") if isinstance(payload, dict) else "",
            "messageIds": (
                [str(item) for item in message_ids] if isinstance(message_ids, list) else []
            ),
        }

    def send_sms(
        self,
        connection: str,
        phone_numbers: Iterable[str],
        sign_name: str,
        template_code: str,
        template_params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        numbers = [str(phone).strip() for phone in phone_numbers if str(phone).strip()]
        if not numbers:
            raise DataWorkerError("SMS requires at least one phone number")
        if not str(template_code or "").strip():
            raise DataWorkerError("SMS template code must not be empty")
        info = self._parse_sms_connection(connection)
        if info["provider"] in {"aliyun", "tencent"} and not str(sign_name or "").strip():
            raise DataWorkerError("SMS sign name must not be empty")
        params = template_params or {}
        if info["provider"] == "generic":
            return self._send_generic_sms(
                info,
                numbers,
                str(sign_name or "").strip(),
                str(template_code).strip(),
                params,
            )
        if info["provider"] == "twilio":
            return self._send_twilio_sms(
                info,
                numbers,
                str(template_code).strip(),
                params,
            )
        if info["provider"] == "aliyun":
            return self._send_aliyun_sms(
                info,
                numbers,
                str(sign_name).strip(),
                str(template_code).strip(),
                params,
            )
        return self._send_tencent_sms(
            info,
            numbers,
            str(sign_name).strip(),
            str(template_code).strip(),
            params,
        )

    @staticmethod
    def _parse_voice_connection(connection: str) -> dict[str, Any]:
        text = str(connection).strip()
        if not text:
            raise DataWorkerError("voice connection must not be empty")
        parsed = urlparse(text)
        scheme = parsed.scheme.lower()
        if scheme in {"http", "https"}:
            netloc = parsed.hostname or ""
            if parsed.port:
                netloc = f"{netloc}:{parsed.port}"
            return {
                "provider": "generic",
                "url": parsed._replace(netloc=netloc).geturl(),
                "username": unquote(parsed.username) if parsed.username else None,
                "password": unquote(parsed.password) if parsed.password else None,
            }
        if scheme not in {"aliyun", "tencent", "tencentvoice", "twilio"}:
            raise DataWorkerError(
                "voice connection must use aliyun://ACCESS:SECRET@region, "
                "tencent://SECRET_ID:SECRET_KEY@region?voiceSdkAppId=..., "
                # secretlint-disable-next-line
                "twilio://AccountSid:AuthToken@api.twilio.com?from=+1..., or "
                "https://your-gateway/voice"
            )
        access_key = unquote(parsed.username or "")
        secret_key = unquote(parsed.password or "")
        if not access_key or not secret_key:
            raise DataWorkerError("voice connection must include access key and secret")
        query = dict(parse_qsl(parsed.query, keep_blank_values=True))
        region = query.get("region") or unquote(parsed.hostname or "")
        if scheme == "twilio":
            from_number = query.get("from") or query.get("fromNumber")
            if not from_number:
                raise DataWorkerError("Twilio voice connection must include ?from=+1...")
            return {
                "provider": "twilio",
                "accountSid": access_key,
                "authToken": secret_key,
                "from": from_number,
                "baseUrl": (query.get("baseUrl") or "https://api.twilio.com").rstrip("/"),
            }
        if scheme == "aliyun":
            return {
                "provider": "aliyun",
                "accessKey": access_key,
                "secretKey": secret_key,
                "region": region or "cn-hangzhou",
            }
        voice_app_id = (
            query.get("voiceSdkAppId") or query.get("voiceSdkAppid") or query.get("voiceSdkAppID")
        )
        if not voice_app_id:
            raise DataWorkerError("Tencent voice connection must include ?voiceSdkAppId=...")
        return {
            "provider": "tencent",
            "accessKey": access_key,
            "secretKey": secret_key,
            "region": region or "ap-guangzhou",
            "voiceSdkAppId": voice_app_id,
        }

    def _send_aliyun_voice(
        self,
        info: dict[str, Any],
        phone: str,
        template_code: str,
        template_params: dict[str, Any],
        play_times: int,
        called_show_number: str | None,
    ) -> tuple[str, str]:
        params: dict[str, Any] = {
            "CalledNumber": self._aliyun_phone(phone),
            "TtsCode": template_code,
            "TtsParam": json.dumps(
                template_params,
                ensure_ascii=False,
                separators=(",", ":"),
            ),
            "PlayTimes": play_times,
        }
        if called_show_number:
            params["CalledShowNumber"] = called_show_number
        payload = self._aliyun_rpc(
            "https://dyvmsapi.aliyuncs.com/",
            info["accessKey"],
            info["secretKey"],
            "SingleCallByTts",
            "2017-05-25",
            info["region"],
            params,
            "Aliyun voice",
        )
        if payload.get("Code") != "OK":
            raise DataWorkerError(
                f"Aliyun voice failed: {payload.get('Code')} {payload.get('Message')}"
            )
        return str(payload.get("RequestId") or ""), str(payload.get("CallId") or "")

    def _send_tencent_voice(
        self,
        info: dict[str, Any],
        phone: str,
        template_code: str,
        template_params: dict[str, Any],
        play_times: int,
    ) -> tuple[str, str]:
        result = self._tencent_rpc(
            info["accessKey"],
            info["secretKey"],
            info["region"],
            "vms",
            "vms.tencentcloudapi.com",
            "SendTtsVoice",
            "2020-09-02",
            {
                "CalledNumber": self._tencent_phone(phone),
                "TemplateId": template_code,
                "VoiceSdkAppid": str(info["voiceSdkAppId"]),
                "TemplateParamSet": [str(value) for value in template_params.values()],
                "PlayTimes": play_times,
            },
            "Tencent voice",
        )
        if result.get("Error"):
            error = result["Error"]
            raise DataWorkerError(
                f"Tencent voice failed: {error.get('Code')} {error.get('Message')}"
            )
        statuses = result.get("SendStatusSet")
        if not statuses and isinstance(result.get("SendStatus"), dict):
            statuses = [result["SendStatus"]]
        statuses = statuses or []
        failed = [status for status in statuses if status.get("Code") != "Ok"]
        if failed:
            first = failed[0]
            raise DataWorkerError(
                f"Tencent voice failed: {first.get('Code')} {first.get('Message')}"
            )
        serial = str(statuses[0].get("SerialNo") or "") if statuses else ""
        return str(result.get("RequestId") or ""), serial

    def send_voice(
        self,
        connection: str,
        phone_numbers: Iterable[str],
        template_code: str,
        template_params: dict[str, Any] | None = None,
        play_times: int = 1,
        called_show_number: str | None = None,
    ) -> dict[str, Any]:
        numbers = [str(phone).strip() for phone in phone_numbers if str(phone).strip()]
        if not numbers:
            raise DataWorkerError("voice notification requires at least one phone number")
        if not str(template_code or "").strip():
            raise DataWorkerError("voice template code must not be empty")
        times = max(1, min(3, int(play_times or 1)))
        info = self._parse_voice_connection(connection)
        params = template_params or {}
        if info["provider"] == "generic":
            return self._send_generic_voice(
                info,
                numbers,
                str(template_code).strip(),
                params,
                times,
            )
        request_ids: list[str] = []
        message_ids: list[str] = []
        for phone in numbers:
            if info["provider"] == "aliyun":
                request_id, call_id = self._send_aliyun_voice(
                    info,
                    phone,
                    str(template_code).strip(),
                    params,
                    times,
                    called_show_number,
                )
            elif info["provider"] == "twilio":
                request_id, call_id = self._send_twilio_voice(
                    info,
                    phone,
                    str(template_code).strip(),
                    params,
                    times,
                )
            else:
                request_id, call_id = self._send_tencent_voice(
                    info,
                    phone,
                    str(template_code).strip(),
                    params,
                    times,
                )
            request_ids.append(request_id)
            message_ids.append(call_id)
        return {
            "provider": info["provider"],
            "requestId": request_ids[-1] if request_ids else "",
            "messageIds": message_ids,
        }

    def generate_qr(
        self,
        text: str,
        path: str | Path,
        size: int = 512,
        error_correction: str = "M",
        overwrite: bool = False,
    ) -> dict[str, Any]:
        if not str(text or "").strip():
            raise DataWorkerError("QR text must not be empty")
        target = Path(path)
        if target.exists() and not overwrite:
            raise DataWorkerError(f"target already exists: {target}")
        pixel_size = int(size)
        if pixel_size < 64 or pixel_size > 4096:
            raise DataWorkerError("QR size must be between 64 and 4096 pixels")
        try:
            import qrcode
            from PIL import Image
            from qrcode.constants import (
                ERROR_CORRECT_H,
                ERROR_CORRECT_L,
                ERROR_CORRECT_M,
                ERROR_CORRECT_Q,
            )
        except ImportError as error:
            raise DataWorkerError("qrcode or Pillow is not installed") from error
        levels = {
            "L": ERROR_CORRECT_L,
            "M": ERROR_CORRECT_M,
            "Q": ERROR_CORRECT_Q,
            "H": ERROR_CORRECT_H,
        }
        level = levels.get(str(error_correction or "M").upper())
        if level is None:
            raise DataWorkerError(f"unsupported QR error correction level: {error_correction}")
        _ensure_parent(target)
        try:
            qr = qrcode.QRCode(error_correction=level, box_size=10, border=4)
            qr.add_data(str(text))
            qr.make(fit=True)
            image = qr.make_image(fill_color="black", back_color="white").convert("RGB")
            image = image.resize((pixel_size, pixel_size), Image.Resampling.NEAREST)
            image.save(target)
        except Exception as error:
            raise DataWorkerError(f"failed to generate QR code: {error}") from error
        return {"path": str(target), "text": str(text), "size": pixel_size}

    def compare_images(
        self,
        actual: str | Path,
        baseline: str | Path,
        threshold: float = 0.01,
        diff_path: str | Path | None = None,
    ) -> dict[str, Any]:
        actual_path = Path(actual)
        baseline_path = Path(baseline)
        if not actual_path.is_file():
            raise DataWorkerError(f"image does not exist: {actual_path}")
        if not baseline_path.is_file():
            raise DataWorkerError(f"baseline image does not exist: {baseline_path}")
        limit = max(0.0, min(1.0, float(threshold)))
        try:
            from PIL import Image, ImageChops, ImageStat
        except ImportError as error:
            raise DataWorkerError("Pillow is not installed") from error
        try:
            with (
                Image.open(actual_path) as actual_image,
                Image.open(baseline_path) as baseline_image,
            ):
                actual_rgb = actual_image.convert("RGB")
                baseline_rgb = baseline_image.convert("RGB")
                if actual_rgb.size != baseline_rgb.size:
                    return {
                        "match": False,
                        "reason": "size-mismatch",
                        "width": actual_rgb.width,
                        "height": actual_rgb.height,
                        "baselineWidth": baseline_rgb.width,
                        "baselineHeight": baseline_rgb.height,
                        "changedPixels": actual_rgb.width * actual_rgb.height,
                        "totalPixels": actual_rgb.width * actual_rgb.height,
                        "differenceRatio": 1.0,
                        "meanDifference": 1.0,
                    }
                difference = ImageChops.difference(actual_rgb, baseline_rgb)
                stat = ImageStat.Stat(difference)
                mean_difference = sum(stat.mean) / 3 / 255
                histogram = difference.convert("L").histogram()
                total = actual_rgb.width * actual_rgb.height
                changed = sum(histogram[1:])
                ratio = changed / total if total else 0.0
                saved_path = None
                if diff_path:
                    target = Path(diff_path)
                    _ensure_parent(target)
                    difference.save(target)
                    saved_path = str(target)
                return {
                    "match": ratio <= limit,
                    "reason": "compared",
                    "width": actual_rgb.width,
                    "height": actual_rgb.height,
                    "baselineWidth": baseline_rgb.width,
                    "baselineHeight": baseline_rgb.height,
                    "changedPixels": changed,
                    "totalPixels": total,
                    "differenceRatio": round(ratio, 6),
                    "meanDifference": round(mean_difference, 6),
                    **({"diffPath": saved_path} if saved_path else {}),
                }
        except Exception as error:
            raise DataWorkerError(f"failed to compare images: {error}") from error

    def decode_qr(
        self,
        path: str | Path,
        allow_empty: bool = False,
        max_results: int = 50,
    ) -> list[list[Any]]:
        image_path = Path(path)
        if not image_path.is_file():
            raise DataWorkerError(f"image does not exist: {image_path}")
        try:
            import zxingcpp
            from PIL import Image
        except ImportError as error:
            raise DataWorkerError("zxing-cpp or Pillow is not installed") from error
        try:
            with Image.open(image_path) as image:
                results = zxingcpp.read_barcodes(image.convert("RGB"))
        except Exception as error:
            raise DataWorkerError(f"failed to decode QR code: {error}") from error
        rows: list[list[Any]] = []
        for result in results[: max(1, max_results)]:
            if not result.valid:
                continue
            points = []
            position = result.position
            if position is not None:
                points = [
                    position.top_left,
                    position.top_right,
                    position.bottom_right,
                    position.bottom_left,
                ]
            xs = [point.x for point in points] or [0]
            ys = [point.y for point in points] or [0]
            left, top = min(xs), min(ys)
            width, height = max(xs) - left, max(ys) - top
            rows.append(
                [
                    str(result.format).rsplit(".", 1)[-1],
                    result.text,
                    left,
                    top,
                    width,
                    height,
                ]
            )
        if not rows and not allow_empty:
            raise DataWorkerError(f"no QR code or barcode found: {image_path}")
        return rows

    def xml_get(self, source: str | Path, path: str = "") -> Any:
        text = str(source).strip()
        if not text:
            raise DataWorkerError("XML source must not be empty")
        try:
            if text.lstrip().startswith("<"):
                root = ET.fromstring(text)
            else:
                file_path = Path(source)
                if not file_path.is_file():
                    raise DataWorkerError(f"XML file does not exist: {file_path}")
                root = ET.parse(file_path).getroot()
        except ET.ParseError as error:
            raise DataWorkerError(f"invalid XML: {error}") from error

        parts = [part for part in str(path).strip("/").split("/") if part]
        current = root
        if parts and parts[0] == self._xml_tag(current):
            parts = parts[1:]
        for part in parts:
            if part.startswith("@"):
                return current.attrib.get(part[1:])
            match = re.match(r"^([^\[]+)(?:\[(\d+)\])?$", part)
            if not match:
                return None
            tag, index_text = match.group(1), match.group(2)
            index = int(index_text or 0)
            children = [child for child in list(current) if self._xml_tag(child) == tag]
            if index < 0 or index >= len(children):
                return None
            current = children[index]
        return current.text or ""

    @staticmethod
    def _xml_tag(element: ET.Element) -> str:
        return str(element.tag).rsplit("}", 1)[-1]

    def environment_summary(self) -> dict[str, Any]:
        return {
            "python": platform.python_version(),
            "openpyxl": openpyxl.__version__,
            "excel_installed": self.excel_installed(),
        }


def measure_xlsx(
    worker: DataWorker,
    path: str | Path,
    rows: list[list[Any]],
) -> dict[str, Any]:
    """Write and read a workflow-sized xlsx, returning time and memory."""

    tracemalloc.start()
    started = time.perf_counter()
    worker.write_xlsx(path, rows, write_only=True)
    write_seconds = time.perf_counter() - started

    started = time.perf_counter()
    read_back = worker.read_xlsx(path, read_only=True)
    read_seconds = time.perf_counter() - started

    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    return {
        "rows": len(read_back),
        "write_seconds": round(write_seconds, 3),
        "read_seconds": round(read_seconds, 3),
        "peak_memory_mb": round(peak / 1024 / 1024, 1),
    }
