#顶班同事自动化平台架构图

- `automation-platform.html`：可编辑的架构图源文件（纯 HTML/CSS，无外部依赖）
- `automation-platform.png`：2x 渲染图，适合直接放进方案、官网或演示文稿

## 图的结构（v3.8）

1. **定位**：RPA 工具 → 自动化平台（多端执行 + 编排 + 治理 + 扩展）
2. **能力域**：浏览器、桌面、移动、文件、数据、API/连接器、调度，以及 AI/OCR/人工横切能力；移动端明确为自研 Android ADB，不依赖 Appium
3. **统一工作流引擎**：条件、循环、变量、异常、子流程、人工暂停
4. **运行平面**：控制面（触发、队列、租约、机器人生命周期）、执行面（本地运行时、无人值守、Worker）、数据面（运行证据、凭证与连接配置、保留治理）
5. **运行闭环与信任边界**：触发 → 队列 → 租约 → Runner → Worker → 证据 → 告警；租户、Runner、Worker、插件和云端之间的信任边界
6. **证据生命周期**：上传 → 哈希/索引 → 分类 → 文本/JSON/图片自动脱敏（OCR 可选）→ 人工兜底 → 保留 → 删除 → 审计
7. **管理与治理**：任务、运行证据、告警、企业权限与审计、发布与变更、多租户运营；新增发布管道（dev/test/prod、审批、canary、回滚）和队列/机器人/发布状态机
8. **扩展生态**：动作目录、连接器层（契约 + HTTP 运行时 + 通用节点 + 注册表/模板库）、代码与扩展运行时、插件信任链（清单 → 文件哈希 → Ed25519 签名 → 可信公钥 → 权限审查 → 安装/启用 → 升级权限差异 → 吊销）、发布者账号/分成账本与市场审核/在线吊销
9. **部署与运行保障**：部署拓扑、可观测/SLO/容量、备份恢复/灾备演练、外部门槛
10. **横切能力**：安全、可观测/SLO、可靠性与灾备、兼容性、国际化

v3.8 重新核对扩展生态与部署运行保障：代码节点沙箱（JS vm、Python/PowerShell AppContainer + Job Object）、插件加载/执行运行时、安装与权限确认 UI、升级权限差异和在线吊销均已落地，代码与扩展运行时标记为已交付；部署与运行保障主链路已交付，正式代码签名、干净 VM 验收与 SLA 等外部发布门槛仍单列为规划中。状态口径不变：已交付 = 仓库代码与测试；部分交付 = 仍有产品内代码缺口；规划中 = 外部门槛或后续增强。当前没有产品内“部分交付”项。

## 重新渲染 PNG

在仓库根目录执行：

```powershell
cd workers/browser-worker
node - <<'EOF'
const { chromium } = require('./node_modules/playwright');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const pagePath = path.resolve('../../docs/architecture/automation-platform.html');
  const imagePath = path.resolve('../../docs/architecture/automation-platform.png');
  await page.goto(pathToFileURL(pagePath).href);
  await page.waitForTimeout(500);
  const height = await page.evaluate(() => Math.ceil(document.querySelector('.canvas').getBoundingClientRect().height));
  await page.setViewportSize({ width: 1440, height });
  await page.screenshot({ path: imagePath, fullPage: true });
  await browser.close();
})();
EOF
```

节点数量来自当前 Schema：浏览器控制 33、网页交互 12、网页数据 14、桌面应用 22、桌面控件 18、Android 设备 38、Android 操作 15、表格处理 20、二维码 2、文件操作 18、图片识别 3、流程控制 17、变量与数据 5、代码与脚本 4、接口与传输 24、消息通知 5、人工协作 5、AI 2，合计 258 个业务动作。能力或数量变化时请同步图中的数字。
