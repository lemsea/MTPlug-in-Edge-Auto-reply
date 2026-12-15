(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});

  const SELECTORS_VERSION = 5;

  const STORAGE_KEYS = {
    SETTINGS: 'settings',
    WECHAT_POOL: 'wechatPool',
    TIME_RULES: 'timeRules',
    FOLLOW_UP_TEMPLATES: 'followUpTemplates',
    KEYWORD_RULES: 'keywordRules',
    SELECTORS: 'selectors',
    SELECTORS_VERSION: 'selectorsVersion',
    BLACKLIST: 'blacklist',
    WHITELIST: 'whitelist',
    WECHAT_NOTIFY: 'wechatNotify',
    RUNTIME_STATE: 'runtimeState',
    CUSTOMER_STATES: 'customerStates',
    PROCESSED_FINGERPRINTS: 'processedFingerprints',
    LOGS: 'logs',
    DAILY_STATS: 'dailyStats',
    NOTIFY_COOLDOWNS: 'notifyCooldowns',
    PENDING_SECOND_REMINDERS: 'pendingSecondReminders'
  };

  const ALARM_NAMES = {
    AUTO_REFRESH: 'mt_auto_refresh_alarm',
    REFRESH_DEFER: 'mt_auto_refresh_defer_alarm',
    WATCHDOG_SCAN: 'mt_watchdog_scan_alarm',
    SECOND_REMINDER_PREFIX: 'mt_second_reminder_'
  };

  const MESSAGE_TYPES = {
    GET_STATUS: 'MT_GET_STATUS',
    PING_CONTENT: 'MT_PING_CONTENT',
    CHECK_SAFE_TO_REFRESH: 'MT_CHECK_SAFE_TO_REFRESH',
    FORCE_SAFE_REFRESH: 'MT_FORCE_SAFE_REFRESH',
    TOGGLE_ENABLED: 'MT_TOGGLE_ENABLED',
    UPDATE_ALARM: 'MT_UPDATE_ALARM',
    START_ELEMENT_PICKER: 'MT_START_ELEMENT_PICKER',
    START_PICKER_ON_ACTIVE_TAB: 'MT_START_PICKER_ON_ACTIVE_TAB',
    ELEMENT_PICKED: 'MT_ELEMENT_PICKED',
    PICKER_CANCELLED: 'MT_PICKER_CANCELLED',
    GET_QR_IMAGE: 'MT_GET_QR_IMAGE',
    DISPATCH_NOTIFY_EVENT: 'MT_DISPATCH_NOTIFY_EVENT',
    HEARTBEAT_PAGE_STATE: 'MT_HEARTBEAT_PAGE_STATE',
    TRIGGER_MANUAL_SCAN: 'MT_TRIGGER_MANUAL_SCAN',
    RESET_CONSECUTIVE_ERRORS: 'MT_RESET_CONSECUTIVE_ERRORS',
    TEST_NOTIFY_GATEWAY: 'MT_TEST_NOTIFY_GATEWAY',
    CHECK_NOTIFY_GATEWAY: 'MT_CHECK_NOTIFY_GATEWAY',
    DETACH_TO_WINDOW: 'MT_DETACH_TO_WINDOW'
  };

  const SEND_MODES = {
    SINGLE: 'single',
    SPLIT: 'split',
    QR_WITH_GREETING: 'qr_with_greeting'
  };

  const LOG_CATEGORIES = {
    LEAD: 'lead',
    SPLIT: 'split',
    QR: 'qr',
    KEYWORD_FOLLOW_UP: 'keyword_follow_up',
    FOLLOW_UP: 'follow_up',
    REFRESH: 'refresh',
    ALERT: 'alert',
    NOTIFY: 'notify',
    SYSTEM: 'system'
  };

  const DEFAULT_SETTINGS = {
    enabled: true,
    targetUrlPatterns: [
      'https://*.meituan.com/*',
      'https://*.dianping.com/*'
    ],
    autoRefresh: {
      enabled: true,
      intervalMinutes: 15,
      reloadOnDisconnectText: true,
      stopIfLoginRequired: true,
      busyDeferSeconds: 30,
      idleAfterInputSeconds: 10
    },
    replyDelayRangeMs: [1000, 3000],
    segmentDelayRangeMs: [1000, 3000],
    imageAfterGreetingDelayRangeMs: [1000, 3000],
    followUp: {
      enabled: true,
      delayRangeMs: [1000, 3000],
      maxDailyPerCustomer: 0
    },
    cooldownHours: 24,
    cooldownMode: 'calendar_day',
    unmatchedTimeBehavior: 'pause',
    fallbackWechatId: '',
    maxConsecutiveErrors: 3,
    keywordFilterMode: 'all',
    triggerKeywords: [],
    autoSwitchUnreadSession: true,
    riskKeywords: [
      '发送失败',
      '消息违规',
      '触发风控',
      '敏感词',
      '禁止发送',
      '涉嫌导流',
      '系统拦截',
      '信息无法提交'
    ],
    disconnectKeywords: [
      '连接断开',
      '页面超时',
      '网络异常',
      '请刷新',
      '会话已过期',
      '连接已断开',
      '重新连接'
    ],
    loginKeywords: [
      '扫码登录',
      '账号登录',
      '请先登录',
      '登录已过期',
      '立即登录',
      '验证码登录'
    ]
  };

  const DEFAULT_WECHAT_POOL = [
    {
      id: 'wx_1',
      remark: '早班号-直发',
      wechatId: 'kefu_zaoban01',
      sendMode: SEND_MODES.SINGLE,
      segments: ['kefu_zaoban01'],
      greetingMessage: '您好，请问有什么可以帮您？可以加下我微信详聊：',
      qrImageKey: '',
      fallbackToTextIfImageFails: true,
      dailyLimit: 40,
      todayCount: 0,
      enabled: true
    },
    {
      id: 'wx_2',
      remark: '晚班号-防风控拆分',
      wechatId: 'wuyougu888',
      sendMode: SEND_MODES.SPLIT,
      segments: ['wuyougu', '888'],
      greetingMessage: '您好！这边方便加下我微信号吗（分两段发您，合一起就是）：',
      qrImageKey: '',
      fallbackToTextIfImageFails: true,
      dailyLimit: 30,
      todayCount: 0,
      enabled: true
    },
    {
      id: 'wx_3',
      remark: '全天备用-问候+二维码',
      wechatId: 'qr_backup_03',
      sendMode: SEND_MODES.QR_WITH_GREETING,
      segments: ['qr_backup_03'],
      greetingMessage: '您好，很高兴为您服务！您可以直接扫码添加下方客服微信~',
      qrImageKey: 'qr_wx_3',
      fallbackToTextIfImageFails: true,
      dailyLimit: 30,
      todayCount: 0,
      enabled: true
    }
  ];

  const DEFAULT_TIME_RULES = [
    {
      id: 'slot_day',
      name: '白班时段',
      enabled: true,
      startTime: '09:00',
      endTime: '18:00',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      wechatIds: ['wx_1', 'wx_3'],
      allocationStrategy: 'round_robin'
    },
    {
      id: 'slot_night',
      name: '晚班与跨天夜间时段',
      enabled: true,
      startTime: '18:00',
      endTime: '09:00',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      wechatIds: ['wx_2', 'wx_3'],
      allocationStrategy: 'round_robin'
    }
  ];

  const DEFAULT_FOLLOW_UP_TEMPLATES = [
    '好的亲，这边收到您的消息啦，客服正在为您核实跟进中，请稍等哦~',
    '收到！已为您登记好，马上安排专人为您处理~',
    '明白的亲，有其他问题随时留言，我们看到都会第一时间回复您~'
  ];

  const DEFAULT_KEYWORD_RULES = [
    {
      id: 'kw_price',
      enabled: true,
      name: '价格收费咨询',
      keywords: ['多少钱', '价格', '收费', '怎么收费'],
      matchMode: 'contains',
      replyText: '亲，不同项目和套餐价格不一样哦，您可以看下上面发您的微信号，加上后客服把详细价目表发您~'
    },
    {
      id: 'kw_address',
      enabled: true,
      name: '地址位置咨询',
      keywords: ['地址', '位置', '在哪', '怎么走'],
      matchMode: 'contains',
      replyText: '亲，门店详细定位和停车指引我们都可以直接在微信里发定位给您，方便您直接导航过来~'
    }
  ];

  const DEFAULT_SELECTORS = {
    sessionListContainer: '#session-list-panel, [data-testid="session-list"], [class*="style-module_sessionList_"], .session-list, .conversation-list, .im-session-list',
    sessionItem: '[data-testid="session-item"], [data-conversation-id], [class*="style-module_sessionItemWrapper_"], .session-item, .conversation-item, .chat-list-item',
    unreadBadge: '[data-testid="unread-badge"], [class*="unreadBadgeRed"], [class*="unreadDot"], [class*="unreadBadge"]:not([class*="Gray"]), [class*="badgeDot"], [class*="unread"], .unread-count, .badge-unread, .unread-dot',
    sessionName: '[data-testid="session-name"], [class*="style-module_sessionNickname_"], .session-name, .customer-name, .user-name',
    activeSessionName: '[data-testid="active-customer-name"], #session-detail-panel [class*="style-module_sessionInfo_"] > span:first-child, .chat-header .customer-name, .chat-title, .header-name',
    messageListContainer: '[data-testid="message-list"], #imMessageList, [class*="style-module_messageListContainer_"], .message-list, .chat-messages, .im-message-list',
    messageItem: '[data-testid="message-item"], [data-msg-id], [class*="style-module_messageItemEl_"], .message-item, .msg-item, .chat-message',
    customerMessageItem: '[data-role="customer"], .message-item.is-customer, .msg-left, .message-incoming, .from-customer',
    merchantMessageItem: '[data-role="merchant"], .message-item.is-merchant, .msg-right, .message-outgoing, .from-self, .from-merchant',
    systemMessageItem: '[data-role="system"], [data-msg-id^="sep_"], .message-item.is-system, .msg-system, .system-notice',
    messageText: '[data-testid="message-text"], .im-card_text-message, .message-content, .msg-text, .bubble-text, .text-content',
    messageTime: '[data-testid="message-time"], .message-formattime, .im-card_timestamp-message, .message-time, .msg-time',
    chatInput: '[data-testid="chat-input"], textarea[class*="chatInputTextarea"], [class*="chatInputContainer"] textarea, textarea.chat-input, .chat-editor [contenteditable="true"], .im-input textarea, div[contenteditable="true"]',
    sendButton: '[data-testid="send-btn"], [class*="chatInputOperation"] button.roo-btn-brand, [class*="chatInputContainer"] button.roo-btn-brand, button.send-btn, .btn-send, button[type="submit"]',
    imageFileInput: '[data-testid="image-upload"], [class*="style-module_wrapper_"] input[type="file"][accept*="image"], input[type="file"][accept*="image"], input[type="file"]',
    imageConfirmButton: '[data-testid="image-confirm-btn"], .confirm-send-image-modal .roo-modal-footer button.roo-btn-brand, .confirm-send-image-modal button.roo-btn-brand, .roo-modal-dialog .roo-modal-footer button.roo-btn-brand, .image-preview-modal .confirm-btn, .send-image-confirm'
  };

  const DEFAULT_WECHAT_NOTIFY = {
    enabled: false,
    mode: 'gateway',
    provider: 'wecom_webhook',
    gatewayUrl: 'http://127.0.0.1:3890',
    gatewaySecret: 'mt-notify-secret-2026',
    mergeWindowMs: 4000,
    notifyCooldownMinutes: 5,
    secondReminderEnabled: true,
    secondReminderDelaySeconds: 30,
    events: {
      onNewCustomer: true,
      onFollowUp: false,
      onUrgentKeyword: false,
      onCriticalAlert: true
    },
    urgentKeywords: ['退款', '投诉', '差评', '急', '马上'],
    shiftBindings: {},
    directBark: {
      serverUrl: 'https://api.day.app',
      defaultKey: '',
      sound: 'minuet',
      callRing: true,
      leadLevel: 'timeSensitive',
      criticalSound: 'alarm',
      criticalCallRing: true,
      criticalVolume: 10,
      openWechatOnTap: true
    },
    channels: [
      {
        id: 'notify_day',
        name: '白班客服微信通知',
        provider: 'wecom_webhook',
        webhookOrToken: '',
        mentionMobileList: []
      }
    ]
  };

  MT.CONSTANTS = {
    SELECTORS_VERSION,
    STORAGE_KEYS,
    ALARM_NAMES,
    MESSAGE_TYPES,
    SEND_MODES,
    LOG_CATEGORIES,
    DEFAULT_SETTINGS,
    DEFAULT_WECHAT_POOL,
    DEFAULT_TIME_RULES,
    DEFAULT_FOLLOW_UP_TEMPLATES,
    DEFAULT_KEYWORD_RULES,
    DEFAULT_SELECTORS,
    DEFAULT_WECHAT_NOTIFY
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = MT.CONSTANTS;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
