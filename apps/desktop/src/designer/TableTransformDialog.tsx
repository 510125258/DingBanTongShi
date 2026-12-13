import { Flex, Form, Modal, Select, Space, Switch, Table, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';

import { UiButton, UiInput } from '../ui/antd';
import { t } from '../i18n';
import { loadRuntimeState } from '../runtime/storage';
import { stepOutputInfo, type DesignerStep, type WorkflowDraft } from './model';

interface TableTransformDialogProps {
  open: boolean;
  draft: WorkflowDraft;
  stepId: string;
  nodeType: string;
  answers: Record<string, string>;
  /** Variables from the latest trial or live run, used for table previews. */
  runtimeVariables?: Record<string, unknown> | null;
  onSave: (answers: Record<string, string>) => void;
  onClose: () => void;
}

const TABLE_TYPES = new Set([
  'data.table',
  'data.join',
  'data.lookup',
  'data.group',
  'data.filter',
  'data.sort',
  'data.merge',
  'data.deleteRows',
  'data.updateCell',
]);

export function isTableTransformNode(nodeType: string): boolean {
  return TABLE_TYPES.has(nodeType);
}

export function parseRows(value: unknown): string[][] {
  if (Array.isArray(value)) {
    return value
      .filter((row): row is unknown[] => Array.isArray(row))
      .map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))));
  }
  if (typeof value === 'string') {
    try {
      return parseRows(JSON.parse(value) as unknown);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Name of the table variable a step writes to. Mirrors the naming used by
 * `toWorkflow`, including table-transform nodes that set `output` explicitly.
 */
export function tableOutputName(step: DesignerStep, index: number): string {
  const output = stepOutputInfo(step, index);
  return output.type === 'table' ? output.name : '';
}

export function collectTables(
  draft: WorkflowDraft,
  stepId: string,
  runtimeVariables?: Record<string, unknown> | null,
): Record<string, string[][]> {
  const tables: Record<string, string[][]> = {};
  const remember = (name: string, value: unknown, register: boolean): void => {
    if (!name) return;
    const rows = parseRows(value);
    if (rows.length > 0) {
      tables[name] = rows;
      return;
    }
    if (register && !(name in tables)) tables[name] = [];
  };

  for (const [name, variable] of Object.entries(draft.variables ?? {})) {
    if (variable.type !== 'table') continue;
    remember(name, variable.value, true);
  }

  // Table outputs from earlier steps are valid sources even before a trial run,
  // so the picker can offer excel_1/tableResult without the user typing them.
  const currentIndex = draft.steps.findIndex((step) => step.id === stepId);
  const upstream = currentIndex < 0 ? draft.steps : draft.steps.slice(0, currentIndex);
  upstream.forEach((step, index) => {
    const name = tableOutputName(step, index);
    remember(name, runtimeVariables?.[name] ?? draft.variables?.[name]?.value, true);
  });

  // Fill known sources from the last trial preview, then let live variables
  // override it with the freshest values.
  for (const [name, rows] of Object.entries(loadTrialTablePreview(draft.id))) {
    if (!(name in tables) || tables[name]?.length) continue;
    tables[name] = rows;
  }
  for (const [name, value] of Object.entries(runtimeVariables ?? {})) {
    if (!(name in tables)) continue;
    remember(name, value, false);
  }
  try {
    const state = loadRuntimeState();
    const task = state.tasks.find((item) => item.draftId === draft.id);
    if (task) {
      const runs = state.runs.filter((run) => run.taskId === task.id).slice(0, 5);
      for (const run of runs) {
        for (const [name, value] of Object.entries(run.variables ?? {})) {
          if (tables[name]?.length) continue;
          remember(name, value, false);
        }
      }
    }
  } catch {
    // Runtime history is only a preview source.
  }
  return tables;
}

export function tableVariableName(value: string | undefined): string {
  const match = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}$/.exec((value ?? '').trim());
  return match?.[1] ?? '';
}

const TRIAL_PREVIEW_KEY = 'dingbantongshi.designer.tablePreview.v1';
const TRIAL_PREVIEW_ROWS = 30;
const TRIAL_PREVIEW_COLUMNS = 24;
const TRIAL_PREVIEW_DRAFTS = 10;

interface TrialPreview {
  savedAt: string;
  tables: Record<string, string[][]>;
}

function readPreviewStore(): Record<string, TrialPreview> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(TRIAL_PREVIEW_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, TrialPreview>) : {};
  } catch {
    return {};
  }
}

/**
 * Keep a small preview of the latest trial's table outputs so the visual table
 * editor can show real columns without running the workflow again.
 */
