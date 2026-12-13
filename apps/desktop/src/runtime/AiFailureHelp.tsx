import { App as AntdApp, Alert, List, Modal, Space, Spin, Typography } from 'antd';
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton } from '../ui/antd';
import { buildFailurePayload, type FailurePayload } from './aiExplain';
import type { LocalRun } from './model';
import { t } from '../i18n';

interface Explanation {
  summary: string;
  likelyCauses: string[];
  actions: string[];
  retryAdvice?: string;
}

interface AiFailureHelpProps {
  run?: LocalRun;
  payload?: FailurePayload;
  className?: string;
}

function explanationText(explanation: Explanation): string {
  return [
    t('ui.runtime.aiFailureHelp.conclusion', { summary: explanation.summary }),
    explanation.likelyCauses.length
      ? t('ui.runtime.aiFailureHelp.possibleCause', {
          value: explanation.likelyCauses.map((item) => `- ${item}`).join('\n'),
        })
      : '',
    explanation.actions.length
      ? t('ui.runtime.aiFailureHelp.suggestedAction', {
          value: explanation.actions.map((item) => `- ${item}`).join('\n'),
        })
      : '',
    explanation.retryAdvice
      ? t('ui.runtime.aiFailureHelp.retrySuggestion', { retryAdvice: explanation.retryAdvice })
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function AiFailureHelp({ run, payload, className }: AiFailureHelpProps) {
  const { message } = AntdApp.useApp();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [explanation, setExplanation] = useState<Explanation | null>(null);

  async function explain(force = false): Promise<void> {
    setOpen(true);
    if (!force && (explanation || loading)) {
      return;
    }
    setLoading(true);
    setError('');
    try {
      const failurePayload = payload ?? (run ? buildFailurePayload(run) : undefined);
      if (!failurePayload) {
        throw new Error(t('ui.runtime.aiFailureHelp.thereIsNoFailureMessageToParse'));
      }
      const result = await invoke<Explanation>('explain_run_failure', {
        payloadJson: JSON.stringify(failurePayload),
      });
      setExplanation(result);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }

  async function copy(): Promise<void> {
    if (!explanation) {
      return;
    }
    try {
      await navigator.clipboard.writeText(explanationText(explanation));
      message.success(t('ui.runtime.aiFailureHelp.aiSuggestionsCopied'));
    } catch {
      message.error(t('ui.runtime.aiFailureHelp.copyFailedPleaseSelectTheTextManually'));
    }
  }

  return (
    <>
      <UiButton
        type="button"
        className={`secondary${className ? ` ${className}` : ''}`}
        disabled={loading}
        onClick={() => void explain()}
      >
        {loading
          ? t('ui.runtime.aiFailureHelp.aiAnalysisInProgress')
          : t('ui.runtime.aiFailureHelp.aiAnalysisFailed')}
      </UiButton>

      <Modal
        open={open}
        width={640}
        title={t('ui.runtime.aiFailureHelp.aiFailureAnalysis')}
        onCancel={() => setOpen(false)}
        destroyOnHidden={false}
        footer={
          <Space wrap>
            <UiButton
              type="button"
              className="secondary"
              disabled={loading}
              onClick={() => {
                setExplanation(null);
                setError('');
                void explain(true);
              }}
            >
              {t('ui.runtime.aiFailureHelp.reanalyze')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              disabled={!explanation}
              onClick={() => void copy()}
            >
              {t('ui.runtime.aiFailureHelp.copySuggestions')}
            </UiButton>
            <UiButton type="button" className="primary" onClick={() => setOpen(false)}>
              {t('ui.runtime.aiFailureHelp.close')}
            </UiButton>
          </Space>
        }
      >
        {loading ? (
          <div className="ai-explain-loading">
            <Spin />
            <Typography.Text type="secondary">
              {t('ui.runtime.aiFailureHelp.letAiAnalyzeTheCauseOfFailure')}
            </Typography.Text>
          </div>
        ) : null}
        {error ? (
          <Alert
            type="error"
            showIcon
            title={t('ui.runtime.aiFailureHelp.aiAnalysisFailed')}
            description={t('ui.runtime.aiFailureHelp.pleaseConfirmThatTheServiceIsEnabledIn', {
              error: error,
            })}
          />
        ) : null}
        {explanation ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <div>
              <Typography.Text strong>{t('ui.runtime.aiFailureHelp.conclusion2')}</Typography.Text>
              <Typography.Paragraph style={{ marginBottom: 0 }}>
                {explanation.summary}
              </Typography.Paragraph>
            </div>
            {explanation.likelyCauses.length > 0 ? (
              <div>
                <Typography.Text strong>
                  {t('ui.runtime.aiFailureHelp.possibleReasons')}
                </Typography.Text>
                <List
                  size="small"
                  dataSource={explanation.likelyCauses}
                  renderItem={(item) => <List.Item>{item}</List.Item>}
                />
              </div>
            ) : null}
            {explanation.actions.length > 0 ? (
              <div>
                <Typography.Text strong>
                  {t('ui.runtime.aiFailureHelp.recommendedAction')}
                </Typography.Text>
                <List
                  size="small"
                  dataSource={explanation.actions}
                  renderItem={(item, index) => (
                    <List.Item>
                      <Typography.Text>{`${index + 1}. ${item}`}</Typography.Text>
                    </List.Item>
                  )}
                />
              </div>
            ) : null}
            {explanation.retryAdvice ? (
              <Alert
                type="info"
                showIcon
                title={t('ui.runtime.aiFailureHelp.retrySuggestions')}
                description={explanation.retryAdvice}
              />
            ) : null}
            <Typography.Text type="secondary" className="hint">
              {t('ui.runtime.aiFailureHelp.aiRecommendationsAreForReferenceOnlyTokenPasswor')}
            </Typography.Text>
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
