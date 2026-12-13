# DingBanTongShi mobile worker

Android automation through ADB, packaged separately from the browser worker.

## Contents

- `src/mobile.ts` — ADB device targeting, app lifecycle, taps/gestures, text input, files, screenshots and recording.
- `src/mobileRecord.ts` — touch-event parser that turns `getevent` output into tap/long-press/double-tap/swipe steps.
- `src/mobileFallback.ts` — OCR/image fallback target parsing.
- `src/deviceLock.ts` — cross-process per-serial locks shared by every workflow process.
- `bin/mobile-record.mjs` — standalone recorder process; writes steps to a status JSON file and honors a stop file. It maps touches to selectors, merges text typed into an editable field into one `mobile.input` step, and ignores soft-keyboard taps while typing.
- `appcatalog/` and `assets/dingbantongshi-appcatalog.apk` — optional helper that exports app labels and icons for the desktop app picker.

## Commands

```powershell
pnpm --filter @dingbantongshi/mobile-worker build
pnpm --filter @dingbantongshi/mobile-worker test
pnpm --filter @dingbantongshi/mobile-worker typecheck
$env:DINGBANTONGSHI_ANDROID='1'; pnpm --filter @dingbantongshi/mobile-worker test:device
```

The worker has no runtime npm dependencies; deploy it with `pnpm deploy` and point
the desktop recorder at `workers/mobile-worker/bin/mobile-record.mjs`.

## 真机 / 模拟器矩阵

`test/device/mobileMatrix.test.ts` 在真实设备上执行全部 28 个移动节点的底层动作：
安装/卸载/清除、启动/停止、前台应用、选择器点击/长按/双击、坐标手势、滑动/拖动/滚动查找、
输入/按键/等待文本、截图/录屏、文件推拉、通知开关与解析、剪贴板、打开 URL、Shell、双指缩放。

- 默认自动发现所有在线设备并在每台设备上各跑一遍，形成多机型矩阵；测试名会带上设备序列号。
  也可用 `DINGBANTONGSHI_MOBILE_DEVICES=serial1,serial2` 限定设备，或用 `DINGBANTONGSHI_MOBILE_DEVICE=<serial>` 只测一台。
- 2026-12-10 实测：Xiaomi 真机（Android 14）11 通过、1 跳过；Pixel 模拟器（Android 16）11 通过、1 跳过。
  真机跳过双指缩放（系统拒绝 `sendevent` 写 `/dev/input`），模拟器跳过启动器图标手势
  （Pixel 启动器不在 UIA 树中暴露应用图标）；两者合并覆盖全部动作。
- 桌面设计器的「多设备试跑」会把同一工作流依次跑在选中的设备/设备分组上，并在同一张步骤矩阵里对比结果；
  批量试跑通过 `DINGBANTONGSHI_MOBILE_DEVICE_FORCE=1` 锁定设备，节点里显式填写的设备会被忽略，保证对比有效。
- Unicode 输入需要设备安装 ADBKeyboard（`com.android.adbkeyboard`）；否则只能输入 ASCII。
- 真机安装 APK 需要开启开发者选项中的“USB 安装”，剪贴板 helper 也依赖该 APK。

### 文字输入录制

点击可编辑控件后，录制器会轮询聚焦输入框的文字变化，把整段输入合并为一条 `mobile.input` 步骤；
继续输入会更新同一步而不是追加。软键盘按键（IME 包内的节点）和输入期间的滑动/缩放手势不会单独记录，
停止录制前会再取一次最终文本。2026-12-11 在 Pixel 模拟器上用内核级触摸 + `adb shell input text` 验证：
点击搜索框记录为 `mobile.tap`，输入 `hello123` 合并为一条 `mobile.input`，键盘按键未产生额外步骤。

## 能力预检

`MobileWorker.capabilities()` 返回型号、Android 版本、root、ADBKeyboard、`/dev/input`
写权限、锁屏状态与剪贴板 helper，并给出可操作提示。运行器在执行移动工作流前调用它：
双指缩放缺少触摸注入、Unicode 输入缺少 ADBKeyboard、设备锁屏时会直接失败并说明原因；
其余缺失能力以 warning 输出。MIUI 拒绝 APK 安装时会提示开启“USB 安装”。
桌面设置页的移动设备矩阵会自动巡检并展示这些能力，悬停标签可查看处理建议。

触摸设备按真实 `getevent -p` 的 `ABS (0003): 0035` 行解析，不再回退到假定的
`/dev/input/event2`。
