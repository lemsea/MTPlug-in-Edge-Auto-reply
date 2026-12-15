# AI 开发防幻觉与工程约束手册 (`ANTI_HALLUCINATION.md`)

> **基线版本**：`v1.2.0`（一期 v1.1.0 线上实测通过 + 二期 v1.2.0 通知网关与 Bark 强响铃对接完成）  
> **适用对象**：任何在本仓库继续进行二期开发、缺陷修复或功能扩展的 AI 编程助手与开发者。  
> **核心目的**：锁定项目真实文件、真实符号、真实存储结构与已踩坑技术不变量，杜绝“凭空捏造文件/函数/构建命令/选择器”以及破坏已上线逻辑。

---

## 1. 强制防幻觉工作守则

1. **先读后改，禁止脑补**：修改或引用任何文件前，必须先实际读取对应文件源码；禁止凭对话历史或记忆猜测函数签名、CSS 选择器或存储字段名。
2. **禁止编造构建系统**：本项目是**零构建纯原生 Chromium Manifest V3 扩展**，没有 `package.json`、`node_modules`、`vite`、`webpack` 或 `TypeScript`。不要执行或建议 `npm install` / `npm run build`。
3. **禁止在经典脚本中使用 ESM 语法**：`src/shared/*`、`src/content/*`、`src/sidepanel/*`、`src/popup/*`、`src/options/*` 均通过 IIFE + `globalThis.MTPlugin` 命名空间共享模块（`service_worker.js` 使用 `importScripts`）。严禁随意写入 `import` / `export`（否则会导致 Content Script 报错）。
4. **禁止在扩展 HTML 中写入内联 `<script>`**：MV3 CSP 禁止扩展页面（含 `sidepanel.html`、`popup.html`、`options.html` 及扩展内打开的 `test/mock-kaidianbao.html`）执行内联脚本，所有 JS 必须放在独立 `.js` 文件中引入。
5. **只报告实测与真实检查结果**：不得在未运行的情况下声称测试或浏览器联调已通过；修改 JS 后必须运行语法与单测校验。

---

## 2. 真实文件清单与职责边界

```text
MTPlug-in/
├── manifest.json                         # MV3 清单 (v1.1.0, all_frames: true)
├── PRD.md                                # 产品需求文档 (v1.5)
├── README.md                             # 安装与使用说明
├── ANTI_HALLUCINATION.md                 # 本文件
├── src/
│   ├── shared/
│   │   ├── constants.js                  # MTPlugin.CONSTANTS (配置默认值/常量/选择器)
│   │   ├── utils.js                      # MTPlugin.UTILS (randomInt/randomDelay/hashFingerprint 等)
│   │   ├── routing.js                    # MTPlugin.ROUTING (跨天时段/号池分配/matchKeywordRule)
│   │   ├── idb.js                        # MTPlugin.IDB (MTPluginQRDB IndexedDB 二维码存取)
│   │   ├── storage.js                    # MTPlugin.STORAGE (chrome.storage.local 封装与版本迁移)
│   │   └── notification_dispatcher.js    # MTPlugin.NotificationDispatcher (二期事件钩子)
│   ├── background/
│   │   └── service_worker.js             # 15分钟 chrome.alarms、热注入、二维码中转、告警、二期Webhook
│   ├── content/
│   │   ├── dom_adapter.js                # MTPlugin.DomAdapter (DOM 读写/倒序适配/输入/发图/避让)
│   │   ├── element_picker.js             # MTPlugin.VisualElementPicker (页面元素点选器)
│   │   ├── reply_engine.js               # MTPlugin.ReplyEngine (串行队列/两级回复/两类兜底/熔断)
│   │   └── main.js                       # MutationObserver + 1.5s 心跳 + 上下文失效自毁
│   ├── sidepanel/                        # sidepanel.html / sidepanel.css / sidepanel.js
│   ├── popup/                            # popup.html / popup.css / popup.js
│   └── options/                          # options.html / options.css / options.js
└── test/
    ├── unit_test.html                    # 浏览器核心逻辑自测页
    ├── mock-kaidianbao.html              # 本地模拟 IM 页面
    └── mock-kaidianbao.js                # 模拟页逻辑与扩展内脚本加载器
```

