from desktop_worker import window_title_aliases


def test_extracts_the_app_suffix_from_a_document_title() -> None:
    assert window_title_aliases("report.txt - Notepad") == ["Notepad"]
    assert window_title_aliases("*Untitled - Notepad") == ["Notepad"]


def test_keeps_only_the_last_suffix() -> None:
    assert window_title_aliases("Q4 - 2026 - Excel") == ["Excel"]


def test_ignores_titles_without_a_separator() -> None:
    assert window_title_aliases("Notepad") == []
    assert window_title_aliases("") == []


def test_supports_en_and_em_dashes() -> None:
    assert window_title_aliases("report.txt – Notepad") == ["Notepad"]
    assert window_title_aliases("report.txt — Notepad") == ["Notepad"]
