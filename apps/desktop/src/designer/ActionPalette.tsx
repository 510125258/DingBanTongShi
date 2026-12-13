import { useEffect, useMemo, useState } from 'react';

import { Card, Collapse, Empty, Flex, Tag, Typography } from 'antd';

import { UiInput } from '../ui/antd';
import {
  BUSINESS_ACTIONS,
  CATEGORY_LABEL_KEYS,
  CATEGORY_ORDER,
  type BusinessAction,
  type BusinessCategory,
} from '@dingbantongshi/business-actions';
import { t, tData } from '../i18n';
import { customNodeActions, loadCustomNodes, subscribeCustomNodes } from './customNodes';

interface ActionPaletteProps {
  onAdd: (actionId: string) => void;
}

function riskLabel(risk: BusinessAction['risk']): string {
  if (risk === 'high') return t('ui.designer.actionPalette.needToConfirm');
  if (risk === 'medium') return t('ui.designer.actionPalette.willModifyTheFile');
  return '';
}

export function ActionPalette({ onAdd }: ActionPaletteProps) {
  const [query, setQuery] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const [customActions, setCustomActions] = useState<BusinessAction[]>(() => customNodeActions());

  useEffect(() => {
    const refresh = (): void => setCustomActions(customNodeActions());
    const unsubscribe = subscribeCustomNodes(refresh);
    void loadCustomNodes();
    return unsubscribe;
  }, []);

  function addAction(action: BusinessAction): void {
    onAdd(action.id);
  }

  const allActions = useMemo(() => [...customActions, ...BUSINESS_ACTIONS], [customActions]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) {
      return allActions;
    }
    return allActions.filter(
      (action) =>
        tData(action.titleKey).toLowerCase().includes(keyword) ||
        tData(action.summaryKey).toLowerCase().includes(keyword),
    );
  }, [allActions, query]);

  const grouped = CATEGORY_ORDER.map((category) => ({
    category,
    actions: filtered.filter((action) => action.category === category),
  })).filter((group) => group.actions.length > 0);

  const searching = query.trim().length > 0;
  const activeKeys = searching ? grouped.map((group) => group.category) : expandedGroups;

  function renderActionCard(action: BusinessAction): JSX.Element {
    return (
      <Card
        key={action.id}
        size="small"
        hoverable
        className="palette-card"
        role="button"
        tabIndex={0}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData('application/dingbantongshi-action', action.id);
          event.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={() => addAction(action)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            addAction(action);
          }
        }}
        aria-label={`${tData(action.titleKey)}: ${tData(action.summaryKey)}`}
      >
        <span className="palette-icon" aria-hidden="true">
          {action.icon}
        </span>
        <span className="palette-text">
          <Typography.Text strong>{tData(action.titleKey)}</Typography.Text>
          <Typography.Paragraph type="secondary" className="palette-summary">
            {tData(action.summaryKey)}
          </Typography.Paragraph>
          {action.id.startsWith('plugin-node:') ? (
            <Tag color="purple">{t('ui.designer.actionPalette.customNode')}</Tag>
          ) : null}
          {riskLabel(action.risk) ? (
            <Tag color={action.risk === 'high' ? 'orange' : 'blue'}>{riskLabel(action.risk)}</Tag>
          ) : null}
        </span>
      </Card>
    );
  }

  return (
    <aside className="action-palette" aria-label={t('ui.designer.actionPalette.businessAction')}>
      <Flex className="palette-head" align="center" justify="space-between">
        <Typography.Title level={5} style={{ margin: 0 }}>
          {t('ui.designer.actionPalette.whatCanBeDone')}
        </Typography.Title>
        <Typography.Text type="secondary">
          {filtered.length} {t('ui.designer.actionPalette.actions')}
        </Typography.Text>
      </Flex>
      <UiInput
        id="action-search"
        className="palette-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('ui.designer.actionPalette.searchActionsEGClickExcel')}
        aria-label={t('ui.designer.actionPalette.searchBusinessActions')}
      />

      <div className="palette-scroll">
        {grouped.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('ui.designer.actionPalette.noActionFoundTryClickExcelFile')}
          />
        ) : (
          <Collapse
            bordered={false}
            className="palette-collapse"
            activeKey={activeKeys}
            onChange={(keys) => {
              if (!searching) {
                setExpandedGroups(Array.isArray(keys) ? keys : [keys]);
              }
            }}
            items={grouped.map((group) => ({
              key: group.category,
              label: (
                <div className="palette-group-head">
                  <span>{tData(CATEGORY_LABEL_KEYS[group.category as BusinessCategory])}</span>
                  <Tag className="palette-group-count">{group.actions.length}</Tag>
                </div>
              ),
              children: (
                <div className="palette-group-body">
                  {group.actions.map((action) => renderActionCard(action))}
                </div>
              ),
            }))}
          />
        )}
      </div>
      <p className="palette-hint">{t('ui.designer.actionPalette.dragItToTheRightCanvasOrClick')}</p>
    </aside>
  );
}
