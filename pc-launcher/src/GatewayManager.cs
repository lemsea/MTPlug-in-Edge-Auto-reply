using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace MTPluginLauncher
{
    public static class GatewayManager
    {
        public static GatewayHealthResult CheckHealth(string gatewayUrl)
        {
            var res = new GatewayHealthResult();
            if (string.IsNullOrWhiteSpace(gatewayUrl))
            {
                res.Message = "网关地址为空";
                return res;
            }

            string baseUrl = NormalizeUrl(gatewayUrl);
            string healthUrl = baseUrl + "/api/health";
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(healthUrl);
                req.Method = "GET";
                req.Timeout = 3500;
                req.ReadWriteTimeout = 3500;
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var stream = resp.GetResponseStream())
                using (var reader = new StreamReader(stream, Encoding.UTF8))
                {
                    string body = reader.ReadToEnd();
                    var ser = new JavaScriptSerializer();
                    var dict = ser.DeserializeObject(body) as Dictionary<string, object>;
                    if (dict != null && dict.ContainsKey("ok") && Convert.ToBoolean(dict["ok"]))
                    {
                        res.Online = true;
                        res.Version = dict.ContainsKey("version") ? Convert.ToString(dict["version"]) : "1.0.0";
                        if (dict.ContainsKey("uptimeSec"))
                        {
                            double u;
                            if (double.TryParse(Convert.ToString(dict["uptimeSec"]), out u))
                            {
                                res.UptimeSec = u;
                            }
                        }
                        res.Message = "在线 (v" + res.Version + "，已运行 " + Math.Round(res.UptimeSec) + " 秒)";
                        return res;
                    }
                    res.Message = "返回异常响应: HTTP " + (int)resp.StatusCode;
                }
            }
            catch (Exception ex)
            {
                res.Online = false;
                res.Message = "未连通: " + ex.Message;
            }
            return res;
        }

        public static string NormalizeUrl(string gatewayUrl)
        {
            string baseUrl = (gatewayUrl ?? "").Trim().TrimEnd('/');
            if (string.IsNullOrEmpty(baseUrl)) return "http://127.0.0.1:3890";
            if (!baseUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                !baseUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                baseUrl = "http://" + baseUrl;
            }
            return baseUrl;
        }

        public static bool EnsureLocalGatewayRunning(string gatewayDir, string nodeExePath, string gatewayUrl, Action<string> log)
        {
            string checkUrl = string.IsNullOrWhiteSpace(gatewayUrl) ? "http://127.0.0.1:3890" : gatewayUrl;
            var health = CheckHealth(checkUrl);
            if (health.Online)
            {
                if (log != null) log("二期通知网关已在线: " + health.Message);
                return true;
            }
            return StartLocalGateway(gatewayDir, nodeExePath, log);
        }

        public static bool StartLocalGateway(string gatewayDir, string nodeExePath, Action<string> log)
        {
            if (string.IsNullOrWhiteSpace(gatewayDir) || !File.Exists(Path.Combine(gatewayDir, @"src\server.js")))
            {
                if (log != null) log("未找到 MTPlung-in-Wechat 网关目录或 src\\server.js。");
                return false;
            }

            string nodePath = !string.IsNullOrWhiteSpace(nodeExePath) && File.Exists(nodeExePath)
                ? nodeExePath
                : BrowserDetector.DetectNodeExe();

            if (string.IsNullOrWhiteSpace(nodePath) || !File.Exists(nodePath))
            {
                if (log != null) log("未检测到本机 Node.js（node.exe），请先安装 Node.js 16+ 或改连远程服务器网关。");
                return false;
            }

            try
            {
                string baseDir = AppPaths.BaseDataDir;
                if (!Directory.Exists(baseDir)) Directory.CreateDirectory(baseDir);

                string serverJs = Path.Combine(gatewayDir, @"src\server.js");
                string logPath = AppPaths.GatewayLogPath;

                // Launch fully detached via cmd redirection so Node stays alive even after launcher exits
                string cmdArgs = "/c \"\"" + nodePath + "\" \"" + serverJs + "\" >> \"" + logPath + "\" 2>&1\"";
                var psi = new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = cmdArgs,
                    WorkingDirectory = gatewayDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                Process.Start(psi);

                // Brief wait to verify it started cleanly
                Thread.Sleep(900);
                var health = CheckHealth("http://127.0.0.1:3890");
                if (health.Online)
                {
                    if (log != null) log("本机二期通知网关启动成功: " + health.Message + "（日志: " + logPath + "）");
                    return true;
                }
                if (log != null) log("已下发启动指令，若端口非 3890 请稍后点击「检测网关状态」（日志: " + logPath + "）");
                return true;
            }
            catch (Exception ex)
            {
                if (log != null) log("启动本机通知网关失败: " + ex.Message);
                return false;
            }
        }

        public static bool StopLocalGateway(string gatewayDir, Action<string> log)
        {
            try
            {
                // Use PowerShell CIM query to cleanly stop only node.exe running MTPlung-in-Wechat\src\server.js
                string matchPath = !string.IsNullOrWhiteSpace(gatewayDir)
                    ? Path.Combine(gatewayDir, @"src\server.js").Replace("'", "''")
                    : @"MTPlung-in-Wechat\src\server.js";
                string ps = "$procs = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*" + matchPath + "*' -or $_.CommandLine -like '*src\\server.js*' }; " +
                            "$cnt = 0; foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; $cnt++ }; Write-Output $cnt";

                var psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -ExecutionPolicy Bypass -Command \"" + ps.Replace("\"", "\\\"") + "\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true
                };
                using (var proc = Process.Start(psi))
                {
                    string outStr = proc.StandardOutput.ReadToEnd().Trim();
                    proc.WaitForExit(5000);
                    int killed;
                    if (int.TryParse(outStr, out killed) && killed > 0)
                    {
                        if (log != null) log("已停止本机二期通知网关进程（共 " + killed + " 个）。");
                        return true;
                    }
                }
                if (log != null) log("未发现正在运行的本机二期通知网关进程。");
                return false;
            }
            catch (Exception ex)
            {
                if (log != null) log("停止本机网关失败: " + ex.Message);
                return false;
            }
        }
    }
}