> **注意**：`manifest.json` 刻意未配置扩展图标文件（避免缺失二进制 `.png` 报错）；`service_worker.js` 中的桌面通知图标通过 `OffscreenCanvas` 动态生成 PNG Data URL。

---

## 3. 真实数据结构与接口契约

### 3.1 `STORAGE_KEYS`（位于 `src/shared/constants.js`）
- `settings`、`wechatPool`、`timeRules`、`followUpTemplates`、`keywordRules`、`selectors`、`selectorsVersion`（当前 `2`）、`blacklist`、`whitelist`、`wechatNotify`、`runtimeState`、`customerStates`、`processedFingerprints`、`logs`、`dailyStats`、`notifyCooldowns`、`pendingSecondReminders`。

### 3.2 `LOG_CATEGORIES` 与 `SEND_MODES`
- `SEND_MODES`：`single`、`split`、`qr_with_greeting`
- `LOG_CATEGORIES`：`lead`、`split`、`qr`、`keyword_follow_up`、`follow_up`、`refresh`、`notify`、`alert`、`system`
- 统计字段（`dailyStats`）：`leadReplies`、`keywordFollowUpReplies`、`followUpReplies`、`qrReplies`、`splitReplies`、`alerts`、`refreshes`

### 3.3 `MESSAGE_TYPES`（`chrome.runtime.sendMessage` / `chrome.tabs.sendMessage`）
- `MT_GET_STATUS`、`MT_PING_CONTENT`、`MT_CHECK_SAFE_TO_REFRESH`、`MT_FORCE_SAFE_REFRESH`、`MT_TOGGLE_ENABLED`、`MT_UPDATE_ALARM`、`MT_START_ELEMENT_PICKER`、`MT_START_PICKER_ON_ACTIVE_TAB`、`MT_ELEMENT_PICKED`、`MT_PICKER_CANCELLED`、`MT_GET_QR_IMAGE`、`MT_DISPATCH_NOTIFY_EVENT`、`MT_HEARTBEAT_PAGE_STATE`、`MT_TRIGGER_MANUAL_SCAN`、`MT_RESET_CONSECUTIVE_ERRORS`、`MT_TEST_NOTIFY_GATEWAY`。

---

## 4. 不可破坏的技术不变量（已踩坑护栏）

以下规则均源自真实线上/Chrome 实测踩坑，**后续修改绝不能破坏**：

1. **禁止在 Content Script 中直接访问扩展 IndexedDB**：
   - Content Script 运行在美团/点评网页源，直接调用 `indexedDB` 访问的是目标站点数据库而非扩展数据库。
   - 二维码图片必须通过 `chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_QR_IMAGE, key })` 由 `service_worker.js` 读取 `MTPluginQRDB` 后返回给 Content Script。
2. **禁止破坏 `randomInt` 与 `randomDelayMs` 的分离**：
   - `randomDelayMs` / `randomDelay` 会将最小值钳位至 `>= 1000ms`（满足 1~3 秒拟人延时规范）。
   - 数组下标随机抽取（`pickNonRepeatingTemplate`、`selectWechatAccount` 的 `random` 策略）必须调用 `randomInt(0, len - 1)`，**严禁调用 `randomDelayMs`**（曾导致下标越界 `undefined` 使兜底静默失效）。
3. **保留真实美团 IM 倒序列表适配 (`column-reverse`)**：
   - 美团 `g.dianping.com/srimworkbench` 的 `#imMessageList` 与 `.infinite-scroll-component` 采用 `flex-direction: column-reverse`，最新消息在 DOM 首位而非末尾。
   - `DomAdapter.getMessages()` 必须保留 `isReverseOrderedList()` 反转逻辑，以及 `sep_*` / `.im-card_message-tips-container` 系统消息过滤、`.left-message`（客户）与 `.right-message`（商家）识别。
