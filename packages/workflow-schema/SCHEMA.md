# 顶班同事 Workflow DSL v0

**版本：** 0.1\
**状态：** M0 基线\
**实现：** `packages/workflow-schema`

DSL 是 顶班同事 执行引擎、可视化设计器、模板和云端内容包的共同格式。v0 只定义结构和校验规则，不定义具体执行实现。

## 1. 顶层结构

```json
{
  "schemaVersion": "0.1",
  "workflowId": "sample-browser-download",
  "name": "示例：下载文件",
  "description": "可选说明",
  "metadata": {},
  "variables": {},
  "startNodeId": "n1",
  "nodes": [],
  "edges": []
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `schemaVersion` | 是 | 当前固定为 `0.1` |
| `workflowId` | 是 | 字母或数字开头，只含字母、数字、`_`、`-` |
| `name` | 是 | 业务名称，1～200 字符 |
| `description` | 否 | 说明，最多 2000 字符 |
| `metadata` | 否 | `platform`、`tags`、`templateId`、`minClientVersion` |
| `variables` | 否 | 变量定义 |
| `startNodeId` | 否 | 起始节点；不填时默认第一个节点 |
| `nodes` | 是 | 至少一个节点 |
| `edges` | 否 | 节点之间的连线 |

## 2. 变量

```json
{
  "downloadDir": { "type": "string", "value": "C:/DingBanTongShi/Downloads" },
  "amount": { "type": "number", "value": 100 },
  "flag": { "type": "boolean", "value": true },
  "today": { "type": "date", "value": "2026-12-07" },
  "orders": { "type": "table", "value": [["order-1", "100"]] },
  "bankPassword": { "type": "secretRef", "value": "bank-main" }
}
```

| 类型 | 值要求 |
|---|---|
| `string` | 字符串 |
| `number` | 数字 |
| `boolean` | 布尔 |
| `date` | 字符串，建议 ISO 日期 |
| `table` | 数组 |
| `secretRef` | 必填字符串，指向本地凭证库中的条目，不是明文密码 |

变量名必须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`。

### 引用语法

在节点参数、条件中使用 `{{变量名}}`：

```json
{ "saveTo": "{{downloadDir}}/orders.xlsx" }
```

`logic.forEach` 的循环体拥有局部变量，不在 `variables` 中声明：

- `itemVariable`：当前行的值；默认 `item`。
- `indexVariable`：当前是第几行（从 1 开始）；默认 `<itemVariable>Index`。
- 当一行是数组时，额外提供 `<itemVariable>_1`、`<itemVariable>_2` 等列变量，例如 `{{row_1}}`。
- 当一行是对象时，额外提供 `<itemVariable>_<字段名>`，例如 `{{row_orderNo}}`。

这些局部变量只在循环体内有效，循环结束后恢复原值。

校验器会检查：

- 引用的变量已定义，或属于当前循环体的局部变量；
- 没有未闭合或格式错误的 `{{...}}`。

## 3. 节点

节点格式：

```json
{
  "id": "n1",
  "type": "browser.open",
  "title": "打开网页",
  "params": { "url": "https://example.com" },
  "body": ["n2", "n3"],
  "retry": 2,
  "timeoutMs": 15000,
  "onError": "stop",
  "continueOnError": false
}
```

- `id`：唯一，字母或数字开头，只含字母、数字、`_`、`-`。
- `type`：必须是下方节点类型之一。
- `params`：按节点类型校验。
- `body`：`logic.forEach` 的循环体或 `logic.try` 的尝试区，按顺序列出节点 ID；容器体只通过容器进入，不会从主流程直接执行。
- `catchBody` / `finallyBody`：仅 `logic.try` 使用，分别是出错处理区和始终执行区。
- `retry`：0～10。
- `timeoutMs`：0～3600000。
- `onError`：`stop`、`continue`、`skip`、`retry`，默认 `stop`。
- `continueOnError`：布尔别名；为 `true` 时等价于 `onError: continue`，`onError` 优先。

