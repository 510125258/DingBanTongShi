#顶班同事干净虚拟机安装升级测试

更新：2026-12-07

## 1. 目的

在没有任何 Node、Python、顶班同事历史版本的干净 Windows 上验证：

- 安装包可以独立安装，不依赖开发环境。
- 旧版本 0.0.0 可以升级到 1.0.0-rc.1，运行时不丢失。
- 内置 Node、浏览器 Worker、Data/Desktop/OCR Worker 完整。
- 安装后的客户端可以在 `PATH` 只保留 `System32` 的情况下跑通打包流程。
- 卸载不残留程序目录，本地业务数据保留。
- 签名、SHA256、Edge 依赖和系统版本符合发布要求。

## 2. 当前执行状态

**未完成干净 VM 执行。** 构建机是 Windows 11 Home China，未提供 Windows Sandbox，Docker 只有 Linux 容器，VirtualBox/QEMU 未安装，因此不能在本机启动一台全新的 Windows。

已完成：

- `scripts/clean-vm-test.ps1`：可重复的安装/升级/运行/卸载验收脚本。
- `scripts/package-pilot.ps1`：自动生成 Windows Sandbox 配置，并把脚本、旧版安装包、报告目录放入 `dist/pilot`。
- 本机 dry-run 通过（环境检查、安装包 SHA256、签名主体）。
- 本机生命周期自检通过（0.0.0 → 1.0.0-rc.1 → 打包流程 → 卸载），但**不作为干净 VM 证据**。

因此 Go/No-Go 中“干净 VM 安装升级矩阵”仍为未关闭项。

## 3. 推荐环境

| 项目 | 要求 |
|---|---|
| 系统 | Windows 10 22H2 x64 或 Windows 11 x64（各一台） |
| 账户 | 普通本地用户，非管理员，验证 currentUser 安装 |
| 内存/磁盘 | 4 GB / 20 GB 以上 |
| 浏览器 | Microsoft Edge（系统自带） |
| 开发环境 | 不安装 Node、Python、pnpm、Rust |
| 网络 | 可访问顶班同事Cloud API（激活/摘要）；离线安装也应成功 |
| 显示 | 100% 和 125% DPI 各跑一次 |
| 快照 | 安装前打快照，每轮测试后恢复 |

Windows Sandbox（Pro/Enterprise）每次启动都是干净环境，适合快速回归；Hyper-V/VMware/VirtualBox 适合完整矩阵和重启验证。

## 4. Windows Sandbox 快速路径

1. 在 Windows 10/11 Pro/Enterprise 上启用 Windows Sandbox：

   ```powershell
   Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All
   ```

   重启后生效。

2. 在构建机重新生成试点包：

   ```powershell
   powershell -File scripts/package-pilot.ps1
   ```

   产物包含：

   ```text
   dist/pilot/顶班同事_1.0.0-rc.1_x64-setup.exe
   dist/pilot/顶班同事-Pilot.cer
   dist/pilot/clean-vm-test.ps1
   dist/pilot/顶班同事-Pilot.wsb
   dist/pilot/previous/顶班同事_0.0.0_x64-setup.exe
   dist/pilot/sandbox-report/
   ```

3. 双击 `顶班同事-Pilot.wsb`。Sandbox 会把 `dist/pilot` 只读映射到 `C:\顶班同事Pilot`，把报告目录读写映射到 `C:\顶班同事Report`，并以普通用户执行脚本。

4. 等待约 2 分钟，查看：

   ```text
   dist/pilot/sandbox-report/clean-vm-report.json
   ```

   `passed` 必须为 `true`，且 `checks` 中没有 `passed: false`。

5. 关闭 Sandbox。不要在同一 Sandbox 里重复测试；每次重新双击即可获得干净环境。

注意：Sandbox 不验证重启后行为、登录自启动和计划任务；这些必须在完整 VM 中做。

## 5. 完整 VM 路径

