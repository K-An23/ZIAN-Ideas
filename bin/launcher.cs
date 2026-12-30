using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("ZIAN Ideas")]
[assembly: AssemblyDescription("ZIAN Ideas 本地项目、灵感与论文收件箱工作台启动器")]
[assembly: AssemblyProduct("ZIAN Ideas")]
[assembly: AssemblyVersion("0.7.0.0")]
[assembly: AssemblyFileVersion("0.7.0.0")]

namespace ZianIdeasLauncher
{
    static class Program
    {
        private const int StartupTimeoutMs = 15000;
        private const int PollIntervalMs = 250;

        [STAThread]
        static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool noOpen = false;
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i].Trim().ToLowerInvariant();
                if (a == "--no-open" || a == "--check") noOpen = true;
            }

            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string serverJs = Path.Combine(baseDir, "src", "server.js");
            string startCmd = Path.Combine(baseDir, "bin", "start.cmd");
            string logDir = Path.Combine(baseDir, "data", "logs");
            string serverLog = Path.Combine(logDir, "server.log");
            string launcherLog = Path.Combine(logDir, "launcher.log");

            int port = 8787;
            string envPort = Environment.GetEnvironmentVariable("ZIAN_PORT");
            int parsedPort;
            if (!string.IsNullOrWhiteSpace(envPort) && int.TryParse(envPort.Trim(), out parsedPort) && parsedPort > 0 && parsedPort < 65536)
            {
                port = parsedPort;
            }

            string healthUrl = "http://127.0.0.1:" + port + "/api/health";
            string targetUrl = "http://127.0.0.1:" + port + "/#projects";

            if (!File.Exists(serverJs))
            {
                ShowError(
                    "未找到项目入口文件 src\\server.js。\n\n" +
                    "请确保 ZIAN-Ideas.exe 位于项目根目录：\n" + baseDir + "\n" +
                    "（如需放到桌面，请创建快捷方式而非移动本程序。）",
                    noOpen
                );
                return 2;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Local\\ZIAN-Ideas-Launcher-" + port, out createdNew))
            {
                if (!createdNew)
                {
                    if (WaitForHealthy(healthUrl, StartupTimeoutMs))
                    {
                        if (!noOpen) OpenBrowser(targetUrl);
                        return 0;
                    }
                    ShowError("ZIAN Ideas 正在启动中，但等待超时。\n\n日志位置：\n" + serverLog + "\n" + launcherLog, noOpen);
                    return 1;
                }

                // 1) Already running and healthy -> reuse directly
                string existingStatus = ProbeHealth(healthUrl, 1200);
                if (existingStatus == "zian")
                {
                    if (!noOpen) OpenBrowser(targetUrl);
                    return 0;
                }
                if (existingStatus == "other")
                {
                    ShowError(
                        "端口 " + port + " 已被其他程序占用，无法启动 ZIAN Ideas。\n\n" +
                        "请关闭占用该端口的程序，或设置环境变量 ZIAN_PORT 后重试。",
                        noOpen
                    );
                    return 3;
                }

                // 2) Ensure node.exe is available
                string nodeExe = FindNodeExecutable();
                if (nodeExe == null)
                {
                    ShowError(
                        "未找到 Node.js 运行环境（node.exe）。\n\n" +
                        "请确认已安装 Node.js >= 22.5.0 并加入 PATH，或安装至：\n" +
                        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local", "node", "node.exe"),
                        noOpen
                    );
                    return 4;
                }

                // 3) Launch backend silently in background
                try
                {
                    Directory.CreateDirectory(logDir);
                    ProcessStartInfo psi;
                    if (File.Exists(startCmd))
                    {
                        psi = new ProcessStartInfo
                        {
                            FileName = "cmd.exe",
                            Arguments = "/d /c \"\"" + startCmd + "\"\"",
                            WorkingDirectory = baseDir,
                            UseShellExecute = false,
                            CreateNoWindow = true,
                            WindowStyle = ProcessWindowStyle.Hidden
                        };
                    }
                    else
                    {
                        string cmdLine = "chcp 65001 >nul 2>&1 & \"" + nodeExe + "\" src\\server.js >> \"" + serverLog + "\" 2>&1";
                        psi = new ProcessStartInfo
                        {
                            FileName = "cmd.exe",
                            Arguments = "/d /c \"" + cmdLine + "\"",
                            WorkingDirectory = baseDir,
                            UseShellExecute = false,
                            CreateNoWindow = true,
                            WindowStyle = ProcessWindowStyle.Hidden
                        };
                    }
                    psi.EnvironmentVariables["ZIAN_PORT"] = port.ToString();
                    Process.Start(psi);
                }
                catch (Exception ex)
                {
                    ShowError(
                        "启动后端服务失败：\n" + ex.Message + "\n\n日志位置：\n" + serverLog + "\n" + launcherLog,
                        noOpen
                    );
                    return 5;
                }

                // 4) Wait until /api/health responds cleanly
                if (WaitForHealthy(healthUrl, StartupTimeoutMs))
                {
                    if (!noOpen) OpenBrowser(targetUrl);
                    return 0;
                }

                ShowError(
                    "后端服务在 15 秒内未就绪（端口 " + port + "）。\n\n" +
                    "请查看日志排查原因：\n" + serverLog + "\n" + launcherLog,
                    noOpen
                );
                return 1;
            }
        }

        private static string FindNodeExecutable()
        {
            string envNode = Environment.GetEnvironmentVariable("ZIAN_NODE");
            if (!string.IsNullOrWhiteSpace(envNode) && File.Exists(envNode)) return envNode;

            string userNode = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".local", "node", "node.exe"
            );
            if (File.Exists(userNode)) return userNode;

            string pathVar = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathVar.Split(Path.PathSeparator);
            for (int i = 0; i < dirs.Length; i++)
            {
                string d = dirs[i].Trim();
                if (d.Length == 0) continue;
                try
                {
                    string candidate = Path.Combine(d, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            return null;
        }

        private static bool WaitForHealthy(string url, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (ProbeHealth(url, 1000) == "zian") return true;
                Thread.Sleep(PollIntervalMs);
            }
            return ProbeHealth(url, 1000) == "zian";
        }

        private static string ProbeHealth(string url, int timeoutMs)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Proxy = null;
                req.KeepAlive = false;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream stream = resp.GetResponseStream())
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                {
                    string body = reader.ReadToEnd();
                    if (resp.StatusCode == HttpStatusCode.OK &&
                        body.Contains("\"ok\":true") &&
                        body.Contains("\"engine\""))
                    {
                        return "zian";
                    }
                    return "other";
                }
            }
            catch (WebException wex)
            {
                if (wex.Response != null)
                {
                    try { wex.Response.Close(); } catch { }
                    return "other";
                }
                return "down";
            }
            catch
            {
                return "down";
            }
        }

        private static void OpenBrowser(string url)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = url,
                    UseShellExecute = true
                };
                Process.Start(psi);
            }
            catch (Exception ex)
            {
                ShowError("后端已就绪，但自动打开浏览器失败：\n" + ex.Message + "\n\n请手动访问：\n" + url, false);
            }
        }

        private static void ShowError(string message, bool silent)
        {
            if (silent)
            {
                Console.Error.WriteLine(message);
                return;
            }
            MessageBox.Show(message, "ZIAN Ideas 启动提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
