import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntdApp, ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';

import App from './App';
import { installCrashHandlers } from './crash';
import { useI18n } from './i18n';
import { logger } from './logger';
import { RuntimeProvider } from './runtime/RuntimeContext';
import './styles.css';
import './designer.css';
import './runtime.css';

installCrashHandlers();
logger.info('DingBanTongShi renderer started');

if (import.meta.env.DEV && import.meta.env.VITE_M0_CRASH === '1') {
  setTimeout(() => {
    throw new Error('simulated frontend error for M0-T07');
  }, 800);
}

function Root() {
  const { language } = useI18n();
  return (
    <ConfigProvider
      locale={language === 'en-US' ? enUS : zhCN}
      theme={{
        token: {
          colorPrimary: '#0e5f54',
          borderRadius: 10,
          controlHeight: 34,
          fontFamily:
            "'Segoe UI', 'Microsoft YaHei', system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        },
        components: {
          Button: { primaryShadow: 'none' },
        },
      }}
    >
      <AntdApp>
        <RuntimeProvider>
          <App />
        </RuntimeProvider>
      </AntdApp>
    </ConfigProvider>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