4. **保留 `all_frames: true` 与非 IM 帧静默隔离**：
   - `manifest.json` 必须保留 `"all_frames": true`，以穿透 `iframe` 内嵌的 IM 工作台。
   - `reply_engine.js` 与 `main.js` 必须保留 `domAdapter.hasIMWorkbench()` 检查：没有 IM 输入框或消息列表的子帧不得运行扫描、不得覆盖 `pageDiag`、不得抢先响应 `START_ELEMENT_PICKER` 与 `CHECK_SAFE_TO_REFRESH`。
5. **保留风控检测范围限制（免疫历史消息红字）**：
   - `DomAdapter.detectRiskWarning()` 只能检查可见弹窗（`[role="alert"], .roo-message, .ant-message, .toast, [class*="toast"]`）和**最新一条商家发送气泡**，严禁全页扫描 `document.body.innerText`（历史记录中的 `"您的信息无法提交"` 会误触发 3 次熔断暂停）。
6. **保留扩展重载上下文失效自毁机制**：
   - `storage.js` 的 `isExtensionContextValid()`、`main.js` 的 `teardownIfInvalid()`、`reply_engine.js` 与 `notification_dispatcher.js` 的 `chrome.runtime?.id` 保护必须保留，避免在已打开的美团标签页中出现 `Extension context invalidated` 报错。
7. **保留自然日冷却与两类独立无限兜底**：
   - `settings.cooldownMode` 默认为 `'calendar_day'`（昨日咨询客户今日首咨必发微信号）。
   - `settings.followUp.maxDailyPerCustomer` 默认为 `0`（不限次数，保证我方始终收尾）。
   - 命中 `keywordRules` 走 `keyword_follow_up`，未命中走 `follow_up`，两类话术与统计严格独立。
8. **保留已打开页面热注入与静音灰标排除**：
   - `service_worker.js` 的 `injectContentScriptsIntoOpenTabs()` 在安装/启动/侧边栏拉取状态时主动注入未就绪的已打开标签页。
   - `DomAdapter.getUnreadSessions()` 必须排除 `unreadBadgeGray`（静音会话灰标），避免误切免打扰会话。

---

## 5. 二期（iOS 强响铃与企业微信私信）实现契约

- `reply_engine.js` 在 `onNewInquiry` 中透传 `timeRuleId`、`timeRuleName`、`wechatRemark`、`wechatPoolId`，在 `onCriticalAlert` 中透传告警类型与时段，**不改动一期主状态机**。
- `service_worker.js` 中的 `handleNotifyEvent(event)` 支持 `mode`: `'gateway'`（推荐，POST 至 `MTPlung-in-Wechat` 的 `/api/events`）、`'direct_bark'`（直连 Bark + `chrome.alarms` 延迟二次提醒）、`'wecom_webhook'` 与 `'pushplus'`。
- 通知冷却持久化在 `STORAGE_KEYS.NOTIFY_COOLDOWNS`（防止 MV3 Service Worker 休眠丢冷却），`onCriticalAlert` 强制穿透冷却。
- `manifest.json` 已添加 `api.day.app`、`qyapi.weixin.qq.com`、`pushplus.plus`、`localhost`、`127.0.0.1` 的 `host_permissions` 及 `optional_host_permissions`。

---

## 6. 改动后标准自检方法

1. **全量 JS 语法检查**（在项目根目录 PowerShell 执行）：
   ```powershell
   Get-ChildItem -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } }
   ```
2. **浏览器本地自测**：
   - 打开 [unit_test.html](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in/test/unit_test.html) 检查全部断言为 `PASS`。
   - 从扩展侧边栏点击「打开模拟测试页」验证 [mock-kaidianbao.html](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in/test/mock-kaidianbao.html) 的首响、关键词兜底、通用兜底、人工避让与元素点选器。
3. **版本变更同步**：每次改动功能或选择器版本时，同步更新 `manifest.json` 的 `version`、必要时递增 `constants.js` 的 `SELECTORS_VERSION`，并更新 `PRD.md` 第 10 节版本记录及本手册。
