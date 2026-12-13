import { Flex, Typography } from 'antd';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}

/** Shared page heading so every view keeps the same hierarchy and spacing. */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <Flex className="page-heading" align="flex-start" justify="space-between" gap={16} wrap>
      <div className="page-heading-text">
        <Typography.Title level={2} className="page-title">
          {title}
        </Typography.Title>
        {description ? (
          <Typography.Paragraph className="subtitle">{description}</Typography.Paragraph>
        ) : null}
      </div>
      {actions ? <div className="page-heading-actions">{actions}</div> : null}
    </Flex>
  );
}
