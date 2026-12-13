import { Table, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { t } from '../i18n';
import { EMPTY_EXCEL_INSPECTION, loadExcelInspection, type ExcelInspection } from './excelInspect';

interface ExcelSheetPreviewProps {
  path: string;
  sheet?: string;
}

export function ExcelSheetPreview({ path, sheet }: ExcelSheetPreviewProps) {
  const [inspection, setInspection] = useState<ExcelInspection>(EMPTY_EXCEL_INSPECTION);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!path.trim()) {
      setInspection(EMPTY_EXCEL_INSPECTION);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadExcelInspection(path).then((next) => {
      if (!alive) return;
      setInspection(next);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [path]);

  if (!path.trim()) return null;
  if (loading) {
    return (
      <Typography.Paragraph type="secondary">
        {t('ui.designer.excelPreview.loading')}
      </Typography.Paragraph>
    );
  }

  const selected =
    inspection.sheets.find((item) => item.name === sheet) ??
    inspection.sheets.find((item) => item.name === inspection.active) ??
    inspection.sheets[0];
  if (!selected || selected.sample.length === 0) {
    return (
      <Typography.Paragraph type="secondary">
        {t('ui.designer.excelPreview.empty')}
      </Typography.Paragraph>
    );
  }

  const headers = selected.headers.length > 0 ? selected.headers : (selected.sample[0] ?? []);
  const rows = selected.sample.slice(1);
  const columnCount = Math.max(headers.length, ...rows.map((row) => row.length), 1);
  const columns = Array.from({ length: columnCount }, (_, index) => ({
    title: headers[index] || t('ui.designer.excelPreview.column', { index: index + 1 }),
    dataIndex: String(index),
    ellipsis: true,
    width: 140,
  }));
  const data = rows.map((row, rowIndex) => ({
    key: String(rowIndex),
    ...Object.fromEntries(row.map((cell, index) => [String(index), cell])),
  }));

  return (
    <div className="excel-sheet-preview">
      <Typography.Text strong>{t('ui.designer.excelPreview.title')}</Typography.Text>
      <Typography.Text type="secondary" style={{ marginLeft: 8 }}>
        {t('ui.designer.excelPreview.sheet', {
          name: selected.name,
          rows: selected.rows,
          columns: selected.columns,
        })}
      </Typography.Text>
      <Table
        size="small"
        bordered
        pagination={false}
        scroll={{ x: 'max-content' }}
        columns={columns}
        dataSource={data}
        locale={{ emptyText: t('ui.designer.excelPreview.noRows') }}
        style={{ marginTop: 8 }}
      />
    </div>
  );
}