### 3.1 浏览器

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `browser.open` | 打开网页 | `url` | `waitFor`、`timeoutMs` | 低 |
| `browser.click` | 点击 | `target` | `button`、`timeoutMs` | 低 |
| `browser.type` | 填写 | `target`、`value` | `clear` | 低 |
| `browser.select` | 选择下拉项 | `target`、`value` | — | 低 |
| `browser.download` | 下载文件 | `saveTo` | `target`、`timeoutMs` | 低 |
| `browser.upload` | 上传文件 | `target`、`files` | — | 中 |
| `browser.readTable` | 读取网页表格 | `target` | `output` | 低 |
| `browser.wait` | 等待页面 | `for` | `target`、`text`、`timeoutMs` | 低 |
| `browser.newTab` | 打开新标签页 | — | `url`、`timeoutMs` | 低 |
| `browser.switchTab` | 切换标签页 | `target` | `timeoutMs` | 低 |
| `browser.closeTab` | 关闭标签页 | — | `target` | 低 |
| `browser.clickPopup` | 点击并切换新窗口 | `target` | `timeoutMs` | 低 |
| `browser.switchFrame` | 切换 iframe | — | `frame`、`reset` | 低 |
| `browser.dialog` | 弹窗处理 | `action` | `promptText` | 低 |
| `browser.rightClick` | 网页右键点击 | `target` | `timeoutMs` | 低 |
| `browser.drag` | 网页拖拽 | `source`、`target` | `timeoutMs` | 低 |
| `browser.screenshot` | 网页截图 | `path` | `target`、`fullPage` | 低 |
| `browser.fillDate` | 填写日期 | `target`、`value` | — | 低 |
| `browser.cookie` | 网页 Cookie | `action` | `name`、`value`、`url`、`output` | 中 |
| `browser.storage` | 网页存储 | `action` | `scope`、`key`、`value`、`output` | 中 |

参数说明：

- `target`：业务可读的定位描述，由执行层解析为语义/文本/图像定位。
- `button`：`left` 或 `right`。
- `for`：`element`、`text`、`networkIdle`。
- `files`：字符串数组，至少一个。
- `output`：可选输出变量名。
- `browser.switchTab.target`：1 开始的标签页序号，或网址/标题中包含的文字。
- `browser.switchFrame`：`frame` 为 iframe 选择器，`reset: true` 回到主页面。
- `browser.dialog.action`：`accept` 或 `dismiss`；设置后对后续弹窗持续生效。
- `browser.screenshot.target` 存在时截取元素，否则截取页面；`fullPage` 默认 `true`。
- `browser.cookie.action`：`get`、`set`、`clear`；`get` 输出 Cookie 数组，`set` 需要 `name` 和 `value`，`url` 默认当前页面。
- `browser.storage.action`：`get`、`set`、`remove`、`clear`；`scope` 为 `local` 或 `session`。

