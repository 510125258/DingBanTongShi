#!/usr/bin/env python
"""Long-lived JSON-line UIA worker server."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktop_recorder import pick_control, record, to_workflow  # noqa: E402
from desktop_worker import DesktopWorker, session_locked, tray_icons  # noqa: E402


def send(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def resolve_window(worker: DesktopWorker, params: dict[str, Any]):
    title = params.get("window")
    if isinstance(title, str) and title.strip():
        trimmed = title.strip()
        lowered = trimmed.lower()
        for prefix in ("process:", "pid:"):
            if lowered.startswith(prefix):
                try:
                    process_id = int(trimmed[len(prefix) :].strip())
                except ValueError as error:
                    raise ValueError(f"invalid window process id: {trimmed}") from error
                return worker.find_window(process=process_id)
        if lowered.startswith("handle:"):
            try:
                handle = int(trimmed[len("handle:") :].strip())
            except ValueError as error:
                raise ValueError(f"invalid window handle: {trimmed}") from error
            return worker.desktop.window(handle=handle)
    if title:
        for prefix in ("re:", "regex:"):
            if title.startswith(prefix):
                pattern = title[len(prefix) :].strip()
                if not pattern:
                    break
                return worker.find_window(title_re=pattern)
        return worker.find_window(title=title)
    return worker.desktop.top_window()


def handle(worker: DesktopWorker, command: dict[str, Any]) -> Any:
    action = command.get("action")
    params = command.get("params") or {}

    if action == "window":
        window = resolve_window(worker, {"window": params.get("title")})
        if params.get("action") in ("move", "resize"):
            worker.window_move(
                window,
                params.get("x"),
                params.get("y"),
                params.get("width"),
                params.get("height"),
            )
        else:
            worker.window_action(window, params.get("action"))
        return None
    if action == "window_rect":
        window = resolve_window(worker, {"window": params.get("title")})
        return worker.window_rect(window)
    if action == "window_info":
        window = resolve_window(worker, {"window": params.get("window") or params.get("title")})
        return worker.window_info(window)
    if action == "browser_window":
        process_id = int(params.get("processId") or 0)
        if process_id <= 0:
            raise ValueError("browser window requires a positive process id")
        window = worker.find_window(process=process_id)
        operation = params.get("op") or "info"
        if operation == "info":
            return worker.window_info(window)
        if operation in ("move", "resize"):
            worker.window_move(
                window,
                params.get("x"),
                params.get("y"),
                params.get("width"),
                params.get("height"),
            )
            return worker.window_info(window)
        worker.window_action(window, operation)
        return None
    if action == "click":
        worker.click(resolve_window(worker, params), params.get("target"))
        return None
    if action == "double_click":
        worker.double_click(resolve_window(worker, params), params.get("target"))
        return None
    if action == "right_click":
        worker.right_click(resolve_window(worker, params), params.get("target"))
        return None
    if action == "scroll":
        worker.scroll(
            resolve_window(worker, params),
            params.get("target"),
            int(params.get("delta", 0)),
        )
        return None
    if action == "drag":
        worker.drag(
            resolve_window(worker, params),
            params.get("target"),
            int(params.get("dx", 0)),
            int(params.get("dy", 0)),
        )
        return None
    if action == "type":
        worker.type_text(
            resolve_window(worker, params),
            params.get("target"),
            params.get("value"),
        )
        return None
    if action == "open":
        worker.open_path(params.get("path"))
        return None
    if action == "launch_app":
        return worker.launch_app(
            params.get("path"),
            int(params.get("timeoutMs") or 15000),
        )
    if action == "keys":
        window = resolve_window(worker, params) if params.get("window") else None
        worker.send_keys(params.get("keys"), window)
        return None
    if action == "assert":
        worker.assert_control(
            resolve_window(worker, params),
            params.get("target") or "",
            params.get("kind") or "exists",
            params.get("expected"),
            int(params.get("timeoutMs", 10000)),
        )
        return None
    if action == "wait_for":
        worker.wait_for(
            resolve_window(worker, params),
            params.get("target"),
            int(params.get("timeoutMs", 10000)),
        )
        return None
    if action == "clipboard_read":
        return worker.read_clipboard()
    if action == "clipboard_write":
        worker.write_clipboard(params.get("value") or "")
        return None
    if action == "read_text":
        return worker.read_text(resolve_window(worker, params), params.get("target"))
    if action == "select":
        worker.select_item(
            resolve_window(worker, params),
            params.get("target"),
            params.get("value"),
        )
        return None
    if action == "toggle":
        worker.set_checked(
            resolve_window(worker, params),
            params.get("target"),
            bool(params.get("checked")),
        )
        return None
    if action == "expand":
        worker.set_expanded(
            resolve_window(worker, params),
            params.get("target"),
            bool(params.get("expanded")),
        )
        return None
    if action == "wait_gone":
        worker.wait_gone(
            resolve_window(worker, params),
            params.get("target"),
            int(params.get("timeoutMs", 10000)),
        )
        return None
    if action == "hover":
        worker.hover(resolve_window(worker, params), params.get("target"))
        return None
    if action == "clipboard_clear":
        worker.clear_clipboard()
        return None
    if action == "read_table":
        return worker.read_table(
            resolve_window(worker, params),
            params.get("target"),
            max_rows=int(params.get("maxRows", 500)),
        )
    if action == "screenshot":
        window = (
            resolve_window(worker, params) if params.get("window") or params.get("target") else None
        )
        return worker.screenshot(
            params.get("path"),
            all_screens=bool(params.get("allScreens", True)),
            window=window,
            target=params.get("target"),
            region=params.get("region"),
        )
    if action == "click_at":
        worker.click_at(
            params.get("x"),
            params.get("y"),
            button=params.get("button") or "left",
        )
        return None
    if action == "double_click_at":
        worker.double_click_at(params.get("x"), params.get("y"))
        return None
    if action == "scroll_at":
        worker.scroll_at(params.get("x"), params.get("y"), int(params.get("delta")))
        return None
    if action == "drag_at":
        worker.drag_at(
            params.get("x"),
            params.get("y"),
            params.get("x2"),
            params.get("y2"),
            duration_ms=int(params.get("durationMs", 300)),
        )
        return None
    if action == "move_at":
        worker.move_at(params.get("x"), params.get("y"))
        return None
    if action == "set_clipboard":
        worker.set_clipboard(params.get("text"))
        return None
    if action == "read_clipboard":
        return worker.read_clipboard()
    if action == "locate_image":
        return worker.locate_image(
            params.get("screenshot"),
            params.get("template"),
            float(params.get("threshold", 0.85)),
            scales=params.get("scales"),
        )
    if action == "wait_image":
        return worker.wait_image(
            params.get("template"),
            params.get("state") or "appear",
            int(params.get("timeoutMs", 10000)),
            float(params.get("threshold", 0.85)),
        )
    if action == "list_windows":
        return worker.list_windows()
    if action == "list_controls":
        window = resolve_window(worker, params)
        return worker.read_controls(window, max_items=int(params.get("maxItems", 100)))
    if action == "wait_window":
        worker.wait_window(
            params.get("title") or "",
            int(params.get("timeoutMs", 15000)),
            appeared=bool(params.get("appeared", True)),
            title_re=params.get("titleRe"),
        )
        return None
    if action == "move_mouse":
        worker.move_mouse(
            resolve_window(worker, params) if params.get("target") else None,
            params.get("target"),
            params.get("x"),
            params.get("y"),
        )
        return None
    if action == "wait_idle":
        worker.wait_until_idle(
            resolve_window(worker, params),
            int(params.get("timeoutMs", 10000)),
            int(params.get("stableMs", 500)),
        )
        return None
    if action == "file_dialog":
        worker.file_dialog(
            params.get("path"),
            mode=params.get("mode") or "open",
            window_title=params.get("windowTitle"),
        )
        return None
    if action == "process":
        if params.get("action") == "start":
            return worker.start_process(
                params.get("target"),
                params.get("args") or "",
                params.get("env"),
                params.get("cwd") or "",
            )
        if params.get("action") == "run":
            return worker.run_process(
                params.get("target"),
                params.get("args") or "",
                params.get("env"),
                params.get("cwd") or "",
                int(params.get("timeoutMs", 60000)),
                params.get("expectPath") or "",
            )
        if params.get("action") == "stop":
            return worker.stop_process(params.get("target"))
        if params.get("action") == "wait":
            return worker.wait_process(
                params.get("target"), int(params.get("timeoutMs", 30000))
            )
        if params.get("action") == "list":
            return worker.list_processes(
                params.get("filter") or "", int(params.get("maxItems", 500))
            )
        raise ValueError(f"unsupported process action: {params.get('action')}")
    if action == "screen_info":
        return worker.screen_info()
    if action == "tray_icons":
        return tray_icons()
    if action == "tray_click":
        return worker.click_tray(params.get("name") or "")
    if action == "environment":
        return worker.environment_info()
    if action == "scheduled_task":
        return worker.scheduled_task_action(
            params.get("taskAction") or params.get("task_action") or "list",
            name=params.get("name") or "",
            filter_text=params.get("filter") or "",
            command=params.get("command") or "",
            arguments=params.get("arguments") or "",
            start_time=params.get("startTime") or "09:00",
            max_items=int(params.get("maxItems", 500)),
        )
    if action == "registry":
        return worker.registry_action(
            params.get("registryAction") or params.get("registry_action") or "read",
            hive=params.get("hive") or "HKCU",
            key=params.get("key") or "",
            name=params.get("name") or "",
            value=params.get("value") or "",
            value_type=params.get("valueType") or "string",
        )
    if action == "service":
        return worker.service_action(
            params.get("serviceAction") or params.get("service_action") or "list",
            name=params.get("name") or "",
            filter_text=params.get("filter") or "",
            max_items=int(params.get("maxItems", 500)),
        )
    if action == "power":
        return worker.power_action(
            params.get("powerAction") or params.get("power_action") or "abort",
            delay_seconds=int(params.get("delaySeconds", 60)),
            force=bool(params.get("force")),
        )
    if action == "system":
        worker.system_action(
            params.get("systemAction") or params.get("system_action") or "",
            int(params.get("times", 1)),
        )
        return None
    if action == "session_state":
        return {"locked": session_locked()}
    if action == "close":
        return None

    raise ValueError(f"unsupported action: {action}")


def configure_stdio() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")


def argument_value(flag: str) -> str | None:
    args = sys.argv[1:]
    if flag not in args:
        return None
    index = args.index(flag)
    if index + 1 >= len(args):
        return None
    return args[index + 1]


def record_main(ready_file: str | None = None) -> int:
    configure_stdio()
    print(
        "桌面录制中：正常点击软件里的按钮，完成后回到 顶班同事 停止，或按 Ctrl+Shift+F12。",
        file=sys.stderr,
        flush=True,
    )

    def on_ready() -> None:
        if ready_file:
            Path(ready_file).write_text("ready", encoding="utf-8")

    events = record(stop_on_stdin=True, on_ready=on_ready)
    workflow = to_workflow(events)
    send({"events": events, "workflow": workflow})
    return 0


def pick_main(timeout_seconds: float) -> int:
    configure_stdio()
    result = pick_control(timeout_seconds, window_title=argument_value("--window"))
    send(result)
    return 0 if result.get("ok") else 1


def main() -> int:
    configure_stdio()

    worker = DesktopWorker()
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
    if "--record" in sys.argv[1:]:
        raise SystemExit(record_main(argument_value("--ready-file")))
    if "--pick" in sys.argv[1:]:
        try:
            pick_timeout = float(argument_value("--timeout") or 60)
        except ValueError:
            pick_timeout = 60.0
        raise SystemExit(pick_main(pick_timeout))
    raise SystemExit(main())
