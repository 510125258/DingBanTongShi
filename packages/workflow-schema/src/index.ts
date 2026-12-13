import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';

export const WORKFLOW_SCHEMA_VERSION = '0.1';

export type WorkflowVariableType = 'string' | 'number' | 'boolean' | 'date' | 'table' | 'secretRef';

export interface WorkflowVariable {
  type: WorkflowVariableType;
  value?: unknown;
  description?: string;
  /** Ask the user for this value before a manual run. */
  input?: boolean;
}

export type WorkflowErrorAction = 'stop' | 'continue' | 'skip' | 'retry';

export type RiskLevel = 'low' | 'medium' | 'high';

export interface WorkflowNode {
  id: string;
  type: string;
  title?: string;
  params?: Record<string, unknown>;
  /** Node IDs executed by a container (loop body or try block). */
  body?: string[];
  /** Node IDs executed when a logic.try block fails. */
  catchBody?: string[];
  /** Node IDs executed after a logic.try block, success or failure. */
  finallyBody?: string[];
  retry?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  onError?: WorkflowErrorAction;
  continueOnError?: boolean;
  /** Execute this node only when the condition is true. */
  runIf?: string;
  /** Pause before this node when a debugging session enables breakpoints. */
  breakpoint?: boolean;
}

export interface WorkflowEdge {
  from: string;
  to: string;
  condition?: string;
}

export interface WorkflowMetadata {
  platform?: 'windows';
  tags?: string[];
  templateId?: string;
  minClientVersion?: string;
}

export type WorkflowFailureCategory = 'business' | 'technical' | 'human';

export interface WorkflowFailurePolicy {
  /** Workflow run as compensation after the main workflow fails. */
  workflowId: string;
  /** Restrict compensation to one error category; defaults to any failure. */
  when?: 'any' | WorkflowFailureCategory;
}