### 3.2 桌面

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `desktop.open` | 打开文件或文件夹 | `path` | — | 低 |
| `desktop.click` | 点击窗口控件 | `target` | `window`、`timeoutMs` | 低 |
| `desktop.doubleClick` | 双击窗口控件 | `target` | `window`、`timeoutMs` | 低 |
| `desktop.rightClick` | 右键点击窗口控件 | `target` | `window`、`timeoutMs` | 低 |
| `desktop.scroll` | 滚动窗口 | `delta` | `target`、`window` | 低 |
| `desktop.drag` | 拖动窗口控件 | `target`、`dx`、`dy` | `window` | 低 |
| `desktop.type` | 输入文字 | `target`、`value` | `window` | 低 |
| `desktop.keys` | 发送快捷键 | `keys` | `window`、`timeoutMs` | 低 |
| `desktop.window` | 窗口操作 | `action` | `title`、`timeoutMs` | 低 |
| `desktop.select` | 选择下拉项或列表项 | `target`、`value` | `window` | 低 |
| `desktop.toggle` | 勾选或取消勾选 | `target`、`checked` | `window` | 低 |
| `desktop.tree` | 展开或折叠树节点 | `target`、`expanded` | `window` | 低 |
| `desktop.waitGone` | 等待控件消失 | `target` | `window`、`timeoutMs` | 低 |
| `desktop.hover` | 鼠标悬停控件 | `target` | `window` | 低 |
| `desktop.screenshot` | 桌面截图 | `path` | `target`、`window`、`region` | 低 |
| `desktop.readTable` | 读取软件表格 | `target` | `window`、`output`、`maxRows` | 低 |
| `desktop.listWindows` | 列出窗口 | — | `filter`、`className`、`processId`、`output` | 低 |
| `desktop.listControls` | 列出窗口控件 | — | `window`、`maxItems`、`output` | 低 |
| `desktop.waitWindow` | 等待窗口出现或消失 | `state` | `title`、`titleRe`、`timeoutMs` | 低 |
| `desktop.moveMouse` | 移动鼠标 | `target` 或 `x`/`y` | `window` | 低 |
| `desktop.waitIdle` | 等待界面空闲 | — | `window`、`timeoutMs`、`stableMs` | 低 |
| `desktop.fileDialog` | 处理文件对话框 | `path` | `mode`、`window` | 中 |
| `desktop.process` | 启动或结束进程 | `action`、`target` | `args`、`output` | 高 |
| `desktop.clickText` | 识别文字并点击 | `text` | `window`、`timeoutMs` | 中 |

`desktop.window.action`：`focus`、`wait`、`close`、`maximize`、`minimize`、`restore`。

`desktop.clipboard.action`：`read`、`write`、`clear`。

`desktop.keys` 的 `keys` 使用业务写法，例如 `Ctrl+S`、`Ctrl+Shift+S`、`Alt+F4`、`Enter`；Win 键组合暂不支持。

### 3.3 数据

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `data.excel.read` | 读取 Excel | `path` | `sheet`、`range`、`output` | 低 |
| `data.excel.write` | 写入 Excel | `path` | `sheet`、`range`、`values` | 中 |
| `data.excel.append` | 追加到 Excel | `path`、`values` | `sheet` | 中 |
| `data.excel.saveAs` | Excel 另存为 | `path`、`saveTo` | `overwrite` | 中 |
| `data.excel.create` | 创建多表 Excel | `path`、`sheets` | — | 中 |
| `data.excel.format` | 设置 Excel 格式 | `path`、`range` | `sheet`、`numberFormat`、`bold`、`fillColor`、`fontColor` | 中 |
| `data.csv.append` | 追加到 CSV | `path`、`values` | `delimiter`、`encoding` | 中 |
| `data.csv.read` | 读取 CSV | `path` | `delimiter`、`encoding`、`output` | 低 |
| `data.csv.write` | 写入 CSV | `path`、`values` | `delimiter`、`encoding` | 中 |
| `data.qr.decode` | 识别二维码/条码 | `path` | `allowEmpty`、`maxResults`、`output` | 低 |
| `data.table` | 表格整理 | `rows`、`operation` | `columnIndex`、`rule`、`columns`、`output` | 低 |
| `data.deleteRows` | 删除表格行 | `table`、`startRow`、`count` | `output` | 低 |
| `data.updateCell` | 更新表格单元格 | `table`、`row`、`columnIndex` | `value`、`output` | 低 |
| `data.xmlGet` | 读取 XML | `source` | `path`、`output` | 低 |
| `data.qr.generate` | 生成二维码 | `text`、`path` | `size`、`errorCorrection`、`overwrite` | 低 |

- `encoding`：`utf-8`、`gbk`、`auto`。
- `values`：二维数组，或 `{{表格变量}}` 引用。
- `data.qr.generate.size`：64～4096 像素，默认 512；`errorCorrection` 支持 `L`、`M`、`Q`、`H`，默认 `M`。
- `data.excel.create.sheets`：工作表名到二维数组的对象。
- `data.deleteRows.startRow`：1 开始的行号，1 是表头；`count` 为删除行数。
- `data.updateCell.row`：1 开始的行号；`columnIndex` 为 0 开始的列号。
- `data.excel.format` 的颜色使用 6 位十六进制；`numberFormat` 直接写入 Excel 格式代码。

