# 美团开店宝 · PC 端一键安装与防后台挂机工具 (`pc-launcher`)

专为 [MTPlug-in](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in)（浏览器自动回复插件）与 [MTPlung-in-Wechat](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlung-in-Wechat)（二期 iOS Bark 强响铃 / 企微通知网关）打造的 Windows 原生桌面一键程序。

- **零依赖单文件**：基于 Windows 内置 .NET Framework 4.x 原生编译，生成的 [美团开店宝一键安装挂机工具.exe](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in/pc-launcher/%E7%BE%8E%E5%9B%A2%E5%BC%80%E5%BA%97%E5%AE%9D%E4%B8%80%E9%94%AE%E5%AE%89%E8%A3%85%E6%8C%82%E6%9C%BA%E5%B7%A5%E5%85%B7.exe) 仅约 58 KB，发给任意 Windows 10/11 客服电脑双击即可运行，无需安装 Python / Node.js / 运行库。

## 核心功能

1. **自动识别并部署插件到浏览器**
   - 自动检测上级/当前目录的 `MTPlug-in` 并校验 `manifest.json` 与核心脚本完整性。
   - 自动扫描本机已安装的 **Microsoft Edge**（首选推荐，实测 Edge 158 仍原生支持 `--load-extension` 全自动静默加载）、Google Chrome、Brave、Chromium，并自动识别 Chrome 137+ 版本兼容性。
   - 支持两种部署模式：
     - **复制到本机固定目录**（`%LOCALAPPDATA%\MTBot\ext`，推荐分发给客服电脑，防止误删安装包导致快捷方式失效）。
     - **直连当前源码目录**（开发调试用，改完源码重启挂机窗立即生效）。

2. **一键生成独立挂机快捷方式 + 全套防后台降频参数**
   - 自动在桌面生成独立挂机快捷方式（默认 `美团开店宝-独立挂机.lnk`，修改名称即可多门店独立多开、互不串号），并支持可选加入 Windows 开机自启动。
   - 完整注入以下核心防后台与隔离参数：
     - `--user-data-dir="%LOCALAPPDATA%\MTBot\p\<方案ID>"`：独立隔离配置目录，不与日常浏览器争抢进程（否则日常浏览器会吞掉所有防后台命令行参数），美团登录态持久化保留。
     - `--load-extension="<插件目录>"`：每次启动自动加载 `MTPlug-in`。
     - `--disable-background-timer-throttling`：禁止后台标签页定时器（1.5s 心跳、1~3s 拟人随机延时）被降频。
     - `--disable-renderer-backgrounding`：禁止后台渲染进程降权挂起。
     - `--disable-backgrounding-occluded-windows`：禁止窗口被 Office / 微信等全屏遮挡后休眠假死。
     - `--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabDiscarding`：彻底关闭 Windows 原生遮挡检测、强力唤醒节流与自动内存回收丢弃标签页。
     - `--no-first-run --no-default-browser-check --window-size=1280,860`。
   - 同时自动向独立配置的 `Default\Preferences` 安全合并防休眠偏好（不破坏已有登录 Cookie）：关闭 Edge 睡眠标签页与 Chrome 内存节省模式，将 `meituan.com`、`dianping.com`、`g.dianping.com`、`e.dianping.com` 加入永不休眠白名单，并开启扩展开发者模式与放行桌面通知。

3. **联动二期通知中转网关 (`MTPlung-in-Wechat`)**
   - 自动探测同级 `MTPlung-in-Wechat` 目录与本机 `node.exe`。
   - 支持一键检测本机或远程服务器网关（如 `http://127.0.0.1:3890` 或 `http://192.168.100.11:3890`）在线状态、一键打开网关管理控制台、一键后台无黑框启停本机网关。
   - 可选勾选「双击挂机快捷方式时自动拉起本机网关」，实现一键双启。

## 目录结构

```text
pc-launcher/
├── 美团开店宝一键安装挂机工具.exe     # 编译好的独立可执行程序（双击即用）
├── build.ps1                          # 零依赖 PowerShell 编译脚本（调用系统内置 csc.exe）
├── README.md                          # 本说明文档
└── src/
    ├── AssemblyInfo.cs                # 程序集版本与文件属性
    ├── Models.cs                      # 配置模型、路径与 JSON 持久化
    ├── BrowserDetector.cs             # 浏览器/插件/网关/Node.js 自动检测
    ├── ProfileManager.cs              # 插件同步、防休眠 Preferences 合并与启动参数生成
    ├── ShortcutHelper.cs              # 纯 Win32 IShellLinkW 快捷方式生成（不依赖 WSH）
    ├── GatewayManager.cs              # 二期通知网关健康检查与后台启停
    ├── InstallService.cs              # 一键安装与快捷方式生成编排器
    ├── MainForm.cs                    # WinForms 可视化主界面
    └── Program.cs                     # 入口（支持 GUI / --launch 静默启动 / --self-test 自检）
```

## 修改源码后重新编译

在 Windows PowerShell 中直接运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```
