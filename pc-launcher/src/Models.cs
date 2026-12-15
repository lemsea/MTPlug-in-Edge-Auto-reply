using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace MTPluginLauncher
{
    public class BrowserInfo
    {
        public string Id { get; set; }
        public string DisplayName { get; set; }
        public string ExecutablePath { get; set; }
        public string Version { get; set; }
        public int MajorVersion { get; set; }
        public bool SupportsLoadExtension { get; set; }
        public string CompatibilityNote { get; set; }

        public override string ToString()
        {
            string ver = string.IsNullOrEmpty(Version) ? "" : (" v" + Version);
            string tag = SupportsLoadExtension ? " [原生支持自动加载]" : " [Chrome137+需手动/推荐Edge]";
            return DisplayName + ver + tag;
        }
    }

    public class ExtensionInfo
    {
        public bool IsValid { get; set; }
        public string SourceDir { get; set; }
        public string Name { get; set; }
        public string Version { get; set; }
        public string ErrorMessage { get; set; }
    }

    public class AntiBgOptions
    {
        public bool UseIsolatedProfile { get; set; }
        public bool AutoLoadExtension { get; set; }
        public bool DisableWinOcclusion { get; set; }
        public bool DisableBackgroundThrottling { get; set; }
        public bool DisableTabSleepAndDiscard { get; set; }
        public bool SkipFirstRunPrompts { get; set; }
        public bool SetWindowSize { get; set; }

        public static AntiBgOptions CreateDefault()
        {
            return new AntiBgOptions
            {
                UseIsolatedProfile = true,
                AutoLoadExtension = true,
                DisableWinOcclusion = true,
                DisableBackgroundThrottling = true,
                DisableTabSleepAndDiscard = true,
                SkipFirstRunPrompts = true,
                SetWindowSize = true
            };
        }
    }

    public class LaunchConfig
    {
        public string ProfileId { get; set; }
        public string ShortcutName { get; set; }
        public string BrowserPath { get; set; }
        public string BrowserName { get; set; }
        public bool BrowserSupportsLoadExtension { get; set; }
        public string ExtensionSourceDir { get; set; }
        public string ExtensionRuntimeDir { get; set; }
        public bool CopyExtensionToLocalAppData { get; set; }
        public string UserDataDir { get; set; }
        public string TargetUrl { get; set; }
        public AntiBgOptions AntiBg { get; set; }
        public bool CreateStartupShortcut { get; set; }
        public bool AutoStartLocalGateway { get; set; }
        public string GatewayDir { get; set; }
        public string GatewayUrl { get; set; }
        public string NodeExePath { get; set; }
        public string UpdatedAt { get; set; }

        public LaunchConfig()
        {
            ProfileId = "default";
            ShortcutName = "美团开店宝-独立挂机";
            CopyExtensionToLocalAppData = true;
            TargetUrl = "https://g.dianping.com/srimworkbench";
            AntiBg = AntiBgOptions.CreateDefault();
            GatewayUrl = "http://127.0.0.1:3890";
            BrowserSupportsLoadExtension = true;
        }
    }

    public class GatewayHealthResult
    {
        public bool Online { get; set; }
        public string Version { get; set; }
        public string Message { get; set; }
        public double UptimeSec { get; set; }
    }

    public static class AppPaths
    {
        public static string BaseDataDir
        {
            get
            {
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                return Path.Combine(local, "MTBot");
            }
        }

        public static string InstalledExtensionDir
        {
            get { return Path.Combine(BaseDataDir, "ext"); }
        }

        public static string ProfilesRootDir
        {
            get { return Path.Combine(BaseDataDir, "p"); }
        }

        public static string InstalledLauncherExe
        {
            get { return Path.Combine(BaseDataDir, "MTLauncher.exe"); }
        }

        public static string GlobalConfigPath
        {
            get { return Path.Combine(BaseDataDir, "ui_state.json"); }
        }

        public static string GatewayLogPath
        {
            get { return Path.Combine(BaseDataDir, "gateway.log"); }
        }

        public static string GetProfileDir(string profileId)
        {
            string safe = SanitizeProfileId(profileId);
            return Path.Combine(ProfilesRootDir, safe);
        }

        public static string GetProfileLaunchConfigPath(string profileId)
        {
            string safe = SanitizeProfileId(profileId);
            return Path.Combine(BaseDataDir, "cfg_" + safe + ".json");
        }

        public static string GetProfileBatPath(string profileId)
        {
            string safe = SanitizeProfileId(profileId);
            return Path.Combine(BaseDataDir, "launch_" + safe + ".bat");
        }

        public static string SanitizeProfileId(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "default";
            var sb = new StringBuilder();
            foreach (char c in raw.Trim())
            {
                if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '_' || c == '-')
                {
                    sb.Append(c);
                }
            }
            if (sb.Length == 0)
            {
                // Stable short hash for pure Chinese profile names
                unchecked
                {
                    uint hash = 2166136261;
                    byte[] bytes = Encoding.UTF8.GetBytes(raw.Trim());
                    foreach (byte b in bytes)
                    {
                        hash ^= b;
                        hash *= 16777619;
                    }
                    return "p_" + hash.ToString("x8");
                }
            }
            string res = sb.ToString();
            return res.Length > 24 ? res.Substring(0, 24) : res;
        }
    }

    public static class JsonStore
    {
        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        private static JavaScriptSerializer CreateSerializer()
        {
            return new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
        }

        public static void Save<T>(string path, T obj)
        {
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            string json = CreateSerializer().Serialize(obj);
            File.WriteAllText(path, json, Utf8NoBom);
        }

        public static T Load<T>(string path) where T : class
        {
            if (!File.Exists(path)) return null;
            try
            {
                string json = File.ReadAllText(path, Utf8NoBom);
                return CreateSerializer().Deserialize<T>(json);
            }
            catch
            {
                return null;
            }
        }

        public static Dictionary<string, object> LoadDict(string path)
        {
            if (!File.Exists(path)) return new Dictionary<string, object>();
            try
            {
                string json = File.ReadAllText(path, Utf8NoBom);
                var obj = CreateSerializer().DeserializeObject(json) as Dictionary<string, object>;
                return obj ?? new Dictionary<string, object>();
            }
            catch
            {
                return new Dictionary<string, object>();
            }
        }

        public static void SaveDict(string path, Dictionary<string, object> dict)
        {
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            string json = CreateSerializer().Serialize(dict);
            File.WriteAllText(path, json, Utf8NoBom);
        }
    }
}