export interface Workflow {
  schemaVersion: typeof WORKFLOW_SCHEMA_VERSION;
  workflowId: string;
  name: string;
  description?: string;
  metadata?: WorkflowMetadata;
  variables?: Record<string, WorkflowVariable>;
  /** Optional compensation subflow executed after an uncaught failure. */
  onFailure?: WorkflowFailurePolicy;
  startNodeId?: string;
  nodes: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface NodeDefinition {
  type: string;
  category:
    | 'browser'
    | 'desktop'
    | 'mobile'
    | 'data'
    | 'file'
    | 'ocr'
    | 'logic'
    | 'integration'
    | 'human'
    | 'ai'
    | 'code';
  title: string;
  description: string;
  riskLevel: RiskLevel;
  paramsSchema: Record<string, unknown>;
}

function params(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return { type: 'object', additionalProperties: false, properties, required };
}

const TARGET_MAX_LENGTH = 500_000;

function str(maxLength = 500): Record<string, unknown> {
  return { type: 'string', minLength: 1, maxLength };
}

function optionalStr(maxLength = 500): Record<string, unknown> {
  return { type: 'string', maxLength };
}

function int(min = 0, max = 3600000): Record<string, unknown> {
  return { type: 'integer', minimum: min, maximum: max };
}

function bool(): Record<string, unknown> {
  return { type: 'boolean' };
}

function stringArray(minItems = 1): Record<string, unknown> {
  return {
    type: 'array',
    minItems,
    items: { type: 'string', minLength: 1 },
  };
}

function table(): Record<string, unknown> {
  return {
    type: 'array',
    items: { type: 'array', items: {} },
  };
}

export const NODE_DEFINITIONS: Record<string, NodeDefinition> = {
  'ocr.recognizeText': {
    type: 'ocr.recognizeText',
    category: 'ocr',
    title: '识别图片文字',
    description: '对截图或图片执行 OCR，输出识别到的文本。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        output: optionalStr(),
      },
      ['path'],
    ),
  },
  'ocr.matchImage': {
    type: 'ocr.matchImage',
    category: 'ocr',
    title: '匹配图片位置',
    description: '在大图中查找模板图片，输出匹配坐标和置信度。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        imagePath: str(2000),
        templatePath: str(2000),
        threshold: { type: 'number', minimum: 0.01, maximum: 1 },
        output: optionalStr(),
      },
      ['imagePath', 'templatePath'],
    ),
  },
  'ocr.readFields': {
    type: 'ocr.readFields',
    category: 'ocr',
    title: '识别图片字段',
    description: '对图片执行 OCR 并提取金额、日期、结果等结构化字段。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'browser.open': {
    type: 'browser.open',
    category: 'browser',
    title: '打开网页',
    description: '打开指定网址，可等待页面内容出现。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        url: str(2000),
        waitFor: optionalStr(),
        timeoutMs: int(),
      },
      ['url'],
    ),
  },
  'browser.newTab': {
    type: 'browser.newTab',
    category: 'browser',
    title: '打开新标签页',
    description: '新开一个标签页并切换到它，可同时打开网址。',
    riskLevel: 'low',
    paramsSchema: params({ url: optionalStr(2000), timeoutMs: int() }, []),
  },
  'browser.switchTab': {
    type: 'browser.switchTab',
    category: 'browser',
    title: '切换标签页',
    description: '按序号、网址或标题切换到已有标签页。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), timeoutMs: int() }, ['target']),
  },
  'browser.closeTab': {
    type: 'browser.closeTab',
    category: 'browser',
    title: '关闭标签页',
    description: '关闭当前或指定标签页。',
    riskLevel: 'low',
    paramsSchema: params({ target: optionalStr() }, []),
  },
  'browser.listTabs': {
    type: 'browser.listTabs',
    category: 'browser',
    title: '列出标签页',
    description: '列出当前浏览器的所有标签页，包含标题、网址和是否当前页。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200) }, []),
  },
  'browser.window': {
    type: 'browser.window',
    category: 'browser',
    title: '操作浏览器窗口',
    description: '聚焦、最小化、最大化、还原、移动、缩放、关闭自动化浏览器窗口或读取窗口信息。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: {
          enum: ['info', 'focus', 'minimize', 'maximize', 'restore', 'move', 'resize', 'close'],
        },
        x: int(0, 100000),
        y: int(0, 100000),
        width: int(1, 100000),
        height: int(1, 100000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'browser.consoleLogs': {
    type: 'browser.consoleLogs',
    category: 'browser',
    title: '读取控制台日志',
    description: '读取页面控制台日志和未捕获错误，可按类型筛选。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        clear: bool(),
        types: optionalStr(200),
        limit: int(1, 2000),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'browser.clipboard': {
    type: 'browser.clipboard',
    category: 'browser',
    title: '网页剪贴板',
    description: '读取或写入网页剪贴板。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['read', 'write'] },
        text: optionalStr(100000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'browser.viewport': {
    type: 'browser.viewport',
    category: 'browser',
    title: '设置页面尺寸',
    description: '设置网页可视区域宽高。',
    riskLevel: 'low',
    paramsSchema: params({ width: int(1, 10000), height: int(1, 10000) }, ['width', 'height']),
  },
  'browser.userAgent': {
    type: 'browser.userAgent',
    category: 'browser',
    title: '设置浏览器标识',
    description: '设置随后的请求和页面脚本使用的 User-Agent。',
    riskLevel: 'low',
    paramsSchema: params({ value: str(1000) }, ['value']),
  },
  'browser.httpAuth': {
    type: 'browser.httpAuth',
    category: 'browser',
    title: '配置 HTTP 认证',
    description: '为受 Basic/Digest 认证保护的网站设置账号密码，或清除认证。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        username: optionalStr(500),
        password: optionalStr(500),
        clear: bool(),
      },
      [],
    ),
  },
  'browser.close': {
    type: 'browser.close',
    category: 'browser',
    title: '关闭网页',
    description: '关闭当前任务启动的浏览器。',
    riskLevel: 'low',
    paramsSchema: params({}, []),
  },
  'browser.clickPopup': {
    type: 'browser.clickPopup',
    category: 'browser',
    title: '点击并切换到新窗口',
    description: '点击会打开新窗口的链接或按钮，并切换到新窗口。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), timeoutMs: int() }, ['target']),
  },
  'browser.switchFrame': {
    type: 'browser.switchFrame',
    category: 'browser',
    title: '切换 iframe',
    description: '进入页面里的 iframe，或回到主页面。',
    riskLevel: 'low',
    paramsSchema: params({ frame: optionalStr(), reset: bool() }, []),
  },
  'browser.dialog': {
    type: 'browser.dialog',
    category: 'browser',
    title: '弹窗处理',
    description: '设置后续弹出的 alert、confirm、prompt 如何处理。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['accept', 'dismiss'] },
        promptText: optionalStr(10000),
      },
      ['action'],
    ),
  },
  'browser.click': {
    type: 'browser.click',
    category: 'browser',
    title: '点击',
    description: '点击网页上的按钮、链接或控件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        button: { enum: ['left', 'right'] },
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'browser.clickAt': {
    type: 'browser.clickAt',
    category: 'browser',
    title: '按坐标点击',
    description: '按网页可视区域的像素坐标点击。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        x: int(0, 100000),
        y: int(0, 100000),
        button: { enum: ['left', 'right'] },
      },
      ['x', 'y'],
    ),
  },
  'browser.clickImage': {
    type: 'browser.clickImage',
    category: 'browser',
    title: '按图点击网页',
    description: '在网页截图中匹配模板图片并点击匹配位置。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        threshold: { type: 'number', minimum: 0.01, maximum: 1 },
      },
      ['path'],
    ),
  },
  'browser.type': {
    type: 'browser.type',
    category: 'browser',
    title: '填写',
    description: '在网页输入框中填写内容。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        value: str(10000),
        clear: bool(),
      },
      ['target', 'value'],
    ),
  },
  'browser.select': {
    type: 'browser.select',
    category: 'browser',
    title: '选择下拉项',
    description: '在网页下拉框中选择指定选项。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), value: str() }, ['target', 'value']),
  },
  'browser.download': {
    type: 'browser.download',
    category: 'browser',
    title: '下载文件',
    description: '触发下载并保存到指定目录。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        saveTo: str(1000),
        target: optionalStr(TARGET_MAX_LENGTH),
        timeoutMs: int(),
      },
      ['saveTo'],
    ),
  },
  'browser.upload': {
    type: 'browser.upload',
    category: 'browser',
    title: '上传文件',
    description: '选择本地文件并上传到网页。',
    riskLevel: 'medium',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), files: stringArray() }, [
      'target',
      'files',
    ]),
  },
  'browser.readTable': {
    type: 'browser.readTable',
    category: 'browser',
    title: '读取网页表格',
    description: '读取网页中的表格并输出为结构化数据。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), output: optionalStr() }, ['target']),
  },
  'browser.wait': {
    type: 'browser.wait',
    category: 'browser',
    title: '等待页面',
    description: '等待元素、文本或网络空闲。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        for: { enum: ['element', 'text', 'networkIdle'] },
        target: optionalStr(TARGET_MAX_LENGTH),
        text: optionalStr(),
        timeoutMs: int(),
      },
      ['for'],
    ),
  },
  'browser.waitUrl': {
    type: 'browser.waitUrl',
    category: 'browser',
    title: '等待网址变化',
    description: '等待页面跳转到指定网址或包含指定文字。',
    riskLevel: 'low',
    paramsSchema: params({ url: str(2000), timeoutMs: int() }, ['url']),
  },
  'browser.history': {
    type: 'browser.history',
    category: 'browser',
    title: '网页前进后退',
    description: '在浏览器历史中后退或前进。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['back', 'forward'] },
        steps: int(1, 20),
      },
      ['action'],
    ),
  },
  'browser.waitGone': {
    type: 'browser.waitGone',
    category: 'browser',
    title: '等待网页内容消失',
    description: '等待加载提示、弹窗或遮罩消失。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), timeoutMs: int() }, ['target']),
  },
  'browser.waitLoad': {
    type: 'browser.waitLoad',
    category: 'browser',
    title: '等待网页加载完成',
    description: '等待页面加载到网络空闲状态。',
    riskLevel: 'low',
    paramsSchema: params({ timeoutMs: int() }, []),
  },
  'browser.hover': {
    type: 'browser.hover',
    category: 'browser',
    title: '鼠标悬停',
    description: '把鼠标移到网页元素上，展开菜单或提示。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'browser.pressKey': {
    type: 'browser.pressKey',
    category: 'browser',
    title: '网页按键',
    description: '在页面或指定元素上按键，例如 Enter、Esc、Tab。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        key: str(100),
        target: optionalStr(TARGET_MAX_LENGTH),
        timeoutMs: int(),
      },
      ['key'],
    ),
  },
  'browser.scroll': {
    type: 'browser.scroll',
    category: 'browser',
    title: '滚动网页',
    description: '滚动到元素或按像素滚动页面。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: optionalStr(TARGET_MAX_LENGTH),
        delta: { type: 'integer', minimum: -100000, maximum: 100000 },
        timeoutMs: int(),
      },
      ['delta'],
    ),
  },
  'browser.extractText': {
    type: 'browser.extractText',
    category: 'browser',
    title: '读取网页文字',
    description: '读取网页元素上的可见文字并保存为变量。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        output: optionalStr(200),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'mobile.launch': {
    type: 'mobile.launch',
    category: 'mobile',
    title: '启动移动应用',
    description: '通过 ADB 启动 Android 应用。',
    riskLevel: 'low',
    paramsSchema: params({ packageName: str(200), device: optionalStr(200) }, ['packageName']),
  },
  'mobile.stop': {
    type: 'mobile.stop',
    category: 'mobile',
    title: '停止移动应用',
    description: '通过 ADB 强制停止 Android 应用。',
    riskLevel: 'low',
    paramsSchema: params({ packageName: str(200), device: optionalStr(200) }, ['packageName']),
  },
  'mobile.tap': {
    type: 'mobile.tap',
    category: 'mobile',
    title: '点击移动元素',
    description: '按 text/id/desc/class 选择器查找元素并点击中心点。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), device: optionalStr(200) }, ['target']),
  },
  'mobile.tapImage': {
    type: 'mobile.tapImage',
    category: 'mobile',
    title: '按图点击移动端',
    description: '在手机截图中匹配模板图片并点击匹配位置。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        threshold: { type: 'number', minimum: 0.01, maximum: 1 },
        device: optionalStr(200),
      },
      ['path'],
    ),
  },
  'mobile.tapAt': {
    type: 'mobile.tapAt',
    category: 'mobile',
    title: '点击移动坐标',
    description: '按设备像素坐标点击 Android 屏幕。',
    riskLevel: 'low',
    paramsSchema: params({ x: int(0, 100000), y: int(0, 100000), device: optionalStr(200) }, [
      'x',
      'y',
    ]),
  },
  'mobile.assert': {
    type: 'mobile.assert',
    category: 'mobile',
    title: '移动控件断言',
    description: '断言 Android 控件存在、消失、可见、可用、勾选或文字，不满足时按失败处理。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        kind: optionalStr(20),
        expected: optionalStr(2000),
        timeoutMs: int(),
        device: optionalStr(200),
      },
      ['target'],
    ),
  },
  'mobile.hierarchy': {
    type: 'mobile.hierarchy',
    category: 'mobile',
    title: '导出移动界面',
    description: '导出当前 Android 界面的控件树，可保存为 JSON 文件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: optionalStr(1000),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.permission': {
    type: 'mobile.permission',
    category: 'mobile',
    title: '移动应用权限',
    description: '查看、授予或撤销 Android 应用的运行时权限。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['grant', 'revoke', 'list'] },
        packageName: str(200),
        permission: optionalStr(200),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['action', 'packageName'],
    ),
  },
  'mobile.openSettings': {
    type: 'mobile.openSettings',
    category: 'mobile',
    title: '打开系统设置',
    description: '在 Android 设备上打开设置、WLAN、蓝牙、应用详情等系统页面。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        page: {
          enum: [
            'settings',
            'wifi',
            'bluetooth',
            'display',
            'sound',
            'battery',
            'apps',
            'app',
            'location',
            'developer',
            'notification',
          ],
        },
        packageName: optionalStr(200),
        device: optionalStr(200),
      },
      ['page'],
    ),
  },
  'mobile.appList': {
    type: 'mobile.appList',
    category: 'mobile',
    title: '列出应用',
    description: '列出设备上已安装的可启动应用，包含包名和应用名称。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        includeSystem: bool(),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.appInfo': {
    type: 'mobile.appInfo',
    category: 'mobile',
    title: '应用信息',
    description: '读取应用的版本、安装时间和数据目录。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        packageName: str(200),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['packageName'],
    ),
  },
  'mobile.startActivity': {
    type: 'mobile.startActivity',
    category: 'mobile',
    title: '启动应用页面',
    description: '按 Intent 动作或组件启动 Android 页面，可携带参数。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: optionalStr(500),
        component: optionalStr(500),
        data: optionalStr(2000),
        packageName: optionalStr(200),
        extras: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 100 },
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.rotate': {
    type: 'mobile.rotate',
    category: 'mobile',
    title: '旋转屏幕',
    description: '锁定 Android 屏幕方向：0 竖屏、1 横屏、2 反向竖屏、3 反向横屏。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        rotation: int(0, 3),
        device: optionalStr(200),
      },
      ['rotation'],
    ),
  },
  'mobile.deviceState': {
    type: 'mobile.deviceState',
    category: 'mobile',
    title: '读取设备状态',
    description: '读取电量、充电、飞行模式、屏幕、旋转、锁屏和分辨率。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.network': {
    type: 'mobile.network',
    category: 'mobile',
    title: '移动网络控制',
    description: '查看或开关 WLAN、移动数据和飞行模式。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: {
          enum: ['status', 'wifiOn', 'wifiOff', 'dataOn', 'dataOff', 'airplaneOn', 'airplaneOff'],
        },
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.brightness': {
    type: 'mobile.brightness',
    category: 'mobile',
    title: '屏幕亮度',
    description: '读取、设置屏幕亮度或开启自动亮度。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['get', 'set', 'auto'] },
        value: int(0, 255),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.screen': {
    type: 'mobile.screen',
    category: 'mobile',
    title: '屏幕与锁屏',
    description: '点亮、熄灭、解锁、锁定屏幕或读取当前状态。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['on', 'off', 'unlock', 'lock', 'status'] },
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.unlock': {
    type: 'mobile.unlock',
    category: 'mobile',
    title: '解锁屏幕',
    description: '点亮屏幕、关闭锁屏，可选输入 PIN 或密码后回车。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        code: optionalStr(100),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.location': {
    type: 'mobile.location',
    category: 'mobile',
    title: '模拟定位',
    description: '通过辅助应用设置或清除 GPS/网络模拟位置。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['set', 'clear'] },
        latitude: { type: 'number', minimum: -90, maximum: 90 },
        longitude: { type: 'number', minimum: -180, maximum: 180 },
        accuracy: { type: 'number', minimum: 1, maximum: 10000 },
        device: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.contacts': {
    type: 'mobile.contacts',
    category: 'mobile',
    title: '读取联系人',
    description: '读取设备联系人姓名和电话号码。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        limit: int(1, 5000),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.phone': {
    type: 'mobile.phone',
    category: 'mobile',
    title: '电话与短信',
    description: '打开拨号盘、直接拨号或打开短信编辑页。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['dial', 'call', 'sms'] },
        number: str(50),
        text: optionalStr(2000),
        device: optionalStr(200),
      },
      ['action', 'number'],
    ),
  },
  'mobile.networkInfo': {
    type: 'mobile.networkInfo',
    category: 'mobile',
    title: '移动网络信息',
    description: '读取 WLAN IP、网关、SSID、运营商和 SIM 状态。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200), device: optionalStr(200) }, []),
  },
  'mobile.calendar': {
    type: 'mobile.calendar',
    category: 'mobile',
    title: '读取日历',
    description: '读取设备日历事件标题、开始时间和结束时间。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        limit: int(1, 5000),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.performance': {
    type: 'mobile.performance',
    category: 'mobile',
    title: '移动性能指标',
    description: '读取 CPU、内存、渲染帧和存储指标。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        packageName: optionalStr(200),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.notificationSend': {
    type: 'mobile.notificationSend',
    category: 'mobile',
    title: '发送通知',
    description: '在设备上发布一条测试通知。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        title: str(200),
        text: str(2000),
        tag: optionalStr(100),
        device: optionalStr(200),
      },
      ['title', 'text'],
    ),
  },
  'mobile.wireless': {
    type: 'mobile.wireless',
    category: 'mobile',
    title: '无线调试',
    description: '配对、连接或断开无线 ADB 设备。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['pair', 'connect', 'disconnect'] },
        address: optionalStr(200),
        pairingCode: optionalStr(20),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.notificationClick': {
    type: 'mobile.notificationClick',
    category: 'mobile',
    title: '点击通知',
    description: '打开通知栏，按文字查找通知并点击。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        text: optionalStr(500),
        close: bool(),
        timeoutMs: int(),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.emulator': {
    type: 'mobile.emulator',
    category: 'mobile',
    title: '管理模拟器',
    description: '列出、启动或关闭 Android 模拟器。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['list', 'start', 'stop'] },
        avd: optionalStr(200),
        serial: optionalStr(200),
        noWindow: bool(),
        coldBoot: bool(),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'mobile.webviewDebug': {
    type: 'mobile.webviewDebug',
    category: 'mobile',
    title: 'WebView 调试与网页操作',
    description: '转发 WebView 调试端口，或通过 CDP 执行 DOM 点击、读文本和等待。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        port: int(1024, 65535),
        packageName: optionalStr(200),
        action: { enum: ['forward', 'click', 'text', 'wait', 'eval', 'url', 'title'] },
        target: optionalStr(2000),
        timeoutMs: int(),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.systemDialog': {
    type: 'mobile.systemDialog',
    category: 'mobile',
    title: '处理 Android 系统弹窗',
    description: '等待并允许、拒绝或仅等待系统权限、生物识别等弹窗，可指定按钮文字。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['accept', 'dismiss', 'wait'] },
        text: optionalStr(500),
        timeoutMs: int(100, 120000),
        device: optionalStr(200),
      },
      [],
    ),
  },
  'mobile.swipe': {
    type: 'mobile.swipe',
    category: 'mobile',
    title: '滑动移动屏幕',
    description: '从起点滑动到终点。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        fromX: int(0, 100000),
        fromY: int(0, 100000),
        toX: int(0, 100000),
        toY: int(0, 100000),
        durationMs: int(50, 10000),
        device: optionalStr(200),
      },
      ['fromX', 'fromY', 'toX', 'toY'],
    ),
  },
  'mobile.input': {
    type: 'mobile.input',
    category: 'mobile',
    title: '输入移动文字',
    description: '向指定输入框或当前焦点输入文字。',
    riskLevel: 'low',
    paramsSchema: params({ target: optionalStr(), text: str(2000), device: optionalStr(200) }, [
      'text',
    ]),
  },
  'mobile.key': {
    type: 'mobile.key',
    category: 'mobile',
    title: '移动系统按键',
    description: '发送返回、Home、回车或最近任务按键。',
    riskLevel: 'low',
    paramsSchema: params(
      { key: { enum: ['back', 'home', 'enter', 'recents'] }, device: optionalStr(200) },
      ['key'],
    ),
  },
  'mobile.waitText': {
    type: 'mobile.waitText',
    category: 'mobile',
    title: '等待移动文字',
    description: '轮询 UI 层级，等待指定文字出现。',
    riskLevel: 'low',
    paramsSchema: params({ text: str(500), timeoutMs: int(), device: optionalStr(200) }, ['text']),
  },
  'mobile.screenshot': {
    type: 'mobile.screenshot',
    category: 'mobile',
    title: '移动截图',
    description: '截取当前 Android 屏幕并保存为 PNG。',
    riskLevel: 'low',
    paramsSchema: params({ path: str(2000), device: optionalStr(200) }, ['path']),
  },
  'mobile.install': {
    type: 'mobile.install',
    category: 'mobile',
    title: '安装移动应用',
    description: '通过 ADB 安装本机 APK，可选择覆盖安装。',
    riskLevel: 'medium',
    paramsSchema: params({ apkPath: str(2000), reinstall: bool(), device: optionalStr(200) }, [
      'apkPath',
    ]),
  },
  'mobile.uninstall': {
    type: 'mobile.uninstall',
    category: 'mobile',
    title: '卸载移动应用',
    description: '通过 ADB 卸载设备上的应用。',
    riskLevel: 'medium',
    paramsSchema: params({ packageName: str(200), device: optionalStr(200) }, ['packageName']),
  },
  'mobile.clearApp': {
    type: 'mobile.clearApp',
    category: 'mobile',
    title: '清空移动应用数据',
    description: '清除应用的本地数据与登录状态。',
    riskLevel: 'medium',
    paramsSchema: params({ packageName: str(200), device: optionalStr(200) }, ['packageName']),
  },
  'mobile.pushFile': {
    type: 'mobile.pushFile',
    category: 'mobile',
    title: '推送文件到手机',
    description: '把本机文件复制到 Android 设备。',
    riskLevel: 'low',
    paramsSchema: params(
      { localPath: str(2000), remotePath: str(2000), device: optionalStr(200) },
      ['localPath', 'remotePath'],
    ),
  },
  'mobile.pullFile': {
    type: 'mobile.pullFile',
    category: 'mobile',
    title: '从手机拉取文件',
    description: '把 Android 设备上的文件复制到本机。',
    riskLevel: 'low',
    paramsSchema: params(
      { remotePath: str(2000), localPath: str(2000), device: optionalStr(200) },
      ['remotePath', 'localPath'],
    ),
  },
  'mobile.longPress': {
    type: 'mobile.longPress',
    category: 'mobile',
    title: '长按移动元素',
    description: '按选择器查找元素并长按指定时长。',
    riskLevel: 'low',
    paramsSchema: params(
      { target: str(TARGET_MAX_LENGTH), durationMs: int(400, 10000), device: optionalStr(200) },
      ['target'],
    ),
  },
  'mobile.doubleTap': {
    type: 'mobile.doubleTap',
    category: 'mobile',
    title: '双击移动元素',
    description: '按选择器查找元素并双击。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), device: optionalStr(200) }, ['target']),
  },
  'mobile.longPressAt': {
    type: 'mobile.longPressAt',
    category: 'mobile',
    title: '长按移动坐标',
    description: '按设备像素坐标长按 Android 屏幕。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        x: int(0, 100000),
        y: int(0, 100000),
        durationMs: int(400, 10000),
        device: optionalStr(200),
      },
      ['x', 'y'],
    ),
  },
  'mobile.doubleTapAt': {
    type: 'mobile.doubleTapAt',
    category: 'mobile',
    title: '双击移动坐标',
    description: '按设备像素坐标双击 Android 屏幕。',
    riskLevel: 'low',
    paramsSchema: params({ x: int(0, 100000), y: int(0, 100000), device: optionalStr(200) }, [
      'x',
      'y',
    ]),
  },
  'mobile.drag': {
    type: 'mobile.drag',
    category: 'mobile',
    title: '拖拽移动屏幕',
    description: '按住起点拖拽到终点，适合排序和拖动控件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        fromX: int(0, 100000),
        fromY: int(0, 100000),
        toX: int(0, 100000),
        toY: int(0, 100000),
        durationMs: int(100, 10000),
        device: optionalStr(200),
      },
      ['fromX', 'fromY', 'toX', 'toY'],
    ),
  },
  'mobile.scrollTo': {
    type: 'mobile.scrollTo',
    category: 'mobile',
    title: '滚动到移动元素',
    description: '反复滑动屏幕，直到目标元素出现。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        direction: { enum: ['up', 'down'] },
        maxSwipes: int(1, 50),
        device: optionalStr(200),
      },
      ['target'],
    ),
  },
  'mobile.screenRecord': {
    type: 'mobile.screenRecord',
    category: 'mobile',
    title: '录制手机屏幕',
    description: '录制指定秒数的屏幕视频并保存到本机。',
    riskLevel: 'low',
    paramsSchema: params({ seconds: int(1, 180), path: str(2000), device: optionalStr(200) }, [
      'path',
    ]),
  },
  'mobile.notification': {
    type: 'mobile.notification',
    category: 'mobile',
    title: '移动通知栏',
    description: '展开或收起 Android 通知栏。',
    riskLevel: 'low',
    paramsSchema: params({ action: { enum: ['open', 'close'] }, device: optionalStr(200) }, [
      'action',
    ]),
  },
  'mobile.pinch': {
    type: 'mobile.pinch',
    category: 'mobile',
    title: '双指缩放',
    description: '以屏幕坐标为中心双指放大或缩小。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        x: int(0, 100000),
        y: int(0, 100000),
        scale: { type: 'number', minimum: 0.1, maximum: 5 },
        durationMs: int(100, 10000),
        device: optionalStr(200),
      },
      ['x', 'y'],
    ),
  },
  'mobile.openUrl': {
    type: 'mobile.openUrl',
    category: 'mobile',
    title: '打开移动深链',
    description: '通过 Android Intent 打开网址或应用深链。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        url: str(4000),
        packageName: optionalStr(200),
        device: optionalStr(200),
      },
      ['url'],
    ),
  },
  'mobile.shell': {
    type: 'mobile.shell',
    category: 'mobile',
    title: '执行移动 Shell',
    description: '在 Android 设备上执行 shell 命令并保存输出。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        command: str(10000),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['command'],
    ),
  },
  'mobile.currentApp': {
    type: 'mobile.currentApp',
    category: 'mobile',
    title: '读取当前移动应用',
    description: '读取前台应用的包名和 Activity。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200), device: optionalStr(200) }, []),
  },
  'mobile.notifications': {
    type: 'mobile.notifications',
    category: 'mobile',
    title: '读取移动通知',
    description: '读取 Android 通知列表的包名、标题和正文。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200), device: optionalStr(200) }, []),
  },
  'mobile.clipboard': {
    type: 'mobile.clipboard',
    category: 'mobile',
    title: '移动剪贴板',
    description: '读取或写入 Android 剪贴板文本。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['read', 'write'] },
        text: optionalStr(100000),
        output: optionalStr(200),
        device: optionalStr(200),
      },
      ['action'],
    ),
  },
  'browser.evaluate': {
    type: 'browser.evaluate',
    category: 'browser',
    title: '执行网页脚本',
    description: '在页面上下文执行 JavaScript 表达式，并把结果保存为变量。',
    riskLevel: 'medium',
    paramsSchema: params({ script: str(20000), output: optionalStr(200) }, ['script']),
  },
  'browser.performance': {
    type: 'browser.performance',
    category: 'browser',
    title: '读取页面性能',
    description: '读取导航耗时、资源大小、DOM 节点数和 JS 堆使用量。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200) }, []),
  },
  'browser.cdp': {
    type: 'browser.cdp',
    category: 'browser',
    title: '执行 CDP 命令',
    description: '向当前页面发送 Chrome DevTools Protocol 命令，作为高级兜底能力。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        method: str(200),
        params: { type: 'object' },
        output: optionalStr(200),
      },
      ['method'],
    ),
  },
  'browser.accessibility': {
    type: 'browser.accessibility',
    category: 'browser',
    title: '读取无障碍树',
    description: '读取页面或指定元素的无障碍树快照，便于断言或交给 AI 分析。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        root: optionalStr(TARGET_MAX_LENGTH),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'browser.waitForFunction': {
    type: 'browser.waitForFunction',
    category: 'browser',
    title: '等待脚本条件',
    description: '反复执行 JavaScript 表达式，直到返回真值或超时。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        script: str(20000),
        timeoutMs: int(),
        pollingMs: int(20, 60000),
        output: optionalStr(200),
      },
      ['script'],
    ),
  },
  'browser.waitResponse': {
    type: 'browser.waitResponse',
    category: 'browser',
    title: '等待接口响应',
    description: '等待匹配的 XHR/fetch 响应，并把响应体保存为变量。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        url: optionalStr(2000),
        method: optionalStr(20),
        status: int(100, 599),
        output: optionalStr(200),
        timeoutMs: int(),
      },
      ['url'],
    ),
  },
  'browser.savePage': {
    type: 'browser.savePage',
    category: 'browser',
    title: '导出页面 PDF/HTML',
    description: '把当前页面或指定元素导出为 PDF 或 HTML 文件。',
    riskLevel: 'low',
    paramsSchema: params(
      { path: str(2000), format: optionalStr(10), target: optionalStr(TARGET_MAX_LENGTH) },
      ['path'],
    ),
  },
  'browser.assert': {
    type: 'browser.assert',
    category: 'browser',
    title: '网页断言',
    description: '断言元素存在、数量、文字或属性，不满足时按失败处理。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        kind: optionalStr(20),
        expected: optionalStr(2000),
        attribute: optionalStr(100),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'browser.attribute': {
    type: 'browser.attribute',
    category: 'browser',
    title: '读取网页属性/链接',
    description: '读取网页元素的链接、图片地址、值或 HTML 属性。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        attribute: optionalStr(100),
        output: optionalStr(200),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'browser.refresh': {
    type: 'browser.refresh',
    category: 'browser',
    title: '刷新网页',
    description: '重新加载当前网页。',
    riskLevel: 'low',
    paramsSchema: params({ timeoutMs: int() }, []),
  },
  'browser.rightClick': {
    type: 'browser.rightClick',
    category: 'browser',
    title: '网页右键点击',
    description: '在网页元素上点击鼠标右键。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), timeoutMs: int() }, ['target']),
  },
  'browser.drag': {
    type: 'browser.drag',
    category: 'browser',
    title: '网页拖拽',
    description: '把一个网页元素拖到另一个元素。',
    riskLevel: 'low',
    paramsSchema: params(
      { source: str(TARGET_MAX_LENGTH), target: str(TARGET_MAX_LENGTH), timeoutMs: int() },
      ['source', 'target'],
    ),
  },
  'browser.screenshot': {
    type: 'browser.screenshot',
    category: 'browser',
    title: '网页截图',
    description: '截取整页、可视区域或指定元素。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        target: optionalStr(TARGET_MAX_LENGTH),
        fullPage: bool(),
      },
      ['path'],
    ),
  },
  'browser.fillDate': {
    type: 'browser.fillDate',
    category: 'browser',
    title: '填写日期',
    description: '在日期输入框中填写日期。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), value: str(100) }, ['target', 'value']),
  },
  'browser.cookie': {
    type: 'browser.cookie',
    category: 'browser',
    title: '网页 Cookie',
    description: '读取、写入或清空当前浏览器的 Cookie。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['get', 'set', 'clear', 'export', 'import'] },
        name: optionalStr(200),
        value: optionalStr(4000),
        url: optionalStr(2000),
        path: optionalStr(2000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'browser.storage': {
    type: 'browser.storage',
    category: 'browser',
    title: '网页存储',
    description: '读取、写入、删除、清空或导出 localStorage / sessionStorage。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: { enum: ['get', 'set', 'remove', 'clear', 'export'] },
        scope: { enum: ['local', 'session'] },
        key: optionalStr(500),
        value: {},
        path: optionalStr(2000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'browser.route': {
    type: 'browser.route',
    category: 'browser',
    title: '拦截网页请求',
    description: '按网址拦截请求，返回模拟响应、阻止请求或追加请求头。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        url: str(2000),
        action: { enum: ['mock', 'block', 'headers'] },
        method: optionalStr(20),
        status: int(100, 599),
        body: optionalStr(1_000_000),
        contentType: optionalStr(200),
        headers: optionalStr(10000),
        priority: int(0, 100),
        times: int(1, 10000),
      },
      ['url', 'action'],
    ),
  },
  'browser.clearRoutes': {
    type: 'browser.clearRoutes',
    category: 'browser',
    title: '清除请求拦截',
    description: '移除当前任务设置的所有请求拦截规则。',
    riskLevel: 'low',
    paramsSchema: params({}, []),
  },
  'browser.waitDownload': {
    type: 'browser.waitDownload',
    category: 'browser',
    title: '等待网页下载',
    description: '等待浏览器下载完成并保存到本机，可先点击下载按钮。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        target: optionalStr(TARGET_MAX_LENGTH),
        timeoutMs: int(1000, 600000),
      },
      ['path'],
    ),
  },
  'browser.modifyRequest': {
    type: 'browser.modifyRequest',
    category: 'browser',
    title: '修改网页请求',
    description: '按网址匹配请求，改写请求头或请求体后继续发送。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        url: str(2000),
        method: optionalStr(20),
        headers: optionalStr(10000),
        body: optionalStr(1_000_000),
        priority: int(0, 100),
      },
      ['url'],
    ),
  },
  'browser.exportHar': {
    type: 'browser.exportHar',
    category: 'browser',
    title: '导出网页 HAR',
    description: '导出当前页面的网络请求 HAR 文件。',
    riskLevel: 'low',
    paramsSchema: params({ path: str(2000) }, ['path']),
  },
  'browser.trace': {
    type: 'browser.trace',
    category: 'browser',
    title: '浏览器操作追踪',
    description: '开始或停止 Playwright Trace，保存可回放的完整操作记录。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['start', 'stop'] },
        path: optionalStr(2000),
      },
      ['action'],
    ),
  },
  'browser.permissions': {
    type: 'browser.permissions',
    category: 'browser',
    title: '网页权限',
    description: '授予或清空浏览器的地理位置、摄像头、麦克风等权限。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['grant', 'clear'] },
        permissions: {
          type: 'array',
          items: {
            enum: [
              'geolocation',
              'notifications',
              'camera',
              'microphone',
              'clipboard-read',
              'clipboard-write',
            ],
          },
        },
        origin: optionalStr(2000),
      },
      ['action'],
    ),
  },
  'browser.geolocation': {
    type: 'browser.geolocation',
    category: 'browser',
    title: '网页地理位置',
    description: '设置浏览器地理位置并自动授予定位权限。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        latitude: { type: 'number', minimum: -90, maximum: 90 },
        longitude: { type: 'number', minimum: -180, maximum: 180 },
        accuracy: int(0, 100000),
      },
      ['latitude', 'longitude'],
    ),
  },
  'browser.waitWebSocket': {
    type: 'browser.waitWebSocket',
    category: 'browser',
    title: '等待 WebSocket 消息',
    description: '等待匹配的 WebSocket 发送或接收帧，并保存内容。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        url: optionalStr(2000),
        direction: { enum: ['received', 'sent'] },
        text: optionalStr(2000),
        timeoutMs: int(1000, 600000),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'browser.clientCert': {
    type: 'browser.clientCert',
    category: 'browser',
    title: '客户端证书',
    description: '为指定来源配置客户端证书，需在任务启动浏览器时生效。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        origin: str(2000),
        certPath: optionalStr(2000),
        keyPath: optionalStr(2000),
        pfxPath: optionalStr(2000),
        passphrase: optionalStr(2000),
      },
      ['origin'],
    ),
  },
  'desktop.listWindows': {
    type: 'desktop.listWindows',
    category: 'desktop',
    title: '列出窗口',
    description: '列出当前桌面窗口，可输出为表格。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        filter: optionalStr(200),
        className: optionalStr(200),
        processId: int(1, 2147483647),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'desktop.listControls': {
    type: 'desktop.listControls',
    category: 'desktop',
    title: '列出窗口控件',
    description: '列出窗口内的控件，帮助定位按钮、输入框和表格。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        window: optionalStr(),
        maxItems: int(1, 5000),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'desktop.waitWindow': {
    type: 'desktop.waitWindow',
    category: 'desktop',
    title: '等待窗口出现或消失',
    description: '按标题等待窗口出现或关闭。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        title: optionalStr(),
        titleRe: optionalStr(),
        state: { enum: ['appears', 'disappears'] },
        timeoutMs: int(),
      },
      ['state'],
    ),
  },
  'desktop.moveMouse': {
    type: 'desktop.moveMouse',
    category: 'desktop',
    title: '移动鼠标',
    description: '把鼠标移动到控件中心或指定屏幕坐标。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: optionalStr(TARGET_MAX_LENGTH),
        x: { type: 'number' },
        y: { type: 'number' },
        window: optionalStr(),
      },
      [],
    ),
  },
  'desktop.waitImage': {
    type: 'desktop.waitImage',
    category: 'desktop',
    title: '等待桌面图像',
    description: '轮询桌面截图，等待模板图像出现或消失，适合无 UIA 的软件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        template: str(TARGET_MAX_LENGTH),
        state: { enum: ['appear', 'disappear'] },
        timeoutMs: int(),
        threshold: { type: 'number', minimum: 0, maximum: 1 },
      },
      ['template'],
    ),
  },
  'desktop.waitIdle': {
    type: 'desktop.waitIdle',
    category: 'desktop',
    title: '等待界面空闲',
    description: '等待窗口内容稳定一段时间后继续。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        window: optionalStr(),
        timeoutMs: int(),
        stableMs: int(100, 60000),
      },
      [],
    ),
  },
  'desktop.fileDialog': {
    type: 'desktop.fileDialog',
    category: 'desktop',
    title: '处理文件对话框',
    description: '在打开/保存文件对话框中填写路径并确认。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        mode: { enum: ['open', 'save'] },
        window: optionalStr(),
      },
      ['path'],
    ),
  },
  'desktop.process': {
    type: 'desktop.process',
    category: 'desktop',
    title: '启动、运行或结束进程',
    description: '启动本地程序、运行外部工具并等待结果、等待退出、结束进程或列出进程。',
    riskLevel: 'high',
    paramsSchema: {
      ...params(
        {
          action: { enum: ['start', 'run', 'stop', 'wait', 'list'] },
          target: optionalStr(1000),
          args: optionalStr(2000),
          env: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 100 },
          cwd: optionalStr(2000),
          filter: optionalStr(500),
          maxItems: int(1, 10000),
          timeoutMs: int(),
          expectPath: optionalStr(1000),
          failOnExit: bool(),
          output: optionalStr(200),
        },
        ['action'],
      ),
      anyOf: [{ required: ['target'] }, { properties: { action: { const: 'list' } } }],
    },
  },
  'desktop.clickText': {
    type: 'desktop.clickText',
    category: 'desktop',
    title: '识别文字并点击',
    description: '控件找不到时截屏识别文字，再按坐标点击。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        text: str(500),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['text'],
    ),
  },
  'desktop.select': {
    type: 'desktop.select',
    category: 'desktop',
    title: '选择下拉项或列表项',
    description: '在 Windows 软件的下拉框或列表中选择一项。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        value: str(500),
        window: optionalStr(),
      },
      ['target', 'value'],
    ),
  },
  'desktop.toggle': {
    type: 'desktop.toggle',
    category: 'desktop',
    title: '勾选或取消勾选',
    description: '勾选、取消勾选复选框或单选项。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        checked: bool(),
        window: optionalStr(),
      },
      ['target', 'checked'],
    ),
  },
  'desktop.tree': {
    type: 'desktop.tree',
    category: 'desktop',
    title: '展开或折叠树节点',
    description: '展开或折叠 Windows 软件中的树形节点。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        expanded: bool(),
        window: optionalStr(),
      },
      ['target', 'expanded'],
    ),
  },
  'desktop.waitGone': {
    type: 'desktop.waitGone',
    category: 'desktop',
    title: '等待控件消失',
    description: '等待加载框、提示框或控件从窗口里消失。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.hover': {
    type: 'desktop.hover',
    category: 'desktop',
    title: '鼠标悬停控件',
    description: '把鼠标移动到 Windows 控件上。',
    riskLevel: 'low',
    paramsSchema: params({ target: str(TARGET_MAX_LENGTH), window: optionalStr() }, ['target']),
  },
  'desktop.screenshot': {
    type: 'desktop.screenshot',
    category: 'desktop',
    title: '桌面截图',
    description: '截取整个桌面、某个窗口、控件或指定区域。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        target: optionalStr(TARGET_MAX_LENGTH),
        window: optionalStr(),
        region: optionalStr(100),
      },
      ['path'],
    ),
  },
  'desktop.readTable': {
    type: 'desktop.readTable',
    category: 'desktop',
    title: '读取软件表格',
    description: '读取 Windows 软件里的列表或表格并输出为表格数据。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        output: optionalStr(200),
        maxRows: int(1, 10000),
      },
      ['target'],
    ),
  },
  'desktop.waitFor': {
    type: 'desktop.waitFor',
    category: 'desktop',
    title: '等待控件出现',
    description: '等待 Windows 控件出现并可见。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.clipboard': {
    type: 'desktop.clipboard',
    category: 'desktop',
    title: '剪贴板',
    description: '读取或写入 Windows 剪贴板文字。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['read', 'write', 'clear'] },
        value: optionalStr(100000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'desktop.assert': {
    type: 'desktop.assert',
    category: 'desktop',
    title: '桌面控件断言',
    description: '断言控件存在、可用、可见、勾选状态或文字，不满足时按失败处理。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        kind: optionalStr(20),
        expected: optionalStr(2000),
        window: optionalStr(500),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.readText': {
    type: 'desktop.readText',
    category: 'desktop',
    title: '读取窗口文字',
    description: '读取 Windows 控件上的文字并保存为变量。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        output: optionalStr(200),
      },
      ['target'],
    ),
  },
  'desktop.click': {
    type: 'desktop.click',
    category: 'desktop',
    title: '点击窗口控件',
    description: '点击 Windows 窗口中的按钮或控件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.clickAt': {
    type: 'desktop.clickAt',
    category: 'desktop',
    title: '按坐标点击桌面',
    description: '按屏幕像素坐标点击桌面，可指定左键或右键。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        x: int(0, 100000),
        y: int(0, 100000),
        button: { enum: ['left', 'right'] },
      },
      ['x', 'y'],
    ),
  },
  'desktop.screenInfo': {
    type: 'desktop.screenInfo',
    category: 'desktop',
    title: '读取屏幕信息',
    description: '读取 DPI、缩放比例、虚拟屏幕范围和显示器数量。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200) }, []),
  },
  'desktop.tray': {
    type: 'desktop.tray',
    category: 'desktop',
    title: '系统托盘图标',
    description: '枚举 Windows 系统托盘/任务栏按钮，或按名称点击图标。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: { enum: ['list', 'click'] },
        name: optionalStr(200),
        output: optionalStr(200),
      },
      [],
    ),
  },
  'desktop.system': {
    type: 'desktop.system',
    category: 'desktop',
    title: '系统操作',
    description: '锁定电脑、静音、调节音量、关闭显示器、显示桌面或打开任务管理器。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        action: {
          enum: [
            'lock',
            'mute',
            'volumeUp',
            'volumeDown',
            'screenOff',
            'showDesktop',
            'taskManager',
          ],
        },
        times: int(1, 50),
      },
      ['action'],
    ),
  },
  'desktop.environment': {
    type: 'desktop.environment',
    category: 'desktop',
    title: '系统环境信息',
    description: '读取操作系统、CPU、内存、磁盘、用户和运行时长。',
    riskLevel: 'low',
    paramsSchema: params({ output: optionalStr(200) }, []),
  },
  'desktop.power': {
    type: 'desktop.power',
    category: 'desktop',
    title: '电源管理',
    description: '让电脑睡眠、休眠、关机、重启或取消关机。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        action: { enum: ['sleep', 'hibernate', 'shutdown', 'restart', 'abort'] },
        delaySeconds: int(0, 86400),
        force: bool(),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'desktop.scheduledTask': {
    type: 'desktop.scheduledTask',
    category: 'desktop',
    title: '计划任务',
    description: '列出、查看、运行、启用、禁用、创建或删除 Windows 计划任务。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        action: { enum: ['list', 'status', 'run', 'enable', 'disable', 'create', 'delete'] },
        name: optionalStr(300),
        filter: optionalStr(300),
        command: optionalStr(2000),
        arguments: optionalStr(2000),
        startTime: optionalStr(20),
        maxItems: int(1, 10000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'desktop.registry': {
    type: 'desktop.registry',
    category: 'desktop',
    title: '注册表操作',
    description: '读取、写入、删除注册表值，或列出键下的值和子键。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        action: { enum: ['read', 'write', 'delete', 'list'] },
        hive: { enum: ['HKCU', 'HKLM', 'HKCR', 'HKU', 'HKCC'] },
        key: str(2000),
        name: optionalStr(500),
        value: optionalStr(100000),
        valueType: { enum: ['string', 'expandString', 'dword', 'qword', 'multiString'] },
        output: optionalStr(200),
      },
      ['action', 'key'],
    ),
  },
  'desktop.service': {
    type: 'desktop.service',
    category: 'desktop',
    title: 'Windows 服务',
    description: '列出、查看、启动、停止或重启 Windows 服务。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        action: { enum: ['list', 'status', 'start', 'stop', 'restart'] },
        name: optionalStr(300),
        filter: optionalStr(300),
        maxItems: int(1, 10000),
        output: optionalStr(200),
      },
      ['action'],
    ),
  },
  'desktop.windowInfo': {
    type: 'desktop.windowInfo',
    category: 'desktop',
    title: '读取窗口信息',
    description: '读取窗口标题、位置、大小、状态和进程 ID。',
    riskLevel: 'low',
    paramsSchema: params({ window: str(500), output: optionalStr(200) }, ['window']),
  },
  'desktop.clickImage': {
    type: 'desktop.clickImage',
    category: 'desktop',
    title: '按图点击桌面',
    description: '在桌面或窗口截图中匹配模板图片并点击匹配位置。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(2000),
        window: optionalStr(),
        threshold: { type: 'number', minimum: 0.01, maximum: 1 },
      },
      ['path'],
    ),
  },
  'desktop.type': {
    type: 'desktop.type',
    category: 'desktop',
    title: '输入文字',
    description: '向 Windows 窗口中的输入框输入文字。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        value: str(10000),
        window: optionalStr(),
      },
      ['target', 'value'],
    ),
  },
  'desktop.doubleClick': {
    type: 'desktop.doubleClick',
    category: 'desktop',
    title: '双击窗口控件',
    description: '双击 Windows 窗口中的文件、按钮或控件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.rightClick': {
    type: 'desktop.rightClick',
    category: 'desktop',
    title: '右键点击窗口控件',
    description: '在 Windows 窗口控件上点击鼠标右键。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['target'],
    ),
  },
  'desktop.scroll': {
    type: 'desktop.scroll',
    category: 'desktop',
    title: '滚动窗口',
    description: '在 Windows 窗口或控件上滚动鼠标滚轮。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: optionalStr(TARGET_MAX_LENGTH),
        window: optionalStr(),
        delta: { type: 'integer', minimum: -10000, maximum: 10000 },
      },
      ['delta'],
    ),
  },
  'desktop.drag': {
    type: 'desktop.drag',
    category: 'desktop',
    title: '拖动窗口控件',
    description: '按住 Windows 控件并拖动指定距离。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        target: str(TARGET_MAX_LENGTH),
        window: optionalStr(),
        dx: { type: 'integer', minimum: -10000, maximum: 10000 },
        dy: { type: 'integer', minimum: -10000, maximum: 10000 },
      },
      ['target', 'dx', 'dy'],
    ),
  },
  'desktop.launchApp': {
    type: 'desktop.launchApp',
    category: 'desktop',
    title: '启动桌面应用',
    description: '从开始菜单应用列表中选择并启动软件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(2000),
      },
      ['path'],
    ),
  },
  'desktop.open': {
    type: 'desktop.open',
    category: 'desktop',
    title: '打开文件或文件夹',
    description: '用 Windows 默认程序打开文件，或用资源管理器打开文件夹。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
      },
      ['path'],
    ),
  },
  'desktop.keys': {
    type: 'desktop.keys',
    category: 'desktop',
    title: '发送快捷键',
    description:
      '向 Windows 窗口发送快捷键组合，例如 Ctrl+S 或 Enter；没有 UIA 控件时也可输入普通文字。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        keys: str(200),
        window: optionalStr(),
        timeoutMs: int(),
      },
      ['keys'],
    ),
  },
  'desktop.window': {
    type: 'desktop.window',
    category: 'desktop',
    title: '窗口操作',
    description: '聚焦、等待或关闭窗口。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        action: {
          enum: ['focus', 'wait', 'close', 'maximize', 'minimize', 'restore', 'move', 'resize'],
        },
        title: optionalStr(),
        x: int(0, 100000),
        y: int(0, 100000),
        width: int(1, 100000),
        height: int(1, 100000),
        timeoutMs: int(),
      },
      ['action'],
    ),
  },
  'data.excel.read': {
    type: 'data.excel.read',
    category: 'data',
    title: '读取 Excel',
    description: '读取 Excel 工作表或区域。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        sheet: optionalStr(200),
        range: optionalStr(100),
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'data.excel.write': {
    type: 'data.excel.write',
    category: 'data',
    title: '写入 Excel',
    description: '把数据写入 Excel 工作表，可能覆盖已有内容。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        sheet: optionalStr(200),
        range: optionalStr(100),
        values: {
          anyOf: [
            table(),
            {
              type: 'string',
              pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$',
            },
          ],
        },
      },
      ['path'],
    ),
  },
  'data.excel.append': {
    type: 'data.excel.append',
    category: 'data',
    title: '追加到 Excel',
    description: '把表格数据追加到已有 Excel 的末尾。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        sheet: optionalStr(200),
        values: {
          anyOf: [
            table(),
            {
              type: 'string',
              pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$',
            },
          ],
        },
      },
      ['path', 'values'],
    ),
  },
  'data.excel.saveAs': {
    type: 'data.excel.saveAs',
    category: 'data',
    title: 'Excel 另存为',
    description: '把 Excel 文件另存到新位置，保留原文件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        saveTo: str(1000),
        overwrite: bool(),
      },
      ['path', 'saveTo'],
    ),
  },
  'data.excel.create': {
    type: 'data.excel.create',
    category: 'data',
    title: '创建多表 Excel',
    description: '用多个工作表的数据创建新的 Excel 文件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        sheets: { type: 'object' },
      },
      ['path', 'sheets'],
    ),
  },
  'data.excel.format': {
    type: 'data.excel.format',
    category: 'data',
    title: '设置 Excel 格式',
    description: '设置单元格区域的数字格式、加粗、填充色和字体色。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        sheet: optionalStr(200),
        range: str(100),
        numberFormat: optionalStr(100),
        bold: bool(),
        fillColor: optionalStr(20),
        fontColor: optionalStr(20),
      },
      ['path', 'range'],
    ),
  },
  'data.excel.template': {
    type: 'data.excel.template',
    category: 'data',
    title: '套用 Excel 模板样式',
    description: '把模板工作簿里的单元格样式、行高列宽复制到目标区域。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        templatePath: str(1000),
        templateSheet: optionalStr(200),
        templateRange: str(100),
        path: str(1000),
        sheet: optionalStr(200),
        range: str(100),
        includeValues: bool(),
        copyLayout: bool(),
        copyMerged: bool(),
        copyConditional: bool(),
      },
      ['templatePath', 'templateRange', 'path', 'range'],
    ),
  },
  'data.csv.append': {
    type: 'data.csv.append',
    category: 'data',
    title: '追加到 CSV',
    description: '把表格数据追加到现有 CSV 文件末尾。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        values: {
          anyOf: [
            table(),
            {
              type: 'string',
              pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$',
            },
          ],
        },
        delimiter: optionalStr(5),
        encoding: { enum: ['utf-8', 'utf-8-sig', 'gbk'] },
      },
      ['path', 'values'],
    ),
  },
  'data.csv.read': {
    type: 'data.csv.read',
    category: 'data',
    title: '读取 CSV',
    description: '读取 CSV 文件并解析为表格。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        delimiter: optionalStr(5),
        encoding: { enum: ['utf-8', 'gbk', 'auto'] },
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'data.csv.write': {
    type: 'data.csv.write',
    category: 'data',
    title: '写入 CSV',
    description: '把数据写入 CSV 文件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        values: {
          anyOf: [
            table(),
            {
              type: 'string',
              pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$',
            },
          ],
        },
        delimiter: optionalStr(5),
        encoding: { enum: ['utf-8', 'utf-8-sig', 'gbk'] },
      },
      ['path', 'values'],
    ),
  },
  'data.table': {
    type: 'data.table',
    category: 'data',
    title: '表格整理',
    description: '对表格去重、重命名列或校验字段。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        rows: {
          anyOf: [
            table(),
            {
              type: 'string',
              pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$',
            },
          ],
        },
        operation: { enum: ['dedupe', 'rename', 'validate'] },
        columnIndex: { type: 'integer', minimum: 0, maximum: 1000 },
        rule: { enum: ['nonEmpty', 'number', 'date'] },
        columns: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', minLength: 1 },
        },
        output: optionalStr(200),
      },
      ['rows', 'operation'],
    ),
  },
  'data.join': {
    type: 'data.join',
    category: 'data',
    title: '关联两张表',
    description: '按键列把右表字段追加到左表，支持内连接和左连接。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        left: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        right: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        leftKey: int(0, 1000),
        rightKey: int(0, 1000),
        joinType: { enum: ['inner', 'left'] },
        output: optionalStr(200),
      },
      ['left', 'right', 'leftKey', 'rightKey'],
    ),
  },
  'data.lookup': {
    type: 'data.lookup',
    category: 'data',
    title: '查找并回填',
    description: '按主键在另一张表中查找值，并追加为新列。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        lookupTable: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        keyColumn: int(0, 1000),
        lookupKeyColumn: int(0, 1000),
        valueColumn: int(0, 1000),
        output: optionalStr(200),
      },
      ['table', 'lookupTable', 'keyColumn', 'lookupKeyColumn', 'valueColumn'],
    ),
  },
  'data.group': {
    type: 'data.group',
    category: 'data',
    title: '分组汇总',
    description: '按列分组并求和、计数、平均、最小值或最大值。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        groupColumn: int(0, 1000),
        valueColumn: int(0, 1000),
        aggregate: { enum: ['sum', 'count', 'avg', 'min', 'max'] },
        output: optionalStr(200),
      },
      ['table', 'groupColumn'],
    ),
  },
  'data.filter': {
    type: 'data.filter',
    category: 'data',
    title: '筛选表格',
    description: '按列条件筛选行，支持等于、包含、数值比较和空值判断。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        columnIndex: int(0, 1000),
        compare: {
          enum: [
            'equals',
            'notEquals',
            'contains',
            'notContains',
            'gt',
            'lt',
            'gte',
            'lte',
            'empty',
            'notEmpty',
          ],
        },
        value: optionalStr(2000),
        output: optionalStr(200),
      },
      ['table', 'columnIndex'],
    ),
  },
  'data.sort': {
    type: 'data.sort',
    category: 'data',
    title: '排序表格',
    description: '按指定列升序或降序排序。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        columnIndex: int(0, 1000),
        descending: bool(),
        output: optionalStr(200),
      },
      ['table', 'columnIndex'],
    ),
  },
  'data.deleteRows': {
    type: 'data.deleteRows',
    category: 'data',
    title: '删除表格行',
    description: '从表格变量中删除指定起始行和数量的行。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        startRow: int(1, 1000000),
        count: int(1, 1000000),
        output: optionalStr(200),
      },
      ['table', 'startRow', 'count'],
    ),
  },
  'data.updateCell': {
    type: 'data.updateCell',
    category: 'data',
    title: '更新表格单元格',
    description: '修改表格变量中某一行的某个单元格。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        row: int(1, 1000000),
        columnIndex: int(0, 1000),
        value: optionalStr(2000),
        output: optionalStr(200),
      },
      ['table', 'row', 'columnIndex'],
    ),
  },
  'data.merge': {
    type: 'data.merge',
    category: 'data',
    title: '合并表格',
    description: '把第二张表的行追加到第一张表。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        table: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        otherTable: {
          anyOf: [
            table(),
            { type: 'string', pattern: '^\\{\\{\\s*[A-Za-z_][A-Za-z0-9_]*\\s*\\}\\}$' },
          ],
        },
        output: optionalStr(200),
      },
      ['table', 'otherTable'],
    ),
  },
  'data.xmlGet': {
    type: 'data.xmlGet',
    category: 'data',
    title: '读取 XML',
    description: '从 XML 内容或文件按路径读取节点文字或属性。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        source: str(100000),
        path: optionalStr(500),
        output: optionalStr(200),
      },
      ['source'],
    ),
  },
  'data.qr.generate': {
    type: 'data.qr.generate',
    category: 'data',
    title: '生成二维码',
    description: '把文字或链接生成二维码 PNG 图片。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        text: str(10000),
        path: str(1000),
        size: int(64, 4096),
        errorCorrection: { enum: ['L', 'M', 'Q', 'H'] },
        overwrite: bool(),
      },
      ['text', 'path'],
    ),
  },
  'data.redis': {
    type: 'data.redis',
    category: 'data',
    title: 'Redis 命令',
    description: '连接 Redis 并执行 GET/SET/DEL/HGETALL 等命令。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        url: str(2000),
        command: str(200),
        args: {
          type: 'array',
          items: {
            anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
          },
        },
        output: optionalStr(200),
      },
      ['url', 'command'],
    ),
  },
  'data.mongo': {
    type: 'data.mongo',
    category: 'data',
    title: 'MongoDB 操作',
    description: '执行 MongoDB find/insert/update/delete/aggregate/count 操作。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        url: str(2000),
        database: str(200),
        collection: str(200),
        operation: {
          enum: ['find', 'insert', 'update', 'delete', 'aggregate', 'count'],
        },
        payload: { type: 'object', additionalProperties: true },
        limit: int(1, 10000),
        output: optionalStr(200),
      },
      ['url', 'database', 'collection', 'operation'],
    ),
  },
  'code.javascript': {
    type: 'code.javascript',
    category: 'code',
    title: 'JavaScript 代码',
    description: '执行一段 JavaScript，读取输入和流程变量并返回结果。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        code: str(50_000),
        input: optionalStr(20_000),
        output: optionalStr(200),
        timeoutMs: int(1000, 600_000),
        permissionProfile: { enum: ['standard', 'trusted'] },
      },
      ['code'],
    ),
  },
  'code.python': {
    type: 'code.python',
    category: 'code',
    title: 'Python 代码',
    description: '执行一段 Python，读取输入和流程变量并返回结果。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        code: str(50_000),
        input: optionalStr(20_000),
        output: optionalStr(200),
        timeoutMs: int(1000, 600_000),
        permissionProfile: { enum: ['standard', 'trusted'] },
      },
      ['code'],
    ),
  },
  'code.powershell': {
    type: 'code.powershell',
    category: 'code',
    title: 'PowerShell 代码',
    description: '执行一段 PowerShell 脚本，读取输入和流程变量并把 $result 保存为 JSON。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        code: str(50_000),
        input: optionalStr(20_000),
        output: optionalStr(200),
        timeoutMs: int(1000, 600_000),
        permissionProfile: { enum: ['standard', 'trusted'] },
      },
      ['code'],
    ),
  },
  'code.pluginAction': {
    type: 'code.pluginAction',
    category: 'code',
    title: '运行插件动作',
    description: '执行已安装、已签名并启用的插件动作。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        pluginId: str(100),
        actionId: str(100),
        input: optionalStr(20_000),
        output: optionalStr(200),
        timeoutMs: int(1000, 600_000),
      },
      ['pluginId', 'actionId'],
    ),
  },
  'ai.chat': {
    type: 'ai.chat',
    category: 'ai',
    title: 'AI 对话',
    description: '调用已配置的大模型，按提示词生成文本；可附带图片进行视觉理解。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        prompt: str(20_000),
        system: optionalStr(8_000),
        image: optionalStr(4_000),
        output: optionalStr(200),
        temperature: { type: 'number', minimum: 0, maximum: 2 },
        maxTokens: int(1, 32_000),
        json: bool(),
      },
      ['prompt'],
    ),
  },
  'ai.extract': {
    type: 'ai.extract',
    category: 'ai',
    title: 'AI 提取字段',
    description: '把一段文本交给大模型，按指定字段提取为 JSON。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        text: str(100_000),
        fields: str(4_000),
        system: optionalStr(8_000),
        output: optionalStr(200),
        maxTokens: int(1, 32_000),
      },
      ['text', 'fields'],
    ),
  },
  'file.copy': {
    type: 'file.copy',
    category: 'file',
    title: '复制文件',
    description: '复制文件或文件夹到目标位置。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        from: str(1000),
        to: str(1000),
        overwrite: bool(),
      },
      ['from', 'to'],
    ),
  },
  'file.move': {
    type: 'file.move',
    category: 'file',
    title: '移动文件',
    description: '移动文件或文件夹到目标位置。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        from: str(1000),
        to: str(1000),
        overwrite: bool(),
      },
      ['from', 'to'],
    ),
  },
  'file.rename': {
    type: 'file.rename',
    category: 'file',
    title: '重命名文件',
    description: '按新名称重命名文件。',
    riskLevel: 'medium',
    paramsSchema: params({ path: str(1000), newName: str(255) }, ['path', 'newName']),
  },
  'file.archive': {
    type: 'file.archive',
    category: 'file',
    title: '归档文件',
    description: '按规则把文件归档到目标目录。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        archiveDir: str(1000),
        rule: { enum: ['byDate', 'byType', 'none'] },
      },
      ['path', 'archiveDir'],
    ),
  },
  'file.delete': {
    type: 'file.delete',
    category: 'file',
    title: '删除文件',
    description: '把文件或文件夹删除到回收站，或永久删除。',
    riskLevel: 'high',
    paramsSchema: params({ path: str(1000), recycle: bool() }, ['path']),
  },
  'file.mkdir': {
    type: 'file.mkdir',
    category: 'file',
    title: '创建文件夹',
    description: '创建文件夹，父目录不存在时自动创建。',
    riskLevel: 'low',
    paramsSchema: params({ path: str(1000) }, ['path']),
  },
  'file.list': {
    type: 'file.list',
    category: 'file',
    title: '列出文件夹',
    description: '列出文件夹内容，可按通配符筛选。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        pattern: optionalStr(200),
        maxEntries: int(1, 100000),
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'file.search': {
    type: 'file.search',
    category: 'file',
    title: '搜索文件',
    description: '递归搜索文件，可按文件名、内容或正则筛选。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        pattern: optionalStr(200),
        content: optionalStr(2000),
        contentRegex: optionalStr(2000),
        maxResults: int(1, 100000),
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'file.compareImages': {
    type: 'file.compareImages',
    category: 'file',
    title: '对比图片',
    description: '对比当前截图和基线图片，输出差异比例并可保存差异图。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        actual: str(1000),
        baseline: str(1000),
        threshold: { type: 'number', minimum: 0, maximum: 1 },
        diffPath: optionalStr(1000),
        failOnMismatch: bool(),
        output: optionalStr(200),
      },
      ['actual', 'baseline'],
    ),
  },
  'file.info': {
    type: 'file.info',
    category: 'file',
    title: '查看文件信息',
    description: '查看路径是否存在、大小、类型和修改时间。',
    riskLevel: 'low',
    paramsSchema: params({ path: str(1000), output: optionalStr(200) }, ['path']),
  },
  'file.readText': {
    type: 'file.readText',
    category: 'file',
    title: '读取文本文件',
    description: '读取文本文件内容，可自动识别编码。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        encoding: { enum: ['auto', 'utf-8', 'utf-8-sig', 'gbk'] },
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'file.writeText': {
    type: 'file.writeText',
    category: 'file',
    title: '写入文本文件',
    description: '把文字写入文本文件，可覆盖或追加。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        text: str(1000000),
        append: bool(),
        encoding: { enum: ['utf-8', 'utf-8-sig', 'gbk'] },
      },
      ['path', 'text'],
    ),
  },
  'file.hash': {
    type: 'file.hash',
    category: 'file',
    title: '计算文件哈希',
    description: '计算文件的 MD5、SHA1 或 SHA256。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        algorithm: { enum: ['md5', 'sha1', 'sha256'] },
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'file.convert': {
    type: 'file.convert',
    category: 'file',
    title: '用外部工具转换文档',
    description: '调用 LibreOffice 或自定义命令行工具转换文档，并校验输出文件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        tool: { enum: ['libreoffice', 'custom'] },
        input: str(1000),
        format: { enum: ['pdf', 'docx', 'xlsx', 'pptx', 'csv', 'html'] },
        outputPath: optionalStr(1000),
        outputDir: optionalStr(1000),
        executable: optionalStr(1000),
        extraArgs: optionalStr(2000),
        timeoutMs: int(),
        output: optionalStr(200),
      },
      ['tool', 'input'],
    ),
  },
  'file.zip': {
    type: 'file.zip',
    category: 'file',
    title: '压缩为 ZIP',
    description: '把文件或文件夹压缩成 ZIP。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        source: str(1000),
        destination: str(1000),
        overwrite: bool(),
      },
      ['source', 'destination'],
    ),
  },
  'file.unzip': {
    type: 'file.unzip',
    category: 'file',
    title: '解压 ZIP',
    description: '把 ZIP 解压到文件夹。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        path: str(1000),
        destination: str(1000),
        overwrite: bool(),
      },
      ['path', 'destination'],
    ),
  },
  'file.reveal': {
    type: 'file.reveal',
    category: 'file',
    title: '打开所在位置',
    description: '在资源管理器中打开文件所在文件夹并选中文件。',
    riskLevel: 'low',
    paramsSchema: params({ path: str(1000) }, ['path']),
  },
  'file.path': {
    type: 'file.path',
    category: 'file',
    title: '处理文件路径',
    description: '提取目录、文件名、扩展名或拼接路径。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        operation: { enum: ['dirname', 'basename', 'stem', 'extname', 'absolute', 'join'] },
        other: optionalStr(1000),
        output: optionalStr(200),
      },
      ['path', 'operation'],
    ),
  },
  'human.rescue': {
    type: 'human.rescue',
    category: 'human',
    title: '人机协同救援',
    description: '暂停流程并通知操作员处理验证码、短信验证、U 盾或人脸识别，处理后继续。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        prompt: str(2000),
        title: optionalStr(200),
        mode: { enum: ['wait', 'input'] },
        source: { enum: ['auto', 'browser', 'desktop', 'mobile'] },
        screenshot: bool(),
        defaultValue: optionalStr(10000),
        output: optionalStr(200),
        timeoutMs: int(),
      },
      ['prompt'],
    ),
  },
  'human.confirm': {
    type: 'human.confirm',
    category: 'human',
    title: '人工确认',
    description: '暂停流程，等待操作员确认后继续。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        prompt: str(2000),
        timeoutMs: int(),
      },
      ['prompt'],
    ),
  },
  'human.wait': {
    type: 'human.wait',
    category: 'human',
    title: '等待人工处理',
    description: '暂停流程，等操作员完成验证码、U 盾或人脸识别等操作后继续。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        prompt: str(2000),
        timeoutMs: int(),
      },
      ['prompt'],
    ),
  },
  'human.input': {
    type: 'human.input',
    category: 'human',
    title: '人工输入',
    description: '暂停流程，让操作员填写一个值后继续。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        prompt: str(2000),
        defaultValue: optionalStr(10000),
        output: optionalStr(200),
        timeoutMs: int(),
      },
      ['prompt'],
    ),
  },
  'human.raise': {
    type: 'human.raise',
    category: 'human',
    title: '主动业务报错',
    description: '按业务规则主动停止任务，并记录自定义错误码。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        message: str(2000),
        code: optionalStr(100),
      },
      ['message'],
    ),
  },
  'integration.ssh': {
    type: 'integration.ssh',
    category: 'integration',
    title: 'SSH 执行命令',
    description: '通过 SSH 连接远程服务器执行命令并取回输出。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        connection: str(2000),
        command: str(10000),
        timeoutMs: int(),
        output: optionalStr(200),
      },
      ['connection', 'command'],
    ),
  },
  'integration.databaseTransaction': {
    type: 'integration.databaseTransaction',
    category: 'integration',
    title: '数据库事务',
    description: '在同一事务中执行多条 SQL，全部成功才提交。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        driver: { enum: ['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'] },
        database: str(2000),
        statements: {
          type: 'array',
          items: {
            type: 'object',
            required: ['query'],
            additionalProperties: false,
            properties: {
              query: { type: 'string', minLength: 1, maxLength: 100000 },
              params: { type: 'array' },
            },
          },
        },
        output: optionalStr(200),
      },
      ['database', 'statements'],
    ),
  },
  'integration.mq': {
    type: 'integration.mq',
    category: 'integration',
    title: '消息队列',
    description: '向 AMQP 或 MQTT 发布消息，或消费一条消息。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        protocol: { enum: ['amqp', 'mqtt'] },
        action: { enum: ['publish', 'consume'] },
        url: str(2000),
        topic: str(500),
        queue: optionalStr(500),
        exchange: optionalStr(500),
        message: optionalStr(1000000),
        qos: int(0, 2),
        timeoutMs: int(),
        output: optionalStr(200),
      },
      ['protocol', 'action', 'url', 'topic'],
    ),
  },
  'integration.webhookWait': {
    type: 'integration.webhookWait',
    category: 'integration',
    title: '等待 Webhook',
    description: '在本机监听 HTTP 请求，收到回调后继续并返回请求内容。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        port: int(1, 65535),
        path: optionalStr(1000),
        method: optionalStr(20),
        timeoutMs: int(),
        responseStatus: int(100, 599),
        responseBody: optionalStr(100000),
        output: optionalStr(200),
      },
      ['port'],
    ),
  },
  'integration.http': {
    type: 'integration.http',
    category: 'integration',
    title: 'HTTP 请求',
    description: '调用 HTTP 接口，保存响应内容。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        method: { enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        url: str(2000),
        headers: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
        body: optionalStr(100000),
        json: bool(),
        jsonBody: {},
        form: { type: 'object' },
        cookies: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
        username: optionalStr(500),
        password: optionalStr(10000),
        saveTo: optionalStr(1000),
        output: optionalStr(200),
        failOnError: bool(),
        timeoutMs: int(),
      },
      ['url'],
    ),
  },
  'integration.connector': {
    type: 'integration.connector',
    category: 'integration',
    title: '运行连接器操作',
    description: '调用已安装连接器中声明的 HTTP 操作，自动处理认证、分页、重试和限流。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connectorId: str(100),
        operationId: str(100),
        input: optionalStr(100_000),
        output: optionalStr(200),
        timeoutMs: int(1000, 600_000),
      },
      ['connectorId', 'operationId'],
    ),
  },
  'integration.email': {
    type: 'integration.email',
    category: 'integration',
    title: '发送邮件',
    description: '通过 SMTP 发送邮件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        host: str(500),
        port: int(1, 65535),
        username: optionalStr(500),
        password: optionalStr(10000),
        from: str(500),
        to: stringArray(),
        subject: optionalStr(500),
        body: optionalStr(100000),
        useTls: bool(),
        useSsl: bool(),
        html: bool(),
      },
      ['host', 'from', 'to'],
    ),
  },
  'integration.emailRead': {
    type: 'integration.emailRead',
    category: 'integration',
    title: '读取邮件',
    description: '通过 IMAP 读取邮箱中的邮件。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        connection: str(4000),
        limit: int(1, 100),
        unreadOnly: bool(),
        output: optionalStr(200),
      },
      ['connection'],
    ),
  },
  'integration.emailAttachments': {
    type: 'integration.emailAttachments',
    category: 'integration',
    title: '下载邮件附件',
    description: '通过 IMAP 读取邮件并下载附件到本地文件夹。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        connection: str(4000),
        saveTo: str(1000),
        limit: int(1, 100),
        unreadOnly: bool(),
        subjectFilter: optionalStr(500),
        fromFilter: optionalStr(500),
        output: optionalStr(200),
      },
      ['connection', 'saveTo'],
    ),
  },
  'integration.fileWatch': {
    type: 'integration.fileWatch',
    category: 'integration',
    title: '等待文件变化',
    description: '等待文件出现或内容发生变化。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        event: { enum: ['exists', 'changed'] },
        timeoutMs: int(),
      },
      ['path'],
    ),
  },
  'integration.sftpUpload': {
    type: 'integration.sftpUpload',
    category: 'integration',
    title: 'SFTP 上传',
    description: '把本地文件上传到 SFTP 服务器。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        localPath: str(1000),
        remotePath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'localPath', 'remotePath'],
    ),
  },
  'integration.sftpDownload': {
    type: 'integration.sftpDownload',
    category: 'integration',
    title: 'SFTP 下载',
    description: '从 SFTP 服务器下载文件到本机。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        localPath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'remotePath', 'localPath'],
    ),
  },
  'integration.sftpList': {
    type: 'integration.sftpList',
    category: 'integration',
    title: 'SFTP 列目录',
    description: '列出 SFTP 目录中的文件和子目录。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: optionalStr(1000),
        pattern: optionalStr(200),
        maxEntries: int(1, 5000),
        output: optionalStr(200),
      },
      ['connection'],
    ),
  },
  'integration.sftpDelete': {
    type: 'integration.sftpDelete',
    category: 'integration',
    title: 'SFTP 删除',
    description: '删除 SFTP 服务器上的文件或目录。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        recursive: bool(),
      },
      ['connection', 'remotePath'],
    ),
  },
  'integration.ftpUpload': {
    type: 'integration.ftpUpload',
    category: 'integration',
    title: 'FTP 上传',
    description: '把本地文件上传到 FTP 或显式 FTPS 服务器。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        localPath: str(1000),
        remotePath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'localPath', 'remotePath'],
    ),
  },
  'integration.ftpDownload': {
    type: 'integration.ftpDownload',
    category: 'integration',
    title: 'FTP 下载',
    description: '从 FTP 或显式 FTPS 服务器下载文件到本机。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        localPath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'remotePath', 'localPath'],
    ),
  },
  'integration.ftpList': {
    type: 'integration.ftpList',
    category: 'integration',
    title: 'FTP 列目录',
    description: '列出 FTP 目录中的文件和子目录。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: optionalStr(1000),
        pattern: optionalStr(200),
        maxEntries: int(1, 5000),
        output: optionalStr(200),
      },
      ['connection'],
    ),
  },
  'integration.ftpDelete': {
    type: 'integration.ftpDelete',
    category: 'integration',
    title: 'FTP 删除',
    description: '删除 FTP 服务器上的文件或目录。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        recursive: bool(),
      },
      ['connection', 'remotePath'],
    ),
  },
  'integration.cloudUpload': {
    type: 'integration.cloudUpload',
    category: 'integration',
    title: '云盘上传',
    description: '把本地文件上传到 S3 兼容对象存储或 WebDAV 云盘。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        localPath: str(1000),
        remotePath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'localPath', 'remotePath'],
    ),
  },
  'integration.cloudDownload': {
    type: 'integration.cloudDownload',
    category: 'integration',
    title: '云盘下载',
    description: '从 S3 兼容对象存储或 WebDAV 云盘下载文件。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        localPath: str(1000),
        overwrite: bool(),
      },
      ['connection', 'remotePath', 'localPath'],
    ),
  },
  'integration.cloudList': {
    type: 'integration.cloudList',
    category: 'integration',
    title: '云盘列目录',
    description: '列出对象存储前缀或 WebDAV 目录中的文件和文件夹。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: optionalStr(1000),
        maxEntries: int(1, 5000),
        output: optionalStr(200),
      },
      ['connection'],
    ),
  },
  'integration.cloudDelete': {
    type: 'integration.cloudDelete',
    category: 'integration',
    title: '云盘删除',
    description: '删除对象存储文件或 WebDAV 云盘文件。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        connection: str(4000),
        remotePath: str(1000),
        recursive: bool(),
      },
      ['connection', 'remotePath'],
    ),
  },
  'integration.sms': {
    type: 'integration.sms',
    category: 'integration',
    title: '发送短信',
    description: '通过阿里云或腾讯云短信服务发送模板短信。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        phoneNumbers: stringArray(),
        signName: str(200),
        templateCode: str(200),
        templateParams: { type: 'object' },
        output: optionalStr(200),
      },
      ['connection', 'phoneNumbers', 'signName', 'templateCode'],
    ),
  },
  'integration.voice': {
    type: 'integration.voice',
    category: 'integration',
    title: '语音通知',
    description: '通过阿里云或腾讯云语音服务拨打 TTS 通知电话。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        connection: str(4000),
        phoneNumbers: stringArray(),
        templateCode: str(200),
        templateParams: { type: 'object' },
        playTimes: int(1, 3),
        calledShowNumber: optionalStr(200),
        output: optionalStr(200),
      },
      ['connection', 'phoneNumbers', 'templateCode'],
    ),
  },
  'integration.database': {
    type: 'integration.database',
    category: 'integration',
    title: '数据库查询',
    description: '连接数据库执行查询，输出结果表格。',
    riskLevel: 'medium',
    paramsSchema: params(
      {
        driver: { enum: ['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'] },
        database: str(2000),
        query: str(10000),
        params: { type: 'array', items: {} },
        output: optionalStr(200),
      },
      ['database', 'query'],
    ),
  },
  'integration.databaseExecute': {
    type: 'integration.databaseExecute',
    category: 'integration',
    title: '数据库写入',
    description: '执行 INSERT、UPDATE、DELETE，并返回受影响行数。',
    riskLevel: 'high',
    paramsSchema: params(
      {
        driver: { enum: ['sqlite', 'sqlserver', 'mysql', 'postgres', 'oracle'] },
        database: str(4000),
        query: str(10000),
        params: { type: 'array', items: {} },
        output: optionalStr(200),
      },
      ['database', 'query'],
    ),
  },
  'integration.im': {
    type: 'integration.im',
    category: 'integration',
    title: '企业 IM 通知',
    description: '通过企业微信、钉钉或飞书机器人发送消息。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        provider: { enum: ['wecom', 'dingtalk', 'feishu'] },
        webhook: str(2000),
        message: str(10000),
        title: optionalStr(200),
      },
      ['webhook', 'message'],
    ),
  },
  'data.qr.decode': {
    type: 'data.qr.decode',
    category: 'data',
    title: '识别二维码/条码',
    description: '从图片中识别二维码和常见条形码。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        path: str(1000),
        allowEmpty: bool(),
        maxResults: int(1, 100),
        output: optionalStr(200),
      },
      ['path'],
    ),
  },
  'logic.string': {
    type: 'logic.string',
    category: 'logic',
    title: '文字处理',
    description: '截取、替换、分割、正则提取和转换文字。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        value: optionalStr(10000),
        operation: {
          enum: [
            'trim',
            'upper',
            'lower',
            'length',
            'contains',
            'replace',
            'substring',
            'split',
            'join',
            'regexExtract',
            'regexMatch',
            'regexMatchAll',
            'regexReplace',
          ],
        },
        find: optionalStr(2000),
        replace: optionalStr(2000),
        start: int(0, 100000),
        length: int(0, 100000),
        separator: optionalStr(100),
        pattern: optionalStr(2000),
        flags: optionalStr(10),
        group: int(0, 100),
        output: optionalStr(200),
      },
      ['operation'],
    ),
  },
  'logic.number': {
    type: 'logic.number',
    category: 'logic',
    title: '数字处理',
    description: '四舍五入、取整、求和、绝对值和百分比。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        value: optionalStr(1000),
        operation: { enum: ['round', 'floor', 'ceil', 'abs', 'sum', 'percent'] },
        digits: int(0, 10),
        output: optionalStr(200),
      },
      ['operation'],
    ),
  },
  'logic.date': {
    type: 'logic.date',
    category: 'logic',
    title: '日期处理',
    description: '获取当前时间、格式化、加减天数和计算日期差。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        value: optionalStr(100),
        operation: { enum: ['now', 'format', 'addDays', 'diffDays'] },
        amount: int(-36500, 36500),
        other: optionalStr(100),
        format: optionalStr(100),
        output: optionalStr(200),
      },
      ['operation'],
    ),
  },
  'logic.jsonGet': {
    type: 'logic.jsonGet',
    category: 'logic',
    title: '读取 JSON',
    description: '按路径读取 JSON 字符串或对象里的值。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        json: str(100000),
        path: optionalStr(500),
        output: optionalStr(200),
      },
      ['json'],
    ),
  },
  'logic.json': {
    type: 'logic.json',
    category: 'logic',
    title: 'JSON 处理',
    description: '解析、格式化、读取、修改、取键和判断 JSON。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        text: optionalStr(1000000),
        operation: {
          enum: ['parse', 'stringify', 'get', 'set', 'keys', 'length', 'has'],
        },
        path: optionalStr(2000),
        value: optionalStr(1000000),
        output: optionalStr(200),
      },
      ['operation'],
    ),
  },
  'logic.array': {
    type: 'logic.array',
    category: 'logic',
    title: '数组处理',
    description: '读取、截取、追加、去重、排序和统计数组。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        value: { anyOf: [{ type: 'string' }, { type: 'array' }] },
        operation: {
          enum: [
            'length',
            'get',
            'join',
            'slice',
            'append',
            'reverse',
            'distinct',
            'sort',
            'contains',
            'indexOf',
            'sum',
          ],
        },
        index: int(0, 1000000),
        start: int(-1000000, 1000000),
        end: int(-1000000, 1000000),
        separator: optionalStr(100),
        item: optionalStr(1000000),
        output: optionalStr(200),
      },
      ['operation'],
    ),
  },
  'logic.waitUntil': {
    type: 'logic.waitUntil',
    category: 'logic',
    title: '等待条件成立',
    description: '反复检查条件，成立后继续，超时则失败。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        condition: str(2000),
        timeoutMs: int(100, 3600000),
        intervalMs: int(50, 600000),
      },
      ['condition'],
    ),
  },
  'logic.while': {
    type: 'logic.while',
    category: 'logic',
    title: '条件循环',
    description: '当条件为真时重复执行循环体。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        condition: str(500),
        maxIterations: int(1, 10000),
      },
      ['condition'],
    ),
  },
  'logic.break': {
    type: 'logic.break',
    category: 'logic',
    title: '跳出循环',
    description: '立即结束最近的一层循环。',
    riskLevel: 'low',
    paramsSchema: params({}, []),
  },
  'logic.continue': {
    type: 'logic.continue',
    category: 'logic',
    title: '继续下一次循环',
    description: '跳过当前循环剩余步骤，进入下一次迭代。',
    riskLevel: 'low',
    paramsSchema: params({}, []),
  },
  'logic.stop': {
    type: 'logic.stop',
    category: 'logic',
    title: '结束流程',
    description: '立即结束当前流程，不再执行后续步骤。',
    riskLevel: 'low',
    paramsSchema: params({ message: optionalStr(2000) }, []),
  },
  'logic.assert': {
    type: 'logic.assert',
    category: 'logic',
    title: '断言条件',
    description: '校验条件表达式，不满足时按失败处理，可自定义提示。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        condition: str(2000),
        message: optionalStr(2000),
      },
      ['condition'],
    ),
  },
  'logic.throw': {
    type: 'logic.throw',
    category: 'logic',
    title: '主动抛出错误',
    description: '按业务规则主动结束流程，并给出错误提示。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        message: str(2000),
        code: optionalStr(100),
      },
      ['message'],
    ),
  },
  'logic.parallel': {
    type: 'logic.parallel',
    category: 'logic',
    title: '并行子流程',
    description: '同时运行多个子流程，汇总每个分支的结果。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        workflows: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
        },
        inputs: { type: 'object' },
        failFast: bool(),
        output: optionalStr(200),
      },
      ['workflows'],
    ),
  },
  'logic.retry': {
    type: 'logic.retry',
    category: 'logic',
    title: '重试子流程',
    description: '重复运行子流程，直到成功或达到最大次数。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        workflowId: str(200),
        inputs: { type: 'object' },
        attempts: int(1, 10),
        delayMs: int(0, 60000),
        outputs: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
        },
      },
      ['workflowId'],
    ),
  },
  'logic.subflow': {
    type: 'logic.subflow',
    category: 'logic',
    title: '运行子流程',
    description: '调用另一个已发布任务作为子流程，并带回指定结果。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        workflowId: str(200),
        inputs: { type: 'object' },
        outputs: {
          type: 'array',
          items: { type: 'string', minLength: 1 },
        },
      },
      ['workflowId'],
    ),
  },
  'logic.if': {
    type: 'logic.if',
    category: 'logic',
    title: '条件判断',
    description: '根据简单条件决定后续走向。',
    riskLevel: 'low',
    paramsSchema: params({ condition: str() }, ['condition']),
  },
  'logic.forEach': {
    type: 'logic.forEach',
    category: 'logic',
    title: '逐行处理',
    description: '对表格中的每一行重复执行后续步骤。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        items: str(),
        itemVariable: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' },
        indexVariable: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' },
      },
      ['items'],
    ),
  },
  'logic.try': {
    type: 'logic.try',
    category: 'logic',
    title: '异常处理',
    description: '尝试执行一段步骤；失败时执行捕获区，最后执行收尾区。',
    riskLevel: 'low',
    paramsSchema: params({}, []),
  },
  'logic.switch': {
    type: 'logic.switch',
    category: 'logic',
    title: '多条件分支',
    description: '根据一个值匹配不同情况，分别走不同分支。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        expression: str(),
        cases: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 200 },
        },
      },
      ['expression', 'cases'],
    ),
  },
  'logic.setVariable': {
    type: 'logic.setVariable',
    category: 'logic',
    title: '设置变量',
    description: '把计算结果或固定值保存到任务变量。',
    riskLevel: 'low',
    paramsSchema: params(
      {
        name: { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' },
        value: {
          anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
        },
      },
      ['name', 'value'],
    ),
  },
  'logic.wait': {
    type: 'logic.wait',
    category: 'logic',
    title: '等待',
    description: '等待固定时长或等待某个条件。',
    riskLevel: 'low',
    paramsSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ms: int(0, 86400000),
        until: optionalStr(),
      },
      anyOf: [{ required: ['ms'] }, { required: ['until'] }],
    },
  },
};

