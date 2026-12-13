import { readFileSync } from 'node:fs';

export interface Faq {
  question: string;
  answer: string;
}

export interface Scenario {
  slug: string;
  nav: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  pains: string[];
  automations: string[];
  steps: Array<{ title: string; text: string }>;
  templateSlugs: string[];
  limits: string[];
  faqs: Faq[];
}

export interface TemplatePage {
  slug: string;
  name: string;
  scenarioSlug: string;
  title: string;
  description: string;
  h1: string;
  intro: string;
  platforms: string[];
  prepare: string[];
  steps: string[];
  notDo: string[];
  timeSaved: string;
  updatedAt: string;
  faqs: Faq[];
}

export interface DocPage {
  slug: string;
  title: string;
  description: string;
  h1: string;
  updatedAt: string;
  sections: Array<{ title: string; paragraphs?: string[]; bullets?: string[] }>;
}

export interface SiteConfig {
  baseUrl: string;
  version: string;
  releaseDate: string;
  installerSize: string;
  sha256: string;
  downloadPath: string;
  supportEmail: string;
  salesEmail: string;
  apiUrl: string;
}

function readJson(path: URL): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const tauriConfig = readJson(new URL('../../desktop/src-tauri/tauri.conf.json', import.meta.url));
const release = readJson(new URL('../release.json', import.meta.url));
const fallbackVersion = typeof tauriConfig?.version === 'string' ? tauriConfig.version : '0.0.0';

export const SITE: SiteConfig = {
  baseUrl: process.env.SITE_URL?.replace(/\/+$/, '') ?? 'https://dingbantongshi.example',
  version:
    process.env.DINGBANTONGSHI_VERSION ??
    (typeof release?.version === 'string' ? release.version : fallbackVersion),
  releaseDate:
    process.env.DINGBANTONGSHI_RELEASE_DATE ??
    (typeof release?.releaseDate === 'string' ? release.releaseDate : '2026-12-07'),
  installerSize:
    process.env.DINGBANTONGSHI_INSTALLER_SIZE ??
    (typeof release?.size === 'string' ? release.size : '待发布'),
  sha256:
    process.env.DINGBANTONGSHI_INSTALLER_SHA256 ??
    (typeof release?.sha256 === 'string'
      ? release.sha256
      : '安装包发布后在这里显示 SHA256，当前为预览占位。'),
  downloadPath: '/downloads/DingBanTongShi-setup.exe',
  supportEmail: 'support@dingbantongshi.example',
  salesEmail: 'sales@dingbantongshi.example',
  apiUrl: process.env.SITE_API_URL ?? 'http://127.0.0.1:8788',
};

