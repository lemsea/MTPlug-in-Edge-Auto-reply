using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace MTPluginLauncher
{
    public class MainForm : Form
    {
        public const string DefaultTargetUrl = "https://g.dianping.com/srimworkbench";

        // Modern Meituan-Amber + Clean Slate Palette
        private static readonly Color ColBg = Color.FromArgb(241, 245, 249);
        private static readonly Color ColCard = Color.White;
        private static readonly Color ColBorder = Color.FromArgb(226, 232, 240);
        private static readonly Color ColPrimary = Color.FromArgb(255, 195, 0);
        private static readonly Color ColPrimaryHover = Color.FromArgb(245, 158, 11);
        private static readonly Color ColPrimaryText = Color.FromArgb(15, 23, 42);
        private static readonly Color ColSuccess = Color.FromArgb(16, 185, 129);
        private static readonly Color ColDangerText = Color.FromArgb(185, 28, 28);
        private static readonly Color ColText = Color.FromArgb(30, 41, 59);
        private static readonly Color ColMuted = Color.FromArgb(100, 116, 139);
        private static readonly Color ColHeaderBg = Color.FromArgb(15, 23, 42);
        private static readonly Color ColAccentBar = Color.FromArgb(245, 158, 11);

        private readonly float _dpiScale;
        private readonly Font _fontBase;
        private readonly Font _fontSmall;
        private readonly Font _fontBold;
        private readonly Font _fontCardTitle;
        private readonly Font _fontTitle;
        private readonly Font _fontMono;

        // Scrollable root container
        private Panel _scrollHost;
        private FlowLayoutPanel _cardsFlow;
        private readonly List<Panel> _cards = new List<Panel>();

        private Label _lblVersionBadge;
        // Section 1: Plugin & Browser
        private TextBox _txtExtDir;
        private Label _lblExtStatus;
        private RadioButton _rbCopyMode;
        private RadioButton _rbDirectMode;
        private ComboBox _cboBrowser;
        private Label _lblBrowserNote;

        // Section 2: Shortcut & Anti-Background Flags
        private TextBox _txtShortcutName;
        private ComboBox _cboTargetUrl;
        private CheckBox _chkIsolatedProfile;
        private CheckBox _chkAutoLoadExt;
        private CheckBox _chkNoOcclusion;
        private CheckBox _chkNoBgThrottling;
        private CheckBox _chkNoSleepDiscard;
        private CheckBox _chkSkipFirstRun;
        private CheckBox _chkStartup;

        // Section 3: Phase 2 WeChat Gateway
        private TextBox _txtGatewayDir;
        private TextBox _txtGatewayUrl;
        private Label _lblGatewayStatus;
        private CheckBox _chkAutoStartGateway;

        // Section 4: Command Preview & Logs
        private TextBox _txtCmdPreview;
        private TextBox _txtLog;

        private List<BrowserInfo> _browsers = new List<BrowserInfo>();
        private string _detectedNodeExe = "";

        public MainForm()
        {
            using (var g = CreateGraphics())
            {
                _dpiScale = Math.Max(1.0f, g.DpiX / 96.0f);
            }

            _fontBase = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular);
            _fontSmall = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular);
            _fontBold = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold);
            _fontCardTitle = new Font("Microsoft YaHei UI", 10.5F, FontStyle.Bold);
            _fontTitle = new Font("Microsoft YaHei UI", 13.5F, FontStyle.Bold);
            _fontMono = new Font("Consolas", 9F, FontStyle.Regular);

            InitializeWindow();
            BuildLayout();
            LoadInitialState();
            UpdateCommandPreview();
            ResizeCardsToFit();
        }

        private int S(int px)
        {
            return (int)Math.Round(px * _dpiScale);
        }

        private void InitializeWindow()
        {
            Text = "美团开店宝 · PC一键安装与防后台独立挂机工具";
            AutoScaleMode = AutoScaleMode.None; // We handle DPI explicitly & use TableLayoutPanel AutoSize everywhere
            BackColor = ColBg;
            Font = _fontBase;
            ForeColor = ColText;
            StartPosition = FormStartPosition.CenterScreen;

            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int w = Math.Min(S(960), Math.Max(S(780), wa.Width - S(48)));
            int h = Math.Min(S(860), Math.Max(S(640), wa.Height - S(36)));
            ClientSize = new Size(w, h);
            MinimumSize = new Size(Math.Min(S(780), wa.Width - S(24)), Math.Min(S(580), wa.Height - S(24)));
        }

        private void BuildLayout()
        {
            SuspendLayout();

            // ================= 1. Top Header Banner =================
            var header = new Panel
            {
                Dock = DockStyle.Top,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                BackColor = ColHeaderBg,
                Padding = new Padding(S(20), S(14), S(20), S(14))
            };

            var headerTable = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 2,
                RowCount = 2,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };
            headerTable.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            headerTable.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            headerTable.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            headerTable.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            var lblTitle = new Label
            {
                Text = "美团开店宝助手 · 一键安装与独立防后台挂机工具",
                Font = _fontTitle,
                ForeColor = ColPrimary,
                AutoSize = true,
                Margin = new Padding(0, 0, S(12), S(4))
            };
            _lblVersionBadge = new Label
            {
                Text = "Edge / Chrome MV3",
                Font = _fontSmall,
                ForeColor = Color.FromArgb(254, 243, 199),
                BackColor = Color.FromArgb(51, 65, 85),
                AutoSize = true,
                Padding = new Padding(S(10), S(4), S(10), S(4)),
                Anchor = AnchorStyles.Right | AnchorStyles.Top,
                Margin = new Padding(0, S(2), 0, 0)
            };
            var lblSub = new Label
            {
                Text = "自动部署 MTPlug-in 浏览器插件 · 独立隔离配置防串号 · 全套防后台/防窗口遮挡降频参数 · 联动二期通知网关",
                Font = _fontSmall,
                ForeColor = Color.FromArgb(203, 213, 225),
                AutoSize = true,
                Margin = new Padding(0, S(2), 0, 0)
            };

            headerTable.Controls.Add(lblTitle, 0, 0);
            headerTable.Controls.Add(_lblVersionBadge, 1, 0);
            headerTable.Controls.Add(lblSub, 0, 1);
            headerTable.SetColumnSpan(lblSub, 2);
            header.Controls.Add(headerTable);

            // ================= 2. Sticky Bottom Action Bar =================
            var bottomBar = new Panel
            {
                Dock = DockStyle.Bottom,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                BackColor = Color.White,
                Padding = new Padding(S(18), S(12), S(18), S(12))
            };
            bottomBar.Paint += (s, e) =>
            {
                using (var pen = new Pen(ColBorder, 1))
                {
                    e.Graphics.DrawLine(pen, 0, 0, bottomBar.Width, 0);
                }
            };

            var actionFlow = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlowDirection = FlowDirection.LeftToRight,
                WrapContents = true,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };

            var btnInstallAll = CreatePrimaryButton("★ 一键安装插件并生成桌面挂机快捷方式", ColPrimary, ColPrimaryText);
            btnInstallAll.FlatAppearance.MouseOverBackColor = ColPrimaryHover;
            btnInstallAll.Click += (s, e) => OnInstallAllClick();

            var btnLaunchNow = CreatePrimaryButton("▶ 立即启动独立挂机窗", ColSuccess, Color.White);
            btnLaunchNow.Click += (s, e) => OnLaunchNowClick();

            var btnCopyCmd = CreateSecondaryButton("复制启动参数");
            btnCopyCmd.Click += (s, e) =>
            {
                if (!string.IsNullOrEmpty(_txtCmdPreview.Text))
                {
                    Clipboard.SetText(_txtCmdPreview.Text);
                    Log("已复制完整浏览器启动命令与防后台参数到剪贴板。");
                }
            };

            var btnOpenDataDir = CreateSecondaryButton("打开数据目录");
            btnOpenDataDir.Click += (s, e) =>
            {
                Directory.CreateDirectory(AppPaths.BaseDataDir);
                Process.Start("explorer.exe", AppPaths.BaseDataDir);
            };

            var btnRemoveShortcut = CreateSecondaryButton("删除快捷方式");
            btnRemoveShortcut.ForeColor = ColDangerText;
            btnRemoveShortcut.Click += (s, e) => OnRemoveShortcutClick();

            actionFlow.Controls.Add(btnInstallAll);
            actionFlow.Controls.Add(btnLaunchNow);
            actionFlow.Controls.Add(btnCopyCmd);
            actionFlow.Controls.Add(btnOpenDataDir);
            actionFlow.Controls.Add(btnRemoveShortcut);
            bottomBar.Controls.Add(actionFlow);

            // ================= 3. Scrollable Cards Container =================
            _scrollHost = new Panel
            {
                Dock = DockStyle.Fill,
                AutoScroll = true,
                BackColor = ColBg,
                Padding = new Padding(S(16), S(14), S(16), S(14))
            };
            _scrollHost.SizeChanged += (s, e) => ResizeCardsToFit();

            _cardsFlow = new FlowLayoutPanel
            {
                Location = new Point(S(16), S(14)),
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlowDirection = FlowDirection.TopDown,
                WrapContents = false,
                BackColor = Color.Transparent,
                Margin = Padding.Empty,
                Padding = new Padding(0, 0, 0, S(14))
            };
            _scrollHost.Controls.Add(_cardsFlow);

            // Build all 4 cards
            _cardsFlow.Controls.Add(BuildCard1PluginAndBrowser());
            _cardsFlow.Controls.Add(BuildCard2ShortcutAndAntiBg());
            _cardsFlow.Controls.Add(BuildCard3Gateway());
            _cardsFlow.Controls.Add(BuildCard4PreviewAndLog());

            // Important WinForms docking order: Fill first, then Top/Bottom
            Controls.Add(_scrollHost);
            Controls.Add(bottomBar);
            Controls.Add(header);

            ResumeLayout(true);
        }

        private Panel CreateCardShell(string numberTag, string title, out Panel contentHost)
        {
            var card = new Panel
            {
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                BackColor = ColCard,
                Padding = new Padding(S(16), S(12), S(16), S(14)),
                Margin = new Padding(0, 0, 0, S(12))
            };
            card.Paint += (s, e) =>
            {
                using (var pen = new Pen(ColBorder, 1))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, card.Width - 1, card.Height - 1);
                }
            };

            var outer = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 1,
                RowCount = 2,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };
            outer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            outer.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            outer.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            // Card Header Row
            var titleRow = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlowDirection = FlowDirection.LeftToRight,
                WrapContents = false,
                Margin = new Padding(0, 0, 0, S(10)),
                Padding = new Padding(0, 0, 0, S(6))
            };
            titleRow.Paint += (s, e) =>
            {
                using (var pen = new Pen(Color.FromArgb(241, 245, 249), 1))
                {
                    e.Graphics.DrawLine(pen, 0, titleRow.Height - 1, titleRow.Width, titleRow.Height - 1);
                }
            };

            var pill = new Label
            {
                Text = numberTag,
                Font = _fontSmall,
                ForeColor = ColPrimaryText,
                BackColor = ColPrimary,
                AutoSize = true,
                Padding = new Padding(S(6), S(2), S(6), S(2)),
                Margin = new Padding(0, S(1), S(8), 0)
            };
            var lblTitle = new Label
            {
                Text = title,
                Font = _fontCardTitle,
                ForeColor = ColText,
                AutoSize = true,
                Margin = new Padding(0, 0, 0, 0)
            };
            titleRow.Controls.Add(pill);
            titleRow.Controls.Add(lblTitle);

            contentHost = new Panel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };

            outer.Controls.Add(titleRow, 0, 0);
            outer.Controls.Add(contentHost, 0, 1);
            card.Controls.Add(outer);
            _cards.Add(card);
            return card;
        }

        private TableLayoutPanel CreateFormGrid(int cols)
        {
            var grid = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = cols,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };
            grid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));      // Label column
            grid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));  // Flexible input column
            for (int i = 2; i < cols; i++)
            {
                grid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));   // Action buttons
            }
            return grid;
        }

        private Panel BuildCard1PluginAndBrowser()
        {
            Panel content;
            var card = CreateCardShell("01", "插件来源与目标浏览器（自动加载插件）", out content);

            var grid = CreateFormGrid(4);

            // Row 0: Plugin directory
            grid.Controls.Add(CreateFieldLabel("插件目录 (MTPlug-in)："), 0, 0);
            _txtExtDir = new TextBox
            {
                Dock = DockStyle.Fill,
                Font = _fontBase,
                Margin = new Padding(0, S(3), S(8), S(3))
            };
            _txtExtDir.TextChanged += (s, e) => { ValidateExtUi(); UpdateCommandPreview(); };
            grid.Controls.Add(_txtExtDir, 1, 0);

            var btnBrowseExt = CreateInlineButton("浏览...");
            btnBrowseExt.Click += (s, e) => BrowseFolder(_txtExtDir, "请选择 MTPlug-in 插件根目录（包含 manifest.json）");
            grid.Controls.Add(btnBrowseExt, 2, 0);

            var btnRescan = CreateInlineButton("重新检测");
            btnRescan.Click += (s, e) => { AutoDetectAll(); UpdateCommandPreview(); };
            grid.Controls.Add(btnRescan, 3, 0);

            // Row 1: Plugin status
            _lblExtStatus = new Label
            {
                AutoSize = true,
                Font = _fontSmall,
                ForeColor = ColMuted,
                Text = "正在检测插件目录...",
                Margin = new Padding(0, S(2), 0, S(8))
            };
            grid.Controls.Add(_lblExtStatus, 1, 1);
            grid.SetColumnSpan(_lblExtStatus, 3);

            // Row 2: Deploy mode
            grid.Controls.Add(CreateFieldLabel("插件部署方式："), 0, 2);
            var modeFlow = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlowDirection = FlowDirection.LeftToRight,
                WrapContents = true,
                Margin = new Padding(0, S(2), 0, S(8))
            };
            _rbCopyMode = new RadioButton
            {
                Text = "复制到本机固定目录 (%LOCALAPPDATA%\\MTBot\\ext，防误删·推荐)",
                AutoSize = true,
                Checked = true,
                Font = _fontBase,
                Margin = new Padding(0, 0, S(18), S(2))
            };
            _rbCopyMode.CheckedChanged += (s, e) => UpdateCommandPreview();

            _rbDirectMode = new RadioButton
            {
                Text = "直连当前源码目录（开发热更新）",
                AutoSize = true,
                Font = _fontBase,
                Margin = new Padding(0, 0, 0, S(2))
            };
            _rbDirectMode.CheckedChanged += (s, e) => UpdateCommandPreview();

            modeFlow.Controls.Add(_rbCopyMode);
            modeFlow.Controls.Add(_rbDirectMode);
            grid.Controls.Add(modeFlow, 1, 2);
            grid.SetColumnSpan(modeFlow, 3);

            // Row 3: Target browser
            grid.Controls.Add(CreateFieldLabel("挂机浏览器："), 0, 3);
            _cboBrowser = new ComboBox
            {
                Dock = DockStyle.Fill,
                DropDownStyle = ComboBoxStyle.DropDownList,
                Font = _fontBase,
                Margin = new Padding(0, S(3), S(8), S(3))
            };
            _cboBrowser.SelectedIndexChanged += (s, e) => { UpdateBrowserNote(); UpdateCommandPreview(); };
            grid.Controls.Add(_cboBrowser, 1, 3);

            var btnBrowseBrowser = CreateInlineButton("手动选择浏览器.exe");
            btnBrowseBrowser.Dock = DockStyle.Fill;
            btnBrowseBrowser.Click += (s, e) => BrowseBrowserExe();
            grid.Controls.Add(btnBrowseBrowser, 2, 3);
            grid.SetColumnSpan(btnBrowseBrowser, 2);

            // Row 4: Browser compatibility note
            _lblBrowserNote = new Label
            {
                AutoSize = true,
                Font = _fontSmall,
                ForeColor = Color.FromArgb(5, 150, 105),
                Text = "",
                Margin = new Padding(0, S(2), 0, 0)
            };
            grid.Controls.Add(_lblBrowserNote, 1, 4);
            grid.SetColumnSpan(_lblBrowserNote, 3);

            content.Controls.Add(grid);
            return card;
        }

        private Panel BuildCard2ShortcutAndAntiBg()
        {
            Panel content;
            var card = CreateCardShell("02", "独立挂机快捷方式与全套防后台降频参数", out content);

            var stack = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 1,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };
            stack.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));

            // Top form rows: Shortcut name + Target URL
            var grid = CreateFormGrid(4);

            // Row 0: Shortcut name
            grid.Controls.Add(CreateFieldLabel("桌面快捷方式名称："), 0, 0);
            _txtShortcutName = new TextBox
            {
                Dock = DockStyle.Fill,
                Font = _fontBase,
                Text = "美团开店宝-独立挂机",
                Margin = new Padding(0, S(3), S(8), S(6))
            };
            _txtShortcutName.TextChanged += (s, e) => UpdateCommandPreview();
            grid.Controls.Add(_txtShortcutName, 1, 0);

            var lblMultiHint = new Label
            {
                Text = "改不同名称可多门店独立多开，互不串号",
                AutoSize = true,
                Font = _fontSmall,
                ForeColor = ColMuted,
                Anchor = AnchorStyles.Left,
                Margin = new Padding(0, S(3), 0, S(6))
            };
            grid.Controls.Add(lblMultiHint, 2, 0);
            grid.SetColumnSpan(lblMultiHint, 2);

            // Row 1: Startup URL (explicit default: https://g.dianping.com/srimworkbench)
            grid.Controls.Add(CreateFieldLabel("启动打开网址："), 0, 1);
            _cboTargetUrl = new ComboBox
            {
                Dock = DockStyle.Fill,
                DropDownStyle = ComboBoxStyle.DropDown,
                Font = _fontBase,
                Margin = new Padding(0, S(3), S(8), S(6))
            };
            _cboTargetUrl.Items.AddRange(new object[]
            {
                DefaultTargetUrl,
                "https://e.dianping.com/",
                "https://e.waimai.meituan.com/"
            });
            _cboTargetUrl.Text = DefaultTargetUrl;
            _cboTargetUrl.TextChanged += (s, e) => UpdateCommandPreview();
            grid.Controls.Add(_cboTargetUrl, 1, 1);

            var btnResetUrl = CreateInlineButton("默认工作台");
            btnResetUrl.Click += (s, e) =>
            {
                _cboTargetUrl.Text = DefaultTargetUrl;
                Log("已恢复启动网址为默认美团客服工作台: " + DefaultTargetUrl);
            };
            grid.Controls.Add(btnResetUrl, 2, 1);

            var btnPickMock = CreateInlineButton("模拟测试页");
            btnPickMock.Click += (s, e) =>
            {
                string mock = Path.Combine(_txtExtDir.Text.Trim(), @"test\mock-kaidianbao.html");
                if (File.Exists(mock))
                {
                    _cboTargetUrl.Text = new Uri(mock).AbsoluteUri;
                    Log("已切换启动网址为本地模拟测试页: " + _cboTargetUrl.Text);
                }
                else
                {
                    MessageBox.Show("在当前插件目录下未找到 test\\mock-kaidianbao.html", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            };
            grid.Controls.Add(btnPickMock, 3, 1);

            stack.Controls.Add(grid, 0, 0);

            // Flags panel (single-column stacked so text NEVER overlaps at any DPI!)
            var flagsBox = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                FlowDirection = FlowDirection.TopDown,
                WrapContents = false,
                BackColor = Color.FromArgb(248, 250, 252),
                Padding = new Padding(S(12), S(8), S(12), S(8)),
                Margin = new Padding(0, S(4), 0, 0)
            };

            _chkIsolatedProfile = CreateFlagCheck("独立用户配置目录 (--user-data-dir) —— 与日常浏览器完全隔离，确保全部防后台参数生效且不串号", true);
            _chkAutoLoadExt = CreateFlagCheck("启动自动加载插件 (--load-extension) —— 每次双击快捷方式自动载入最新版 MTPlug-in", true);
            _chkNoOcclusion = CreateFlagCheck("防窗口遮挡挂起 (--disable-backgrounding-occluded-windows + CalculateNativeWinOcclusion) —— Office/微信遮挡不假死", true);
            _chkNoBgThrottling = CreateFlagCheck("防后台定时器与渲染降权 (--disable-background-timer-throttling + --disable-renderer-backgrounding) —— 保障实时监测与随机延时", true);
            _chkNoSleepDiscard = CreateFlagCheck("禁止标签休眠与内存回收 (IntensiveWakeUpThrottling,TabDiscarding + 写入美团/点评永不睡眠偏好)", true);
            _chkSkipFirstRun = CreateFlagCheck("跳过首次欢迎页与默认浏览器弹窗 (--no-first-run --no-default-browser-check)", true);
            _chkStartup = CreateFlagCheck("同时添加到 Windows 开机自启动（可选：电脑开机后自动弹出独立挂机窗）", false);
            _chkStartup.ForeColor = Color.FromArgb(29, 78, 216);

            foreach (var chk in new[] { _chkIsolatedProfile, _chkAutoLoadExt, _chkNoOcclusion, _chkNoBgThrottling, _chkNoSleepDiscard, _chkSkipFirstRun, _chkStartup })
            {
                chk.CheckedChanged += (s, e) => UpdateCommandPreview();
                flagsBox.Controls.Add(chk);
            }

            stack.Controls.Add(flagsBox, 0, 1);
            content.Controls.Add(stack);
            return card;
        }

        private Panel BuildCard3Gateway()
        {
            Panel content;
            var card = CreateCardShell("03", "二期通知中转网关联动 (MTPlung-in-Wechat · iOS Bark 强响铃 / 企微私信)", out content);

            var grid = CreateFormGrid(5);

            // Row 0: Local gateway directory
            grid.Controls.Add(CreateFieldLabel("本地网关项目目录："), 0, 0);
            _txtGatewayDir = new TextBox
            {
                Dock = DockStyle.Fill,
                Font = _fontBase,
                Margin = new Padding(0, S(3), S(8), S(6))
            };
            grid.Controls.Add(_txtGatewayDir, 1, 0);

            var btnBrowseGw = CreateInlineButton("浏览...");
            btnBrowseGw.Click += (s, e) => BrowseFolder(_txtGatewayDir, "请选择 MTPlung-in-Wechat 目录");
            grid.Controls.Add(btnBrowseGw, 2, 0);

            var btnStartGateway = CreateInlineButton("启动本机网关");
            btnStartGateway.Click += (s, e) => OnStartGatewayClick();
            grid.Controls.Add(btnStartGateway, 3, 0);

            var btnStopGateway = CreateInlineButton("停止本机网关");
            btnStopGateway.Click += (s, e) =>
            {
                GatewayManager.StopLocalGateway(_txtGatewayDir.Text.Trim(), Log);
                CheckGatewayAsync();
            };
            grid.Controls.Add(btnStopGateway, 4, 0);

            // Row 1: Gateway URL + check + open console + status
            grid.Controls.Add(CreateFieldLabel("通知网关地址："), 0, 1);
            _txtGatewayUrl = new TextBox
            {
                Dock = DockStyle.Fill,
                Font = _fontBase,
                Text = "http://127.0.0.1:3890",
                Margin = new Padding(0, S(3), S(8), S(6))
            };
            grid.Controls.Add(_txtGatewayUrl, 1, 1);

            var btnCheckGateway = CreateInlineButton("检测状态");
            btnCheckGateway.Click += (s, e) => CheckGatewayAsync();
            grid.Controls.Add(btnCheckGateway, 2, 1);

            var btnOpenConsole = CreateInlineButton("打开网关控制台");
            btnOpenConsole.Click += (s, e) =>
            {
                string u = GatewayManager.NormalizeUrl(_txtGatewayUrl.Text);
                Process.Start(new ProcessStartInfo(u) { UseShellExecute = true });
            };
            grid.Controls.Add(btnOpenConsole, 3, 1);

            _lblGatewayStatus = new Label
            {
                AutoSize = true,
                Font = _fontBold,
                ForeColor = ColMuted,
                Text = "● 未检测",
                Anchor = AnchorStyles.Left,
                Margin = new Padding(S(2), S(5), 0, S(6))
            };
            grid.Controls.Add(_lblGatewayStatus, 4, 1);

            // Row 2: Auto-start gateway checkbox
            _chkAutoStartGateway = new CheckBox
            {
                Text = "双击挂机快捷方式时同步拉起本机二期网关（若网关部署在远程服务器如 192.168.100.11 则无需勾选）",
                AutoSize = true,
                Checked = false,
                Font = _fontSmall,
                ForeColor = ColText,
                Margin = new Padding(0, S(2), 0, 0)
            };
            _chkAutoStartGateway.CheckedChanged += (s, e) => UpdateCommandPreview();
            grid.Controls.Add(_chkAutoStartGateway, 0, 2);
            grid.SetColumnSpan(_chkAutoStartGateway, 5);

            content.Controls.Add(grid);
            return card;
        }

        private Panel BuildCard4PreviewAndLog()
        {
            Panel content;
            var card = CreateCardShell("04", "防后台启动参数实时预览 & 执行日志", out content);

            var table = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                ColumnCount = 1,
                RowCount = 4,
                BackColor = Color.Transparent,
                Margin = Padding.Empty
            };
            table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));

            table.Controls.Add(new Label
            {
                Text = "完整浏览器命令行（已自动包含独立配置与全部防后台参数）：",
                AutoSize = true,
                Font = _fontSmall,
                ForeColor = ColMuted,
                Margin = new Padding(0, 0, 0, S(4))
            }, 0, 0);

            _txtCmdPreview = new TextBox
            {
                Dock = DockStyle.Fill,
                Height = S(58),
                Multiline = true,
                ReadOnly = true,
                BackColor = Color.FromArgb(248, 250, 252),
                ForeColor = ColText,
                Font = _fontMono,
                ScrollBars = ScrollBars.Vertical,
                Margin = new Padding(0, 0, 0, S(8))
            };
            table.Controls.Add(_txtCmdPreview, 0, 1);

            table.Controls.Add(new Label
            {
                Text = "操作与诊断日志：",
                AutoSize = true,
                Font = _fontSmall,
                ForeColor = ColMuted,
                Margin = new Padding(0, 0, 0, S(4))
            }, 0, 2);

            _txtLog = new TextBox
            {
                Dock = DockStyle.Fill,
                Height = S(108),
                Multiline = true,
                ReadOnly = true,
                BackColor = Color.FromArgb(15, 23, 42),
                ForeColor = Color.FromArgb(226, 232, 240),
                Font = _fontMono,
                ScrollBars = ScrollBars.Vertical,
                Margin = Padding.Empty
            };
            table.Controls.Add(_txtLog, 0, 3);

            content.Controls.Add(table);
            return card;
        }

        private Label CreateFieldLabel(string text)
        {
            return new Label
            {
                Text = text,
                AutoSize = true,
                Font = _fontBase,
                ForeColor = ColText,
                Anchor = AnchorStyles.Left,
                Margin = new Padding(0, S(5), S(10), S(5))
            };
        }

        private Button CreateInlineButton(string text)
        {
            var btn = new Button
            {
                Text = text,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                MinimumSize = new Size(S(74), S(28)),
                Padding = new Padding(S(8), S(2), S(8), S(2)),
                Margin = new Padding(0, S(2), S(6), S(2)),
                Font = _fontSmall,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(248, 250, 252),
                ForeColor = ColText,
                Cursor = Cursors.Hand
            };
            btn.FlatAppearance.BorderColor = ColBorder;
            return btn;
        }

        private Button CreatePrimaryButton(string text, Color bg, Color fg)
        {
            var btn = new Button
            {
                Text = text,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                MinimumSize = new Size(S(150), S(40)),
                Padding = new Padding(S(16), S(6), S(16), S(6)),
                Margin = new Padding(0, 0, S(10), S(4)),
                BackColor = bg,
                ForeColor = fg,
                FlatStyle = FlatStyle.Flat,
                Font = _fontBold,
                Cursor = Cursors.Hand
            };
            btn.FlatAppearance.BorderSize = 0;
            return btn;
        }

        private Button CreateSecondaryButton(string text)
        {
            var btn = new Button
            {
                Text = text,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                MinimumSize = new Size(S(96), S(40)),
                Padding = new Padding(S(12), S(6), S(12), S(6)),
                Margin = new Padding(0, 0, S(8), S(4)),
                BackColor = Color.White,
                ForeColor = ColText,
                FlatStyle = FlatStyle.Flat,
                Font = _fontSmall,
                Cursor = Cursors.Hand
            };
            btn.FlatAppearance.BorderColor = ColBorder;
            return btn;
        }

        private CheckBox CreateFlagCheck(string text, bool isChecked)
        {
            return new CheckBox
            {
                Text = text,
                AutoSize = true,
                Checked = isChecked,
                Font = _fontSmall,
                ForeColor = ColText,
                Margin = new Padding(0, S(3), 0, S(3))
            };
        }

        private void ResizeCardsToFit()
        {
            if (_scrollHost == null || _cardsFlow == null) return;
            int scrollBarReserve = SystemInformation.VerticalScrollBarWidth + S(8);
            int targetW = Math.Max(S(680), _scrollHost.ClientSize.Width - S(32) - scrollBarReserve);

            _cardsFlow.SuspendLayout();
            foreach (var card in _cards)
            {
                card.MinimumSize = new Size(targetW, 0);
                card.MaximumSize = new Size(targetW, 0);
                card.Width = targetW;
            }
            // Keep long single-line labels wrapping neatly inside cards if window is narrowed
            int maxTextW = Math.Max(S(460), targetW - S(64));
            if (_lblBrowserNote != null) _lblBrowserNote.MaximumSize = new Size(maxTextW, 0);
            if (_lblExtStatus != null) _lblExtStatus.MaximumSize = new Size(maxTextW, 0);
            if (_chkAutoStartGateway != null) _chkAutoStartGateway.MaximumSize = new Size(maxTextW, 0);
            foreach (var chk in new[] { _chkIsolatedProfile, _chkAutoLoadExt, _chkNoOcclusion, _chkNoBgThrottling, _chkNoSleepDiscard, _chkSkipFirstRun, _chkStartup })
            {
                if (chk != null) chk.MaximumSize = new Size(maxTextW, 0);
            }
            _cardsFlow.ResumeLayout(true);
        }

        private void LoadInitialState()
        {
            AutoDetectAll();

            // Always ensure default startup URL is https://g.dianping.com/srimworkbench
            _cboTargetUrl.Text = DefaultTargetUrl;

            var saved = JsonStore.Load<LaunchConfig>(AppPaths.GlobalConfigPath);
            if (saved != null)
            {
                if (!string.IsNullOrWhiteSpace(saved.ShortcutName))
                    _txtShortcutName.Text = saved.ShortcutName;
                if (!string.IsNullOrWhiteSpace(saved.TargetUrl))
                    _cboTargetUrl.Text = saved.TargetUrl;
                if (!string.IsNullOrWhiteSpace(saved.GatewayUrl))
                    _txtGatewayUrl.Text = saved.GatewayUrl;
                if (!string.IsNullOrWhiteSpace(saved.ExtensionSourceDir) && Directory.Exists(saved.ExtensionSourceDir))
                    _txtExtDir.Text = saved.ExtensionSourceDir;
                if (!string.IsNullOrWhiteSpace(saved.GatewayDir) && Directory.Exists(saved.GatewayDir))
                    _txtGatewayDir.Text = saved.GatewayDir;
                _rbCopyMode.Checked = saved.CopyExtensionToLocalAppData;
                _rbDirectMode.Checked = !saved.CopyExtensionToLocalAppData;
                _chkStartup.Checked = saved.CreateStartupShortcut;
                _chkAutoStartGateway.Checked = saved.AutoStartLocalGateway;
                if (saved.AntiBg != null)
                {
                    _chkIsolatedProfile.Checked = saved.AntiBg.UseIsolatedProfile;
                    _chkAutoLoadExt.Checked = saved.AntiBg.AutoLoadExtension;
                    _chkNoOcclusion.Checked = saved.AntiBg.DisableWinOcclusion;
                    _chkNoBgThrottling.Checked = saved.AntiBg.DisableBackgroundThrottling;
                    _chkNoSleepDiscard.Checked = saved.AntiBg.DisableTabSleepAndDiscard;
                    _chkSkipFirstRun.Checked = saved.AntiBg.SkipFirstRunPrompts;
                }
            }

            ValidateExtUi();
            UpdateBrowserNote();
            Log("工具初始化完成（默认启动网址: " + DefaultTargetUrl + "）。点击底部黄色主按钮即可一键部署插件并生成桌面独立挂机快捷方式。");
        }

        private void AutoDetectAll()
        {
            string appDir = AppDomain.CurrentDomain.BaseDirectory;

            string extDir = BrowserDetector.AutoDetectExtensionDir(appDir);
            if (!string.IsNullOrEmpty(extDir))
            {
                _txtExtDir.Text = extDir;
            }

            _browsers = BrowserDetector.DetectInstalledBrowsers();
            _cboBrowser.Items.Clear();
            foreach (var b in _browsers)
            {
                _cboBrowser.Items.Add(b);
            }
            if (_cboBrowser.Items.Count > 0)
            {
                _cboBrowser.SelectedIndex = 0;
            }

            string gwDir = BrowserDetector.AutoDetectGatewayDir(_txtExtDir.Text.Trim(), appDir);
            if (!string.IsNullOrEmpty(gwDir))
            {
                _txtGatewayDir.Text = gwDir;
            }
            _detectedNodeExe = BrowserDetector.DetectNodeExe();
            Log("检测到本机浏览器 " + _browsers.Count + " 个" +
                (string.IsNullOrEmpty(_detectedNodeExe) ? "，未检测到 Node.js" : ("，Node.js: " + _detectedNodeExe)));
        }

        private void ValidateExtUi()
        {
            var info = ProfileManager.ValidateExtensionDir(_txtExtDir.Text.Trim());
            if (info.IsValid)
            {
                _lblExtStatus.ForeColor = Color.FromArgb(5, 150, 105);
                _lblExtStatus.Text = "✓ 已识别插件：" + info.Name + " (v" + info.Version + ")";
                if (_lblVersionBadge != null)
                {
                    _lblVersionBadge.Text = "Edge / Chrome MV3 · 插件 v" + info.Version;
                }
            }
            else
            {
                _lblExtStatus.ForeColor = ColDangerText;
                _lblExtStatus.Text = "✗ " + info.ErrorMessage;
            }
        }

        private void UpdateBrowserNote()
        {
            var b = _cboBrowser.SelectedItem as BrowserInfo;
            if (b == null)
            {
                _lblBrowserNote.ForeColor = ColDangerText;
                _lblBrowserNote.Text = "未检测到 Microsoft Edge 或 Chrome，请点击右侧按钮手动选择浏览器 exe。";
                return;
            }
            _lblBrowserNote.ForeColor = b.SupportsLoadExtension
                ? Color.FromArgb(5, 150, 105)
                : Color.FromArgb(180, 83, 9);
            _lblBrowserNote.Text = b.CompatibilityNote;
        }

        private LaunchConfig BuildConfigFromUi()
        {
            var b = _cboBrowser.SelectedItem as BrowserInfo;
            string shortcutName = string.IsNullOrWhiteSpace(_txtShortcutName.Text)
                ? "美团开店宝-独立挂机"
                : _txtShortcutName.Text.Trim();
            string profileId = AppPaths.SanitizeProfileId(shortcutName);
            string extRuntime = _rbCopyMode.Checked
                ? AppPaths.InstalledExtensionDir
                : _txtExtDir.Text.Trim();
            string targetUrl = string.IsNullOrWhiteSpace(_cboTargetUrl.Text)
                ? DefaultTargetUrl
                : _cboTargetUrl.Text.Trim();

            return new LaunchConfig
            {
                ProfileId = profileId,
                ShortcutName = shortcutName,
                BrowserPath = b != null ? b.ExecutablePath : "",
                BrowserName = b != null ? b.DisplayName : "",
                BrowserSupportsLoadExtension = b != null && b.SupportsLoadExtension,
                ExtensionSourceDir = _txtExtDir.Text.Trim(),
                ExtensionRuntimeDir = extRuntime,
                CopyExtensionToLocalAppData = _rbCopyMode.Checked,
                UserDataDir = AppPaths.GetProfileDir(profileId),
                TargetUrl = targetUrl,
                CreateStartupShortcut = _chkStartup.Checked,
                AutoStartLocalGateway = _chkAutoStartGateway.Checked,
                GatewayDir = _txtGatewayDir.Text.Trim(),
                GatewayUrl = _txtGatewayUrl.Text.Trim(),
                NodeExePath = _detectedNodeExe,
                AntiBg = new AntiBgOptions
                {
                    UseIsolatedProfile = _chkIsolatedProfile.Checked,
                    AutoLoadExtension = _chkAutoLoadExt.Checked,
                    DisableWinOcclusion = _chkNoOcclusion.Checked,
                    DisableBackgroundThrottling = _chkNoBgThrottling.Checked,
                    DisableTabSleepAndDiscard = _chkNoSleepDiscard.Checked,
                    SkipFirstRunPrompts = _chkSkipFirstRun.Checked,
                    SetWindowSize = true
                }
            };
        }

        private void UpdateCommandPreview()
        {
            if (_txtCmdPreview == null) return;
            var cfg = BuildConfigFromUi();
            string exe = string.IsNullOrEmpty(cfg.BrowserPath) ? "msedge.exe" : ("\"" + cfg.BrowserPath + "\"");
            string args = ProfileManager.BuildBrowserArguments(cfg);
            _txtCmdPreview.Text = exe + " " + args;
        }

        private void OnInstallAllClick()
        {
            var cfg = BuildConfigFromUi();
            Log("================ 开始一键安装与生成快捷方式 ================");
            var res = InstallService.InstallAndCreateShortcut(cfg, Log);
            if (!res.Success)
            {
                MessageBox.Show("安装失败：\r\n" + res.ErrorMessage, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string msg =
                "安装与配置全部完成！\r\n\r\n" +
                "• 桌面快捷方式：\r\n  " + res.DesktopShortcutPath + "\r\n" +
                "• 启动目标网址：\r\n  " + cfg.TargetUrl + "\r\n" +
                "• 插件运行目录：\r\n  " + res.ExtensionRuntimeDir + "\r\n" +
                "• 独立挂机配置：\r\n  " + res.UserDataDir + "\r\n";

            if (!string.IsNullOrEmpty(res.StartupShortcutPath))
            {
                msg += "• 开机自启动已添加\r\n";
            }
            if (!string.IsNullOrEmpty(res.WarningMessage))
            {
                Clipboard.SetText(res.ExtensionRuntimeDir);
                msg += "\r\n" + res.WarningMessage + "\r\n（已为您复制插件目录路径到剪贴板）";
            }

            msg += "\r\n是否立即打开这个独立防后台挂机窗口？";

            var dr = MessageBox.Show(msg, "一键安装成功", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (dr == DialogResult.Yes)
            {
                try
                {
                    ProfileManager.LaunchStandaloneBrowser(cfg, Log);
                }
                catch (Exception ex)
                {
                    Log("[错误] 启动浏览器失败: " + ex.Message);
                    MessageBox.Show("启动浏览器失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
        }

        private void OnLaunchNowClick()
        {
            var cfg = BuildConfigFromUi();
            var extInfo = ProfileManager.ValidateExtensionDir(cfg.ExtensionSourceDir);
            if (!extInfo.IsValid)
            {
                MessageBox.Show("请先选择有效的 MTPlug-in 插件目录：\r\n" + extInfo.ErrorMessage, "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            try
            {
                if (cfg.CopyExtensionToLocalAppData)
                {
                    ProfileManager.SyncExtensionFiles(cfg.ExtensionSourceDir, cfg.ExtensionRuntimeDir, Log);
                }
                ProfileManager.LaunchStandaloneBrowser(cfg, Log);
            }
            catch (Exception ex)
            {
                Log("[错误] 启动挂机窗失败: " + ex.Message);
                MessageBox.Show("启动挂机窗失败：\r\n" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void OnRemoveShortcutClick()
        {
            string name = _txtShortcutName.Text.Trim();
            string desktopLnk = ShortcutHelper.GetDesktopShortcutPath(name);
            string startupLnk = ShortcutHelper.GetStartupShortcutPath(name);
            int removed = 0;

            if (File.Exists(desktopLnk))
            {
                File.Delete(desktopLnk);
                Log("已删除桌面快捷方式: " + desktopLnk);
                removed++;
            }
            if (File.Exists(startupLnk))
            {
                File.Delete(startupLnk);
                Log("已删除开机自启快捷方式: " + startupLnk);
                removed++;
            }

            if (removed == 0)
            {
                Log("桌面上未找到名为「" + name + "」的快捷方式。");
            }
            else
            {
                MessageBox.Show("已删除 " + removed + " 个快捷方式（已保留您的登录缓存与插件数据，随时可重新生成）。", "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        private void OnStartGatewayClick()
        {
            string dir = _txtGatewayDir.Text.Trim();
            ThreadPool.QueueUserWorkItem(_ =>
            {
                GatewayManager.StartLocalGateway(dir, _detectedNodeExe, LogSafe);
                CheckGatewayAsync();
            });
        }

        private void CheckGatewayAsync()
        {
            string url = _txtGatewayUrl.Text.Trim();
            _lblGatewayStatus.ForeColor = ColMuted;
            _lblGatewayStatus.Text = "● 检测中...";

            ThreadPool.QueueUserWorkItem(_ =>
            {
                var health = GatewayManager.CheckHealth(url);
                InvokeSafe(() =>
                {
                    if (health.Online)
                    {
                        _lblGatewayStatus.ForeColor = Color.FromArgb(5, 150, 105);
                        _lblGatewayStatus.Text = "● 在线";
                        Log("二期通知网关连通正常 (" + url + "): " + health.Message);
                    }
                    else
                    {
                        _lblGatewayStatus.ForeColor = ColDangerText;
                        _lblGatewayStatus.Text = "● 离线";
                        Log("二期通知网关未连通 (" + url + "): " + health.Message);
                    }
                });
            });
        }

        private void BrowseFolder(TextBox target, string desc)
        {
            using (var dlg = new FolderBrowserDialog())
            {
                dlg.Description = desc;
                if (Directory.Exists(target.Text.Trim()))
                {
                    dlg.SelectedPath = target.Text.Trim();
                }
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    target.Text = dlg.SelectedPath;
                }
            }
        }

        private void BrowseBrowserExe()
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "选择 Chromium 内核浏览器主程序 (msedge.exe / chrome.exe)";
                dlg.Filter = "浏览器程序 (*.exe)|*.exe";
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    var info = BrowserDetector.CreateCustomBrowser(dlg.FileName);
                    _browsers.Add(info);
                    _cboBrowser.Items.Add(info);
                    _cboBrowser.SelectedItem = info;
                    Log("已手动添加浏览器: " + info.ExecutablePath);
                }
            }
        }

        private void Log(string message)
        {
            if (_txtLog == null) return;
            string line = "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + message + Environment.NewLine;
            _txtLog.AppendText(line);
        }

        private void LogSafe(string message)
        {
            InvokeSafe(() => Log(message));
        }

        private void InvokeSafe(Action action)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(action); } catch { }
            }
            else
            {
                action();
            }
        }
    }
}
