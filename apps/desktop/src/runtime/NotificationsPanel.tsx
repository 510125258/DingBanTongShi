import { Badge, Drawer, Empty, List, Typography } from 'antd';
import { UiButton } from '../ui/antd';
import { useRuntime } from './RuntimeContext';
import { t } from '../i18n';

interface NotificationsPanelProps {
  onClose: () => void;
}

export function NotificationsPanel({ onClose }: NotificationsPanelProps) {
  const runtime = useRuntime();

  return (
    <Drawer
      open
      size={400}
      title={t('ui.runtime.notificationsPanel.recentReminder')}
      onClose={onClose}
      className="notification-drawer"
      destroyOnHidden
      extra={
        <UiButton type="button" className="secondary" onClick={runtime.readAllNotifications}>
          {t('ui.runtime.notificationsPanel.allRead')}
        </UiButton>
      }
    >
      {runtime.notifications.length === 0 ? (
        <Empty
          description={t('ui.runtime.notificationsPanel.noNotificationYetAppearsHereWhenATask')}
        />
      ) : (
        <List
          dataSource={runtime.notifications}
          renderItem={(notice) => (
            <List.Item
              className={notice.read ? 'read' : 'unread'}
              onClick={() => runtime.readNotification(notice.id)}
              style={{ cursor: 'pointer', opacity: notice.read ? 0.62 : 1 }}
            >
              <List.Item.Meta
                avatar={
                  <Badge
                    status={
                      notice.type === 'error'
                        ? 'error'
                        : notice.type === 'success'
                          ? 'success'
                          : 'processing'
                    }
                  />
                }
                title={notice.title}
                description={
                  <>
                    <Typography.Paragraph type="secondary" style={{ marginBottom: 4 }}>
                      {notice.message}
                    </Typography.Paragraph>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {new Date(notice.createdAt).toLocaleString('zh-CN')}
                    </Typography.Text>
                  </>
                }
              />
            </List.Item>
          )}
        />
      )}
    </Drawer>
  );
}