export const SCENARIOS: Scenario[] = [
  {
    slug: 'file-archive',
    nav: '文件归档',
    title: '文件归档自动化：按规则重命名和整理下载文件 |顶班同事',
    description: '监控指定文件夹，按命名规则重命名文件，并按日期或类型归档到目标目录。',
    h1: '文件归档自动化：按规则整理下载文件',
    intro:
      '下载目录和共享盘里的文件越来越多时，先统一命名再归档，比事后翻找更省时间。顶班同事可以固定一套本地文件整理规则。',
    pains: [
      '下载目录文件混杂，靠人工逐个改名。',
      '月底集中整理，容易漏文件或放错目录。',
      '共享盘目录结构不统一，其他人找不到文件。',
    ],
    automations: [
      '监控指定文件夹的新文件或变化。',
      '按日期、业务编号或名称规则重命名。',
      '按日期或文件类型移动到归档目录。',
      '保留原始文件或复制一份作为备份。',
    ],
    steps: [
      {
        title: '选择文件模板',
        text: '填写待整理文件夹、命名规则和归档根目录。',
      },
      {
        title: '先用少量文件试跑',
        text: '确认命名和目录结构符合团队习惯，再批量执行。',
      },
      {
        title: '设置触发方式',
        text: '可以手动运行，也可以按计划或文件变化触发。',
      },
    ],
    templateSlugs: ['file-batch-rename'],
    limits: [
      '文件被其他程序占用时可能无法移动。',
      '重命名规则需要覆盖真实文件名变体。',
      '不建议对系统目录和程序安装目录执行归档。',
    ],
    faqs: [
      {
        question: '会删除原文件吗？',
        answer: '默认是移动或复制，不会静默删除；删除需要单独的步骤并经过确认。',
      },
      {
        question: '能按文件内容分类吗？',
        answer: '可以按文件名、扩展名、修改时间和文件夹规则分类；内容识别不在文件归档模板范围内。',
      },
    ],
  },
  {
    slug: 'finance-reconciliation',
    nav: '财务对账',
    title: '财务对账自动化：自动下载流水并生成对账表 |顶班同事',
    description:
      '用顶班同事自动打开银行或支付平台、下载流水、整理成 Excel 和 CSV 对账表。任务在本地执行，业务数据不上传云端。',
    h1: '财务对账自动化：自动下载流水并生成对账表',
    intro:
      '每月对账往往不是“算不出来”，而是下载流水、复制粘贴、核对格式占掉了大量时间。顶班同事把重复的网页下载和 Excel 整理串成一条本地任务。',
    pains: [
      '多个平台分别登录、下载，文件名和格式各不相同。',
      '复制到 Excel 后还要删表头、调列宽、核对日期。',
      '月底集中处理，容易漏下载或重复下载。',
      '财务数据敏感，不希望上传到第三方云表格。',
    ],
    automations: [
      '打开银行或支付平台的对账页面。',
      '等待流水列表加载完成后读取表格。',
      '生成标准 Excel 对账表，并另存一份 CSV。',
      '把当月文件复制到备份文件夹。',
      '失败时保留截图和步骤记录，便于人工核对。',
    ],
    steps: [
      {
        title: '选一个对账模板',
        text: '模板默认包含「打开流水页 → 读取表格 → 生成 Excel/CSV」，把网址和文件夹改成你自己的。',
      },
      {
        title: '试跑一次并核对',
        text: '先手动运行，检查日期范围、金额格式和保存位置；高风险写入步骤会要求确认。',
      },
      {
        title: '设置每月运行',
        text: '在客户端设置每月某天自动运行。任务保持本地执行，断网时已授权任务仍可运行。',
      },
    ],
    templateSlugs: [
      'bank-statement-download',
      'bank-statement-reconciliation-excel',
      'weekly-report-summary',
    ],
    limits: [
      '需要你能正常登录对应平台，并具备下载流水的权限。',
      '验证码、短信验证或银行 U 盾需要人工完成。',
      '平台改版后，模板可能需要更新网页定位。',
      '扫描件、图片对账单需要先用专业 OCR 工具或人工识别；文档编辑交给 WPS/Office 等专业软件。',
    ],
    faqs: [
      {
        question: '流水会传到顶班同事云端吗？',
        answer:
          '不会。任务在本地执行，云端只保存授权、模板版本和运行摘要。业务文件、账号密码和网页内容不离开你的电脑。',
      },
      {
        question: '支持哪些银行或支付平台？',
        answer:
          '模板通过网页上的文字和表格定位，不绑定特定银行。只要能正常登录网页版并看到流水表格，就可以按模板修改使用。我们不声称与任何银行存在官方合作。',
      },
      {
        question: '对账过程中需要人工吗？',
        answer:
          '登录验证码、U 盾、短信确认需要人工处理。其余下载和整理可以自动完成；涉及写入或移动文件时会先请你确认。',
      },
      {
        question: 'Excel 格式可以改吗？',
        answer: '可以。在画布里修改工作表名称、保存路径，或在模板基础上增加文件归档步骤。',
      },
      {
        question: '失败后怎么办？',
        answer:
          '运行记录会显示失败步骤、耗时和截图路径，并提供重试、跳过、继续、停止和提交诊断五个恢复动作。',
      },
    ],
  },
  {
    slug: 'ecommerce-orders',
    nav: '电商订单',
    title: '电商订单汇总：自动导出订单并整理 Excel |顶班同事',
    description:
      '自动打开电商后台、读取订单表、导出 Excel 和兼容旧系统的 CSV。适合每天重复导出订单的运营和财务人员，本地执行。',
    h1: '电商订单汇总：自动导出订单并整理 Excel',
    intro:
      '订单导出通常是一个固定动作：登录后台、筛选日期、导出、解压、复制到汇总表。顶班同事把这些步骤固定下来，减少每天重复操作。',
    pains: [
      '每天在不同后台重复筛选日期和导出。',
      '多个店铺的订单格式不同，汇总容易出错。',
      '手工复制容易漏单，排查耗时。',
      '旧系统只认 GBK 编码的 CSV。',
    ],
    automations: [
      '打开订单后台并等待订单列表。',
      '读取订单表格或点击后台导出按钮。',
      '生成 Excel 汇总，并按需要另存 GBK CSV。',
      '复制一份到共享盘或备份目录。',
      '运行完成后发送桌面通知。',
    ],
    steps: [
      {
        title: '选择订单模板',
        text: '把后台网址、订单表格位置和保存文件夹替换成你的实际信息。',
      },
      {
        title: '确认字段和编码',
        text: 'Excel 使用标准工作表；需要给旧 ERP 导入时选择 GBK CSV。',
      },
      {
        title: '每天定时运行',
        text: '设置每天固定时间运行，失败会在客户端提示并暂停队列等待处理。',
      },
    ],
    templateSlugs: ['ecommerce-orders-export', 'multi-platform-order-summary', 'csv-cleanup'],
    limits: [
      '需要店铺账号具备订单查看和导出权限。',
      '平台风控或验证码需要人工完成。',
      '不同平台的字段映射可能需要调整模板。',
      '订单量特别大时，导出和读取时间会变长。',
    ],
    faqs: [
      {
        question: '会代替我在平台后台操作吗？',
        answer:
          '顶班同事按你录制的步骤在本机浏览器里操作，不会远程控制你的电脑，也不会把账号密码上传云端。',
      },
      {
        question: '能同时汇总多个店铺吗？',
        answer:
          '可以串多个「打开后台 → 读取订单」步骤，再写入同一张汇总表。每个店铺的登录和页面结构需要分别配置。',
      },
      {
        question: '平台改版怎么办？',
        answer: '如果页面文字或表格位置变化，需要更新对应步骤。失败记录会指出是哪一步找不到内容。',
      },
      {
        question: '订单数据会保存在哪里？',
        answer: '保存在你指定的本地 Excel/CSV 文件。云端只接收运行摘要，例如成功/失败和耗时。',
      },
    ],
  },
];

