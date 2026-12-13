from types import SimpleNamespace

from desktop_recorder import (
    FocusSnapshot,
    TypingCapture,
    _shortcut_key,
    _window_title_for,
    anchor_target,
    clean_events,
    coordinate_target,
    describe_event,
    element_target,
    format_shortcut,
    is_double_click,
    is_generic_click,
    resolve_click_target,
    shortcut_string,
    to_workflow,
)


class FakeTypingCapture(TypingCapture):
    def __init__(self, snapshots: list[FocusSnapshot]) -> None:
        super().__init__()
        self.snapshots = list(snapshots)

    def _capture_focus(self) -> FocusSnapshot | None:
        return self.snapshots.pop(0) if self.snapshots else None


def test_element_target_prefers_automation_id() -> None:
    info = SimpleNamespace(automation_id="saveButton", control_type="Button", name="保存")

    assert element_target(info) == "auto_id=saveButton||control_type=Button;name=保存||保存"


def test_element_target_prefers_row_name_over_index_id() -> None:
    info = SimpleNamespace(automation_id="0", control_type="ListItem", name="订单.pdf")

    assert element_target(info) == "control_type=ListItem;name=订单.pdf||订单.pdf"


def test_element_target_uses_control_type_and_name() -> None:
    info = SimpleNamespace(automation_id="", control_type="Button", name="保存")

    assert element_target(info) == "control_type=Button;name=保存||保存"


def test_element_target_keeps_name_alternative_for_image_controls() -> None:
    info = SimpleNamespace(automation_id="", control_type="Image", name="close")

    assert element_target(info) == "control_type=Image;name=close||close"


def test_element_target_falls_back_to_name() -> None:
    info = SimpleNamespace(automation_id="", control_type="", name="确定")

    assert element_target(info) == "确定"


def test_click_target_walks_from_property_cell_to_list_item() -> None:
    row = SimpleNamespace(
        automation_id="",
        control_type="ListItem",
        name="matrix-open.txt",
        class_name="UIItem",
        parent=None,
    )
    cell = SimpleNamespace(
        automation_id="System.DateModified",
        control_type="Edit",
        name="修改日期",
        class_name="UIProperty",
        parent=row,
    )

    assert (
        resolve_click_target(cell)
        == "control_type=ListItem;name=matrix-open.txt||matrix-open.txt"
    )
    assert (
        resolve_click_target(
            SimpleNamespace(
                automation_id="saveButton",
                control_type="Button",
                name="保存",
                class_name="Button",
            )
        )
        == "auto_id=saveButton||control_type=Button;name=保存||保存"
    )


def test_click_description_is_business_readable() -> None:
    assert (
        describe_event(
            {
                "kind": "desktop.click",
                "target": "auto_id=saveButton",
                "label": "保存",
                "window": "记事本",
            }
        )
        == "在「记事本」点击「保存」"
    )


def test_window_title_uses_nearest_window_not_desktop() -> None:
    desktop = SimpleNamespace(control_type="Window", name="桌面 1", parent=None)
    window = SimpleNamespace(control_type="Window", name="无标题 - Notepad", parent=desktop)
    document = SimpleNamespace(control_type="Document", name="文本编辑器", parent=window)

    assert _window_title_for(document) == "无标题 - Notepad"


def test_double_click_detection() -> None:
    click = {"x": 100, "y": 200}
    assert is_double_click(click, 10.0, 10.2, 102, 201) is True
    assert is_double_click(click, 10.0, 10.8, 100, 200) is False
    assert is_double_click(click, 10.0, 10.2, 150, 200) is False
    assert is_double_click(None, 0.0, 10.2, 100, 200) is False


def test_double_click_step_is_business_readable() -> None:
    event = {
        "kind": "desktop.doubleClick",
        "target": "auto_id=0",
        "label": "视频.mp4",
        "window": "ResNowFetch - 文件资源管理器",
    }
    assert describe_event(event) == "在「ResNowFetch - 文件资源管理器」双击「视频.mp4」"
    workflow = to_workflow([event])
    assert workflow["nodes"][0]["type"] == "desktop.doubleClick"


def test_mouse_gesture_steps_are_business_readable() -> None:
    right = {
        "kind": "desktop.rightClick",
        "target": "auto_id=file",
        "label": "订单.pdf",
        "window": "资源管理器",
    }
    scroll = {
        "kind": "desktop.scroll",
        "target": "文件列表",
        "window": "资源管理器",
        "delta": -3,
    }
    drag = {
        "kind": "desktop.drag",
        "target": "待处理",
        "label": "待处理",
        "window": "看板",
        "dx": 100,
        "dy": 20,
    }

    assert describe_event(right) == "在「资源管理器」右键点击「订单.pdf」"
    assert describe_event(scroll) == "在「资源管理器」向下滚动 3 格"
    assert describe_event(drag) == "在「看板」拖动「待处理」"

    workflow = to_workflow([right, scroll, drag])
    assert [node["type"] for node in workflow["nodes"]] == [
        "desktop.rightClick",
        "desktop.scroll",
        "desktop.drag",
    ]
    assert workflow["nodes"][1]["params"]["delta"] == -3
    assert workflow["nodes"][2]["params"]["dx"] == 100


