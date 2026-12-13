# ADR-0008: 安装包、代码签名与自动更新

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.8

## 背景

v1 需要验证：

- Tauri NSIS 安装包
- 按用户安装、无需管理员权限
- 安装/卸载路径和数据保留策略
- 测试证书签名、时间戳和验证
- 自动更新检查和下载

## 决策

- 使用 Tauri NSIS bundler，`installMode = currentUser`。
- 安装包手动签名；开发期使用自签名测试证书。
- 自动更新使用 `tauri-plugin-updater`，本地 HTTP feed 用于测试，生产必须 HTTPS。
- 更新包使用 Tauri minisign 签名，公钥写入 `tauri.conf.json`。
- 卸载保留用户数据，不自动删除 `%LOCALAPPDATA%\com.dingbantongshi.desktop` 和 `%APPDATA%\com.dingbantongshi.desktop`。
- 生产使用 OV/EV 代码签名证书；测试证书不进入仓库。

## 实测结果（2026-12-07）

### 安装包

| 项目 | 结果 |
|---|---|
| NSIS | 3.13 + nsis_tauri_utils 0.6.1 |
| 安装包体积 | 5.54 MiB |
| 安装模式 | currentUser，无管理员权限 |
| 安装目录 | `%LOCALAPPDATA%\顶班同事` |
| 安装体积 | 约 24.3 MB |
| 开始菜单 | `%APPDATA%\Microsoft\Windows\Start Menu\Programs\顶班同事.lnk` |
| 启动验证 | 安装后启动成功，窗口标题 `顶班同事` |
| 卸载 | 安装目录、卸载注册表项、快捷方式均移除 |
| 卸载残留 | 应用数据保留（策略） |

### 签名

| 项目 | 结果 |
|---|---|
| 证书 | 自签名 `CN=顶班同事Dev (M0)` |
| Thumbprint | `49DB2CD5E14845BF1EE5DF9FAE498B83BCEFE98E` |
| 算法 | SHA256 |
| 时间戳 | DigiCert SHA256 RSA4096 Timestamp Responder |
| 验证 | 临时信任根证书后 `Get-AuthenticodeSignature` 为 `Valid` |
| 默认信任 | 自签名默认不受信任 |
| signtool | 当前机器未安装 Windows SDK，使用 PowerShell `Set-AuthenticodeSignature` 等价验证 |
| 内部 exe | 未单独签名，仅安装包签名 |

### 自动更新

| 项目 | 结果 |
|---|---|
| 插件 | `tauri-plugin-updater 2.14.1` |
| feed | 本地 HTTP `http://127.0.0.1:8787/latest.json` |
| 模拟版本 | `0.0.1` |
| 下载 | 5,818,016 字节 |
| 签名校验 | 通过（错误签名会拒绝下载） |
| 验证方式 | `DINGBANTONGSHI_M0_UPDATE_DOWNLOAD=1` + 本地 feed |
| 安装/回滚 | 未执行，避免替换当前开发环境 |

## 生产要求

- 代码签名使用 OV 或 EV 证书，禁止发布自签名包。
- 成本/周期按 CA 报价为准，规划估算：
  - OV 证书约 200～400 美元/年，验证通常 1～5 个工作日。
  - EV 证书约 400～800 美元/年，通常需要硬件令牌，周期更长。
- 更新 feed 必须使用 HTTPS，并移除 `dangerousInsecureTransportProtocol`。
- 更新私钥不能提交仓库；使用 CI secret 或密钥管理服务。
- 安装包和更新包必须在 CI 中签名，并保留时间戳。
- 建议同时签名内部 exe（Tauri `signCommand` 或构建脚本），减少安全软件误报。
- 卸载默认保留用户数据；如需删除，提供显式选项或安装器 hook。

## 后果

好处：

- 按用户安装，无需管理员权限。
- 安装/卸载路径清晰，开始菜单和卸载注册表正常。
- 更新检查和下载可用，签名校验生效。
- 自签名测试流程可重复。

代价与约束：

- 自签名证书默认不受信任，只适合开发验证。
- 当前未安装 `signtool`，生产签名链需要补 Windows SDK。
- 内部 exe 未签名。
- 更新安装和回滚尚未验证。
- 本地 feed 使用 HTTP，仅限开发。
- 卸载保留应用数据，需要文档说明和手动清理入口。

## 备选方案

- MSI：企业分发友好，但按用户安装和自定义卸载策略更复杂。
- 直接绿色版：无需安装，但更新、快捷方式和卸载体验差。
- 不签名：开发可接受，公开发布不可接受。
- 自建更新器：可控，但需自行处理签名、下载、安装和回滚。