export const NODE_TYPES = Object.keys(NODE_DEFINITIONS);

export const workflowSchema = {
  $id: 'https://dingbantongshi.dev/schemas/workflow.v0.json',
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'DingBanTongShi Workflow v0',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'workflowId', 'name', 'nodes'],
  properties: {
    schemaVersion: {
      const: WORKFLOW_SCHEMA_VERSION,
    },
    workflowId: {
      type: 'string',
      pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
    },
    name: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
    },
    description: {
      type: 'string',
      maxLength: 2000,
    },
    metadata: {
      type: 'object',
      additionalProperties: false,
      properties: {
        platform: {
          enum: ['windows'],
        },
        tags: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 50 },
        },
        templateId: {
          type: 'string',
          maxLength: 100,
        },
        minClientVersion: {
          type: 'string',
          maxLength: 50,
        },
      },
    },
    variables: {
      type: 'object',
      propertyNames: {
        pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
      },
      additionalProperties: {
        $ref: '#/definitions/variable',
      },
    },
    onFailure: {
      type: 'object',
      additionalProperties: false,
      required: ['workflowId'],
      properties: {
        workflowId: {
          type: 'string',
          pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
        },
        when: {
          enum: ['any', 'business', 'technical', 'human'],
        },
      },
    },
    startNodeId: {
      type: 'string',
    },
    nodes: {
      type: 'array',
      minItems: 1,
      items: {
        $ref: '#/definitions/node',
      },
    },
    edges: {
      type: 'array',
      items: {
        $ref: '#/definitions/edge',
      },
    },
  },
  definitions: {
    variable: {
      type: 'object',
      additionalProperties: false,
      required: ['type'],
      properties: {
        type: {
          enum: ['string', 'number', 'boolean', 'date', 'table', 'secretRef'],
        },
        value: {},
        description: {
          type: 'string',
          maxLength: 500,
        },
        input: {
          type: 'boolean',
        },
      },
      allOf: [
        {
          if: { properties: { type: { const: 'string' } }, required: ['type'] },
          then: { properties: { value: { type: 'string' } } },
        },
        {
          if: { properties: { type: { const: 'number' } }, required: ['type'] },
          then: { properties: { value: { type: 'number' } } },
        },
        {
          if: { properties: { type: { const: 'boolean' } }, required: ['type'] },
          then: { properties: { value: { type: 'boolean' } } },
        },
        {
          if: { properties: { type: { const: 'date' } }, required: ['type'] },
          then: { properties: { value: { type: 'string' } } },
        },
        {
          if: { properties: { type: { const: 'table' } }, required: ['type'] },
          then: { properties: { value: { type: 'array' } } },
        },
        {
          if: { properties: { type: { const: 'secretRef' } }, required: ['type'] },
          then: {
            required: ['value'],
            properties: { value: { type: 'string', minLength: 1 } },
          },
        },
      ],
    },
    node: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type'],
      properties: {
        id: {
          type: 'string',
          pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
        },
        type: {
          type: 'string',
          minLength: 1,
        },
        title: {
          type: 'string',
          maxLength: 200,
        },
        params: {
          type: 'object',
        },
        body: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          uniqueItems: true,
          items: {
            type: 'string',
            pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
          },
        },
        catchBody: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          uniqueItems: true,
          items: {
            type: 'string',
            pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
          },
        },
        finallyBody: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          uniqueItems: true,
          items: {
            type: 'string',
            pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$',
          },
        },
        retry: {
          type: 'integer',
          minimum: 0,
          maximum: 10,
        },
        retryDelayMs: {
          type: 'integer',
          minimum: 0,
          maximum: 600000,
        },
        timeoutMs: {
          type: 'integer',
          minimum: 0,
          maximum: 3600000,
        },
        onError: {
          enum: ['stop', 'continue', 'skip', 'retry'],
        },
        continueOnError: {
          type: 'boolean',
        },
        breakpoint: {
          type: 'boolean',
        },
        runIf: {
          type: 'string',
          maxLength: 500,
        },
      },
    },
    edge: {
      type: 'object',
      additionalProperties: false,
      required: ['from', 'to'],
      properties: {
        from: {
          type: 'string',
        },
        to: {
          type: 'string',
        },
        condition: {
          type: 'string',
          maxLength: 500,
        },
      },
    },
  },
} satisfies Record<string, unknown>;