### 3.4 文件

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `file.copy` | 复制文件 | `from`、`to` | `overwrite` | 中 |
| `file.move` | 移动文件 | `from`、`to` | `overwrite` | 中 |
| `file.rename` | 重命名文件 | `path`、`newName` | — | 中 |
| `file.archive` | 归档文件 | `path`、`archiveDir` | `rule` | 中 |
| `file.delete` | 删除文件 | `path` | `recycle` | 高 |
| `file.mkdir` | 创建文件夹 | `path` | — | 低 |
| `file.list` | 列出文件夹 | `path` | `pattern`、`maxEntries`、`output` | 低 |
| `file.info` | 查看文件信息 | `path` | `output` | 低 |
| `file.readText` | 读取文本文件 | `path` | `encoding`、`output` | 低 |
| `file.writeText` | 写入文本文件 | `path`、`text` | `append`、`encoding` | 中 |
| `file.hash` | 计算文件哈希 | `path` | `algorithm`、`output` | 低 |
| `file.zip` | 压缩为 ZIP | `source`、`destination` | `overwrite` | 中 |
| `file.unzip` | 解压 ZIP | `path`、`destination` | `overwrite` | 中 |
| `file.reveal` | 打开所在位置 | `path` | — | 低 |
| `file.path` | 处理文件路径 | `path`、`operation` | `other`、`output` | 低 |

`rule`：`byDate`、`byType`、`none`。
`file.delete.recycle`：默认 `true`，删除到回收站；`false` 永久删除。
`file.path.operation`：`dirname`、`basename`、`stem`、`extname`、`absolute`、`join`。

### 3.5 逻辑

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `logic.if` | 条件判断 | `condition` | — | 低 |
| `logic.try` | 异常处理 | `body` | `catchBody`、`finallyBody` | 低 |
| `logic.switch` | 多条件分支 | `expression`、`cases` | — | 低 |
| `logic.forEach` | 逐行处理 | `items`、`body` | `itemVariable`、`indexVariable` | 低 |
| `logic.wait` | 等待 | `ms` 或 `until` 二选一 | — | 低 |
| `logic.subflow` | 运行子流程 | `workflowId` | `inputs`、`outputs` | 低 |
| `logic.stop` | 结束流程 | — | `message` | 低 |
| `logic.string` | 文字处理 | `operation` | `value`、`find`、`replace`、`start`、`length`、`separator`、`pattern`、`group`、`output` | 低 |
| `logic.number` | 数字处理 | `operation` | `value`、`digits`、`output` | 低 |
| `logic.date` | 日期处理 | `operation` | `value`、`amount`、`other`、`format`、`output` | 低 |
| `logic.jsonGet` | 读取 JSON | `json` | `path`、`output` | 低 |
| `logic.while` | 条件循环 | `condition` | `maxIterations` | 低 |
| `logic.break` | 跳出循环 | — | — | 低 |
| `logic.continue` | 继续下一次循环 | — | — | 低 |

