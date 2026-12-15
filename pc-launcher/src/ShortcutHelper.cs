using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace MTPluginLauncher
{
    public static class ShortcutHelper
    {
        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLink { }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214F9-0000-0000-C000-000000000046")]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        public static string GetDesktopShortcutPath(string shortcutName)
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            string safeName = SanitizeFileName(shortcutName);
            if (!safeName.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
            {
                safeName += ".lnk";
            }
            return Path.Combine(desktop, safeName);
        }

        public static string GetStartupShortcutPath(string shortcutName)
        {
            string startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            string safeName = SanitizeFileName(shortcutName);
            if (!safeName.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
            {
                safeName += ".lnk";
            }
            return Path.Combine(startup, safeName);
        }

        public static void CreateShortcut(
            string lnkPath,
            string targetPath,
            string arguments,
            string workingDirectory,
            string description,
            string iconPath,
            int iconIndex)
        {
            string dir = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }

            IShellLinkW link = (IShellLinkW)new ShellLink();
            link.SetPath(targetPath);
            if (!string.IsNullOrEmpty(arguments))
            {
                link.SetArguments(arguments);
            }
            if (!string.IsNullOrEmpty(workingDirectory))
            {
                link.SetWorkingDirectory(workingDirectory);
            }
            if (!string.IsNullOrEmpty(description))
            {
                link.SetDescription(description);
            }
            if (!string.IsNullOrEmpty(iconPath))
            {
                link.SetIconLocation(iconPath, iconIndex);
            }

            IPersistFile file = (IPersistFile)link;
            file.Save(lnkPath, false);
            Marshal.ReleaseComObject(link);
        }

        public static string ReadShortcutArguments(string lnkPath)
        {
            if (!File.Exists(lnkPath)) return "";
            IShellLinkW link = (IShellLinkW)new ShellLink();
            IPersistFile file = (IPersistFile)link;
            file.Load(lnkPath, 0);
            var sb = new StringBuilder(4096);
            link.GetArguments(sb, sb.Capacity);
            Marshal.ReleaseComObject(link);
            return sb.ToString();
        }

        public static string ReadShortcutTarget(string lnkPath)
        {
            if (!File.Exists(lnkPath)) return "";
            IShellLinkW link = (IShellLinkW)new ShellLink();
            IPersistFile file = (IPersistFile)link;
            file.Load(lnkPath, 0);
            var sb = new StringBuilder(1024);
            link.GetPath(sb, sb.Capacity, IntPtr.Zero, 0);
            Marshal.ReleaseComObject(link);
            return sb.ToString();
        }

        public static string SanitizeFileName(string name)
        {
            if (string.IsNullOrWhiteSpace(name)) return "美团开店宝-独立挂机";
            string res = name.Trim();
            foreach (char invalid in Path.GetInvalidFileNameChars())
            {
                res = res.Replace(invalid, '_');
            }
            return string.IsNullOrWhiteSpace(res) ? "美团开店宝-独立挂机" : res;
        }
    }
}