const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false });
const validateSchema = ajv.compile(workflowSchema);
const paramValidators = new Map<string, ValidateFunction>();

for (const [type, definition] of Object.entries(NODE_DEFINITIONS)) {
  paramValidators.set(type, ajv.compile(definition.paramsSchema));
}

function toIssue(error: ErrorObject, prefix = ''): ValidationIssue {
  const instancePath = error.instancePath ?? '';
  const errorParams = error.params as {
    allowedValue?: unknown;
    allowedValues?: unknown[];
    missingProperty?: string;
    additionalProperty?: string;
  };
  const property = errorParams.missingProperty ?? errorParams.additionalProperty;
  const path = `${prefix}${instancePath}${property ? `/${property}` : ''}` || '/';
  const allowed =
    errorParams.allowedValues ??
    (errorParams.allowedValue !== undefined ? [errorParams.allowedValue] : undefined);
  const message = allowed
    ? `${error.message}: ${allowed.map(String).join(', ')}`
    : (error.message ?? 'invalid value');

  return { path, message };
}

function validateGraph(workflow: Workflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const nodeIds = new Set<string>();
  const duplicateIds = new Set<string>();

  workflow.nodes.forEach((node, index) => {
    if (nodeIds.has(node.id) && !duplicateIds.has(node.id)) {
      duplicateIds.add(node.id);
      issues.push({
        path: `/nodes/${index}/id`,
        message: `duplicate node id: ${node.id}`,
      });
    }
    nodeIds.add(node.id);
  });

  if (workflow.startNodeId && !nodeIds.has(workflow.startNodeId)) {
    issues.push({
      path: '/startNodeId',
      message: `start node not found: ${workflow.startNodeId}`,
    });
  }

  const edgeKeys = new Set<string>();
  workflow.edges?.forEach((edge, index) => {
    if (!nodeIds.has(edge.from)) {
      issues.push({
        path: `/edges/${index}/from`,
        message: `edge references unknown node: ${edge.from}`,
      });
    }
    if (!nodeIds.has(edge.to)) {
      issues.push({
        path: `/edges/${index}/to`,
        message: `edge references unknown node: ${edge.to}`,
      });
    }

    const key = `${edge.from}->${edge.to}:${edge.condition ?? ''}`;
    if (edgeKeys.has(key)) {
      issues.push({
        path: `/edges/${index}`,
        message: `duplicate edge: ${edge.from} -> ${edge.to}`,
      });
    }
    edgeKeys.add(key);
  });

  const bodyOwner = new Map<string, string>();
  workflow.nodes.forEach((node, index) => {
    const fields: Array<{
      key: 'body' | 'catchBody' | 'finallyBody';
      label: string;
      ids?: string[];
      allowed: boolean;
    }> = [
      {
        key: 'body',
        label: 'body',
        ids: node.body,
        allowed:
          node.type === 'logic.forEach' || node.type === 'logic.while' || node.type === 'logic.try',
      },
      {
        key: 'catchBody',
        label: 'catchBody',
        ids: node.catchBody,
        allowed: node.type === 'logic.try',
      },
      {
        key: 'finallyBody',
        label: 'finallyBody',
        ids: node.finallyBody,
        allowed: node.type === 'logic.try',
      },
    ];

    for (const field of fields) {
      if (!field.ids) {
        continue;
      }
      if (!field.allowed) {
        issues.push({
          path: `/nodes/${index}/${field.key}`,
          message: `only ${
            field.key === 'body' ? 'logic.forEach, logic.while or logic.try' : 'logic.try'
          } can define ${field.label}: ${node.type}`,
        });
        continue;
      }
      field.ids.forEach((bodyId, bodyIndex) => {
        if (bodyId === node.id) {
          issues.push({
            path: `/nodes/${index}/${field.key}/${bodyIndex}`,
            message: 'a container body cannot contain the container node itself',
          });
        } else if (!nodeIds.has(bodyId)) {
          issues.push({
            path: `/nodes/${index}/${field.key}/${bodyIndex}`,
            message: `${field.label} references unknown node: ${bodyId}`,
          });
        }
        const existing = bodyOwner.get(bodyId);
        if (existing) {
          issues.push({
            path: `/nodes/${index}/${field.key}/${bodyIndex}`,
            message: `node ${bodyId} is already in the body of ${existing}`,
          });
        } else {
          bodyOwner.set(bodyId, node.id);
        }
      });
    }
  });

  return issues;
}