- `expression`：要判断的值，例如 `{{status}}`。
- `cases`：字符串数组，按顺序匹配；执行时写入 `__switchCase`（0 开始，未匹配为 -1）和 `__switchValue`，出口边用 `{{__switchCase}} == 1` 之类的条件选择分支。
- `logic.try`：`body` 是尝试区，`catchBody` 在尝试区失败后执行，`finallyBody` 无论成功失败都执行。捕获时写入 `__lastError`、`__lastErrorMessage`、`__lastErrorCode`、`__lastErrorNode`。
- `items`：表格引用或表达式，例如 `{{orders}}`。
- `itemVariable`：循环体内的局部名称，例如 `orderRow`。
- `ms`：0～86400000。
- `until`：条件表达式。
- `logic.subflow.workflowId`：另一个已发布任务的 `workflowId`；桌面端会从已发布任务库解析。
- `inputs`：传给子流程的初始变量对象；`outputs`：子流程成功后带回父流程的变量名数组。
- 子流程失败会按原始错误码向上抛出；直接或间接循环调用会返回 `CIRCULAR_REFERENCE`。
- `logic.stop` 立即结束当前流程并把状态记为成功；`finally` 区仍会执行，`message` 保存到 `__stopMessage`。
- `logic.while` 每轮开始前重新计算 `condition`；`maxIterations` 默认 1000，超过后返回 `CONDITION_ERROR`。
- `logic.break` 结束最近一层循环，`logic.continue` 跳过本轮剩余步骤；放在循环外会返回 `CONDITION_ERROR`。
- `logic.string.operation`：`trim`、`upper`、`lower`、`length`、`contains`、`replace`、`substring`、`split`、`join`、`regexExtract`。
- `logic.number.operation`：`round`、`floor`、`ceil`、`abs`、`sum`、`percent`。
- `logic.date.operation`：`now`、`format`、`addDays`、`diffDays`；`format` 支持 `YYYY`、`MM`、`DD`、`HH`、`mm`、`ss`。
- `logic.jsonGet.path`：点号和数组下标路径，例如 `data.orders[0].id`；缺失返回 `null`。
- `data.xmlGet.source`：XML 内容或 XML 文件路径；`path` 支持 `root/items/item[0]/name` 和 `root/items/item/@id`。
- `data.table.operation`：`dedupe`、`rename`、`validate`；`validate` 输出不合格行并写入 `<output>Count`。

### 3.6 接口与通知

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `integration.http` | HTTP 请求 | `url` | `method`、`headers`、`body`、`json`、`jsonBody`、`saveTo`、`output`、`failOnError`、`timeoutMs` | 中 |
| `integration.email` | 发送邮件 | `host`、`from`、`to` | `port`、`username`、`password`、`subject`、`body`、`useTls`、`useSsl`、`html` | 中 |
| `integration.emailRead` | 读取邮件 | `connection` | `limit`、`unreadOnly`、`output` | 低 |
| `integration.fileWatch` | 等待文件变化 | `path` | `event`、`timeoutMs` | 低 |
| `integration.sftpUpload` | SFTP 上传 | `connection`、`localPath`、`remotePath` | `overwrite` | 中 |
| `integration.sftpDownload` | SFTP 下载 | `connection`、`remotePath`、`localPath` | `overwrite` | 中 |
| `integration.sftpList` | SFTP 列目录 | `connection` | `remotePath`、`pattern`、`maxEntries`、`output` | 低 |
| `integration.sftpDelete` | SFTP 删除 | `connection`、`remotePath` | `recursive` | 高 |
| `integration.ftpUpload` | FTP 上传 | `connection`、`localPath`、`remotePath` | `overwrite` | 中 |
| `integration.ftpDownload` | FTP 下载 | `connection`、`remotePath`、`localPath` | `overwrite` | 中 |
| `integration.ftpList` | FTP 列目录 | `connection` | `remotePath`、`pattern`、`maxEntries`、`output` | 低 |
| `integration.ftpDelete` | FTP 删除 | `connection`、`remotePath` | `recursive` | 高 |
| `integration.cloudUpload` | 云盘上传 | `connection`、`localPath`、`remotePath` | `overwrite` | 中 |
| `integration.cloudDownload` | 云盘下载 | `connection`、`remotePath`、`localPath` | `overwrite` | 中 |
| `integration.cloudList` | 云盘列目录 | `connection` | `remotePath`、`maxEntries`、`output` | 低 |
| `integration.cloudDelete` | 云盘删除 | `connection`、`remotePath` | `recursive` | 高 |
| `integration.sms` | 发送短信 | `connection`、`phoneNumbers`、`signName`、`templateCode` | `templateParams`、`output` | 中 |
| `integration.voice` | 语音通知 | `connection`、`phoneNumbers`、`templateCode` | `templateParams`、`playTimes`、`calledShowNumber`、`output` | 中 |
| `integration.database` | 数据库查询 | `database`、`query` | `driver`、`params`、`output` | 中 |
| `integration.databaseExecute` | 数据库写入 | `database`、`query` | `driver`、`params`、`output` | 高 |
| `integration.im` | 企业 IM 通知 | `webhook`、`message` | `provider`、`title` | 低 |