export const TEMPLATES: TemplatePage[] = [
  {
    slug: 'bank-statement-download',
    name: '银行流水批量下载',
    scenarioSlug: 'finance-reconciliation',
    title: '银行流水批量下载模板：按月份保存到本地 |顶班同事',
    description:
      '自动登录网页版银行或支付平台，按月份下载流水文件到指定文件夹。本地执行，可设置每月自动运行。',
    h1: '银行流水批量下载模板',
    intro:
      '适合每月需要从同一平台下载流水、再手工改名的财务人员。模板把打开页面、选择日期、点击下载和保存文件固定下来。',
    platforms: ['网页版银行或支付平台（以实际页面为准）'],
    prepare: ['可正常登录的账号', '下载文件夹路径', '需要下载的月份范围'],
    steps: [
      '打开流水查询页面并等待列表出现。',
      '选择查询日期或月份。',
      '点击下载按钮并保存到指定文件夹。',
      '按「平台-年月」重命名文件（可选）。',
    ],
    notDo: ['不绕过短信、U 盾或验证码', '不保存银行密码到云端'],
    timeSaved: '每月约 10～20 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '银行页面改版会失效吗？',
        answer: '可能会。需要更新页面文字或下载按钮定位，失败记录会指出具体步骤。',
      },
      {
        question: '能同时下载多个账户吗？',
        answer: '可以增加多个步骤，但每个账户需要单独登录或切换。',
      },
    ],
  },
  {
    slug: 'bank-statement-reconciliation-excel',
    name: '银行流水生成对账 Excel',
    scenarioSlug: 'finance-reconciliation',
    title: '银行流水生成对账 Excel 模板 |顶班同事',
    description: '读取网页流水表，生成标准 Excel 对账表并另存 CSV。适合财务对账、流水汇总和备份。',
    h1: '银行流水生成对账 Excel 模板',
    intro:
      '把网页上的流水表直接变成可筛选的 Excel，并在本地保留 CSV 备份，减少复制粘贴和格式调整。',
    platforms: ['网页版银行或支付平台', 'Excel / WPS 表格'],
    prepare: ['流水表格页面', 'Excel 保存路径', '工作表名称'],
    steps: [
      '打开流水页面并读取表格。',
      '写入 Excel 工作表。',
      '另存 CSV 备份。',
      '把当月文件复制到归档目录。',
    ],
    notDo: ['不做自动记账凭证', '不替代会计复核'],
    timeSaved: '每次约 15～30 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '金额和日期格式会保留吗？',
        answer: '默认按网页文本写入；可在 Excel 中设置单元格格式，或在模板中调整列。',
      },
      {
        question: '可以只保留部分列吗？',
        answer: 'v1 默认读取整张表；需要删列时可在 Excel 另存或后续增加处理步骤。',
      },
    ],
  },
  {
    slug: 'ecommerce-orders-export',
    name: '电商订单导出 Excel',
    scenarioSlug: 'ecommerce-orders',
    title: '电商订单导出 Excel 模板：每日订单自动汇总 |顶班同事',
    description:
      '自动打开电商后台、筛选订单并导出 Excel。适合每天重复导出订单的运营人员，本地执行。',
    h1: '电商订单导出 Excel 模板',
    intro: '把每天固定时间的订单导出变成一条本地任务：打开后台、筛选日期、读取订单表、保存 Excel。',
    platforms: ['网页版电商后台（以实际页面为准）'],
    prepare: ['店铺账号和订单查看权限', '保存文件夹', '导出日期规则'],
    steps: [
      '打开订单列表页面。',
      '等待订单表格加载。',
      '读取订单表并写入 Excel。',
      '复制一份到备份目录。',
    ],
    notDo: ['不修改订单状态', '不处理退款和售后操作'],
    timeSaved: '每天约 10～20 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '支持哪些平台？',
        answer:
          '模板按网页结构和文字定位，不绑定平台。只要订单能在网页表格中看到，就可以按实际页面调整。',
      },
      {
        question: '会触发平台风控吗？',
        answer: '顶班同事按正常人工节奏操作，但平台规则不同。请遵守平台条款，避免高频重复请求。',
      },
    ],
  },
  {
    slug: 'multi-platform-order-summary',
    name: '多平台订单汇总',
    scenarioSlug: 'ecommerce-orders',
    title: '多平台订单汇总模板：多个后台写入一张表 |顶班同事',
    description: '依次打开多个电商后台，读取订单表并写入同一张 Excel 汇总表。适合多店铺运营。',
    h1: '多平台订单汇总模板',
    intro:
      '多个店铺分别导出再手工合并很耗时。模板把每个后台的订单读取步骤串起来，最后统一写入汇总表。',
    platforms: ['多个网页版电商后台', 'Excel / WPS 表格'],
    prepare: ['每个后台的登录信息', '统一的字段映射', '汇总文件路径'],
    steps: [
      '打开第一个后台并读取订单。',
      '追加写入汇总工作表。',
      '切换到下一个后台并重复。',
      '保存并复制备份。',
    ],
    notDo: ['不自动处理平台之间字段差异', '不保证所有平台导出字段一致'],
    timeSaved: '每天约 20～40 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '字段不一致怎么办？',
        answer: '需要先统一各平台的表头，或在模板中分别保存到不同工作表再人工合并。',
      },
      {
        question: '能按店铺拆分文件吗？',
        answer: '可以复制模板，为每个店铺设置不同的保存路径。',
      },
    ],
  },
  {
    slug: 'web-form-entry',
    name: '网页表单批量录入',
    scenarioSlug: 'finance-reconciliation',
    title: '网页表单批量录入模板：自动填写重复字段 |顶班同事',
    description: '把固定字段自动填写到网页表单，减少重复录入。适合后台录入、登记和跨系统数据搬运。',
    h1: '网页表单批量录入模板',
    intro:
      '同一个表单每天填写多次时，最容易出错的是复制粘贴。模板把打开页面、填写字段和提交动作固定下来。',
    platforms: ['网页版后台或登记系统'],
    prepare: ['表单字段名称', '要填写的内容', '提交前检查规则'],
    steps: ['打开表单页面。', '填写指定输入框。', '选择下拉项（如需要）。', '提交并记录结果。'],
    notDo: ['不绕过审批权限', '不自动处理验证码'],
    timeSaved: '每次约 5～15 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '可以一次录入多行吗？',
        answer: 'v1 以单条录入为主；批量逐行处理需要后续循环能力或拆分多次运行。',
      },
      {
        question: '提交前能检查吗？',
        answer: '可以先读取页面内容并用条件判断，但复杂校验建议人工确认。',
      },
    ],
  },
  {
    slug: 'weekly-report-summary',
    name: '周报数据自动汇总',
    scenarioSlug: 'finance-reconciliation',
    title: '周报数据自动汇总模板：网页数据整理成 Excel |顶班同事',
    description: '每周从网页或 Excel 读取数据，整理成固定格式的周报表格，减少重复复制和粘贴。',
    h1: '周报数据自动汇总模板',
    intro:
      '周报的数据来源通常固定，但整理动作重复。模板把读取、写入和备份串起来，保留一份可核对的本地文件。',
    platforms: ['网页数据表', 'Excel / WPS 表格'],
    prepare: ['数据来源页面或文件', '周报模板路径', '日期范围'],
    steps: ['打开数据页面或读取 Excel。', '提取本周数据。', '写入周报工作表。', '复制到归档目录。'],
    notDo: ['不自动写分析结论', '不替代业务判断'],
    timeSaved: '每周约 20～30 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '能只取本周数据吗？',
        answer: '需要在页面筛选或 Excel 中限定日期；模板可记录筛选步骤。',
      },
      {
        question: '图表会保留吗？',
        answer: '写入新文件默认只保留数据；复杂图表和格式需要单独模板。',
      },
    ],
  },
  {
    slug: 'file-batch-rename',
    name: '文件批量重命名与归档',
    scenarioSlug: 'file-archive',
    title: '文件批量重命名与归档模板 |顶班同事',
    description: '按日期或名称规则重命名文件，并归档到指定目录。适合票据、下载文件和月报整理。',
    h1: '文件批量重命名与归档模板',
    intro:
      '下载目录里的文件越来越多时，先统一命名再归档，比事后翻找更省时间。模板可以固定一套本地文件整理规则。',
    platforms: ['Windows 文件夹', '本地文件系统'],
    prepare: ['待整理文件夹', '命名规则', '归档目录'],
    steps: ['读取待整理文件。', '按规则重命名。', '移动到归档目录。', '冲突时停止并提示。'],
    notDo: ['不覆盖同名文件', '不静默删除文件'],
    timeSaved: '每 100 个文件约 20 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: '会覆盖同名文件吗？',
        answer: '默认停止并提示；需要覆盖时必须显式确认。',
      },
      {
        question: '能撤销吗？',
        answer: 'v1 不提供一键撤销，执行前会要求确认并保留运行记录。',
      },
    ],
  },
  {
    slug: 'csv-cleanup',
    name: 'CSV 编码转换与整理',
    scenarioSlug: 'ecommerce-orders',
    title: 'CSV 编码转换与整理模板：UTF-8 / GBK 兼容 |顶班同事',
    description: '把网页或 Excel 数据保存成 CSV，并按旧系统要求转换 UTF-8 或 GBK 编码。',
    h1: 'CSV 编码转换与整理模板',
    intro: '很多旧 ERP 只识别 GBK CSV，手工另存容易选错编码。模板把数据写入和编码选择固定下来。',
    platforms: ['CSV 文件', 'Excel / WPS 表格', '旧 ERP 导入'],
    prepare: ['数据来源', '保存路径', '目标系统要求的编码'],
    steps: ['读取网页或 Excel 数据。', '写入 CSV。', '选择 UTF-8 或 GBK。', '复制到导入目录。'],
    notDo: ['不修复复杂乱码', '不校验目标系统全部字段规则'],
    timeSaved: '每次约 5～10 分钟',
    updatedAt: '2026-12-07',
    faqs: [
      {
        question: 'UTF-8 和 GBK 怎么选？',
        answer: '新系统通常用 UTF-8；旧系统不确定时先用少量数据试导入。',
      },
      {
        question: '能处理分隔符吗？',
        answer: '模板默认逗号，可在 CSV 步骤中调整分隔符。',
      },
    ],
  },
];

