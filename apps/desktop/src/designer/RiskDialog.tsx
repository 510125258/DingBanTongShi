import { Alert, List, Modal } from 'antd';
import { useEffect, useState } from 'react';

import { stepAction, stepDescription, type DesignerStep } from './model';
import { UiButton } from '../ui/antd';
import { t } from '../i18n';

interface RiskDialogProps {
  steps: DesignerStep[];
  onConfirm: () => void;
  onCancel: () => void;
}

const TIMEOUT_SECONDS = 30;

export function RiskDialog({ steps, onConfirm, onCancel }: RiskDialogProps) {
  const [remaining, setRemaining] = useState(TIMEOUT_SECONDS);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setRemaining((value) => {
        if (value <= 1) {
          window.clearInterval(timer);
          onCancel();
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [onCancel]);

  return (
    <Modal
      open
      width={560}
      title={t('ui.designer.riskDialog.theseStepsWillModifyTheFile')}
      onCancel={onCancel}
      footer={[
        <UiButton key="cancel" type="button" className="secondary" onClick={onCancel}>
          {t('ui.designer.riskDialog.cancel')}
        </UiButton>,
        <UiButton key="confirm" type="button" className="danger" onClick={onConfirm}>
          {t('ui.designer.riskDialog.iConfirmContinueTheTestRun')}
        </UiButton>,
      ]}
    >
      <Alert
        type="warning"
        showIcon
        title={t('ui.designer.riskDialog.pleaseConfirmEachStepBelowIsWhatYou', {
          remaining: remaining,
        })}
      />
      <List
        size="small"
        dataSource={steps}
        renderItem={(step) => (
          <List.Item>
            <List.Item.Meta
              title={`${stepAction(step).icon} ${step.title}`}
              description={stepDescription(step)}
            />
          </List.Item>
        )}
      />
    </Modal>
  );
}