function validateNodeParams(workflow: Workflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  workflow.nodes.forEach((node, index) => {
    const definition = NODE_DEFINITIONS[node.type];
    if (!definition) {
      issues.push({
        path: `/nodes/${index}/type`,
        message: `unknown node type: ${node.type}`,
      });
      return;
    }

    const validator = paramValidators.get(node.type);
    if (!validator) {
      return;
    }

    const value = node.params ?? {};
    if (!validator(value)) {
      for (const error of validator.errors ?? []) {
        issues.push(toIssue(error, `/nodes/${index}/params`));
      }
    }
  });

  return issues;
}

interface StringValue {
  path: string;
  text: string;
}

function collectStrings(value: unknown, path: string, output: StringValue[]): void {
  if (typeof value === 'string') {
    output.push({ path, text: value });
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => collectStrings(item, `${path}/${index}`, output));
    return;
  }

  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      collectStrings(item, `${path}/${key}`, output);
    }
  }
}

const VARIABLE_REFERENCE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

function loopLocalNames(workflow: Workflow): {
  byNode: Map<string, string[]>;
  all: string[];
} {
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]));
  const bodyOwner = new Map<string, string>();
  for (const node of workflow.nodes) {
    for (const bodyId of [
      ...(node.body ?? []),
      ...(node.catchBody ?? []),
      ...(node.finallyBody ?? []),
    ]) {
      bodyOwner.set(bodyId, node.id);
    }
  }

  const localsFor = (loop: WorkflowNode): string[] => {
    const itemVariable =
      typeof loop.params?.itemVariable === 'string' && loop.params.itemVariable
        ? loop.params.itemVariable
        : 'item';
    const indexVariable =
      typeof loop.params?.indexVariable === 'string' && loop.params.indexVariable
        ? loop.params.indexVariable
        : `${itemVariable}Index`;
    return [itemVariable, indexVariable];
  };

  const byNode = new Map<string, string[]>();
  const all = new Set<string>();
  for (const node of workflow.nodes) {
    const locals: string[] = [];
    const seen = new Set<string>();
    let owner = bodyOwner.get(node.id);
    while (owner && !seen.has(owner)) {
      seen.add(owner);
      const loop = nodes.get(owner);
      if (!loop) {
        break;
      }
      if (loop.type === 'logic.forEach') {
        locals.push(...localsFor(loop));
      }
      owner = bodyOwner.get(owner);
    }
    byNode.set(node.id, locals);
    for (const name of locals) {
      all.add(name);
    }
  }

  return { byNode, all: [...all] };
}

