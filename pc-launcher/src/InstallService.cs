using System;
using System.IO;
using System.Reflection;

namespace MTPluginLauncher
{
    public class InstallResult
    {
        public bool Success { get; set; }
        public string DesktopShortcutPath { get; set; }
        public string StartupShortcutPath { get; set; }
        public string FallbackBatPath { get; set; }
        public string ExtensionRuntimeDir { get; set; }
        public string UserDataDir { get; set; }
        public string BrowserArguments { get; set; }
        public bool UsedManagedLauncher { get; set; }
        public string WarningMessage { get; set; }
        public string ErrorMessage { get; set; }
    }

    public static class InstallService
    {
        public static InstallResult InstallAndCreateShortcut(LaunchConfig cfg, Action<string> log)
        {
            var result = new InstallResult();
            try
            {
                if (cfg == null) throw new ArgumentNullException("cfg");

                // 1. Validate browser
                if (string.IsNullOrWhiteSpace(cfg.BrowserPath) || !File.Exists(cfg.BrowserPath))
                {
                    result.ErrorMessage = "未找到指定的浏览器可执行文件，请先选择 Microsoft Edge 或其他 Chromium 浏览器。";
                    return result;
                }

                // 2. Validate extension source directory
                var extInfo = ProfileManager.ValidateExtensionDir(cfg.ExtensionSourceDir);
                if (!extInfo.IsValid)
                {
                    result.ErrorMessage = "插件目录校验失败: " + extInfo.ErrorMessage;
                    return result;
                }
                if (log != null) log("插件校验通过: " + extInfo.Name + " v" + extInfo.Version);

                // 3. Determine runtime extension directory & sync if copy mode
                if (cfg.CopyExtensionToLocalAppData)
                {
                    cfg.ExtensionRuntimeDir = AppPaths.InstalledExtensionDir;
                    ProfileManager.SyncExtensionFiles(cfg.ExtensionSourceDir, cfg.ExtensionRuntimeDir, log);
                }
                else
                {
                    cfg.ExtensionRuntimeDir = Path.GetFullPath(cfg.ExtensionSourceDir);
                    if (log != null) log("开发直连模式：直接使用插件源码目录 " + cfg.ExtensionRuntimeDir);
                }

                // 4. Prepare isolated profile directory & write anti-sleep preferences
                cfg.ProfileId = AppPaths.SanitizeProfileId(cfg.ShortcutName);
                cfg.UserDataDir = AppPaths.GetProfileDir(cfg.ProfileId);
                if (cfg.AntiBg == null) cfg.AntiBg = AntiBgOptions.CreateDefault();

                if (cfg.AntiBg.UseIsolatedProfile)
                {
                    ProfileManager.ConfigureProfilePreferences(cfg.UserDataDir, cfg.AntiBg, log);
                }

                // 5. Persist launch config & fallback .bat script
                cfg.UpdatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
                string browserArgs = ProfileManager.BuildBrowserArguments(cfg);
                JsonStore.Save(AppPaths.GetProfileLaunchConfigPath(cfg.ProfileId), cfg);
                JsonStore.Save(AppPaths.GlobalConfigPath, cfg);
                ProfileManager.WriteFallbackBatScript(cfg, browserArgs);

                // 6. Create Desktop shortcut (.lnk)
                string desktopLnk = ShortcutHelper.GetDesktopShortcutPath(cfg.ShortcutName);
                string shortcutTarget;
                string shortcutArgs;
                string shortcutWorkDir;
                string shortcutDesc = "美团开店宝独立防后台挂机窗口（自动加载 " + extInfo.Name + " v" + extInfo.Version + "）";

                if (cfg.AutoStartLocalGateway)
                {
                    // Managed launcher mode: copy self to %LOCALAPPDATA%\MTBot\MTLauncher.exe
                    string selfExe = Assembly.GetExecutingAssembly().Location;
                    string installedExe = AppPaths.InstalledLauncherExe;
                    Directory.CreateDirectory(Path.GetDirectoryName(installedExe));
                    if (!string.Equals(Path.GetFullPath(selfExe), Path.GetFullPath(installedExe), StringComparison.OrdinalIgnoreCase))
                    {
                        File.Copy(selfExe, installedExe, true);
                    }
                    shortcutTarget = installedExe;
                    shortcutArgs = "--launch \"" + cfg.ProfileId + "\"";
                    shortcutWorkDir = AppPaths.BaseDataDir;
                    result.UsedManagedLauncher = true;
                    if (log != null) log("已启用联动启动模式：双击快捷方式时将自动拉起本机二期通知网关 + 独立挂机浏览器。");
                }
                else
                {
                    // Pure direct browser shortcut: zero dependency on installer .exe
                    shortcutTarget = cfg.BrowserPath;
                    shortcutArgs = browserArgs;
                    shortcutWorkDir = Path.GetDirectoryName(cfg.BrowserPath) ?? "";
                    result.UsedManagedLauncher = false;
                }

                ShortcutHelper.CreateShortcut(
                    desktopLnk,
                    shortcutTarget,
                    shortcutArgs,
                    shortcutWorkDir,
                    shortcutDesc,
                    cfg.BrowserPath,
                    0);
                if (log != null) log("已生成桌面独立挂机快捷方式: " + desktopLnk);

                // 7. Optional Windows Startup shortcut
                string startupLnk = ShortcutHelper.GetStartupShortcutPath(cfg.ShortcutName);
                if (cfg.CreateStartupShortcut)
                {
                    ShortcutHelper.CreateShortcut(
                        startupLnk,
                        shortcutTarget,
                        shortcutArgs,
                        shortcutWorkDir,
                        shortcutDesc,
                        cfg.BrowserPath,
                        0);
                    result.StartupShortcutPath = startupLnk;
                    if (log != null) log("已添加到开机自启动文件夹: " + startupLnk);
                }

                // 8. Check Chrome 137+ notice
                if (!cfg.BrowserSupportsLoadExtension)
                {
                    result.WarningMessage =
                        "注意：您选择的 Google Chrome 版本（≥137）已被官方禁用 --load-extension 命令行参数。" +
                        "独立挂机窗口和全套防后台参数仍已完整生效，但首次打开后需在 chrome://extensions 中点一次「加载已解压的扩展程序」并选择：" +
                        cfg.ExtensionRuntimeDir + "。\r\n建议改选 Microsoft Edge 以实现 100% 全自动静默加载！";
                    if (log != null) log("[提示] " + result.WarningMessage);
                }

                result.Success = true;
                result.DesktopShortcutPath = desktopLnk;
                result.FallbackBatPath = AppPaths.GetProfileBatPath(cfg.ProfileId);
                result.ExtensionRuntimeDir = cfg.ExtensionRuntimeDir;
                result.UserDataDir = cfg.UserDataDir;
                result.BrowserArguments = browserArgs;
            }
            catch (Exception ex)
            {
                result.Success = false;
                result.ErrorMessage = ex.Message;
                if (log != null) log("[错误] 安装或生成快捷方式失败: " + ex.Message);
            }
            return result;
        }
    }
}
