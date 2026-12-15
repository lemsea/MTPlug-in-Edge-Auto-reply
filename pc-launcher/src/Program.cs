using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace MTPluginLauncher
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }

            if (args != null && args.Length > 0)
            {
                string cmd = args[0].Trim().ToLowerInvariant();

                // Silent shortcut launch mode: MTLauncher.exe --launch "<profileId>"
                if (cmd == "--launch")
                {
                    string profileId = args.Length > 1 ? args[1] : "default";
                    return RunSilentLaunch(profileId);
                }

                // Automated verification mode for testing without opening GUI
                if (cmd == "--self-test")
                {
                    string testRoot = args.Length > 1 ? args[1] : "";
                    return RunSelfTest(testRoot);
                }

                // Render UI screenshot offscreen at live system DPI for visual QA
                if (cmd == "--render-preview" && args.Length > 1)
                {
                    return RunRenderPreview(args[1]);
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
            return 0;
        }

        private static int RunSilentLaunch(string profileId)
        {
            try
            {
                string cfgPath = AppPaths.GetProfileLaunchConfigPath(profileId);
                var cfg = JsonStore.Load<LaunchConfig>(cfgPath);
                if (cfg == null)
                {
                    MessageBox.Show(
                        "未找到挂机方案配置文件：" + cfgPath + "\r\n请先双击打开一键安装工具重新生成快捷方式。",
                        "美团开店宝独立挂机",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                    return 2;
                }

                ProfileManager.LaunchStandaloneBrowser(cfg, null);
                return 0;
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "启动美团独立挂机窗口失败：\r\n" + ex.Message,
                    "美团开店宝独立挂机",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return 1;
            }
        }

        private static int RunSelfTest(string outReportPath)
        {
            var sb = new StringBuilder();
            try
            {
                string appDir = AppDomain.CurrentDomain.BaseDirectory;
                string extDir = BrowserDetector.AutoDetectExtensionDir(appDir);
                var extInfo = ProfileManager.ValidateExtensionDir(extDir);
                var browsers = BrowserDetector.DetectInstalledBrowsers();
                string gwDir = BrowserDetector.AutoDetectGatewayDir(extDir, appDir);
                string nodeExe = BrowserDetector.DetectNodeExe();

                sb.AppendLine("EXT_DIR=" + extDir);
                sb.AppendLine("EXT_VALID=" + extInfo.IsValid);
                sb.AppendLine("EXT_NAME=" + extInfo.Name);
                sb.AppendLine("EXT_VERSION=" + extInfo.Version);
                sb.AppendLine("BROWSER_COUNT=" + browsers.Count);
                if (browsers.Count > 0)
                {
                    sb.AppendLine("BROWSER_0=" + browsers[0].DisplayName + " | " + browsers[0].ExecutablePath + " | loadExt=" + browsers[0].SupportsLoadExtension);
                }
                sb.AppendLine("GW_DIR=" + gwDir);
                sb.AppendLine("NODE_EXE=" + nodeExe);

                if (!string.IsNullOrWhiteSpace(outReportPath))
                {
                    File.WriteAllText(outReportPath, sb.ToString(), new UTF8Encoding(false));
                }
                return (extInfo.IsValid && browsers.Count > 0) ? 0 : 1;
            }
            catch (Exception ex)
            {
                sb.AppendLine("ERROR=" + ex.ToString());
                if (!string.IsNullOrWhiteSpace(outReportPath))
                {
                    File.WriteAllText(outReportPath, sb.ToString(), new UTF8Encoding(false));
                }
                return 1;
            }
        }

        private static int RunRenderPreview(string pngPath)
        {
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var form = new MainForm())
                {
                    form.StartPosition = FormStartPosition.Manual;
                    form.Location = new Point(-32000, -32000);
                    form.ShowInTaskbar = false;
                    form.Show();
                    form.PerformLayout();
                    Application.DoEvents();

                    using (var bmp = new Bitmap(form.Width, form.Height))
                    {
                        form.DrawToBitmap(bmp, new Rectangle(0, 0, form.Width, form.Height));
                        string dir = Path.GetDirectoryName(pngPath);
                        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
                        bmp.Save(pngPath, ImageFormat.Png);
                    }
                    form.Close();
                }
                return 0;
            }
            catch
            {
                return 1;
            }
        }
    }
}