export const DOCS: DocPage[] = [
  {
    slug: 'quick-start',
    title: '快速开始：10 分钟完成第一个任务 |顶班同事文档',
    description: '从选择模板、修改参数到试跑和发布，完成第一个本地自动化任务。',
    h1: '快速开始：10 分钟完成第一个任务',
    updatedAt: '2026-12-07',
    sections: [
      {
        title: '1. 下载并安装',
        paragraphs: ['从下载页获取 Windows 安装包，按提示完成安装。v1 只支持 Windows 10/11。'],
      },
      {
        title: '2. 选择模板',
        bullets: [
          '财务对账：下载流水并生成 Excel。',
          '电商订单：读取订单表并导出。',
          '票据归档：识别票据并整理文件。',
        ],
      },
      {
        title: '3. 修改参数',
        bullets: [
          '把示例网址改成你的实际后台网址。',
          '把保存路径改成你的文件夹。',
          '检查每一步的业务描述是否符合预期。',
        ],
      },
      {
        title: '4. 试跑并确认',
        paragraphs: ['点击「试跑」查看步骤耗时和结果。涉及写入、移动或归档文件时会先弹出确认。'],
      },
      {
        title: '5. 发布并设置运行计划',
        paragraphs: [
          '发布版本后，在「我的任务」设置每天、每周、每月或间隔运行。客户端保持打开即可。',
        ],
      },
    ],
  },
  {
    slug: 'activation',
    title: '激活与许可证 |顶班同事文档',
    description: '如何输入激活码、批准设备、查看许可证状态和处理过期或撤销。',
    h1: '激活与许可证',
    updatedAt: '2026-12-07',
    sections: [
      {
        title: '输入激活码',
        paragraphs: ['在设置 → 云端授权中填写平台提供的激活码和设备名称。'],
      },
      {
        title: '设备审批',
        paragraphs: [
          '激活后设备处于待审批状态。企业管理员在客户端企业管理或平台后台批准后，摘要才可上报。',
        ],
      },
      {
        title: '许可证状态',
        bullets: [
          'active：正常执行和同步。',
          'grace：已到期但在宽限期，尽快续费。',
          'expired / revoked：云端功能受限，任务执行前会提示。',
        ],
      },
      {
        title: '断网怎么办',
        paragraphs: [
          '已授权的本地任务可以继续执行；运行摘要进入待补报队列，恢复网络后在设置中补报。',
        ],
      },
    ],
  },
  {
    slug: 'troubleshooting',
    title: '常见失败与排查 |顶班同事文档',
    description: '页面找不到、登录失效、文件被占用、桌面控件无法识别等常见问题的处理方式。',
    h1: '常见失败与排查',
    updatedAt: '2026-12-07',
    sections: [
      {
        title: '页面上找不到内容',
        bullets: [
          '确认页面已经加载完成，增加等待步骤。',
          '检查页面文字是否改版。',
          '查看失败截图和步骤记录。',
        ],
      },
      {
        title: '登录失效',
        paragraphs: ['重新登录后运行；不要把密码写在流程参数里，使用本机凭证保险库。'],
      },
      {
        title: '文件被占用',
        paragraphs: ['关闭正在使用该文件的 Excel 或 WPS，再重试。'],
      },
      {
        title: '桌面控件无法识别',
        paragraphs: [
          '确认窗口处于解锁状态；老系统可能缺少可访问性信息，可尝试 OCR 兜底或改为网页操作。',
        ],
      },
      {
        title: '提交诊断',
        paragraphs: ['运行失败后可生成诊断包，包含脱敏运行摘要和步骤信息，不包含密码。'],
      },
    ],
  },
  {
    slug: 'security',
    title: '安全与数据边界 |顶班同事文档',
    description: '本地执行、凭证加密、日志脱敏、云端摘要和平台管理边界说明。',
    h1: '安全与数据边界',
    updatedAt: '2026-12-07',
    sections: [
      {
        title: '任务在本地执行',
        paragraphs: [
          '顶班同事不使用云端远程控制你的电脑。浏览器、桌面软件、Excel 和文件操作都在本机完成。',
        ],
      },
      {
        title: '凭证',
        bullets: [
          '密码使用 Windows 用户密钥加密保存。',
          '云端不保存密码。',
          '日志默认脱敏密码、Cookie 和 Token。',
        ],
      },
      {
        title: '云端保存什么',
        bullets: [
          '企业、成员、设备、许可证。',
          '签名模板和动作包。',
          '运行摘要：任务名、时间、结果、耗时、失败码。',
        ],
      },
      {
        title: '云端不保存什么',
        bullets: ['业务文件、截图、完整日志', '网页内容和账号密码', '客户业务数据'],
      },
      {
        title: '平台管理员边界',
        paragraphs: [
          '平台运营只能管理租户、许可证、官方内容和摘要，不能编辑客户流程、读取业务文件或远程控制设备。',
        ],
      },
    ],
  },
];

