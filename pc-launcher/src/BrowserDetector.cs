using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using Microsoft.Win32;

namespace MTPluginLauncher
{
    public static class BrowserDetector
    {
        public static List<BrowserInfo> DetectInstalledBrowsers()
        {
            var results = new List<BrowserInfo>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            // 1. Microsoft Edge (Top recommendation: natively supports --load-extension!)
            AddIfFound(results, seen, "edge", "Microsoft Edge（推荐）", new[]
            {
                GetAppPathFromRegistry("msedge.exe"),
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(localApp, @"Microsoft\Edge\Application\msedge.exe")
            }, true);

            // 2. Microsoft Edge Beta / Dev
            AddIfFound(results, seen, "edge_beta", "Microsoft Edge Beta", new[]
            {
                Path.Combine(pf86, @"Microsoft\Edge Beta\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge Beta\Application\msedge.exe")
            }, true);

            // 3. Google Chrome
            AddIfFound(results, seen, "chrome", "Google Chrome", new[]
            {
                GetAppPathFromRegistry("chrome.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(localApp, @"Google\Chrome\Application\chrome.exe")
            }, false);

            // 4. Brave Browser (Chromium derivative)
            AddIfFound(results, seen, "brave", "Brave Browser", new[]
            {
                GetAppPathFromRegistry("brave.exe"),
                Path.Combine(pf, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                Path.Combine(pf86, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                Path.Combine(localApp, @"BraveSoftware\Brave-Browser\Application\brave.exe")
            }, true);

            // 5. Chromium
            AddIfFound(results, seen, "chromium", "Chromium", new[]
            {
                Path.Combine(localApp, @"Chromium\Application\chrome.exe"),
                Path.Combine(pf, @"Chromium\Application\chrome.exe")
            }, true);

            return results;
        }

        private static void AddIfFound(
            List<BrowserInfo> list,
            HashSet<string> seen,
            string id,
            string name,
            string[] candidates,
            bool alwaysSupportsLoadExt)
        {
            foreach (string rawPath in candidates)
            {
                if (string.IsNullOrWhiteSpace(rawPath)) continue;
                string path = rawPath.Trim().Trim('"');
                if (!File.Exists(path)) continue;
                if (!seen.Add(path)) continue;

                string version = "";
                int major = 0;
                try
                {
                    var vi = FileVersionInfo.GetVersionInfo(path);
                    version = vi.ProductVersion ?? vi.FileVersion ?? "";
                    string[] parts = version.Split('.');
                    if (parts.Length > 0) int.TryParse(parts[0], out major);
                }
                catch { }

                bool supportsLoadExt = alwaysSupportsLoadExt || (major > 0 && major < 137);
                string note;
                if (id.StartsWith("edge"))
                {
                    note = "实测支持 --load-extension 自动静默加载插件 + 独立配置防后台参数，强烈推荐。";
                }
                else if (id == "chrome" && !supportsLoadExt)
                {
                    note = "检测到 Chrome " + major + "（≥137）：官方正式版已移除 --load-extension 参数，独立防后台快捷方式仍可用，但建议优先选择 Microsoft Edge 实现全自动加载插件。";
                }
                else
                {
                    note = "支持 --load-extension 与全套防后台参数。";
                }

                list.Add(new BrowserInfo
                {
                    Id = id,
                    DisplayName = name,
                    ExecutablePath = path,
                    Version = version,
                    MajorVersion = major,
                    SupportsLoadExtension = supportsLoadExt,
                    CompatibilityNote = note
                });
                break;
            }
        }

        public static BrowserInfo CreateCustomBrowser(string exePath)
        {
            string version = "";
            int major = 0;
            string fileName = Path.GetFileName(exePath) ?? "browser.exe";
            try
            {
                var vi = FileVersionInfo.GetVersionInfo(exePath);
                version = vi.ProductVersion ?? vi.FileVersion ?? "";
                string[] parts = version.Split('.');
                if (parts.Length > 0) int.TryParse(parts[0], out major);
            }
            catch { }

            bool isBrandedChrome = string.Equals(fileName, "chrome.exe", StringComparison.OrdinalIgnoreCase)
                                   && exePath.IndexOf("Google\\Chrome", StringComparison.OrdinalIgnoreCase) >= 0;
            bool supports = !isBrandedChrome || (major > 0 && major < 137);

            return new BrowserInfo
            {
                Id = "custom",
                DisplayName = "自定义浏览器 (" + fileName + ")",
                ExecutablePath = exePath,
                Version = version,
                MajorVersion = major,
                SupportsLoadExtension = supports,
                CompatibilityNote = supports
                    ? "将使用 --load-extension 与防后台参数启动。"
                    : "Chrome 137+ 官方版已禁用 --load-extension，建议改选 Edge 或 Chromium。"
            };
        }

        private static string GetAppPathFromRegistry(string exeName)
        {
            string subKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exeName;
            string[] roots = { "HKCU", "HKLM" };
            foreach (string root in roots)
            {
                try
                {
                    RegistryKey baseKey = root == "HKCU" ? Registry.CurrentUser : Registry.LocalMachine;
                    using (var key = baseKey.OpenSubKey(subKey))
                    {
                        if (key != null)
                        {
                            object val = key.GetValue("");
                            if (val != null)
                            {
                                string p = val.ToString().Trim().Trim('"');
                                if (File.Exists(p)) return p;
                            }
                        }
                    }
                }
                catch { }
            }
            return null;
        }

        public static string AutoDetectExtensionDir(string appBaseDir)
        {
            var candidates = new List<string>();
            if (!string.IsNullOrEmpty(appBaseDir))
            {
                candidates.Add(appBaseDir);
                var p1 = Directory.GetParent(appBaseDir);
                if (p1 != null)
                {
                    candidates.Add(p1.FullName);
                    candidates.Add(Path.Combine(p1.FullName, "MTPlug-in"));
                    var p2 = p1.Parent;
                    if (p2 != null)
                    {
                        candidates.Add(p2.FullName);
                        candidates.Add(Path.Combine(p2.FullName, "MTPlug-in"));
                    }
                }
                candidates.Add(Path.Combine(appBaseDir, "MTPlug-in"));
            }

            candidates.Add(Environment.CurrentDirectory);
            candidates.Add(AppPaths.InstalledExtensionDir);

            foreach (string dir in candidates)
            {
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    if (File.Exists(Path.Combine(dir, "manifest.json")) &&
                        File.Exists(Path.Combine(dir, @"src\background\service_worker.js")))
                    {
                        return Path.GetFullPath(dir);
                    }
                }
                catch { }
            }
            return "";
        }

        public static string AutoDetectGatewayDir(string extensionDir, string appBaseDir)
        {
            var candidates = new List<string>();
            if (!string.IsNullOrEmpty(extensionDir))
            {
                var p = Directory.GetParent(extensionDir);
                if (p != null)
                {
                    candidates.Add(Path.Combine(p.FullName, "MTPlung-in-Wechat"));
                    candidates.Add(Path.Combine(p.FullName, "MTPlug-in-Wechat"));
                }
            }
            if (!string.IsNullOrEmpty(appBaseDir))
            {
                var p = Directory.GetParent(appBaseDir);
                if (p != null)
                {
                    candidates.Add(Path.Combine(p.FullName, "MTPlung-in-Wechat"));
                    if (p.Parent != null)
                    {
                        candidates.Add(Path.Combine(p.Parent.FullName, "MTPlung-in-Wechat"));
                    }
                }
            }

            foreach (string dir in candidates)
            {
                try
                {
                    if (File.Exists(Path.Combine(dir, @"src\server.js")) &&
                        File.Exists(Path.Combine(dir, "package.json")))
                    {
                        return Path.GetFullPath(dir);
                    }
                }
                catch { }
            }
            return "";
        }

        public static string DetectNodeExe()
        {
            // 1. Check PATH
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string segment in pathEnv.Split(';'))
            {
                string s = segment.Trim().Trim('"');
                if (string.IsNullOrEmpty(s)) continue;
                try
                {
                    string candidate = Path.Combine(s, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            // 2. Common install locations
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] common =
            {
                Path.Combine(pf, @"nodejs\node.exe"),
                Path.Combine(pf86, @"nodejs\node.exe"),
                Path.Combine(localApp, @"Programs\nodejs\node.exe"),
                Path.Combine(pf86, @"Tencent\微信web开发者工具\node.exe")
            };
            foreach (string c in common)
            {
                if (File.Exists(c)) return c;
            }
            return "";
        }
    }
}
