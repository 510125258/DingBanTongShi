import { Alert, Avatar, Space, Tag, Typography } from 'antd';
import { EditOutlined, InfoCircleOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import type { Workflow } from '@dingbantongshi/workflow-schema';

import { fetchOrgContent, loadAdminSession } from '../cloud/cloudClient';
import { parseCloudTemplate, type CloudTemplate } from '../cloud/cloudTemplates';
import { UiButton, UiCard } from '../ui/antd';
import { PageHeader } from '../ui/PageHeader';
import { t } from '../i18n';

interface TemplatesViewProps {
  onUseWorkflow: (workflow: Workflow, name: string) => void;
  onCreateBlank: () => void;
}

export function TemplatesView({ onUseWorkflow, onCreateBlank }: TemplatesViewProps) {
  const [cloudTemplates, setCloudTemplates] = useState<CloudTemplate[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [cloudOffline, setCloudOffline] = useState(false);
  const [cloudReload, setCloudReload] = useState(0);
  const adminSession = loadAdminSession();

  useEffect(() => {
    if (!adminSession) {
      return;
    }
    let active = true;
    setCloudLoading(true);
    setCloudError('');
    setCloudOffline(false);
    void Promise.race([
      fetchOrgContent(adminSession),
      new Promise<never>((_, reject) => {
        window.setTimeout(() => reject(new Error('network timeout')), 8000);
      }),
    ])
      .then((items) => {
        if (!active) {
          return;
        }
        setCloudTemplates(
          items
            .map(parseCloudTemplate)
            .filter((template): template is CloudTemplate => template !== null),
        );
      })
      .catch((cause) => {
        if (!active) {
          return;
        }
        const detail = String(cause);
        const offline = /failed to fetch|network|load failed|timed out|timeout/i.test(detail);
        if (offline) {
          setCloudOffline(true);
        } else {
          setCloudError(
            t('ui.designer.templatesView.failedToReadEnterpriseCloudTemplate', {
              value: detail,
            }),
          );
        }
      })
      .finally(() => {
        if (active) {
          setCloudLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [adminSession?.token, cloudReload]);

  return (
    <div className="page template-page">
      <PageHeader
        title={t('nav.templates')}
        description={t('ui.designer.templatesView.chooseATemplateAndChangeItToYour')}
        actions={
          <>
            {adminSession ? (
              <UiButton
                type="button"
                className="secondary"
                loading={cloudLoading}
                onClick={() => setCloudReload((value) => value + 1)}
              >
                {t('ui.designer.templatesView.refreshCloud')}
              </UiButton>
            ) : null}
            <UiButton type="button" className="primary" onClick={onCreateBlank}>
              {t('ui.designer.templatesView.startFromScratch')}
            </UiButton>
          </>
        }
      />

      <section className="template-section">
        <div className="template-section-head">
          <div>
            <Typography.Title level={2}>
              {t('ui.designer.templatesView.enterpriseCloudTemplate')}
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              {t('ui.designer.templatesView.publishedByTheEnterpriseAdministratorOrOfficialC')}
            </Typography.Paragraph>
          </div>
          <Tag color="blue">
            {cloudTemplates.length} {t('ui.designer.templatesView.available')}
          </Tag>
        </div>
        {!adminSession ? (
          <Alert
            type="info"
            showIcon
            title={t('ui.designer.templatesView.afterLoggingInToEnterpriseManagementYouCan')}
            description={t('ui.designer.templatesView.theEnterpriseCloudTemplateIsReadThroughThe')}
          />
        ) : cloudLoading ? (
          <Alert
            type="info"
            showIcon
            title={t('ui.designer.templatesView.readingEnterpriseCloudTemplate')}
          />
        ) : cloudOffline ? (
          <Alert type="info" showIcon title={t('ui.designer.templatesView.cloudUnavailable')} />
        ) : cloudError ? (
          <Alert type="error" showIcon title={cloudError} />
        ) : cloudTemplates.length === 0 ? (
          <Alert
            type="info"
            showIcon
            title={t('ui.designer.templatesView.theEnterpriseHasNotReleasedCloudTemplatesYet')}
            description={t(
              'ui.designer.templatesView.platformAdministratorsOrEnterpriseAdministrators',
            )}
          />
        ) : (
          <div className="template-grid">
            {cloudTemplates.map((template) => (
              <UiCard key={template.id} className="template-card">
                <div className="template-card-head">
                  <Avatar shape="square" size={44} className="template-icon">
                    {template.icon}
                  </Avatar>
                  <div className="template-card-title">
                    <Typography.Title level={3}>{template.name}</Typography.Title>
                    <Space wrap size={4}>
                      <Tag color={template.official ? 'gold' : 'blue'}>
                        {template.official
                          ? t('ui.designer.templatesView.official')
                          : t('ui.designer.templatesView.enterprise')}
                      </Tag>
                      <Tag>v{template.version}</Tag>
                    </Space>
                  </div>
                </div>
                <Typography.Paragraph type="secondary">{template.summary}</Typography.Paragraph>
                <Space wrap size={6}>
                  <Tag>
                    {template.workflow.nodes.length} {t('ui.designer.templatesView.nodes')}
                  </Tag>
                  <Tag>{template.estimate}</Tag>
                </Space>
                <UiButton
                  type="button"
                  className="primary"
                  block
                  onClick={() => onUseWorkflow(template.workflow, template.name)}
                >
                  {t('ui.designer.templatesView.useCloudTemplate')}
                </UiButton>
              </UiCard>
            ))}
          </div>
        )}
      </section>

      <div className="template-note">
        <Typography.Title level={2}>
          {t('ui.designer.templatesView.whatTheTemplateWillDo')}
        </Typography.Title>
        <div className="template-note-grid">
          <div className="template-note-item">
            <InfoCircleOutlined />
            <span>
              {t('ui.designer.templatesView.templatesOnlyProvideStepsAndDefaultLocationsThey')}
            </span>
          </div>
          <div className="template-note-item">
            <EditOutlined />
            <span>{t('ui.designer.templatesView.afterUsingATemplateYouCanChangeEvery')}</span>
          </div>
          <div className="template-note-item">
            <SafetyCertificateOutlined />
            <span>{t('ui.designer.templatesView.fileWritingMovingAndArchivingWillAskYou')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
