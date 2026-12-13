import pytest
from data_worker import DataWorker

pytestmark = pytest.mark.excel


def test_com_read_write(tmp_path) -> None:
    win32com_client = pytest.importorskip("win32com.client")
    pythoncom = pytest.importorskip("pythoncom")

    pythoncom.CoInitialize()
    app = None
    try:
        try:
            app = win32com_client.DispatchEx("Excel.Application")
        except Exception as error:  # noqa: BLE001 - COM errors vary by installation
            pytest.skip(f"Excel COM is not available: {error}")

        app.Visible = False
        app.DisplayAlerts = False
        path = tmp_path / "com.xlsx"

        workbook = app.Workbooks.Add()
        workbook.SaveAs(str(path))
        workbook.Close(SaveChanges=False)
        workbook = None

        worker = DataWorker()
        result = worker.com_read_write(path, "A1", "dingbantongshi")

        assert result["cell"] == "A1"
        assert result["new"] == "dingbantongshi"
    finally:
        if app is not None:
            try:
                app.Quit()
            except Exception:
                pass
        pythoncom.CoUninitialize()