export function saveTrialTablePreview(
  draftId: string,
  variables?: Record<string, unknown> | null,
): void {
  if (typeof window === 'undefined' || !draftId || !variables) return;
  const tables: Record<string, string[][]> = {};
  for (const [name, value] of Object.entries(variables)) {
    const rows = parseRows(value);
    if (rows.length === 0) continue;
    tables[name] = rows
      .slice(0, TRIAL_PREVIEW_ROWS)
      .map((row) => row.slice(0, TRIAL_PREVIEW_COLUMNS));
  }
  if (Object.keys(tables).length === 0) return;
  try {
    const store = readPreviewStore();
    store[draftId] = { savedAt: new Date().toISOString(), tables };
    const trimmed = Object.fromEntries(
      Object.entries(store)
        .sort(([, left], [, right]) => right.savedAt.localeCompare(left.savedAt))
        .slice(0, TRIAL_PREVIEW_DRAFTS),
    );
    window.localStorage.setItem(TRIAL_PREVIEW_KEY, JSON.stringify(trimmed));
  } catch {
    // Preview persistence is best-effort; the editor still accepts manual input.
  }
}

export function loadTrialTablePreview(draftId: string): Record<string, string[][]> {
  if (!draftId) return {};
  return readPreviewStore()[draftId]?.tables ?? {};
}

function columnOptions(rows: string[][]): Array<{ value: string; label: string }> {
  const count = rows.reduce((max, row) => Math.max(max, row.length), 0);
  return Array.from({ length: Math.max(count, 1) }, (_, index) => ({
    value: String(index),
    label: rows[0]?.[index]
      ? `${index + 1}. ${rows[0][index]}`
      : t('ui.designer.tableTransformDialog.column', { index: index + 1 }),
  }));
}

function TablePreview({ rows }: { rows: string[][] }) {
  const count = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const columns = Array.from({ length: count }, (_, index) => ({
    title: t('ui.designer.tableTransformDialog.column', { index: index + 1 }),
    dataIndex: String(index),
    ellipsis: true,
    width: 140,
  }));
  const data = rows.slice(0, 8).map((row, rowIndex) => ({
    key: String(rowIndex),
    ...Object.fromEntries(row.map((cell, index) => [String(index), cell])),
  }));
  return (
    <Table
      size="small"
      bordered
      pagination={false}
      scroll={{ x: 'max-content', y: 320 }}
      columns={columns}
      dataSource={data}
      locale={{ emptyText: t('ui.designer.tableTransformDialog.noPreview') }}
    />
  );
}

function initialForm(nodeType: string, answers: Record<string, string>): Record<string, string> {
  const next = { ...answers };
  if (nodeType === 'data.merge') {
    if (!next.table && next.left) next.table = next.left;
    if (!next.otherTable && next.right) next.otherTable = next.right;
  }
  if (nodeType === 'data.table' && !next.table && next.input) {
    const [table = '', column = '1', extra = ''] = next.input.split('|');
    const parsed = Number(column);
    next.table = table;
    next.columnIndex = String(Number.isFinite(parsed) && parsed > 0 ? parsed - 1 : 0);
    if (next.operation === 'rename') next.columns = extra;
    else if (next.operation === 'validate') next.rule = extra || 'nonEmpty';
  }
  return next;
}