- `integration.database.database`：SQLite 文件路径，或 `mysql://user:pass@host:3306/db`、`postgresql://...`、`sqlserver://...` 连接串。
- `integration.database.driver`：可通过连接串自动识别；显式值支持 `sqlite`、`mysql`、`postgres`、`sqlserver`。
- `integration.databaseExecute` 返回受影响行数，适合 INSERT、UPDATE、DELETE。
- `integration.im.provider`：`wecom`、`dingtalk`、`feishu`；不填时按 Webhook 域名自动识别。
- `integration.emailRead.connection`：`imaps://user:password@host:993/INBOX` 或 `imap://...`；`limit` 默认 10，`unreadOnly` 只取未读邮件。
- 读取邮件输出 `[UID, 发件人, 主题, 日期, 正文]` 表格。
- `integration.http` 的 `output` 保存响应正文，同时写入 `<output>Status` 状态码。
- SFTP `connection` 使用 `sftp://user:password@host:22/base`；密码和用户名需 URL 编码，可通过 `?key=私钥路径&passphrase=口令&knownHosts=文件` 使用密钥或严格主机校验。
- SFTP 远程相对路径会拼接到连接串里的目录后；`sftpList` 输出 `[名称, 完整路径, 类型, 字节数, 修改时间]` 表格。
- `sftpDelete` 默认只删除文件；删除目录必须在高级参数里显式设置 `recursive: true`。
- FTP `connection` 使用 `ftp://user:password@host:21/base`；`ftps://` 使用显式 FTPS。可通过 `?passive=false&timeout=60&encoding=gbk` 调整传输模式、超时和文件名字符集。
- FTPS 默认校验服务器证书；自签名服务器可在连接后加 `?insecure=true`，仅建议在受控内网使用。
- `ftpList` 输出 `[名称, 完整路径, 类型, 字节数, 修改时间]` 表格；`ftpDelete` 默认只删除文件，删除目录需显式设置 `recursive: true`。
- 云盘 `connection` 支持 S3 兼容对象存储：`s3://ACCESS:SECRET@bucket/prefix?endpoint=https%3A%2F%2F...&region=...`；`oss://`、`cos://`、`minio://`、`r2://`、`obs://` 也可用，但必须带 `endpoint`。
- 云盘 `connection` 也支持 WebDAV：`webdav://user:password@host/base` 或 `webdavs://...`（HTTPS）。
- 云盘 `remotePath` 是相对连接串中目录/前缀的路径；上传时以 `/` 结尾会自动拼接本地文件名。
- `cloudList` 输出 `[名称, 路径, 类型, 字节数, 修改时间]` 表格；对象存储按目录前缀列出下一层。
- `cloudDelete` 默认只删除单个文件/对象；删除 S3 前缀或 WebDAV 目录必须显式设置 `recursive: true`。
- 短信 `connection` 支持阿里云：`aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou`，以及腾讯云：`tencent://SecretId:SecretKey@ap-guangzhou?sdkAppId=1400000000`。
- 短信 `templateParams` 是模板变量；阿里云按变量名发送，腾讯云按对象字段顺序转为模板参数数组。
- 短信 `output` 保存服务商返回的 `provider`、`requestId` 和 `messageIds`。
- 语音通知 `connection` 支持阿里云 TTS：`aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou`，以及腾讯云语音：`tencent://SecretId:SecretKey@ap-guangzhou?voiceSdkAppId=1400000000`。
- 语音通知会为每个手机号单独调用一次服务商接口；`playTimes` 取值 1～3，阿里云专属模式可填 `calledShowNumber`。

### 3.7 人工与确认

