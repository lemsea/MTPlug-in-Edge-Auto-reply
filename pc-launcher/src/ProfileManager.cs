using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;

namespace MTPluginLauncher
{
    public static class ProfileManager
    {
        private static readonly string[] RequiredExtensionFiles =
        {
            "manifest.json",
            @"src\background\service_worker.js",
            @"src\content\main.js",
            @"src\content\reply_engine.js",
            @"src\sidepanel\sidepanel.html",
            @"src\options\options.html"
        };

        private static readonly HashSet<string> ExcludedDirNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "pc-launcher",
            ".git",
            ".vscode",
            "node_modules",
            "dist",
            "obj",
            "bin"
        };

        public static ExtensionInfo ValidateExtensionDir(string dir)
        {
            var info = new ExtensionInfo { SourceDir = dir ?? "" };
            if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir))
            {
                info.ErrorMessage = "目录不存在";
                return info;
            }

            foreach (string rel in RequiredExtensionFiles)
            {
                string full = Path.Combine(dir, rel);
                if (!File.Exists(full))
                {
                    info.ErrorMessage = "缺少必需插件文件: " + rel;
                    return info;
                }
            }

            try
            {
                var manifest = JsonStore.LoadDict(Path.Combine(dir, "manifest.json"));
                info.Name = manifest.ContainsKey("name") ? Convert.ToString(manifest["name"]) : "美团开店宝客服自动回复助手";
                info.Version = manifest.ContainsKey("version") ? Convert.ToString(manifest["version"]) : "unknown";
                info.IsValid = true;
            }
            catch (Exception ex)
            {
                info.ErrorMessage = "解析 manifest.json 失败: " + ex.Message;
            }
            return info;
        }

        public static void SyncExtensionFiles(string sourceDir, string targetDir, Action<string> log)
        {
            string srcFull = Path.GetFullPath(sourceDir).TrimEnd('\\');
            string dstFull = Path.GetFullPath(targetDir).TrimEnd('\\');

            if (string.Equals(srcFull, dstFull, StringComparison.OrdinalIgnoreCase))
            {
                if (log != null) log("插件源目录与目标目录相同，跳过复制。");
                return;
            }

            if (!Directory.Exists(dstFull))
            {
                Directory.CreateDirectory(dstFull);
            }

            int copied = CopyDirectoryRecursive(srcFull, dstFull);
            if (log != null) log("已同步插件文件共 " + copied + " 个至固定目录: " + dstFull);
        }

        private static int CopyDirectoryRecursive(string srcDir, string dstDir)
        {
            int count = 0;
            Directory.CreateDirectory(dstDir);

            foreach (string filePath in Directory.GetFiles(srcDir))
            {
                string fileName = Path.GetFileName(filePath);
                // Avoid copying standalone installer exe if user placed one in plugin root
                if (fileName.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) continue;
                string dstFile = Path.Combine(dstDir, fileName);
                File.Copy(filePath, dstFile, true);
                count++;
            }

            foreach (string subDir in Directory.GetDirectories(srcDir))
            {
                string dirName = Path.GetFileName(subDir);
                if (ExcludedDirNames.Contains(dirName)) continue;
                if (dirName.StartsWith("_")) continue; // Chromium reserves _* dirs
                count += CopyDirectoryRecursive(subDir, Path.Combine(dstDir, dirName));
            }
            return count;
        }

        /// <summary>
        /// Safely initializes or merges anti-sleep, never-discard, and developer mode settings
        /// into Chromium/Edge Default\Preferences without wiping existing login cookies or user data.
        /// </summary>
        public static void ConfigureProfilePreferences(string userDataDir, AntiBgOptions opts, Action<string> log)
        {
            if (string.IsNullOrWhiteSpace(userDataDir)) return;
            string defaultDir = Path.Combine(userDataDir, "Default");
            if (!Directory.Exists(defaultDir))
            {
                Directory.CreateDirectory(defaultDir);
            }

            string prefPath = Path.Combine(defaultDir, "Preferences");
            var root = JsonStore.LoadDict(prefPath);

            // 1. Enable Developer Mode in extensions UI
            var extNode = EnsureDict(root, "extensions");
            var extUi = EnsureDict(extNode, "ui");
            extUi["developer_mode"] = true;

            // 2. Skip welcome page noise
            var browserNode = EnsureDict(root, "browser");
            browserNode["has_seen_welcome_page"] = true;
            browserNode["check_default_browser"] = false;

            // 3. Anti-sleep & anti-discard preferences (Chrome Memory Saver + Edge Sleeping Tabs)
            if (opts != null && opts.DisableTabSleepAndDiscard)
            {
                var perf = EnsureDict(root, "performance_tuning");
                var highEff = EnsureDict(perf, "high_efficiency_mode");
                highEff["state"] = 0; // Disabled

                var tabDisc = EnsureDict(perf, "tab_discarding");
                tabDisc["exceptions"] = MergeStringList(
                    tabDisc.ContainsKey("exceptions") ? tabDisc["exceptions"] : null,
                    new[] { "meituan.com", "dianping.com", "g.dianping.com", "e.dianping.com" }
                );

                var edgeNode = EnsureDict(root, "edge");
                var sleeping = EnsureDict(edgeNode, "sleeping_tabs");
                sleeping["enabled"] = false;
                sleeping["never_sleep_sites"] = MergeStringList(
                    sleeping.ContainsKey("never_sleep_sites") ? sleeping["never_sleep_sites"] : null,
                    new[] { "meituan.com", "dianping.com", "g.dianping.com", "e.dianping.com" }
                );
            }

            // 4. Allow desktop notifications for Meituan/Dianping domains
            var profileNode = EnsureDict(root, "profile");
            var contentSettings = EnsureDict(profileNode, "content_settings");
            var exceptions = EnsureDict(contentSettings, "exceptions");
            var notifications = EnsureDict(exceptions, "notifications");
            string[] notifyOrigins =
            {
                "https://g.dianping.com:443,*",
                "https://e.dianping.com:443,*",
                "https://im.meituan.com:443,*",
                "https://e.waimai.meituan.com:443,*"
            };
            foreach (string origin in notifyOrigins)
            {
                if (!notifications.ContainsKey(origin))
                {
                    notifications[origin] = new Dictionary<string, object> { { "setting", 1 } };
                }
            }

            JsonStore.SaveDict(prefPath, root);
            if (log != null) log("已写入独立配置防休眠/永不睡眠白名单与开发者模式偏好: " + prefPath);
        }

        private static Dictionary<string, object> EnsureDict(Dictionary<string, object> parent, string key)
        {
            if (parent.ContainsKey(key) && parent[key] is Dictionary<string, object>)
            {
                return (Dictionary<string, object>)parent[key];
            }
            var child = new Dictionary<string, object>();
            parent[key] = child;
            return child;
        }

        private static List<object> MergeStringList(object existing, string[] itemsToAdd)
        {
            var result = new List<object>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            var existingEnum = existing as IEnumerable;
            if (existingEnum != null && !(existing is string))
            {
                foreach (object item in existingEnum)
                {
                    string s = Convert.ToString(item);
                    if (!string.IsNullOrWhiteSpace(s) && seen.Add(s))
                    {
                        result.Add(s);
                    }
                }
            }

            foreach (string add in itemsToAdd)
            {
                if (seen.Add(add)) result.Add(add);
            }
            return result;
        }

        public static string BuildBrowserArguments(LaunchConfig cfg)
        {
            var args = new List<string>();
            var opts = cfg.AntiBg ?? AntiBgOptions.CreateDefault();

            if (opts.UseIsolatedProfile && !string.IsNullOrWhiteSpace(cfg.UserDataDir))
            {
                args.Add("--user-data-dir=\"" + cfg.UserDataDir + "\"");
            }

            if (opts.AutoLoadExtension && !string.IsNullOrWhiteSpace(cfg.ExtensionRuntimeDir))
            {
                args.Add("--load-extension=\"" + cfg.ExtensionRuntimeDir + "\"");
            }

            if (opts.DisableBackgroundThrottling)
            {
                args.Add("--disable-background-timer-throttling");
                args.Add("--disable-renderer-backgrounding");
            }

            if (opts.DisableWinOcclusion)
            {
                args.Add("--disable-backgrounding-occluded-windows");
            }

            var disabledFeatures = new List<string>();
            if (opts.DisableWinOcclusion)
            {
                disabledFeatures.Add("CalculateNativeWinOcclusion");
            }
            if (opts.DisableTabSleepAndDiscard)
            {
                disabledFeatures.Add("IntensiveWakeUpThrottling");
                disabledFeatures.Add("TabDiscarding");
            }
            if (disabledFeatures.Count > 0)
            {
                args.Add("--disable-features=" + string.Join(",", disabledFeatures.ToArray()));
            }

            if (opts.SkipFirstRunPrompts)
            {
                args.Add("--no-first-run");
                args.Add("--no-default-browser-check");
            }

            if (opts.SetWindowSize)
            {
                args.Add("--window-size=1280,860");
            }

            if (!string.IsNullOrWhiteSpace(cfg.TargetUrl))
            {
                args.Add("\"" + cfg.TargetUrl.Trim() + "\"");
            }

            return string.Join(" ", args.ToArray());
        }

        public static void WriteFallbackBatScript(LaunchConfig cfg, string browserArgs)
        {
            string batPath = AppPaths.GetProfileBatPath(cfg.ProfileId);
            string dir = Path.GetDirectoryName(batPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }

            var sb = new StringBuilder();
            sb.AppendLine("@echo off");
            sb.AppendLine("chcp 65001 >nul");
            sb.AppendLine("title " + (cfg.ShortcutName ?? "美团开店宝独立挂机"));
            if (cfg.AutoStartLocalGateway && !string.IsNullOrWhiteSpace(cfg.GatewayDir) && !string.IsNullOrWhiteSpace(cfg.NodeExePath))
            {
                sb.AppendLine("echo [1/2] Checking local WeChat notification gateway...");
                sb.AppendLine("start \"\" /B \"" + cfg.NodeExePath + "\" \"" + Path.Combine(cfg.GatewayDir, @"src\server.js") + "\"");
            }
            sb.AppendLine("echo 启动独立防后台挂机浏览器...");
            sb.AppendLine("start \"\" \"" + cfg.BrowserPath + "\" " + browserArgs);
            File.WriteAllText(batPath, sb.ToString(), new UTF8Encoding(false));
        }

        public static void LaunchStandaloneBrowser(LaunchConfig cfg, Action<string> log)
        {
            if (string.IsNullOrWhiteSpace(cfg.BrowserPath) || !File.Exists(cfg.BrowserPath))
            {
                throw new FileNotFoundException("未找到浏览器程序: " + cfg.BrowserPath);
            }

            if (cfg.AutoStartLocalGateway)
            {
                GatewayManager.EnsureLocalGatewayRunning(cfg.GatewayDir, cfg.NodeExePath, cfg.GatewayUrl, log);
            }

            // Refresh preferences safely if browser isn't currently locking this profile
            try
            {
                if (!IsProfileLocked(cfg.UserDataDir))
                {
                    ConfigureProfilePreferences(cfg.UserDataDir, cfg.AntiBg, null);
                }
            }
            catch { }

            string args = BuildBrowserArguments(cfg);
            if (log != null) log("正在启动独立挂机浏览器: \"" + cfg.BrowserPath + "\" " + args);

            var psi = new ProcessStartInfo
            {
                FileName = cfg.BrowserPath,
                Arguments = args,
                WorkingDirectory = Path.GetDirectoryName(cfg.BrowserPath) ?? "",
                UseShellExecute = true
            };
            Process.Start(psi);
        }

        private static bool IsProfileLocked(string userDataDir)
        {
            if (string.IsNullOrWhiteSpace(userDataDir)) return false;
            string lockFile = Path.Combine(userDataDir, "lockfile");
            if (!File.Exists(lockFile)) return false;
            try
            {
                using (File.Open(lockFile, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    return false;
                }
            }
            catch
            {
                return true;
            }
        }
    }
}
