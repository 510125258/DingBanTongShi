import { App as AntdApp, Button, Empty, Input, Popover, Select, Tag } from 'antd';
import { SettingOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import { useMemo, useState, type ReactNode } from 'react';

import { t } from '../i18n';
import { draftVariableOptions, type VariableOption, type WorkflowDraft } from './model';
import { variableSourceLabel, variableTypeLabel } from './VariablePicker';

const FAVORITES_KEY = 'dingbantongshi.designer.variableFavorites.v1';

interface VariableLibraryPopoverProps {
  draft: WorkflowDraft;
  runtimeVariables?: Record<string, unknown> | null;
  onManage: () => void;
  children: ReactNode;
}

interface VariableGroup {
  title: string;
  options: VariableOption[];
}

type SourceFilter = 'all' | 'draft' | 'step' | 'runtime';
type TypeFilter = 'all' | 'table' | 'string' | 'number' | 'boolean';

function loadFavorites(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function saveFavorites(names: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(names));
  } catch {
    // Favorites are a convenience; ignore storage failures.
  }
}

export function VariableLibraryPopover({
  draft,
  runtimeVariables,
  onManage,
  children,
}: VariableLibraryPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const { message } = AntdApp.useApp();
  const options = useMemo(
    () => draftVariableOptions(draft, undefined, runtimeVariables),
    [draft, runtimeVariables],
  );

  const keyword = query.trim().toLowerCase();
  const filtered = options.filter((option) => {
    if (sourceFilter !== 'all' && option.source !== sourceFilter) return false;
    if (typeFilter !== 'all' && option.type !== typeFilter) return false;
    if (!keyword) return true;
    return `${option.name} ${option.description ?? ''} ${option.type}`
      .toLowerCase()
      .includes(keyword);
  });
  const favoriteSet = new Set(favorites);
  const favoriteOptions = filtered.filter((option) => favoriteSet.has(option.name));
  const rest = filtered.filter((option) => !favoriteSet.has(option.name));
  const groups: VariableGroup[] = [
    {
      title: t('ui.designer.variablesPanel.favorites'),
      options: favoriteOptions,
    },
    {
      title: t('ui.designer.variablesPanel.declaredTitle'),
      options: rest.filter((option) => option.source === 'draft'),
    },
    {
      title: t('ui.designer.variablesPanel.stepOutputsTitle'),
      options: rest.filter((option) => option.source === 'step'),
    },
    {
      title: t('ui.designer.variablesPanel.runtimeTitle'),
      options: rest.filter((option) => option.source === 'runtime'),
    },
  ].filter((group) => group.options.length > 0);

  async function copyVariable(variableName: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(`{{${variableName}}}`);
      message.success(
        t('ui.designer.variablesPanel.copied', {
          name: variableName,
        }),
      );
    } catch {
      message.error(t('ui.designer.variablesPanel.copyFailed'));
    }
  }

  function toggleFavorite(variableName: string): void {
    const next = favorites.includes(variableName)
      ? favorites.filter((name) => name !== variableName)
      : [...favorites, variableName];
    setFavorites(next);
    saveFavorites(next);
  }

  const content = (
    <div className="variable-library-panel">
      <div className="variable-library-toolbar">
        <Input
          autoFocus
          allowClear
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('ui.designer.variablesPanel.searchVariables')}
          style={{ flex: '1 1 260px', minWidth: 0 }}
        />
        <Select
          value={sourceFilter}
          onChange={(next) => setSourceFilter(next as SourceFilter)}
          options={[
            { value: 'all', label: t('ui.designer.variablesPanel.allSources') },
            { value: 'draft', label: t('ui.designer.variablesPanel.declaredTitle') },
            { value: 'step', label: t('ui.designer.variablesPanel.stepOutputsTitle') },
            { value: 'runtime', label: t('ui.designer.variablesPanel.runtimeTitle') },
          ]}
          style={{ flex: '0 0 108px' }}
        />
        <Select
          value={typeFilter}
          onChange={(next) => setTypeFilter(next as TypeFilter)}
          options={[
            { value: 'all', label: t('ui.designer.variablesPanel.allTypes') },
            { value: 'table', label: variableTypeLabel('table') },
            { value: 'string', label: variableTypeLabel('string') },
            { value: 'number', label: variableTypeLabel('number') },
            { value: 'boolean', label: variableTypeLabel('boolean') },
          ]}
          style={{ flex: '0 0 100px' }}
        />
      </div>
      <div className="variable-library-list">
        {groups.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              query.trim()
                ? t('ui.designer.variablesPanel.noMatchingVariables')
                : t('ui.designer.variablesPanel.noVariables')
            }
          />
        ) : (
          groups.map((group) => (
            <div key={group.title} className="variable-library-group">
              <div className="variable-library-group-title">
                <span>{group.title}</span>
                <Tag>{group.options.length}</Tag>
              </div>
              {group.options.map((option) => {
                const favorite = favoriteSet.has(option.name);
                return (
                  <div className="variable-library-row" key={`${option.source}:${option.name}`}>
                    <button
                      type="button"
                      className="variable-library-main"
                      onClick={() => void copyVariable(option.name)}
                    >
                      <span className="variable-library-name">{`{{${option.name}}}`}</span>
                      <Tag>{variableTypeLabel(option.type)}</Tag>
                      <span className="variable-library-source">
                        {option.description ?? variableSourceLabel(option.source)}
                      </span>
                      <span className="variable-library-copy">
                        {t('ui.designer.variablesPanel.copy')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`variable-library-favorite ${favorite ? 'active' : ''}`}
                      title={
                        favorite
                          ? t('ui.designer.variablesPanel.unfavorite')
                          : t('ui.designer.variablesPanel.favorite')
                      }
                      aria-label={
                        favorite
                          ? t('ui.designer.variablesPanel.unfavorite')
                          : t('ui.designer.variablesPanel.favorite')
                      }
                      onClick={() => toggleFavorite(option.name)}
                    >
                      {favorite ? <StarFilled /> : <StarOutlined />}
                    </button>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
      <div className="variable-library-footer">
        <Button
          block
          type="dashed"
          icon={<SettingOutlined />}
          onClick={() => {
            setOpen(false);
            onManage();
          }}
        >
          {t('ui.designer.variablesPanel.manageVariables')}
        </Button>
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
      trigger="click"
      placement="bottomLeft"
      content={content}
    >
      {children}
    </Popover>
  );
}
