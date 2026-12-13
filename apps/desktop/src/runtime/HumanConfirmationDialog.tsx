import { Modal, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import { UiButton, UiTextArea } from '../ui/antd';
import type { HumanConfirmation } from './model';
import { t } from '../i18n';

interface HumanConfirmationDialogProps {
  confirmation: HumanConfirmation | null;
  onAnswer: (approved: boolean, value?: string) => void;
}

export function HumanConfirmationDialog({ confirmation, onAnswer }: HumanConfirmationDialogProps) {
  const [value, setValue] = useState('');
  const [screenshot, setScreenshot] = useState<string | null>(null);

  useEffect(() => {
    setValue(confirmation?.defaultValue ?? '');
  }, [confirmation?.id, confirmation?.defaultValue]);

  useEffect(() => {
    setScreenshot(null);
    if (!confirmation?.screenshotPath) return;
    let active = true;
    void invoke<string | null>('human_confirmation_screenshot', { id: confirmation.id })
      .then((image) => {
        if (active) setScreenshot(image);
      })
      .catch(() => {
        if (active) setScreenshot(null);
      });
    return () => {
      active = false;
    };
  }, [confirmation?.id, confirmation?.screenshotPath]);

  if (!confirmation) {
    return null;
  }

  const isInput = confirmation.kind === 'input';
  const isWait = confirmation.kind === 'wait';
  const title = isInput
    ? t('ui.runtime.humanConfirmationDialog.theTaskRequiresYouToFillInInformation')
    : isWait
      ? t('ui.runtime.humanConfirmationDialog.tasksAreWaitingForYou')
      : t('ui.runtime.humanConfirmationDialog.theTaskRequiresYourConfirmationBeforeContinuing');
  const eyebrow = isInput
    ? t('ui.runtime.humanConfirmationDialog.manualInput')
    : isWait
      ? t('ui.runtime.humanConfirmationDialog.manualProcessing')
      : t('ui.runtime.humanConfirmationDialog.manualConfirmation');

  return (
    <Modal
      open
      width={560}
      closable={false}
      maskClosable={false}
      keyboard={false}
      title={
        <span>
          {eyebrow} · {confirmation.title ?? title}{' '}
          <Tag color="orange">{t('ui.runtime.humanConfirmationDialog.suspended')}</Tag>
        </span>
      }
      footer={[
        <UiButton key="stop" type="button" className="danger" onClick={() => onAnswer(false)}>
          {t('ui.runtime.humanConfirmationDialog.cancelAndStop')}
        </UiButton>,
        <UiButton
          key="continue"
          type="button"
          className="primary"
          onClick={() => onAnswer(true, isInput ? value : undefined)}
        >
          {isInput
            ? t('ui.runtime.humanConfirmationDialog.submitAndContinue')
            : isWait
              ? t('ui.runtime.humanConfirmationDialog.iHaveProcessedIt')
              : t('ui.runtime.humanConfirmationDialog.confirmToContinue')}
        </UiButton>,
      ]}
    >
      <div className="human-confirmation-prompt">{confirmation.prompt}</div>

      {screenshot ? (
        <img
          className="human-confirmation-screenshot"
          src={screenshot}
          alt={t('ui.runtime.humanConfirmationDialog.currentScreen')}
        />
      ) : null}

      {isInput ? (
        <UiTextArea
          className="human-confirmation-input"
          rows={4}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t('ui.runtime.humanConfirmationDialog.fillInHere')}
          autoFocus
        />
      ) : null}

      <p className="hint">
        {isInput
          ? t('ui.runtime.humanConfirmationDialog.afterFillingInTheTaskWillContinueTo')
          : isWait
            ? t('ui.runtime.humanConfirmationDialog.clickIMDoneAfterCompletingTheOperations')
            : t(
                'ui.runtime.humanConfirmationDialog.theTaskContinuesAfterConfirmationRejectionWillSt',
              )}
        {confirmation.timeoutMs > 0
          ? t('ui.runtime.humanConfirmationDialog.waitUpToSeconds', {
              value: Math.round(confirmation.timeoutMs / 1000),
            })
          : ''}
      </p>
    </Modal>
  );
}