def test_shortcut_normalization_and_labels() -> None:
    ctrl_s = _shortcut_key("S", ["Lcontrol", "S"])
    assert ctrl_s == (["ctrl"], "s")
    assert shortcut_string(*ctrl_s) == "ctrl+s"
    assert format_shortcut(*ctrl_s) == "Ctrl+S"

    ctrl_shift_s = _shortcut_key("S", ["Lcontrol", "Lshift", "S"])
    assert ctrl_shift_s == (["ctrl", "shift"], "s")
    assert format_shortcut(*ctrl_shift_s) == "Ctrl+Shift+S"

    enter = _shortcut_key("Return", ["Return"])
    assert enter == ([], "enter")
    assert format_shortcut(*enter) == "Enter"

    assert _shortcut_key("S", ["S"]) is None
    assert _shortcut_key("C", ["Lcontrol", "C"]) is None
    assert _shortcut_key("V", ["Lcontrol", "V"]) is None


def test_clean_events_removes_replaced_input() -> None:
    events = [
        {
            "kind": "desktop.type",
            "target": "control_type=Document;name=文本编辑器",
            "value": "Hello",
            "window": "无标题 - Notepad",
        },
        {
            "kind": "desktop.keys",
            "keys": "ctrl+a",
            "label": "Ctrl+A",
            "window": "*Hello - Notepad",
        },
        {
            "kind": "desktop.type",
            "target": "control_type=Document;name=文本编辑器",
            "value": "World",
            "window": "*Hello - Notepad",
        },
    ]

    cleaned = clean_events(events)

    assert [event["kind"] for event in cleaned] == ["desktop.keys", "desktop.type"]
    assert cleaned[-1]["value"] == "World"


def test_clean_events_ignores_title_updates_between_typing() -> None:
    events = [
        {
            "kind": "desktop.type",
            "target": "control_type=Document",
            "value": "hello ",
            "window": "*matrix.txt - Notepad",
        },
        {"kind": "desktop.window", "title": "*matrix.txt - Notepad"},
        {
            "kind": "desktop.type",
            "target": "control_type=Document",
            "value": "recorder",
            "window": "*matrix.txt - Notepad",
        },
    ]

    cleaned = clean_events(events)

    assert len(cleaned) == 1
    assert cleaned[0]["value"] == "hello recorder"


def test_clean_events_concatenates_split_typing() -> None:
    events = [
        {
            "kind": "desktop.type",
            "target": "control_type=Document",
            "value": "hello ",
            "window": "记事本",
        },
        {
            "kind": "desktop.type",
            "target": "control_type=Document",
            "value": "recorder",
            "window": "记事本",
        },
    ]

    cleaned = clean_events(events)

    assert len(cleaned) == 1
    assert cleaned[0]["value"] == "hello recorder"


def test_clean_events_keeps_input_when_it_is_not_replaced() -> None:
    events = [
        {
            "kind": "desktop.type",
            "target": "control_type=Edit",
            "value": "Hello",
            "window": "客户",
        },
        {"kind": "desktop.keys", "keys": "ctrl+a", "label": "Ctrl+A", "window": "客户"},
        {"kind": "desktop.keys", "keys": "delete", "label": "Delete", "window": "客户"},
    ]

    assert clean_events(events) == events


def test_clean_events_collapses_duplicate_select_all() -> None:
    events = [
        {"kind": "desktop.keys", "keys": "ctrl+a", "label": "Ctrl+A", "window": "客户"},
        {"kind": "desktop.keys", "keys": "ctrl+a", "label": "Ctrl+A", "window": "客户"},
        {"kind": "desktop.type", "target": "auto_id=name", "value": "世界", "window": "客户"},
    ]

    cleaned = clean_events(events)

    assert [event["kind"] for event in cleaned] == ["desktop.keys", "desktop.type"]


def test_desktop_keys_step_is_business_readable() -> None:
    event = {
        "kind": "desktop.keys",
        "keys": "ctrl+s",
        "label": "Ctrl+S",
        "window": "无标题 - Notepad",
    }
    assert describe_event(event) == "在「无标题 - Notepad」按「Ctrl+S」"
    workflow = to_workflow([event])
    assert workflow["nodes"][0]["type"] == "desktop.keys"
    assert workflow["nodes"][0]["params"] == {
        "keys": "ctrl+s",
        "window": "无标题 - Notepad",
    }


def test_typing_capture_emits_one_step_per_field() -> None:
    capture = FakeTypingCapture(
        [
            FocusSnapshot(("name",), "auto_id=name", "新建客户", "姓名", "", False),
            FocusSnapshot(("name",), "auto_id=name", "新建客户", "姓名", "张三", False),
            FocusSnapshot(("save",), "auto_id=save", "新建客户", "保存", None, False),
        ]
    )

    assert capture.poll() == []
    assert capture.poll() == []
    events = capture.poll()

    assert events == [
        {
            "kind": "desktop.type",
            "target": "auto_id=name",
            "value": "张三",
            "window": "新建客户",
            "label": "姓名",
        }
    ]
    assert capture.flush() == []