function isLoopLocal(name: string, locals: Iterable<string>): boolean {
  for (const local of locals) {
    if (name === local || name.startsWith(`${local}_`)) {
      return true;
    }
  }
  return false;
}

function validateVariableReferences(workflow: Workflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const defined = new Set(Object.keys(workflow.variables ?? {}));
  const loopLocals = loopLocalNames(workflow);

  function check(text: string, path: string, locals: Iterable<string>): void {
    let remaining = text;

    for (const match of text.matchAll(VARIABLE_REFERENCE)) {
      const name = match[1];
      if (name && !defined.has(name) && !name.startsWith('__') && !isLoopLocal(name, locals)) {
        issues.push({ path, message: `undefined variable: ${name}` });
      }
      if (match[0]) {
        remaining = remaining.replace(match[0], '');
      }
    }

    if (remaining.includes('{{')) {
      issues.push({ path, message: 'malformed variable reference' });
    }
  }

  workflow.nodes.forEach((node, index) => {
    if (!node.params) {
      return;
    }

    const strings: StringValue[] = [];
    collectStrings(node.params, `/nodes/${index}/params`, strings);
    const locals = loopLocals.byNode.get(node.id) ?? [];
    strings.forEach(({ path, text }) => check(text, path, locals));
  });

  workflow.edges?.forEach((edge, index) => {
    if (edge.condition) {
      check(edge.condition, `/edges/${index}/condition`, loopLocals.all);
    }
  });

  return issues;
}

