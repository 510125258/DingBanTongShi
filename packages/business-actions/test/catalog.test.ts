import { describe, expect, it } from 'vitest';

import {
  BUSINESS_ACTIONS,
  BUSINESS_ACTION_MAP,
  actionsByCategory,
  defaultAnswers,
  findActionByNodeType,
} from '../src/index';

describe('business action catalog', () => {
  it('contains 258 business cards', () => {
    expect(BUSINESS_ACTIONS).toHaveLength(258);
    expect(new Set(BUSINESS_ACTIONS.map((action) => action.id)).size).toBe(258);
  });

  it('keeps every card to a manageable number of questions', () => {
    for (const action of BUSINESS_ACTIONS) {
      expect(action.questions.length, action.id).toBeGreaterThanOrEqual(0);
      expect(action.questions.length, action.id).toBeLessThanOrEqual(5);
      expect(action.titleKey.length).toBeGreaterThan(0);
      expect(action.helpKey.length).toBeGreaterThan(10);
    }
  });

  it('has a unique node type for every card', () => {
    const nodeTypes = BUSINESS_ACTIONS.map((action) => action.nodeType);
    expect(new Set(nodeTypes).size).toBe(nodeTypes.length);
  });

  it('maps ids, node types and categories', () => {
    expect(BUSINESS_ACTION_MAP.get('browser-open')?.nodeType).toBe('browser.open');
    expect(findActionByNodeType('data.csv.write')?.id).toBe('csv-write');
    expect(findActionByNodeType('data.deleteRows')?.id).toBe('table-delete-rows');
    expect(findActionByNodeType('data.updateCell')?.id).toBe('table-update-cell');
    expect(BUSINESS_ACTION_MAP.get('excel-sort')).toBeUndefined();
    expect(BUSINESS_ACTION_MAP.get('excel-filter')).toBeUndefined();
    expect(actionsByCategory('browser').length).toBe(27);
    expect(actionsByCategory('browser-input').length).toBe(12);
    expect(actionsByCategory('browser-data').length).toBe(19);
    expect(actionsByCategory('desktop').length).toBe(23);
    expect(actionsByCategory('desktop-input').length).toBe(18);
    expect(actionsByCategory('mobile').length).toBe(25);
    expect(actionsByCategory('mobile-input').length).toBe(29);
    expect(actionsByCategory('data').length).toBe(20);
    expect(actionsByCategory('data-media').length).toBe(2);
    expect(actionsByCategory('file').length).toBe(18);
    expect(actionsByCategory('ocr').length).toBe(3);
    expect(actionsByCategory('logic').length).toBe(15);
    expect(actionsByCategory('logic-data').length).toBe(7);
    expect(actionsByCategory('integration').length).toBe(24);
    expect(actionsByCategory('integration-notify').length).toBe(5);
    expect(actionsByCategory('human').length).toBe(5);
  });

  it('builds browser parameters and business descriptions', () => {
    const action = findActionByNodeType('browser.type');
    expect(action).toBeDefined();
    const answers = { target: '用户名', value: 'demo' };

    expect(action?.buildParams(answers)).toEqual({ target: '用户名', value: 'demo' });
    expect(action?.describe(action.buildParams(answers) ?? {})).toBe(
      'businessActions.browser-type.describe.1',
    );
  });

  it('converts seconds to milliseconds for waits', () => {
    const action = findActionByNodeType('browser.wait');
    const params = action?.buildParams({ target: '查询结果', timeoutMs: '20' });

    expect(params).toEqual({ for: 'text', text: '查询结果', timeoutMs: 20000 });
  });

  it('builds request interception and cookie export parameters', () => {
    const route = findActionByNodeType('browser.route');
    expect(
      route?.buildParams({
        url: '**/api/orders*',
        action: 'mock',
        response: '{"ok":true}',
        status: '201',
        method: 'post',
      }),
    ).toEqual({
      url: '**/api/orders*',
      action: 'mock',
      method: 'POST',
      status: 201,
      body: '{"ok":true}',
      contentType: 'application/json',
    });
    expect(
      route?.buildParams({
        url: '**/api/*',
        action: 'headers',
        response: '{"X-Token":"abc"}',
      }),
    ).toEqual({
      url: '**/api/*',
      action: 'headers',
      headers: '{"X-Token":"abc"}',
    });
    const cookie = findActionByNodeType('browser.cookie');
    expect(cookie?.buildParams({ action: 'export', input: 'C:/cookies.json' })).toEqual({
      action: 'export',
      path: 'C:/cookies.json',
    });
  });

  it('passes an optional mobile device through to parameters', () => {
    const install = findActionByNodeType('mobile.install');
    expect(install?.buildParams({ apkPath: 'C:/demo.apk', reinstall: 'no' })).toEqual({
      apkPath: 'C:/demo.apk',
      reinstall: false,
    });
    expect(
      install?.buildParams({ apkPath: 'C:/demo.apk', reinstall: 'yes', device: 'emulator-5556' }),
    ).toEqual({ apkPath: 'C:/demo.apk', reinstall: true, device: 'emulator-5556' });
    expect(findActionByNodeType('mobile.tap')?.buildParams({ target: 'text=登录' })).toEqual({
      target: 'text=登录',
    });
  });

  it('splits uploaded file lists', () => {
    const action = findActionByNodeType('browser.upload');
    const params = action?.buildParams({
      target: '上传附件',
      files: 'C:\\a.pdf, C:\\b.pdf',
    });

    expect(params?.files).toEqual(['C:\\a.pdf', 'C:\\b.pdf']);
  });

  it('builds browser attribute and refresh parameters', () => {
    expect(
      findActionByNodeType('browser.attribute')?.buildParams({
        target: '下载附件',
        attribute: 'href',
      }),
    ).toEqual({ target: '下载附件', attribute: 'href', output: 'webAttribute' });
    expect(findActionByNodeType('browser.refresh')?.buildParams({ timeoutSeconds: '5' })).toEqual({
      timeoutMs: 5000,
    });
  });

  it('builds browser cookie, storage and screenshot parameters', () => {
    expect(
      findActionByNodeType('browser.cookie')?.buildParams({
        action: 'set',
        input: 'token|abc123|https://example.com',
      }),
    ).toEqual({
      action: 'set',
      name: 'token',
      value: 'abc123',
      url: 'https://example.com',
    });
    expect(
      findActionByNodeType('browser.storage')?.buildParams({
        action: 'set',
        input: 'local|token|abc123',
      }),
    ).toEqual({
      action: 'set',
      scope: 'local',
      output: 'storageValue',
      key: 'token',
      value: 'abc123',
    });
    expect(
      findActionByNodeType('browser.storage')?.buildParams({
        action: 'get',
        input: 'session|token',
      }),
    ).toEqual({ action: 'get', scope: 'session', output: 'storageValue', key: 'token' });
    expect(
      findActionByNodeType('browser.screenshot')?.buildParams({
        path: 'C:\\DingBanTongShi\\page.png',
        scope: 'viewport',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\page.png', fullPage: false });
  });

  it('merges structured HTTP options', () => {
    const params = findActionByNodeType('integration.http')?.buildParams({
      request: 'POST https://api.example.com/orders',
      body: '{"status":"new"}',
      httpOptions: JSON.stringify({
        headers: { 'X-Trace-Id': 'trace-1' },
        form: { order: 'A-1' },
        cookies: { token: 'abc123' },
        auth: { mode: 'bearer', token: 'bearer-123' },
      }),
    });

    expect(params).toMatchObject({
      method: 'POST',
      url: 'https://api.example.com/orders',
      headers: { 'X-Trace-Id': 'trace-1' },
      form: { order: 'A-1' },
      cookies: { token: 'abc123' },
      bearerToken: 'bearer-123',
    });
    expect(params?.body).toBeUndefined();
  });

  it('builds HTTP form, cookie and authentication parameters', () => {
    const action = findActionByNodeType('integration.http');
    const params = action?.buildParams({
      request: 'POST https://api.example.com/orders',
      body: '{"ignored":true}',
      form: 'orderNo=A-1&status=new',
      cookies: 'token=abc123',
      headers: '{"X-Trace-Id":"demo-1"}',
      username: 'user',
      password: 'pass',
      bearerToken: 'bearer-123',
      apiKeyName: 'X-API-Key',
      apiKeyValue: 'key-123',
      apiKeyIn: 'query',
      oauthTokenUrl: 'https://api.example.com/oauth/token',
      oauthClientId: 'client',
      oauthClientSecret: 'secret',
      oauthScope: 'orders.read',
    });

    expect(params).toMatchObject({
      method: 'POST',
      url: 'https://api.example.com/orders',
      form: { orderNo: 'A-1', status: 'new' },
      cookies: { token: 'abc123' },
      headers: { 'X-Trace-Id': 'demo-1' },
      username: 'user',
      password: 'pass',
      bearerToken: 'bearer-123',
      apiKey: 'key-123',
      apiKeyName: 'X-API-Key',
      apiKeyIn: 'query',
      oauth2: {
        tokenUrl: 'https://api.example.com/oauth/token',
        clientId: 'client',
        clientSecret: 'secret',
        scope: 'orders.read',
      },
    });
    expect(params?.body).toBeUndefined();
    expect(params?.json).toBeUndefined();
  });

  it('builds desktop control interaction parameters', () => {
    expect(
      findActionByNodeType('desktop.select')?.buildParams({
        target: '账期',
        value: '本月',
      }),
    ).toEqual({ target: '账期', value: '本月' });
    expect(
      findActionByNodeType('desktop.toggle')?.buildParams({
        target: '记住密码',
        checked: 'false',
      }),
    ).toEqual({ target: '记住密码', checked: false });
    expect(
      findActionByNodeType('desktop.tree')?.buildParams({
        target: '订单',
        expanded: 'true',
      }),
    ).toEqual({ target: '订单', expanded: true });
    expect(
      findActionByNodeType('desktop.screenshot')?.buildParams({
        path: 'C:\\DingBanTongShi\\shot.png',
        target: '',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\shot.png' });
    expect(
      findActionByNodeType('desktop.screenshot')?.buildParams({
        path: 'C:\\DingBanTongShi\\shot.png',
        region: '0,0,800,600',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\shot.png', region: '0,0,800,600' });
  });

  it('builds desktop window, process and dialog parameters', () => {
    expect(findActionByNodeType('desktop.listWindows')?.buildParams({ filter: '订单' })).toEqual({
      output: 'windows',
      filter: '订单',
    });
    expect(
      findActionByNodeType('desktop.listWindows')?.buildParams({
        filter: '订单',
        scope: 'CabinetWClass',
      }),
    ).toEqual({ output: 'windows', filter: '订单', className: 'CabinetWClass' });
    expect(
      findActionByNodeType('desktop.listWindows')?.buildParams({
        filter: '',
        scope: '1234',
      }),
    ).toEqual({ output: 'windows', processId: 1234 });
    expect(
      findActionByNodeType('desktop.waitWindow')?.buildParams({
        title: '导出完成',
        state: 'disappears',
      }),
    ).toEqual({ title: '导出完成', state: 'disappears' });
    expect(
      findActionByNodeType('desktop.moveMouse')?.buildParams({
        target: '',
        coordinates: '800,450',
      }),
    ).toEqual({ x: 800, y: 450 });
    expect(
      findActionByNodeType('desktop.listControls')?.buildParams({
        window: '订单管理',
        maxItems: '50',
      }),
    ).toEqual({ output: 'controls', maxItems: 50, window: '订单管理' });
    expect(
      findActionByNodeType('desktop.waitIdle')?.buildParams({
        window: '订单管理',
        stableSeconds: '2',
      }),
    ).toEqual({ stableMs: 2000, window: '订单管理' });
    expect(
      findActionByNodeType('desktop.fileDialog')?.buildParams({
        path: 'C:\\DingBanTongShi\\a.pdf',
        mode: 'save',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\a.pdf', mode: 'save' });
    expect(
      findActionByNodeType('desktop.process')?.buildParams({
        action: 'stop',
        target: 'notepad',
      }),
    ).toEqual({ action: 'stop', target: 'notepad', output: 'processId' });
    expect(
      findActionByNodeType('desktop.process')?.buildParams({
        action: 'run',
        target: 'soffice.exe',
        args: '--headless --convert-to pdf',
      }),
    ).toEqual({
      action: 'run',
      target: 'soffice.exe',
      output: 'runResult',
      args: '--headless --convert-to pdf',
      failOnExit: true,
    });
    expect(
      findActionByNodeType('desktop.clickText')?.buildParams({
        window: '订单管理',
        text: '提交',
      }),
    ).toEqual({ text: '提交', window: '订单管理' });
  });

  it('builds desktop double-click parameters', () => {
    const action = findActionByNodeType('desktop.doubleClick');
    expect(action).toBeDefined();
    const params = action?.buildParams({
      window: 'ResNowFetch - 文件资源管理器',
      target: '视频.mp4',
    });

    expect(params).toEqual({
      target: '视频.mp4',
      window: 'ResNowFetch - 文件资源管理器',
    });
    expect(action?.describe(params ?? {})).toBe('businessActions.desktop-double-click.describe.1');
  });

  it('builds logic and wait parameters', () => {
    const condition = findActionByNodeType('logic.if');
    const wait = findActionByNodeType('logic.wait');

    expect(condition?.buildParams({ condition: '{{count}} > 0' })).toEqual({
      condition: '{{count}} > 0',
    });
    expect(wait?.buildParams({ seconds: '2', until: '' })).toEqual({ ms: 2000 });
    expect(wait?.buildParams({ seconds: '2', until: '{{ready}} == true' })).toEqual({
      until: '{{ready}} == true',
    });
    expect(
      findActionByNodeType('logic.setVariable')?.buildParams({
        name: 'orderTotal',
        value: '1000',
      }),
    ).toEqual({ name: 'orderTotal', value: '1000' });
  });

  it('builds integration request and notification parameters', () => {
    const http = findActionByNodeType('integration.http');
    const im = findActionByNodeType('integration.im');
    const email = findActionByNodeType('integration.email');

    expect(http?.buildParams({ request: 'POST https://api.example.com', body: '{"a":1}' })).toEqual(
      {
        method: 'POST',
        url: 'https://api.example.com',
        output: 'httpResponse',
        body: '{"a":1}',
        json: true,
      },
    );
    expect(
      im?.buildParams({
        webhook: 'https://oapi.dingtalk.com/robot/send?access_token=x',
        message: '完成',
      }),
    ).toEqual({
      provider: 'dingtalk',
      webhook: 'https://oapi.dingtalk.com/robot/send?access_token=x',
      message: '完成',
    });
    expect(
      email?.buildParams({
        to: 'a@example.com, b@example.com',
        content: '任务完成|订单已处理',
      }),
    ).toMatchObject({
      host: '{{smtpHost}}',
      to: ['a@example.com', 'b@example.com'],
      subject: '任务完成',
      body: '订单已处理',
    });
  });

  it('builds HTTP form, cookie and basic-auth parameters', () => {
    expect(
      findActionByNodeType('integration.http')?.buildParams({
        request: 'POST https://api.example.com/orders',
        body: '',
        form: 'order=A-1&status=new',
        cookies: 'token=abc123',
        username: 'user',
        password: 'pass',
      }),
    ).toEqual({
      method: 'POST',
      url: 'https://api.example.com/orders',
      output: 'httpResponse',
      form: { order: 'A-1', status: 'new' },
      cookies: { token: 'abc123' },
      username: 'user',
      password: 'pass',
    });
  });

  it('builds IMAP email read parameters', () => {
    expect(
      findActionByNodeType('integration.emailRead')?.buildParams({
        // secretlint-disable-next-line
        connection: 'imaps://user:pass@imap.example.com/INBOX',
        options: '5|是',
      }),
    ).toEqual({
      // secretlint-disable-next-line
      connection: 'imaps://user:pass@imap.example.com/INBOX',
      limit: 5,
      unreadOnly: true,
      output: 'emails',
    });
  });

  it('builds database query and execute parameters', () => {
    const query = findActionByNodeType('integration.database');
    const execute = findActionByNodeType('integration.databaseExecute');

    expect(
      query?.buildParams({
        database: 'mysql://user:pass@db.example:3306/orders',
        query: 'select * from orders',
      }),
    ).toEqual({
      driver: 'mysql',
      database: 'mysql://user:pass@db.example:3306/orders',
      query: 'select * from orders',
      params: [],
      output: 'dbRows',
    });
    expect(
      execute?.buildParams({
        database: 'postgresql://user:pass@pg.example/report',
        query: 'delete from orders',
      }),
    ).toEqual({
      driver: 'postgres',
      database: 'postgresql://user:pass@pg.example/report',
      query: 'delete from orders',
      params: [],
      output: 'dbAffected',
    });
    expect(
      query?.buildParams({
        database: 'C:\\DingBanTongShi\\data.db',
        query: 'select 1',
      })?.driver,
    ).toBe('sqlite');
  });

  it('builds SFTP transfer parameters', () => {
    const connection = 'sftp://user:pass@host:22/upload';
    expect(
      findActionByNodeType('integration.sftpUpload')?.buildParams({
        connection,
        mapping: 'C:\\DingBanTongShi\\订单.xlsx=>orders/订单.xlsx',
      }),
    ).toEqual({
      connection,
      localPath: 'C:\\DingBanTongShi\\订单.xlsx',
      remotePath: 'orders/订单.xlsx',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.sftpDownload')?.buildParams({
        connection,
        mapping: 'reports/订单.xlsx=>C:\\DingBanTongShi\\下载\\订单.xlsx',
      }),
    ).toEqual({
      connection,
      remotePath: 'reports/订单.xlsx',
      localPath: 'C:\\DingBanTongShi\\下载\\订单.xlsx',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.sftpList')?.buildParams({
        connection,
        remotePath: 'reports',
      }),
    ).toEqual({ connection, remotePath: 'reports', output: 'sftpFiles' });
    expect(
      findActionByNodeType('integration.sftpDelete')?.buildParams({
        connection,
        remotePath: 'reports/old.xlsx',
      }),
    ).toEqual({ connection, remotePath: 'reports/old.xlsx', recursive: false });
  });

  it('builds FTP transfer parameters', () => {
    const connection = 'ftp://user:pass@host:21/upload';
    expect(
      findActionByNodeType('integration.ftpUpload')?.buildParams({
        connection,
        mapping: 'C:\\DingBanTongShi\\订单.xlsx=>orders/订单.xlsx',
      }),
    ).toEqual({
      connection,
      localPath: 'C:\\DingBanTongShi\\订单.xlsx',
      remotePath: 'orders/订单.xlsx',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.ftpDownload')?.buildParams({
        connection,
        mapping: 'reports/订单.xlsx=>C:\\DingBanTongShi\\下载\\订单.xlsx',
      }),
    ).toEqual({
      connection,
      remotePath: 'reports/订单.xlsx',
      localPath: 'C:\\DingBanTongShi\\下载\\订单.xlsx',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.ftpList')?.buildParams({
        connection,
        remotePath: 'reports',
      }),
    ).toEqual({ connection, remotePath: 'reports', output: 'ftpFiles' });
    expect(
      findActionByNodeType('integration.ftpDelete')?.buildParams({
        connection,
        remotePath: 'reports/old.xlsx',
      }),
    ).toEqual({ connection, remotePath: 'reports/old.xlsx', recursive: false });
  });

  it('builds cloud drive parameters', () => {
    const connection = 's3://access:secret@bucket/prefix?endpoint=https%3A%2F%2Fminio';
    expect(
      findActionByNodeType('integration.cloudUpload')?.buildParams({
        connection,
        mapping: 'C:\\DingBanTongShi\\订单.xlsx=>orders/',
      }),
    ).toEqual({
      connection,
      localPath: 'C:\\DingBanTongShi\\订单.xlsx',
      remotePath: 'orders/',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.cloudDownload')?.buildParams({
        connection,
        mapping: 'orders/订单.xlsx=>C:\\DingBanTongShi\\下载\\订单.xlsx',
      }),
    ).toEqual({
      connection,
      remotePath: 'orders/订单.xlsx',
      localPath: 'C:\\DingBanTongShi\\下载\\订单.xlsx',
      overwrite: true,
    });
    expect(
      findActionByNodeType('integration.cloudList')?.buildParams({
        connection,
        remotePath: 'orders',
      }),
    ).toEqual({ connection, remotePath: 'orders', output: 'cloudFiles' });
    expect(
      findActionByNodeType('integration.cloudDelete')?.buildParams({
        connection,
        remotePath: 'orders/old.xlsx',
      }),
    ).toEqual({ connection, remotePath: 'orders/old.xlsx', recursive: false });
  });

  it('builds SMS parameters', () => {
    const connection = 'aliyun://access:secret@cn-hangzhou';
    expect(
      findActionByNodeType('integration.sms')?.buildParams({
        connection,
        message: '13800138000,13900139000|DingBanTongShi|SMS_123456|code=123456&minutes=5',
      }),
    ).toEqual({
      connection,
      phoneNumbers: ['13800138000', '13900139000'],
      signName: 'DingBanTongShi',
      templateCode: 'SMS_123456',
      templateParams: { code: '123456', minutes: '5' },
    });
  });

  it('builds QR generation and decoding parameters', () => {
    expect(
      findActionByNodeType('data.qr.generate')?.buildParams({
        text: 'https://example.com/order/A-1',
        path: 'C:\\DingBanTongShi\\二维码.png',
      }),
    ).toEqual({
      text: 'https://example.com/order/A-1',
      path: 'C:\\DingBanTongShi\\二维码.png',
      size: 512,
      errorCorrection: 'M',
      overwrite: true,
    });
    expect(
      findActionByNodeType('data.qr.decode')?.buildParams({
        path: 'C:\\DingBanTongShi\\扫码.png',
        missing: 'continue',
      }),
    ).toEqual({
      path: 'C:\\DingBanTongShi\\扫码.png',
      allowEmpty: true,
      maxResults: 50,
      output: 'qrCodes',
    });
  });

  it('builds voice notification parameters', () => {
    const connection = 'aliyun://access:secret@cn-hangzhou';
    expect(
      findActionByNodeType('integration.voice')?.buildParams({
        connection,
        message: '13800138000,13900139000|TTS_123456|code=123456&minutes=5',
      }),
    ).toEqual({
      connection,
      phoneNumbers: ['13800138000', '13900139000'],
      templateCode: 'TTS_123456',
      templateParams: { code: '123456', minutes: '5' },
      playTimes: 1,
    });
  });

  it('builds subflow inputs and outputs', () => {
    expect(
      findActionByNodeType('logic.subflow')?.buildParams({
        workflowId: 'order-import',
        io: 'orderId={{orderId}}&note=加急|result,total',
      }),
    ).toEqual({
      workflowId: 'order-import',
      inputs: { orderId: '{{orderId}}', note: '加急' },
      outputs: ['result', 'total'],
    });
    expect(
      findActionByNodeType('logic.subflow')?.buildParams({
        workflowId: 'order-import',
        io: 'result,total',
      }),
    ).toEqual({
      workflowId: 'order-import',
      inputs: {},
      outputs: ['result', 'total'],
    });
  });

  it('builds while and loop-control parameters', () => {
    expect(
      findActionByNodeType('logic.while')?.buildParams({
        condition: '{{count}} < 10',
        maxIterations: '50',
      }),
    ).toEqual({ condition: '{{count}} < 10', maxIterations: 50 });
    expect(findActionByNodeType('logic.break')?.buildParams({})).toEqual({});
    expect(findActionByNodeType('logic.continue')?.buildParams({})).toEqual({});
  });

  it('builds text, number, date and JSON transforms', () => {
    expect(
      findActionByNodeType('logic.string')?.buildParams({
        operation: 'replace',
        input: 'Hello World|World|DingBanTongShi',
      }),
    ).toEqual({
      value: 'Hello World',
      operation: 'replace',
      find: 'World',
      replace: 'DingBanTongShi',
      output: 'textResult',
    });
    expect(
      findActionByNodeType('logic.number')?.buildParams({
        operation: 'round',
        input: '123.456|2',
      }),
    ).toEqual({ value: '123.456', operation: 'round', digits: 2, output: 'numberResult' });
    expect(
      findActionByNodeType('logic.date')?.buildParams({
        operation: 'addDays',
        input: '2026-12-08|7|YYYY/MM/DD',
      }),
    ).toEqual({
      operation: 'addDays',
      output: 'dateResult',
      value: '2026-12-08',
      amount: 7,
      format: 'YYYY/MM/DD',
    });
    expect(
      findActionByNodeType('logic.jsonGet')?.buildParams({
        json: '{"data":{"id":1}}',
        path: 'data.id',
      }),
    ).toEqual({ json: '{"data":{"id":1}}', path: 'data.id', output: 'jsonValue' });
  });

  it('builds XML read parameters', () => {
    expect(
      findActionByNodeType('data.xmlGet')?.buildParams({
        source: '<root><id>42</id></root>',
        path: 'root/id',
      }),
    ).toEqual({ source: '<root><id>42</id></root>', path: 'root/id', output: 'xmlValue' });
  });

  it('builds stop-flow parameters', () => {
    expect(findActionByNodeType('logic.stop')?.buildParams({ message: '无需继续处理' })).toEqual({
      message: '无需继续处理',
    });
    expect(findActionByNodeType('logic.stop')?.buildParams({ message: '' })).toEqual({});
  });

  it('builds table transform parameters', () => {
    expect(
      findActionByNodeType('data.table')?.buildParams({
        operation: 'dedupe',
        input: '{{orders}}|1|',
      }),
    ).toEqual({
      rows: '{{orders}}',
      operation: 'dedupe',
      output: 'tableResult',
      columnIndex: 0,
    });
    expect(
      findActionByNodeType('data.table')?.buildParams({
        operation: 'rename',
        input: '{{orders}}|1|订单号,金额',
      }),
    ).toEqual({
      rows: '{{orders}}',
      operation: 'rename',
      output: 'tableResult',
      columns: ['订单号', '金额'],
    });
  });

  it('builds variable-based row deletion and cell updates', () => {
    expect(
      findActionByNodeType('data.deleteRows')?.buildParams({
        table: '{{excel_1}}',
        startRow: '3',
        count: '2',
      }),
    ).toEqual({
      table: '{{excel_1}}',
      startRow: 3,
      count: 2,
      output: 'tableResult',
    });
    expect(
      findActionByNodeType('data.updateCell')?.buildParams({
        table: '{{excel_1}}',
        row: '2',
        columnIndex: '1',
        value: '已发货',
      }),
    ).toEqual({
      table: '{{excel_1}}',
      row: 2,
      columnIndex: 1,
      value: '已发货',
      output: 'tableResult',
    });
  });

  it('keeps variable references in business number fields', () => {
    expect(
      findActionByNodeType('data.deleteRows')?.buildParams({
        table: '{{orders}}',
        startRow: '{{startRow}}',
        count: '2',
      }),
    ).toMatchObject({
      table: '{{orders}}',
      startRow: '{{startRow}}',
      count: 2,
    });
    expect(
      findActionByNodeType('data.filter')?.buildParams({
        table: '{{orders}}',
        columnIndex: '{{column}}',
      }),
    ).toMatchObject({ columnIndex: '{{column}}' });
    expect(
      findActionByNodeType('mobile.tapAt')?.buildParams({
        x: '{{x}}',
        y: '100',
      }),
    ).toMatchObject({ x: '{{x}}', y: 100 });
  });

  it('keeps variable references in select and configuration number fields', () => {
    expect(
      findActionByNodeType('browser.click')?.buildParams({
        target: '提交',
        button: '{{button}}',
      }),
    ).toMatchObject({ button: '{{button}}' });
    expect(
      findActionByNodeType('browser.wait')?.buildParams({
        target: '查询结果',
        timeoutMs: '{{waitSeconds}}',
      }),
    ).toMatchObject({ timeoutMs: '{{waitSeconds}}' });
    expect(
      findActionByNodeType('browser.refresh')?.buildParams({ timeoutSeconds: '{{refreshTime}}' }),
    ).toMatchObject({ timeoutMs: '{{refreshTime}}' });
  });

  it('builds Excel maintenance parameters', () => {
    expect(
      findActionByNodeType('data.excel.create')?.buildParams({
        path: 'report.xlsx',
        sheets: 'Orders={{orders}};Summary={{summary}}',
      }),
    ).toEqual({
      path: 'report.xlsx',
      sheets: { Orders: '{{orders}}', Summary: '{{summary}}' },
    });
    expect(
      findActionByNodeType('data.excel.format')?.buildParams({
        path: 'orders.xlsx',
        format: 'A1:C1|@|FFF2CC|000000',
      }),
    ).toEqual({
      path: 'orders.xlsx',
      range: 'A1:C1',
      numberFormat: '@',
      fillColor: 'FFF2CC',
      fontColor: '000000',
    });
    expect(
      findActionByNodeType('data.excel.template')?.buildParams({
        template: 'template.xlsx|Header|A1:C1',
        target: 'orders.xlsx|Orders|A1:C200',
        includeValues: 'false',
        copyLayout: 'true',
      }),
    ).toEqual({
      templatePath: 'template.xlsx',
      templateSheet: 'Header',
      templateRange: 'A1:C1',
      path: 'orders.xlsx',
      sheet: 'Orders',
      range: 'A1:C200',
      includeValues: false,
      copyLayout: true,
      copyMerged: true,
      copyConditional: true,
    });
    expect(
      findActionByNodeType('data.csv.append')?.buildParams({
        table: '{{orders}}',
        path: 'summary.csv',
        encoding: 'gbk',
      }),
    ).toEqual({ path: 'summary.csv', values: '{{orders}}', encoding: 'gbk' });
    expect(
      findActionByNodeType('data.excel.write')?.buildParams({
        table: '{{tableResult_2}}',
        path: 'summary.xlsx',
        sheet: 'Orders',
      }),
    ).toEqual({
      path: 'summary.xlsx',
      sheet: 'Orders',
      values: '{{tableResult_2}}',
    });
  });

  it('builds scroll and drag parameters', () => {
    const scroll = findActionByNodeType('desktop.scroll');
    const drag = findActionByNodeType('desktop.drag');

    expect(scroll?.buildParams({ window: '列表', delta: '-5' })).toEqual({
      window: '列表',
      delta: -5,
    });
    expect(drag?.buildParams({ window: '看板', target: '待处理' })).toEqual({
      window: '看板',
      target: '待处理',
      dx: 100,
      dy: 0,
    });
  });

  it('builds open-path parameters', () => {
    const action = findActionByNodeType('desktop.open');
    expect(action).toBeDefined();
    const params = action?.buildParams({ path: 'C:\\Users\\Public\\Documents' });

    expect(params).toEqual({ path: 'C:\\Users\\Public\\Documents' });
    expect(action?.describe(params ?? {})).toBe('businessActions.desktop-open.describe.1');
  });

  it('builds desktop shortcut parameters', () => {
    const action = findActionByNodeType('desktop.keys');
    expect(action).toBeDefined();
    const params = action?.buildParams({ window: '无标题 - Notepad', keys: 'Ctrl+S' });

    expect(params).toEqual({ keys: 'Ctrl+S', window: '无标题 - Notepad' });
    expect(action?.describe(params ?? {})).toBe('businessActions.desktop-keys.describe.1');
  });

  it('builds file system card parameters', () => {
    expect(
      findActionByNodeType('file.delete')?.buildParams({
        path: 'C:\\DingBanTongShi\\old.txt',
        mode: 'permanent',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\old.txt', recycle: false });
    expect(
      findActionByNodeType('file.list')?.buildParams({
        path: 'C:\\DingBanTongShi\\导入',
        pattern: '*.xlsx',
      }),
    ).toEqual({
      path: 'C:\\DingBanTongShi\\导入',
      output: 'fileList',
      pattern: '*.xlsx',
    });
    expect(
      findActionByNodeType('file.info')?.buildParams({
        path: 'C:\\DingBanTongShi\\a.txt',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\a.txt', output: 'fileInfo' });
    expect(
      findActionByNodeType('file.hash')?.buildParams({
        path: 'C:\\DingBanTongShi\\a.txt',
        algorithm: 'md5',
      }),
    ).toEqual({ path: 'C:\\DingBanTongShi\\a.txt', algorithm: 'md5', output: 'fileHash' });
    expect(
      findActionByNodeType('file.path')?.buildParams({
        path: 'C:\\DingBanTongShi\\a.txt',
        operation: 'join:备份',
      }),
    ).toEqual({
      path: 'C:\\DingBanTongShi\\a.txt',
      operation: 'join',
      other: '备份',
      output: 'pathResult',
    });
  });

  it('builds human confirmation parameters', () => {
    expect(
      findActionByNodeType('human.confirm')?.buildParams({
        prompt: '请确认金额无误',
        timeoutSeconds: '120',
      }),
    ).toEqual({ prompt: '请确认金额无误', timeoutMs: 120000 });
    expect(
      findActionByNodeType('human.wait')?.buildParams({
        prompt: '请完成 U 盾验证',
        timeoutSeconds: '600',
      }),
    ).toEqual({ prompt: '请完成 U 盾验证', timeoutMs: 600000 });
    expect(
      findActionByNodeType('human.input')?.buildParams({
        prompt: '请输入备注',
        defaultValue: '无差异',
      }),
    ).toEqual({ prompt: '请输入备注', defaultValue: '无差异' });
    expect(
      findActionByNodeType('human.raise')?.buildParams({
        message: '金额不一致',
        code: 'AMOUNT_MISMATCH',
      }),
    ).toEqual({ message: '金额不一致', code: 'AMOUNT_MISMATCH' });
  });

  it('marks destructive cards as high risk', () => {
    expect(BUSINESS_ACTION_MAP.get('excel-write')?.risk).toBe('high');
    expect(BUSINESS_ACTION_MAP.get('csv-write')?.risk).toBe('high');
    expect(BUSINESS_ACTION_MAP.get('file-move')?.risk).toBe('high');
    expect(BUSINESS_ACTION_MAP.get('file-archive')?.risk).toBe('high');
  });

  it('provides defaults for every question', () => {
    for (const action of BUSINESS_ACTIONS) {
      const answers = defaultAnswers(action);
      expect(Object.keys(answers).sort()).toEqual(
        action.questions.map((question) => question.key).sort(),
      );
    }
  });
});

describe('business action node contract', () => {
  it('covers every schema node with defaults, params and a description', () => {
    for (const action of BUSINESS_ACTIONS) {
      const answers = defaultAnswers(action);
      const params = action.buildParams(answers);
      expect(params, action.id).toBeTypeOf('object');
      expect(action.describe(params), action.id).toBeTruthy();

      const keys = action.questions.map((question) => question.key);
      expect(new Set(keys).size, action.id).toBe(keys.length);

      for (const question of action.questions) {
        if (question.kind === 'select') {
          expect(question.options?.length ?? 0, `${action.id}.${question.key}`).toBeGreaterThan(0);
          if (question.defaultValue !== undefined) {
            expect(
              question.options?.some((option) => option.value === question.defaultValue),
              `${action.id}.${question.key} default`,
            ).toBe(true);
          }
        }
        if (question.suggestions) {
          expect(question.suggestions.length, `${action.id}.${question.key}`).toBeGreaterThan(0);
          expect(new Set(question.suggestions).size, `${action.id}.${question.key}`).toBe(
            question.suggestions.length,
          );
        }
      }
    }
  });

  it('has one card for every node definition', async () => {
    const schema = await import('@dingbantongshi/workflow-schema');
    const cards = new Set(BUSINESS_ACTIONS.map((action) => action.nodeType));
    expect(Object.keys(schema.NODE_DEFINITIONS).sort()).toEqual([...cards].sort());
  });
});