export function TableTransformDialog({
  open,
  draft,
  stepId,
  nodeType,
  answers,
  runtimeVariables,
  onSave,
  onClose,
}: TableTransformDialogProps) {
  const tables = useMemo(
    () => collectTables(draft, stepId, runtimeVariables),
    [draft, stepId, runtimeVariables, open],
  );
  const lastUpstreamTable = useMemo(() => {
    const currentIndex = draft.steps.findIndex((step) => step.id === stepId);
    const upstream = currentIndex < 0 ? draft.steps : draft.steps.slice(0, currentIndex);
    for (let index = upstream.length - 1; index >= 0; index -= 1) {
      const name = tableOutputName(upstream[index]!, index);
      if (name) return name;
    }
    return (
      Object.entries(draft.variables ?? {}).find(
        ([, variable]) => variable.type === 'table',
      )?.[0] ?? ''
    );
  }, [draft, stepId]);
  const tableOptions = Object.keys(tables).map((name) => ({
    value: `{{${name}}}`,
    label: tables[name]?.length
      ? `{{${name}}}`
      : `{{${name}}} · ${t('ui.designer.tableTransformDialog.noDataYet')}`,
  }));
  const [form, setForm] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    const next = initialForm(nodeType, answers);
    if (!next.table && !next.left && !next.input) {
      const source = lastUpstreamTable ? `{{${lastUpstreamTable}}}` : '';
      if (nodeType === 'data.join') next.left = source;
      else next.table = source;
    }
    setForm(next);
  }, [open, stepId, answers, nodeType, lastUpstreamTable]);

  const leftValue = form.left ?? form.table ?? '';
  const rightValue = form.right ?? form.lookupTable ?? form.otherTable ?? '';
  const leftRows = tables[tableVariableName(leftValue)] ?? [];
  const rightRows = tables[tableVariableName(rightValue)] ?? [];
  const leftColumns = columnOptions(leftRows);
  const rightColumns = columnOptions(rightRows);
  const set = (key: string, value: string): void => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  function save(): void {
    const next = { ...form };
    if (nodeType === 'data.table') {
      const operation = form.operation || 'dedupe';
      const column = Number(form.columnIndex ?? 0) + 1;
      const extra =
        operation === 'rename'
          ? (form.columns ?? '').trim()
          : operation === 'validate'
            ? (form.rule ?? 'nonEmpty').trim()
            : '';
      next.input = `${form.table ?? ''}|${column}|${extra}`;
    }
    onSave(next);
    onClose();
  }

  const sourceSelect = (key: string, value: string, label: string) => {
    const options =
      tableOptions.some((option) => option.value === value) || !value
        ? tableOptions
        : [{ value, label: value }, ...tableOptions];
    return (
      <Form.Item label={label} key={key}>
        <Select
          showSearch
          allowClear
          value={value || undefined}
          options={options}
          onChange={(next) => set(key, next ?? '')}
          placeholder="{{orders}}"
          optionFilterProp="label"
          style={{ width: 260 }}
        />
      </Form.Item>
    );
  };

  const hasRightTable =
    nodeType === 'data.join' || nodeType === 'data.lookup' || nodeType === 'data.merge';

  return (
    <Modal
      open={open}
      width="min(1100px, 96vw)"
      title={t('ui.designer.tableTransformDialog.title')}
      onCancel={onClose}
      footer={
        <Space>
          <UiButton type="button" className="secondary" onClick={onClose}>
            {t('common.cancel')}
          </UiButton>
          <UiButton type="button" className="primary" onClick={save}>
            {t('ui.designer.tableTransformDialog.apply')}
          </UiButton>
        </Space>
      }
      destroyOnHidden
      centered
    >
      <Form layout="vertical">
        <Flex className="table-editor-controls" gap={12} wrap align="flex-end">
          {nodeType === 'data.join'
            ? sourceSelect('left', form.left ?? '', t('ui.designer.tableTransformDialog.leftTable'))
            : sourceSelect(
                'table',
                form.table ?? '',
                t('ui.designer.tableTransformDialog.sourceTable'),
              )}
          {nodeType === 'data.join'
            ? sourceSelect(
                'right',
                form.right ?? '',
                t('ui.designer.tableTransformDialog.rightTable'),
              )
            : nodeType === 'data.lookup'
              ? sourceSelect(
                  'lookupTable',
                  form.lookupTable ?? '',
                  t('ui.designer.tableTransformDialog.lookupTable'),
                )
              : nodeType === 'data.merge'
                ? sourceSelect(
                    'otherTable',
                    form.otherTable ?? '',
                    t('ui.designer.tableTransformDialog.rightTable'),
                  )
                : null}

          <Flex gap={12} wrap align="flex-end" style={{ marginLeft: 'auto' }}>
            {nodeType === 'data.join' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.leftKey')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.leftKey ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('leftKey', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.rightKey')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.rightKey ?? '0'}
                    options={rightColumns}
                    onChange={(value) => set('rightKey', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.joinType')}
                  style={{ width: 130 }}
                >
                  <Select
                    value={form.joinType ?? 'inner'}
                    options={[
                      { value: 'inner', label: t('ui.designer.tableTransformDialog.inner') },
                      { value: 'left', label: t('ui.designer.tableTransformDialog.leftJoin') },
                    ]}
                    onChange={(value) => set('joinType', value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.lookup' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.leftKey')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.keyColumn ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('keyColumn', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.rightKey')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.lookupKeyColumn ?? '0'}
                    options={rightColumns}
                    onChange={(value) => set('lookupKeyColumn', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.valueColumn')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.valueColumn ?? '0'}
                    options={rightColumns}
                    onChange={(value) => set('valueColumn', value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.group' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.groupColumn')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.groupColumn ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('groupColumn', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.valueColumn')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.valueColumn ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('valueColumn', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.aggregate')}
                  style={{ width: 130 }}
                >
                  <Select
                    value={form.aggregate ?? 'sum'}
                    options={['sum', 'count', 'avg', 'min', 'max'].map((value) => ({
                      value,
                      label: value,
                    }))}
                    onChange={(value) => set('aggregate', value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.filter' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.column')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.columnIndex ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('columnIndex', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.compare')}
                  style={{ width: 130 }}
                >
                  <Select
                    value={form.compare ?? 'equals'}
                    options={[
                      'equals',
                      'notEquals',
                      'contains',
                      'notContains',
                      'gt',
                      'lt',
                      'gte',
                      'lte',
                      'empty',
                      'notEmpty',
                    ].map((value) => ({ value, label: value }))}
                    onChange={(value) => set('compare', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.value')}
                  style={{ width: 180 }}
                >
                  <UiInput
                    value={form.value ?? ''}
                    onChange={(event) => set('value', event.target.value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.sort' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.column')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.columnIndex ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('columnIndex', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.descending')}
                  style={{ width: 110 }}
                >
                  <Switch
                    checked={form.descending === 'desc' || form.descending === 'true'}
                    onChange={(checked) => set('descending', checked ? 'desc' : 'asc')}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.deleteRows' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.startRow')}
                  style={{ width: 200 }}
                >
                  <UiInput
                    type="number"
                    min={1}
                    value={form.startRow ?? '2'}
                    onChange={(event) => set('startRow', event.target.value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.rowCount')}
                  style={{ width: 140 }}
                >
                  <UiInput
                    type="number"
                    min={1}
                    value={form.count ?? '1'}
                    onChange={(event) => set('count', event.target.value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.updateCell' ? (
              <>
                <Form.Item label={t('ui.designer.tableTransformDialog.row')} style={{ width: 150 }}>
                  <UiInput
                    type="number"
                    min={1}
                    value={form.row ?? '2'}
                    onChange={(event) => set('row', event.target.value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.column')}
                  style={{ width: 170 }}
                >
                  <Select
                    value={form.columnIndex ?? '0'}
                    options={leftColumns}
                    onChange={(value) => set('columnIndex', value)}
                  />
                </Form.Item>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.newValue')}
                  style={{ width: 200 }}
                >
                  <UiInput
                    value={form.value ?? ''}
                    onChange={(event) => set('value', event.target.value)}
                  />
                </Form.Item>
              </>
            ) : null}

            {nodeType === 'data.table' ? (
              <>
                <Form.Item
                  label={t('ui.designer.tableTransformDialog.operation')}
                  style={{ width: 150 }}
                >
                  <Select
                    value={form.operation ?? 'dedupe'}
                    options={['dedupe', 'rename', 'validate'].map((value) => ({
                      value,
                      label: value,
                    }))}
                    onChange={(value) => set('operation', value)}
                  />
                </Form.Item>
                {form.operation === 'rename' ? (
                  <Form.Item
                    label={t('ui.designer.tableTransformDialog.columns')}
                    style={{ width: 240 }}
                  >
                    <UiInput
                      value={form.columns ?? ''}
                      onChange={(event) => set('columns', event.target.value)}
                      placeholder={t('ui.designer.tableTransformDialog.columnsPlaceholder')}
                    />
                  </Form.Item>
                ) : (
                  <>
                    <Form.Item
                      label={t('ui.designer.tableTransformDialog.column')}
                      style={{ width: 170 }}
                    >
                      <Select
                        value={form.columnIndex ?? '0'}
                        options={leftColumns}
                        onChange={(value) => set('columnIndex', value)}
                      />
                    </Form.Item>
                    {form.operation === 'validate' ? (
                      <Form.Item
                        label={t('ui.designer.tableTransformDialog.rule')}
                        style={{ width: 140 }}
                      >
                        <Select
                          value={form.rule ?? 'nonEmpty'}
                          options={['nonEmpty', 'number', 'date'].map((value) => ({
                            value,
                            label: value,
                          }))}
                          onChange={(value) => set('rule', value)}
                        />
                      </Form.Item>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
          </Flex>
        </Flex>

        <div className="table-editor-previews">
          <Flex gap={12} align="flex-start" wrap>
            <div style={{ flex: '1 1 420px', minWidth: 0 }}>
              <div style={{ marginBottom: 6 }}>
                <Typography.Text strong>
                  {hasRightTable
                    ? t('ui.designer.tableTransformDialog.leftPreview')
                    : t('ui.designer.tableTransformDialog.preview')}
                </Typography.Text>
              </div>
              <TablePreview rows={leftRows} />
            </div>
            {rightValue || nodeType === 'data.lookup' ? (
              <div style={{ flex: '1 1 420px', minWidth: 0 }}>
                <div style={{ marginBottom: 6 }}>
                  <Typography.Text strong>
                    {t('ui.designer.tableTransformDialog.rightPreview')}
                  </Typography.Text>
                </div>
                <TablePreview rows={rightRows} />
              </div>
            ) : null}
          </Flex>
        </div>
      </Form>
    </Modal>
  );
}