function hasBalancedSymbols(text: string, open: string, close: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === open) {
      depth += 1;
    } else if (char === close) {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

function hasBalancedQuotes(text: string): boolean {
  let single = false;
  let double = false;
  let escaped = false;

  for (const char of text) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === "'" && !double) {
      single = !single;
    } else if (char === '"' && !single) {
      double = !double;
    }
  }

  return !single && !double;
}

function validateCondition(condition: string, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const trimmed = condition.trim();

  if (trimmed.length === 0) {
    return [{ path, message: 'condition must not be empty' }];
  }
  if (!hasBalancedSymbols(trimmed, '(', ')')) {
    issues.push({ path, message: 'unbalanced parentheses in condition' });
  }
  if (!hasBalancedQuotes(trimmed)) {
    issues.push({ path, message: 'unbalanced quotes in condition' });
  }

  const hasComparison =
    /(==|!=|>=|<=|>|<|\bcontains\b|\bstartsWith\b|\bendsWith\b|\b&&\b|\b\|\|\b)/.test(trimmed);
  const hasVariable = /\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\}/.test(trimmed);
  const isBoolean = /^(true|false)$/i.test(trimmed);

  if (!hasComparison && !hasVariable && !isBoolean) {
    issues.push({
      path,
      message: 'condition must contain a comparison, variable reference, or boolean literal',
    });
  }

  return issues;
}