1. 新建 Windows 10/11 x64 VM，安装系统更新和 Edge，不打快照前不要安装其他软件。
2. 打快照 `clean-baseline`。
3. 将 `dist/pilot` 以只读共享方式挂载到 VM，例如 `\\vmware-host\Shared Folders\pilot` 或 `Z:\pilot`。
4. 在 VM 中打开 PowerShell，执行：

   ```powershell
   powershell -ExecutionPolicy Bypass -File Z:\pilot\clean-vm-test.ps1 `
     -Installer Z:\pilot\顶班同事_1.0.0-rc.1_x64-setup.exe `
     -PreviousInstaller Z:\pilot\previous\顶班同事_0.0.0_x64-setup.exe `
     -TrustCertificate Z:\pilot\顶班同事-Pilot.cer `
     -ExpectedSha256 028F85CB8396AE2269EE53838B9E8C646D01C18DD7C1469E48EC8644A99EFB30 `
     -ReportPath C:\Users\Public\dingbantongshi-clean-vm-report.json
   ```

5. 把报告复制回构建机 `dist/clean-vm/<os>-<arch>-report.json`。
6. 恢复快照，换 Windows 10 / 125% DPI / 非管理员账户重复。

卸载后检查：

```powershell
Test-Path "$env:LOCALAPPDATA\顶班同事CleanVmTest"   # 应为 False
Test-Path "$env:LOCALAPPDATA\com.dingbantongshi.desktop"  # 应为 True（业务数据保留）
```

## 6. 矩阵

| 编号 | 系统 | 路径 | DPI | 账户 | 必测 |
|---|---|---|---|---|---|
| VM-01 | Windows 11 23H2+ | 全新安装 | 100% | 普通用户 | 是 |
| VM-02 | Windows 11 23H2+ | 0.0.0 → 1.0.0-rc.1 | 100% | 普通用户 | 是 |
| VM-03 | Windows 11 23H2+ | 卸载后重装 | 125% | 普通用户 | 是 |
| VM-04 | Windows 10 22H2 | 全新安装 | 100% | 普通用户 | 是 |
| VM-05 | Windows 10 22H2 | 0.0.0 → 1.0.0-rc.1 | 100% | 普通用户 | 是 |
| VM-06 | Windows 11 | 重启后启动/计划任务 | 100% | 普通用户 | 是 |

VM-06 需要人工补充：

1. 安装并激活。
2. 创建一个每分钟运行的任务。
3. 重启 Windows，登录后不打开客户端，确认托盘/计划任务按设计运行（当前 v1 要求客户端保持打开，若未实现自启动则记录为已知限制）。
4. 锁屏后确认任务被阻止并产生可解释的失败，而不是静默成功。

## 7. 报告字段

```json
{
  "passed": true,
  "dryRun": false,
  "host": { "caption": "Microsoft Windows 11 Pro", "version": "10.0.22631", "build": "22631" },
  "installer": "Z:\\pilot\\顶班同事_1.0.0-rc.1_x64-setup.exe",
  "actualSha256": "028F...",
  "checks": [
    { "name": "os-windows-10-11", "passed": true, "detail": "Microsoft Windows 11 Pro" },
    { "name": "installer-signer", "passed": true, "detail": "Valid / CN=顶班同事Pilot Signing 2026" },
    { "name": "packaged-demo-success", "passed": true, "detail": "workflow success" },
    { "name": "uninstall-clean", "passed": true, "detail": "install directory removed" }
  ],
  "steps": [
    { "step": "install-previous", "status": "passed", "version": "0.0.0" },
    { "step": "install-current", "status": "passed", "version": "1.0.0-rc.1" },
    { "step": "packaged-demo", "status": "passed" },
    { "step": "uninstall", "status": "passed" }
  ]
}
```

## 8. 通过标准

- 所有 `checks[].passed` 为 `true`。
- `installer-sha256` 与发布清单一致。
- `installer-signer` 显示证书主体；正式发布时必须是 OV/EV 证书且状态 `Valid`。
- `packaged-demo-success` 通过，证明不依赖系统 Node/Python。
- `uninstall-clean` 通过；`app-data-retained` 通过。
- 两种 Windows 版本、两种 DPI、非管理员账户均通过。
- VM-06 的重启/锁屏行为有明确记录。

## 9. 已知限制

- 试点包是自签名证书，干净 VM 未导入证书时 `Get-AuthenticodeSignature` 显示 `UnknownError`；脚本只校验签名主体，不把自签名状态当作失败。正式 OV/EV 签名后应改为校验 `Status -eq 'Valid'`。
- Windows Home 不支持 Sandbox；必须使用完整 VM。
- 旧 0.0.0 卸载器不认识 1.0.0 的 `runtime/` 目录，降级回滚后可能残留该目录（见 [rollback-plan.md](rollback-plan.md)）。
- 脚本会强杀 `dingbantongshi-desktop` 进程；不要在有人使用的机器上直接运行。
- 干净 VM 首次启动 OCR 可能较慢，脚本默认等待 30 秒；低配 VM 可传 `-StartupWaitSeconds 60`。

## 10. 记录位置

- 脚本：`scripts/clean-vm-test.ps1`
- 打包集成：`scripts/package-pilot.ps1`
- 本机 dry-run：`dist/clean-vm/dry-run-report.json`
- 本机自检：`dist/clean-vm/host-selftest-report.json`
- 干净 VM 报告：`dist/clean-vm/vm-01-windows11.json` 等（待生成）
