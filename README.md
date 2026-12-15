# 美团开店宝网页端客服实时监测与自动回复浏览器插件（v1.1.0）

基于 Chromium **Manifest V3**（支持 Microsoft Edge 与 Google Chrome）构建，围绕 [PRD.md](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in/PRD.md)（v1.5）第一期规格实现并已通过线上实测，同时预留第二期「微信实时通知客服」事件钩子。开发协作与防 AI 幻觉约束见 [ANTI_HALLUCINATION.md](file:///c:/Users/LEMSEA/Documents/Gemini/MTPlug-in/ANTI_HALLUCINATION.md)。

## 核心功能特性

- **15 分钟定时安全刷新防超时**：后台 `chrome.alarms` 默认每 15 分钟安全刷新美团开店宝页面；刷新前自动检测发送队列、输入框未发送文本与 10 秒内人工操作，忙碌时顺延 30 秒；页面出现“连接断开/页面超时”立即刷新；掉登录跳转登录页立即停刷并桌面弹窗告警。
- **拟人化 1~3 秒随机延时**：首响回复、分段微信号段间（如 `wuyougu` -> `888`）、问候语与二维码图片之间、以及冷却期兜底回复均使用 `crypto.getRandomValues` 在 `[1000ms, 3000ms]` 内实时采样毫秒延时，杜绝固定 1 秒间隔。
- **微信号池与三种发送模式**：
  - `single`：单条直发问候语与微信号。
  - `split`：分段拆分发送（支持多段文本逐条发送）。
  - `qr_with_greeting`：严格按「先发问候语 -> 1~3s 随机延时 -> 再发二维码图片」执行，二维码图片本地持久化存储在扩展 IndexedDB，支持发送失败自动降级文本。
- **两类独立兜底保障 100% 我方收尾**：默认按自然日冷却（昨日咨询过的客户今日首咨仍必发微信号）；今日发过微信号后，命中关键词规则走专属回复（支持多行随机不重复），其余任意内容走通用兜底回复（默认不限次数），确保最终收尾方始终是我方。
- **真实工作台适配与自动切换**：兼容美团经营宝 `column-reverse` 倒序消息流与 `iframe` 内嵌页面；空闲时自动切换至左侧红点未读或「待回复」分组会话；支持安装/刷新扩展后自动热注入已打开的美团页面。
- **跨天分时段路由**：支持如 `09:00 ~ 18:00` 与 `18:00 ~ 09:00` 跨天排班规则，自动轮询/随机/按剩余额度选取绑定微信号。
- **可视化元素点选器与实时诊断**：侧边栏内置实时 DOM 诊断条，支持在页面直接鼠标点选绑定输入框、发送按钮、消息气泡、图片上传控件等。

## 目录结构

```text
MTPlug-in/
├── manifest.json                         # Edge/Chrome Manifest V3 配置文件 (v1.1.0)
├── PRD.md                                # 产品需求文档 (v1.5 线上实测基线)
├── ANTI_HALLUCINATION.md                 # AI 开发防幻觉与架构约束手册
├── README.md                             # 使用与安装指南
├── src/
│   ├── shared/
│   │   ├── constants.js                  # 默认配置、消息类型、选择器与常量
│   │   ├── utils.js                      # 1~3s 随机延时、指纹哈希、话术去重随机
│   │   ├── routing.js                    # 跨天时段匹配与微信号池分配策略
│   │   ├── idb.js                        # IndexedDB 二维码图片本地存储
│   │   ├── storage.js                    # chrome.storage.local 状态/冷却/日志管理
│   │   └── notification_dispatcher.js    # 二期通知事件钩子 (onNewInquiry 等)
│   ├── background/
│   │   └── service_worker.js             # 15分钟安全刷新调度、告警、二维码中转
│   ├── content/
│   │   ├── dom_adapter.js                # 开店宝 DOM 读写、人工避让、React/Vue 输入与传图
│   │   ├── element_picker.js             # 页面可视化 DOM 元素点选器
│   │   ├── reply_engine.js               # 串行队列、两级回复状态机、风控熔断
│   │   └── main.js                       # MutationObserver + 心跳监测入口
│   ├── sidepanel/                        # Edge 侧边栏实时监控与日志面板
│   ├── popup/                            # 工具栏快捷开关弹窗
│   └── options/                          # 完整配置页（号池/二维码/时段/选择器/二期通知）
└── test/
    ├── unit_test.html                    # 纯浏览器核心逻辑自测页
    ├── mock-kaidianbao.html              # 本地开店宝 IM 结构模拟页
    └── mock-kaidianbao.js                # 模拟页交互与扩展内嵌脚本加载器
```

## 在 Microsoft Edge / Google Chrome 中加载使用

1. 打开 `edge://extensions/` 或 `chrome://extensions/` 并开启右上角 **「开发人员模式」**。
2. 点击 **「加载解压缩的扩展」**，选择本目录 `MTPlug-in`。
3. 建议将 `meituan.com` 与 `dianping.com` 添加到浏览器性能设置的 **「从不使这些站点进入睡眠状态 / 始终保持活动状态」**，确保长时间挂机稳定。
5. 打开美团开店宝网页端客服工作台，点击插件图标打开 **侧边栏控制台**，并根据需要进入 **设置** 上传微信号二维码、调整时段规则。
6. 若页面前端结构与默认选择器不匹配，可在侧边栏点击 **「点选输入框 / 点选发送按钮 / 点选消息区」** 等按钮，直接在开店宝页面鼠标点选完成适配。