function validateConditions(workflow: Workflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  workflow.nodes.forEach((node, index) => {
    if (node.type === 'logic.if') {
      const condition = node.params?.condition;
      if (typeof condition === 'string') {
        issues.push(...validateCondition(condition, `/nodes/${index}/params/condition`));
      }
    }
  });

  workflow.edges?.forEach((edge, index) => {
    if (typeof edge.condition === 'string') {
      issues.push(...validateCondition(edge.condition, `/edges/${index}/condition`));
    }
  });

  return issues;
}

export interface NodeLifecycle {
  status: 'deprecated' | 'retired';
  since: string;
  replacement?: string;
  message: string;
}

/**
 * Node types that are no longer accepted by the schema. A replacement means the
 * migration can rewrite the node in place; without one the workflow must be
 * edited by a human.
 */
export const NODE_LIFECYCLE: Record<string, NodeLifecycle> = {
  'common.delay': {
    status: 'retired',
    since: '1.0.0',
    replacement: 'logic.wait',
    message: '通用延时已并入流程控制的等待节点',
  },
  'ocr.qrDecode': {
    status: 'retired',
    since: '1.0.0',
    replacement: 'data.qr.decode',
    message: '二维码识别已并入数据动作 data.qr.decode',
  },
  'ocr.recognize': {
    status: 'retired',
    since: '1.0.0',
    message: '图片识别节点已移除，请改用专业 OCR 工具或人工处理',
  },
  'ocr.extractFields': {
    status: 'retired',
    since: '1.0.0',
    message: '票据字段提取节点已移除，请改用专业 OCR 工具或人工处理',
  },
  'data.pdf.extract': {
    status: 'retired',
    since: '1.0.0',
    message: 'PDF 处理已从产品中移除，请改用 WPS/Office 等专业软件',
  },
  'data.word.read': {
    status: 'retired',
    since: '1.0.0',
    message: 'Word 处理已从产品中移除，请改用 WPS/Office 等专业软件',
  },
  'data.ppt.create': {
    status: 'retired',
    since: '1.0.0',
    message: 'PPT 处理已从产品中移除，请改用 WPS/Office 等专业软件',
  },
};

const RETIRED_NODE_PREFIX = /^data\.(pdf|word|ppt)\./;

export interface WorkflowMigrationResult {
  workflow: Workflow;
  changed: boolean;
  issues: ValidationIssue[];
}

/** Rewrite known aliases and report retired nodes without mutating the input. */
export function migrateWorkflow(input: unknown): WorkflowMigrationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      workflow: input as Workflow,
      changed: false,
      issues: [{ path: '/', message: 'workflow must be an object' }],
    };
  }
  const workflow = JSON.parse(JSON.stringify(input)) as Workflow;
  const issues: ValidationIssue[] = [];
  if (!Array.isArray(workflow.nodes)) {
    return {
      workflow,
      changed: false,
      issues: [{ path: '/nodes', message: 'workflow nodes must be an array' }],
    };
  }
  let changed = false;
  workflow.nodes = workflow.nodes.map((node, index) => {
    const lifecycle =
      NODE_LIFECYCLE[node.type] ??
      (RETIRED_NODE_PREFIX.test(node.type)
        ? {
            status: 'retired' as const,
            since: '1.0.0',
            message: '文档处理节点已从产品中移除',
          }
        : undefined);
    if (!lifecycle) return node;
    if (lifecycle.replacement) {
      changed = true;
      return { ...node, type: lifecycle.replacement };
    }
    issues.push({ path: `/nodes/${index}/type`, message: lifecycle.message });
    return node;
  });
  return { workflow, changed, issues };
}

export function nodeLifecycle(type: string): NodeLifecycle | undefined {
  return (
    NODE_LIFECYCLE[type] ??
    (RETIRED_NODE_PREFIX.test(type)
      ? {
          status: 'retired',
          since: '1.0.0',
          message: '文档处理节点已从产品中移除',
        }
      : undefined)
  );
}

export function validateWorkflow(input: unknown): ValidationResult {
  const schemaValid = validateSchema(input) as boolean;
  if (!schemaValid) {
    return {
      valid: false,
      issues: (validateSchema.errors ?? []).map((error) => toIssue(error)),
    };
  }

  const workflow = input as Workflow;
  const issues = [
    ...validateGraph(workflow),
    ...validateNodeParams(workflow),
    ...validateVariableReferences(workflow),
    ...validateConditions(workflow),
  ];

  return { valid: issues.length === 0, issues };
}

export function parseWorkflowJson(text: string): ValidationResult {
  let value: unknown;

  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      valid: false,
      issues: [
        {
          path: '/',
          message: `invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  return validateWorkflow(value);
}

export function isSupportedSchemaVersion(value: unknown): value is typeof WORKFLOW_SCHEMA_VERSION {
  return value === WORKFLOW_SCHEMA_VERSION;
}
