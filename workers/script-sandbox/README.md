# 顶班同事 Windows script sandbox

`dingbantongshi-script-sandbox.exe` runs standard-profile Python/PowerShell code in a Windows AppContainer with a Job Object. The AppContainer has no capabilities, so it has no network access and cannot read user files unless the helper grants an explicit ACL.

## 机制

- 创建/复用 AppContainer 配置 `DingBanTongShi.ScriptSandbox.v1`，通过 `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` 启动进程；`CapabilityCount = 0`，因此没有网络能力。
- 工作目录按 AppContainer SID 授予 `(OI)(CI)(M)`；只读运行时路径授予 `(OI)(CI)(RX)`。
- 进程加入 Job Object：512MB 内存上限、16 个子进程上限、句柄关闭时终止进程树。
- 超时由助手和 Node 双层控制，超时会 `TerminateJobObject`。
- 环境变量由请求 JSON 显式传入，不继承客户端进程的完整环境；`TEMP`/`USERPROFILE` 指向工作目录内的临时目录。
- AppContainer 创建、ACL 授权或启动失败时，助手直接返回 125，不会降级到无网络隔离的路径。

### Python

标准档不使用系统 Python/site-packages。Node 侧会把基础 Python 的运行时（`python.exe`、DLL、`DLLs`、核心 `Lib`，排除 `site-packages`、`test`、`tcl` 等）复制到：

```
%LOCALAPPDATA%\DingBanTongShi\sandbox-acl\python\py-v2-<版本哈希>
```

随后由助手给该副本授予 AppContainer 只读/执行权限。首次复制和授权约需数秒，之后复用缓存。

### PowerShell

工作目录会临时映射到一个空闲盘符（`R:`–`Z:`），避免 PowerShell 在 AppContainer 中统计不可访问的父目录。进程结束后自动 `subst /d`。`-File`、输入/输出路径和 `DINGBANTONGSHI_SANDBOX_CWD` 会重写到映射盘符；相对路径写入映射后的工作目录。

## 请求格式

```json
{
  "command": "C:\\...\\python.exe",
  "args": ["-I", "-S", "-B", "code_runner.py", "request.json"],
  "cwd": "C:\\Users\\...\\Temp\\dingbantongshi-code-...",
  "timeoutMs": 60000,
  "env": [["SystemRoot", "C:\\Windows"], ["PATH", "C:\\Windows\\System32"]],
  "appContainer": true,
  "readOnlyPaths": ["C:\\...\\Python310"],
  "stateDir": "C:\\Users\\...\\AppData\\Local\\DingBanTongShi\\sandbox-acl"
}
```

## 构建

```powershell
powershell -ExecutionPolicy Bypass -File workers/script-sandbox/build.ps1
```

构建后复制到 `apps/desktop/src-tauri/runtime/script-sandbox/`，`prepare-pilot-runtime.ps1` 会自动执行。开发态 ScriptRunner 也会查找 `workers/script-sandbox/target/release/dingbantongshi-script-sandbox.exe`。

## 边界

- 已验证：标准档 Python/PowerShell 无法建立网络连接，无法读取用户目录中的测试文件，可在工作目录读写。
- AppContainer 配置首次创建需要当前用户权限；Python 运行时副本和 ACL 缓存位于 `%LOCALAPPDATA%\DingBanTongShi\sandbox-acl`。
- `trusted` 权限档不经过该助手，按设计允许完整主机访问。
- JavaScript 标准档仍使用 `node:vm`，不在 AppContainer 内。
- 若 AppContainer 创建、ACL 授权或启动失败，标准档脚本会失败并返回明确错误，不会降级到无网络隔离的路径。
