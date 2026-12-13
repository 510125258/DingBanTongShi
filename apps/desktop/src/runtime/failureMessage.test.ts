import { describe, expect, it } from 'vitest';

import { businessFailureMessage } from './failureMessage';

describe('businessFailureMessage', () => {
  it('explains missing windows and points to the open-path action', () => {
    expect(businessFailureMessage('found_index is specified as 0, but 0 window/s found')).toContain(
      '找不到目标窗口',
    );
    expect(businessFailureMessage('window not found')).toContain('打开文件/文件夹');
  });

  it('explains invisible and missing controls', () => {
    expect(businessFailureMessage('control exists but is not visible on screen: 保存')).toContain(
      '不可见',
    );
    expect(businessFailureMessage('control not found: auto_id=Close')).toContain(
      '软件界面可能已经变化',
    );
  });

  it('explains path, lock and workflow errors', () => {
    expect(businessFailureMessage('path not found: C:\\missing')).toContain('不存在');
    expect(businessFailureMessage('session is locked or disconnected')).toContain('解锁');
    expect(businessFailureMessage('Invalid workflow: unknown node type')).toContain('流程配置有误');
  });

  it('falls back to a retry/diagnostic message', () => {
    expect(businessFailureMessage('unexpected failure')).toContain('提交诊断包');
  });
});