| 类型 | 标题 | 必填参数 | 可选参数 | 风险 |
|---|---|---|---|---|
| `human.confirm` | 人工确认 | `prompt` | `timeoutMs` | 低 |
| `human.wait` | 等待人工处理 | `prompt` | `timeoutMs` | 低 |
| `human.input` | 人工输入 | `prompt` | `defaultValue`、`output`、`timeoutMs` | 低 |
| `human.raise` | 主动业务报错 | `message` | `code` | 低 |

- `prompt`：展示给操作员的确认、等待提示或输入内容。
- `timeoutMs`：最长等待时间；确认/输入默认 300000（5 分钟），等待人工处理默认 1800000（30 分钟）。
- `human.wait`：用于验证码、U 盾、人脸识别等人工操作；操作员点击“我已处理完成”后继续。
- `human.input.output`：保存输入值的变量名，默认 `humanInput`。
- `human.raise`：抛出 `BUSINESS_ERROR`，`code` 会写入错误消息，并保存在结构化的 `businessCode` 字段中。
- 确认/输入/处理完成后继续；拒绝、取消或超时返回 `HUMAN_REQUIRED`。

## 4. 条件和边

边格式：

```json
{ "from": "n1", "to": "n2", "condition": "{{amount}} > 100" }
```

条件支持：

- 比较：`==`、`!=`、`>`、`>=`、`<`、`<=`
- 文本：`contains`、`startsWith`、`endsWith`
- 逻辑：`&&`、`||`
- 操作数：`{{变量}}`、带引号字符串、数字、`true`、`false`
- 括号

校验规则：

- 括号和引号必须配对；
- 条件不能为空；
- 条件必须包含比较运算、变量引用或布尔字面量。

v0 做结构校验，完整求值由执行引擎实现。`logic.if` 的后续走向通过出边的 `condition` 表达。

## 5. 图规则

- 节点 ID 必须唯一。
- 边的 `from` 和 `to` 必须指向已存在的节点。
- 不允许完全重复的边（相同 from、to、condition）。
- `startNodeId` 如果填写，必须存在；不填时默认第一个节点。
- v0 不做可达性、环检测和分支穷尽校验。

## 6. 错误模型

节点级字段：

| 字段 | 说明 |
|---|---|
| `retry` | 最大重试次数，0～10 |
| `timeoutMs` | 单步超时，毫秒 |
| `onError` | 重试耗尽后的动作：`stop`、`continue`、`skip`、`retry` |
| `continueOnError` | `true` 等价于 `onError: continue`，`onError` 优先 |

执行层需要把技术错误映射为业务语言。M1 将定义标准错误码，例如：

- `ELEMENT_NOT_FOUND`
- `TIMEOUT`
- `LOGIN_REQUIRED`
- `HUMAN_REQUIRED`
- `SESSION_LOCKED`
- `NETWORK_ERROR`
- `FILE_LOCKED`
- `PERMISSION_DENIED`
- `DATA_FORMAT_ERROR`
- `OCR_NOT_AVAILABLE`
- `UNKNOWN`

## 7. 版本规则

- `schemaVersion` 使用 `MAJOR.MINOR`。
- 新增可选字段、节点类型或参数：提升 MINOR。
- 删除字段、改变语义、重命名节点：提升 MAJOR，并提供迁移器。
- 节点类型命名固定为 `category.action`，发布后不随意改名。
- 废弃节点先在文档标记，再在下一个 MAJOR 移除。
- 执行引擎必须拒绝不支持的 `schemaVersion`，并给出可读错误。

## 8. 校验 CLI

构建后运行：

```bash
pnpm --filter @dingbantongshi/workflow-schema validate examples/simple.json
```

或：

```bash
pnpm --filter @dingbantongshi/workflow-schema build
node packages/workflow-schema/bin/validate.mjs packages/workflow-schema/examples/simple.json
```

退出码：

- `0`：合法
- `1`：不合法
- `2`：用法或文件读取错误

输出示例：

```text
Invalid workflow: examples/simple.json
- /nodes/1/params/target: must have required property 'target'
```

## 9. 示例

- `examples/simple.json`：最小浏览器流程。
- `examples/full.json`：覆盖全部 v0 节点类型（当前 46 个）。







