import { Tag } from 'antd';
import { Handle, Position, type NodeProps } from '@xyflow/react';

import type { BusinessAction } from '@dingbantongshi/business-actions';

import { UiButton } from '../ui/antd';
import type { DesignerStep, StepIoPreview } from './model';
import { t, tData } from '../i18n';

export interface ActionNodeData extends Record<string, unknown> {
  step: DesignerStep;
  action: BusinessAction;
  index: number;
  description: string;
  errorCount: number;
  loopChildCount: number;
  switchCases: string[];
  ioPreview: StepIoPreview;
  runStatus?: 'running' | 'success' | 'failed' | 'skipped';
  onSelect: (stepId: string) => void;
  onToggle: (stepId: string) => void;
  onDuplicate: (stepId: string) => void;
  onRemove: (stepId: string) => void;
}

function stop(event: { stopPropagation: () => void }): void {
  event.stopPropagation();
}

export function ActionNode({ data, selected }: NodeProps) {
  const nodeData = data as ActionNodeData;
  const {
    step,
    action,
    index,
    description,
    errorCount,
    loopChildCount,
    switchCases,
    ioPreview,
    runStatus,
  } = nodeData;
  const isLoop = action.nodeType === 'logic.forEach' || action.nodeType === 'logic.while';
  const isSwitch = action.nodeType === 'logic.switch';
  const switchLabels = [...switchCases, t('ui.designer.actionNode.others')];

  return (
    <div
      className={`action-node ${selected ? 'selected' : ''} ${
        step.collapsed ? 'collapsed' : ''
      } ${errorCount > 0 ? 'has-error' : ''} ${isLoop ? 'loop-node' : ''} ${
        step.disabled ? 'disabled' : ''
      } ${runStatus ? `run-${runStatus}` : ''}`}
      data-category={action.category}
      onClick={() => nodeData.onSelect(step.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          nodeData.onSelect(step.id);
        }
      }}
    >
      <Handle type="target" position={Position.Top} />
      <div className="action-node-head">
        <span className="action-node-index">{index + 1}</span>
        <span className="action-node-icon" aria-hidden="true">
          {action.icon}
        </span>
        <div className="action-node-title">
          <strong>{step.title || tData(action.titleKey)}</strong>
          <span>{tData(action.titleKey)}</span>
        </div>
        {isLoop ? (
          <Tag color="purple">
            {loopChildCount > 0
              ? t('ui.designer.actionNode.steps', { loopChildCount: loopChildCount })
              : t('ui.designer.actionNode.emptyLoop')}
          </Tag>
        ) : null}
        {step.disabled ? <Tag>{t('ui.designer.actionNode.disabled')}</Tag> : null}
        {action.risk === 'high' ? (
          <Tag color="red">{t('ui.designer.actionNode.needToConfirm')}</Tag>
        ) : null}
        {runStatus ? (
          <Tag
            color={
              runStatus === 'running'
                ? 'blue'
                : runStatus === 'success'
                  ? 'green'
                  : runStatus === 'failed'
                    ? 'red'
                    : 'default'
            }
          >
            {runStatus === 'running'
              ? t('ui.designer.actionNode.running')
              : runStatus === 'success'
                ? t('ui.designer.actionNode.successful')
                : runStatus === 'failed'
                  ? t('ui.designer.actionNode.failed')
                  : t('ui.designer.actionNode.skip')}
          </Tag>
        ) : null}
      </div>

      {!step.collapsed ? <p className="action-node-desc">{description}</p> : null}
      {!step.collapsed && (ioPreview.inputs.length > 0 || ioPreview.outputs.length > 0) ? (
        <div className="node-io" aria-label={t('ui.designer.actionNode.inputOutputPreview')}>
          {ioPreview.inputs.length > 0 ? (
            <span title={ioPreview.inputs.map((name) => `{{${name}}}`).join('、')}>
              {t('ui.designer.actionNode.input')} {ioPreview.inputs.length}
            </span>
          ) : null}
          {ioPreview.outputs.length > 0 ? (
            <span title={ioPreview.outputs.map((item) => `{{${item.name}}}`).join('、')}>
              {t('ui.designer.actionNode.output')}{' '}
              {ioPreview.outputs.map((item) => `{{${item.name}}}`).join('、')}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="action-node-footer">
        {errorCount > 0 ? (
          <Tag color="red">
            {errorCount} {t('ui.designer.actionNode.toBeCompleted')}
          </Tag>
        ) : null}
        <div className="action-node-actions">
          <UiButton
            type="button"
            className="node-icon nodrag"
            onPointerDown={stop}
            onClick={(event) => {
              stop(event);
              nodeData.onToggle(step.id);
            }}
            title={
              step.collapsed ? t('ui.designer.actionNode.expand') : t('ui.designer.actionNode.fold')
            }
          >
            {step.collapsed ? '▸' : '▾'}
          </UiButton>
          <UiButton
            type="button"
            className="node-icon nodrag"
            onPointerDown={stop}
            onClick={(event) => {
              stop(event);
              nodeData.onDuplicate(step.id);
            }}
            title={t('ui.designer.actionNode.copyStep')}
          >
            ⧉
          </UiButton>
          <UiButton
            type="button"
            className="node-icon danger nodrag"
            onPointerDown={stop}
            onClick={(event) => {
              stop(event);
              nodeData.onRemove(step.id);
            }}
            title={t('ui.designer.actionNode.deleteStep')}
          >
            ✕
          </UiButton>
        </div>
      </div>
      {isSwitch ? (
        <>
          {switchLabels.map((label, switchIndex) => (
            <Handle
              key={label}
              id={switchIndex < switchCases.length ? `case:${switchIndex}` : 'default'}
              type="source"
              position={Position.Bottom}
              style={{ left: `${((switchIndex + 1) / (switchLabels.length + 1)) * 100}%` }}
            />
          ))}
          <div className="branch-labels switch-labels" aria-hidden="true">
            {switchLabels.map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </>
      ) : action.nodeType === 'logic.if' ? (
        <>
          <Handle id="true" type="source" position={Position.Bottom} style={{ left: '30%' }} />
          <Handle id="false" type="source" position={Position.Bottom} style={{ left: '70%' }} />
          <div className="branch-labels" aria-hidden="true">
            <span>{t('ui.designer.actionNode.yes')}</span>
            <span>{t('ui.designer.actionNode.no')}</span>
          </div>
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} />
      )}
    </div>
  );
}