def test_typing_capture_records_only_appended_text() -> None:
    capture = FakeTypingCapture(
        [
            FocusSnapshot(
                ("note",), "control_type=Document", "记事本", "文本编辑器", "seed", False
            ),
            FocusSnapshot(
                ("note",), "control_type=Document", "记事本", "文本编辑器", "seedhello", False
            ),
        ]
    )

    assert capture.poll() == []
    assert capture.poll() == []
    assert capture.flush()[0]["value"] == "hello"


def test_typing_capture_keeps_baseline_after_a_flushed_action() -> None:
    capture = FakeTypingCapture(
        [
            FocusSnapshot(
                ("note",), "control_type=Document", "记事本", "文本编辑器", "seed", False
            ),
            FocusSnapshot(
                ("note",), "control_type=Document", "记事本", "文本编辑器", "seedhel", False
            ),
        ]
    )

    assert capture.poll() == []
    assert capture.flush() == []

    assert capture.poll() == []
    assert capture.flush()[0]["value"] == "hel"


def test_typing_capture_flushes_on_stop() -> None:
    capture = FakeTypingCapture(
        [
            FocusSnapshot(("memo",), "control_type=Edit", "记事本", "文本编辑器", "", False),
            FocusSnapshot(("memo",), "control_type=Edit", "记事本", "文本编辑器", "你好", False),
        ]
    )

    assert capture.poll() == []
    assert capture.poll() == []
    assert capture.flush()[0]["value"] == "你好"


def test_typing_capture_never_records_password_fields() -> None:
    capture = FakeTypingCapture(
        [
            FocusSnapshot(("pw",), "auto_id=password", "登录", "密码", None, True),
            FocusSnapshot(("pw",), "auto_id=password", "登录", "密码", None, True),
        ]
    )

    assert capture.poll() == []
    assert capture.poll() == []
    assert capture.flush() == []


def test_to_workflow_builds_sequential_nodes() -> None:
    workflow = to_workflow(
        [
            {
                "kind": "desktop.click",
                "target": "auto_id=saveButton",
                "label": "保存",
                "window": "记事本",
            },
            {
                "kind": "desktop.click",
                "target": "control_type=Button;name=确定",
                "label": "确定",
                "window": "另存为",
            },
        ]
    )

    assert [node["type"] for node in workflow["nodes"]] == ["desktop.click", "desktop.click"]
    assert workflow["nodes"][0]["title"] == "在「记事本」点击「保存」"
    assert workflow["edges"] == [{"from": "step-1", "to": "step-2"}]


def test_to_workflow_includes_typed_text() -> None:
    workflow = to_workflow(
        [
            {
                "kind": "desktop.type",
                "target": "auto_id=name",
                "value": "张三",
                "window": "新建客户",
                "label": "姓名",
            }
        ]
    )

    node = workflow["nodes"][0]
    assert node["type"] == "desktop.type"
    assert node["params"]["value"] == "张三"
    assert node["params"]["window"] == "新建客户"
    assert node["title"] == "在「新建客户」输入文字"


def test_to_workflow_includes_window_focus_and_toggle() -> None:
    workflow = to_workflow(
        [
            {"kind": "desktop.window", "title": "设置"},
            {
                "kind": "desktop.toggle",
                "target": "auto_id=agree",
                "label": "同意条款",
                "window": "设置",
                "checked": True,
            },
        ]
    )

    assert [node["type"] for node in workflow["nodes"]] == [
        "desktop.window",
        "desktop.toggle",
    ]
    assert workflow["nodes"][0]["params"] == {"action": "focus", "title": "设置"}
    assert workflow["nodes"][1]["params"]["checked"] is True
    assert "勾选" in workflow["nodes"][1]["title"]


def test_generic_click_detection_for_custom_drawn_areas() -> None:
    assert (
        is_generic_click(SimpleNamespace(control_type="Group", name="", automation_id="")) is True
    )
    assert (
        is_generic_click(SimpleNamespace(control_type="Button", name="保存", automation_id=""))
        is False
    )
    assert (
        is_generic_click(SimpleNamespace(control_type="Custom", name="", automation_id="row"))
        is False
    )


def test_coordinate_target_is_window_relative() -> None:
    assert coordinate_target(250, 180, (100, 50, 900, 650)) == "@150,130"


def test_anchor_target_prefers_image_then_falls_back_to_coordinates() -> None:
    target = anchor_target("data:image/png;base64,AAAA", 250, 180, (100, 50, 900, 650))

    assert target == "image@0.92=data:image/png;base64,AAAA || @150,130"
    assert anchor_target(None, 250, 180, (100, 50, 900, 650)) == "@150,130"