export const PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    price: '¥0',
    period: '试用 14 天',
    description: '适合第一次验证场景的个人用户。',
    features: ['1 台设备', '3 个任务', '本地执行', '社区文档'],
  },
  {
    id: 'professional',
    name: 'Professional',
    price: '¥199',
    period: '/月起',
    description: '适合财务、运营和行政的日常重复工作。',
    features: ['5 台设备', '不限任务', '定时运行', '模板中心', '运行摘要', '邮件支持'],
    featured: true,
  },
  {
    id: 'business',
    name: 'Business',
    price: '¥599',
    period: '/月起',
    description: '适合多成员团队和企业管理。',
    features: ['20 台设备', '企业管理', '设备审批', '许可证管理', '审计', '专属支持'],
  },
];

export const FAQS: Faq[] = [
  {
    question: '顶班同事会把我的数据上传云端吗？',
    answer:
      '任务在本地执行，业务文件、网页内容、截图和密码不上传。云端只保存授权、模板版本和运行摘要。',
  },
  {
    question: '支持手机或模拟器吗？',
    answer:
      '支持通过 ADB 连接 Android 真机，不支持 iOS 和 Android 模拟器；桌面自动化仍只支持 Windows 10/11。',
  },
  {
    question: '能在锁屏或远程断开时运行吗？',
    answer: '不能。桌面自动化需要保持 Windows 用户已登录且未锁屏；客户端会提示需要解锁。',
  },
  {
    question: '验证码怎么处理？',
    answer: '验证码、短信、U 盾和生物识别需要人工完成，顶班同事不绕过这些安全机制。',
  },
  {
    question: '可以先试用再购买吗？',
    answer: '可以。下载客户端后使用试用授权验证场景，确认能跑通再购买正式许可证。',
  },
  {
    question: '平台改版导致模板失效怎么办？',
    answer: '可以修改步骤或等待模板更新；运行失败会指出具体步骤并保留截图，便于排查。',
  },
  {
    question: '和银行、电商平台有官方合作吗？',
    answer: '没有。顶班同事是独立的本地自动化工具，不声称与任何银行或电商平台存在官方合作。',
  },
];
