importScripts(
  '../shared/constants.js',
  '../shared/utils.js',
  '../shared/routing.js',
  '../shared/idb.js',
  '../shared/storage.js'
);

(function () {
  'use strict';

  const {
    STORAGE_KEYS,
    ALARM_NAMES,
    MESSAGE_TYPES,
    LOG_CATEGORIES
  } = globalThis.MTPlugin.CONSTANTS;
  const { isTargetMeituanUrl } = globalThis.MTPlugin.UTILS;
  const { matchTimeRule } = globalThis.MTPlugin.ROUTING;
  const {
    ensureInitialized,
    getAllConfigAndState,
    storageGet,
    storageSet,
    appendLog,
    incrementDailyStat,
    updateRuntimeState
  } = globalThis.MTPlugin.STORAGE;
  const { getQrImage } = globalThis.MTPlugin.IDB;

  let cachedIconUrl = '';

  async function getNotificationIconUrl() {
    if (cachedIconUrl) return cachedIconUrl;
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(48, 48);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(0, 0, 48, 48);
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('MT', 24, 25);
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        cachedIconUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(blob);
        });
        return cachedIconUrl;
      }
    } catch (_err) {
      // fall through
    }
    cachedIconUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    return cachedIconUrl;
  }

  async function showDesktopNotification(idSuffix, title, message) {
    if (!chrome.notifications) return;
    const iconUrl = await getNotificationIconUrl();
    const notifId = `mt_plugin_${idSuffix}_${Date.now()}`;
    chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl,
      title: title || '美团开店宝自动回复助手',
      message: message || '',
      priority: 2
    }, () => {
      void chrome.runtime.lastError;
    });
  }

  function isLoginUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /passport\.meituan\.com|\/login|account\.meituan\.com|sso\./i.test(url);
  }

  function isPreferredIMTab(tab, runtimeState) {
    if (!tab) return false;
    if (runtimeState && runtimeState.lastConnectedTabId && tab.id === runtimeState.lastConnectedTabId) {
      return true;
    }
    return /srimworkbench|\/im\b|kf\.|workbench|mock-kaidianbao/i.test(String(tab.url || ''));
  }

  async function pruneExpiredSecondReminders(now = Date.now()) {
    const data = await storageGet([STORAGE_KEYS.PENDING_SECOND_REMINDERS]);
    const pending = data[STORAGE_KEYS.PENDING_SECOND_REMINDERS];
    if (!pending || typeof pending !== 'object') return;
    const keys = Object.keys(pending);
    if (keys.length === 0) return;
    let changed = false;
    const next = {};
    for (let i = 0; i < keys.length; i += 1) {
      const item = pending[keys[i]];
      if (item && now - Number(item.createdAt || 0) < 60 * 60 * 1000) {
        next[keys[i]] = item;
      } else {
        changed = true;
      }
    }
    if (changed) {
      await storageSet({ [STORAGE_KEYS.PENDING_SECOND_REMINDERS]: next });
    }
  }

  async function queryTargetTabs() {
    const mockExtUrl = chrome.runtime.getURL('test/mock-kaidianbao.html');
    return new Promise((resolve) => {
      chrome.tabs.query(
        {
          url: [
            'https://*.meituan.com/*',
            'https://*.dianping.com/*',
            mockExtUrl,
            'http://localhost/*/mock-kaidianbao.html',
            'http://127.0.0.1/*/mock-kaidianbao.html',
            'file:///*/mock-kaidianbao.html'
          ]
        },
        (tabs) => {
          void chrome.runtime.lastError;
          resolve(Array.isArray(tabs) ? tabs : []);
        }
      );
    });
  }

  function sendMessageToTab(tabId, payload, timeoutMs = 3000) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve({ ok: false, timeout: true });
        }
      }, timeoutMs);

      chrome.tabs.sendMessage(tabId, payload, (response) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        const err = chrome.runtime.lastError;
        if (err) {
          resolve({ ok: false, error: err.message });
          return;
        }
        resolve(response || { ok: true });
      });
    });
  }

  async function syncAutoRefreshAlarm(resetTimer = true) {
    const state = await getAllConfigAndState();
    const { settings, runtimeState } = state;

    await new Promise((resolve) => chrome.alarms.clear(ALARM_NAMES.AUTO_REFRESH, () => resolve()));
    await new Promise((resolve) => chrome.alarms.clear(ALARM_NAMES.REFRESH_DEFER, () => resolve()));

    if (
      !settings.enabled ||
      !settings.autoRefresh.enabled ||
      runtimeState.isLoginRequiredAlert
    ) {
      return;
    }

    const intervalMinutes = Math.max(1, Number(settings.autoRefresh.intervalMinutes || 15));
    chrome.alarms.create(ALARM_NAMES.AUTO_REFRESH, {
      delayInMinutes: intervalMinutes,
      periodInMinutes: intervalMinutes
    });

    if (resetTimer) {
      await updateRuntimeState({
        nextRefreshAt: Date.now() + intervalMinutes * 60 * 1000,
        refreshDeferredUntil: 0,
        refreshDeferReason: ''
      });
    }
  }

  function syncWatchdogAlarm() {
    chrome.alarms.create(ALARM_NAMES.WATCHDOG_SCAN, {
      delayInMinutes: 0.5,
      periodInMinutes: 0.5
    });
  }

  async function keepTargetTabsAwakeAndScan() {
    const state = await getAllConfigAndState();
    const tabs = await queryTargetTabs();

    for (let i = 0; i < tabs.length; i += 1) {
      const tab = tabs[i];
      if (!tab || !tab.id) continue;
      if (tab.autoDiscardable !== false && chrome.tabs && chrome.tabs.update) {
        chrome.tabs.update(tab.id, { autoDiscardable: false }, () => {
          void chrome.runtime.lastError;
        });
      }
      await injectIntoTabIfNeeded(tab);
      if (state.settings && state.settings.enabled) {
        sendMessageToTab(tab.id, { type: MESSAGE_TYPES.TRIGGER_MANUAL_SCAN }, 1200);
      }
    }

    // Backup check in case system sleep delayed the 15-min refresh alarm
    const { settings, runtimeState } = state;
    const dueAt = Math.max(
      Number(runtimeState.nextRefreshAt || 0) + 15000,
      Number(runtimeState.refreshDeferredUntil || 0)
    );
    if (
      settings &&
      settings.enabled &&
      settings.autoRefresh &&
      settings.autoRefresh.enabled &&
      !runtimeState.isLoginRequiredAlert &&
      runtimeState.nextRefreshAt &&
      Date.now() >= dueAt
    ) {
      await performSafeRefreshFlow({ manual: false });
    }

    await pruneExpiredSecondReminders(Date.now());
  }

  async function handleLoginAlert(reasonText) {
    const state = await getAllConfigAndState();
    await updateRuntimeState({ isLoginRequiredAlert: true });

    if (state.settings.autoRefresh.stopIfLoginRequired) {
      chrome.alarms.clear(ALARM_NAMES.AUTO_REFRESH);
      chrome.alarms.clear(ALARM_NAMES.REFRESH_DEFER);
    }

    await appendLog({
      category: LOG_CATEGORIES.ALERT,
      level: 'error',
      detail: `检测到需要重新登录（${reasonText}），已停止自动刷新，请立即扫码登录美团开店宝！`
    });
    await incrementDailyStat('alerts');
    showDesktopNotification(
      'login_required',
      '【紧急告警】美团开店宝需要登录',
      '检测到开店宝已掉登录，自动刷新已暂停，请立即处理！'
    );
  }

  async function performSafeRefreshFlow({ manual = false, targetTabId = null } = {}) {
    const state = await getAllConfigAndState();
    const { settings, runtimeState } = state;

    if (!manual && (!settings.enabled || !settings.autoRefresh.enabled)) {
      return { ok: false, reason: 'disabled' };
    }
    if (!manual && runtimeState.isLoginRequiredAlert) {
      return { ok: false, reason: 'login_alert_active' };
    }

    let tabs = await queryTargetTabs();
    if (targetTabId) {
      const matched = tabs.find((t) => t.id === targetTabId);
      if (matched) tabs = [matched];
    }

    if (tabs.length === 0) {
      if (manual) {
        await appendLog({
          category: LOG_CATEGORIES.REFRESH,
          level: 'warn',
          detail: '未找到已打开的美团开店宝标签页，跳过刷新'
        });
      }
      await syncAutoRefreshAlarm(true);
      return { ok: false, reason: 'no_target_tab' };
    }

    // Prefer IM workbench tab first (even if user switched to another Meituan order/dashboard tab), then active tab
    tabs.sort((a, b) => {
      const imDiff = Number(isPreferredIMTab(b, runtimeState)) - Number(isPreferredIMTab(a, runtimeState));
      if (imDiff !== 0) return imDiff;
      return Number(Boolean(b.active)) - Number(Boolean(a.active));
    });
    const targetTab = tabs[0];

    if (isLoginUrl(targetTab.url) && settings.autoRefresh.stopIfLoginRequired) {
      await handleLoginAlert(targetTab.url);
      return { ok: false, reason: 'login_required' };
    }

    const checkRes = await sendMessageToTab(
      targetTab.id,
      { type: MESSAGE_TYPES.CHECK_SAFE_TO_REFRESH },
      3000
    );

    if (checkRes && checkRes.isLoginPage && settings.autoRefresh.stopIfLoginRequired) {
      await handleLoginAlert('页面出现登录提示');
      return { ok: false, reason: 'login_required' };
    }

    if (!manual && checkRes && checkRes.ok && checkRes.safe === false) {
      const deferSec = Math.max(15, Number(settings.autoRefresh.busyDeferSeconds || 30));
      const deferUntil = Date.now() + deferSec * 1000;
      await updateRuntimeState({
        refreshDeferredUntil: deferUntil,
        refreshDeferReason: checkRes.reason || '发送队列或人工输入忙碌'
      });
      chrome.alarms.create(ALARM_NAMES.REFRESH_DEFER, {
        delayInMinutes: Math.max(0.5, deferSec / 60)
      });
      await appendLog({
        category: LOG_CATEGORIES.REFRESH,
        level: 'info',
        detail: `到达刷新点但页面忙碌（${checkRes.reason || '忙碌'}），顺延 ${deferSec} 秒后再检测`
      });
      return { ok: true, deferred: true, reason: checkRes.reason };
    }

    const reloadReason =
      checkRes && (checkRes.timeout || checkRes.error)
        ? '页面无响应/可能假死，已强制刷新恢复'
        : manual
          ? '已执行手动安全刷新'
          : `已执行 ${settings.autoRefresh.intervalMinutes} 分钟定时安全刷新`;

    await new Promise((resolve) => {
      chrome.tabs.reload(targetTab.id, {}, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });

    const intervalMinutes = Math.max(1, Number(settings.autoRefresh.intervalMinutes || 15));
    await updateRuntimeState({
      lastRefreshAt: Date.now(),
      nextRefreshAt: Date.now() + intervalMinutes * 60 * 1000,
      refreshDeferredUntil: 0,
      refreshDeferReason: ''
    });
    await incrementDailyStat('refreshes');
    await appendLog({
      category: LOG_CATEGORIES.REFRESH,
      level: 'info',
      detail: reloadReason
    });

    return { ok: true, reloaded: true, tabId: targetTab.id };
  }

  function normalizeGatewayUrl(rawUrl) {
    let s = String(rawUrl || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) {
      s = `http://${s}`;
    }
    s = s.replace(/\/+$/, '');
    s = s.replace(/\/api\/(events|health|config)$/i, '');
    return s;
  }

  function resolveDirectBarkTarget(rawKeyOrUrl, defaultServerUrl = 'https://api.day.app') {
    const raw = String(rawKeyOrUrl || '').trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw);
        const segs = u.pathname.split('/').filter(Boolean);
        if (!segs[0]) return null;
        return { endpoint: `${u.origin}/push`, deviceKey: segs[0] };
      } catch (_err) {
        return null;
      }
    }
    const base = String(defaultServerUrl || 'https://api.day.app').replace(/\/+$/, '');
    return { endpoint: `${base}/push`, deviceKey: raw.replace(/^\/+|\/+$/g, '') };
  }

  async function sendDirectBarkPush(barkCfg, keyOrUrl, { title, body, isCritical, soundOverride }) {
    const target = resolveDirectBarkTarget(keyOrUrl, barkCfg.serverUrl || 'https://api.day.app');
    if (!target) {
      return { ok: false, error: 'Bark Key 未配置或格式无效' };
    }
    const payload = {
      device_key: target.deviceKey,
      title: String(title || '美团客服提醒'),
      body: String(body || ''),
      group: '美团客服提醒',
      level: isCritical ? 'critical' : barkCfg.leadLevel || 'timeSensitive',
      sound: isCritical
        ? barkCfg.criticalSound || 'alarm'
        : soundOverride || barkCfg.sound || 'minuet',
      badge: 1
    };
    if (isCritical ? barkCfg.criticalCallRing !== false : Boolean(barkCfg.callRing)) {
      payload.call = '1';
    }
    if (isCritical) {
      payload.volume = Number(barkCfg.criticalVolume !== undefined ? barkCfg.criticalVolume : 10);
    } else if (barkCfg.openWechatOnTap !== false) {
      payload.url = 'weixin://';
    }

    const resp = await fetch(target.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && (!data.code || data.code === 200)) {
      return { ok: true, response: data };
    }
    return { ok: false, error: data.message || `Bark HTTP ${resp.status}` };
  }

  async function checkAndRecordNotifyCooldown(eventName, customerKey, cooldownMinutes) {
    if (eventName === 'onCriticalAlert' || cooldownMinutes <= 0) {
      return { allowed: true };
    }
    const data = await storageGet([STORAGE_KEYS.NOTIFY_COOLDOWNS]);
    const map = Object.assign({}, data[STORAGE_KEYS.NOTIFY_COOLDOWNS] || {});
    const now = Date.now();
    const cooldownMs = cooldownMinutes * 60 * 1000;
    const lastAt = Number(map[customerKey] || 0);
    if (now - lastAt < cooldownMs) {
      return { allowed: false, remainingSec: Math.ceil((cooldownMs - (now - lastAt)) / 1000) };
    }
    map[customerKey] = now;
    // Prune entries older than 24h
    Object.keys(map).forEach((k) => {
      if (now - Number(map[k] || 0) > 24 * 60 * 60 * 1000) {
        delete map[k];
      }
    });
    await storageSet({ [STORAGE_KEYS.NOTIFY_COOLDOWNS]: map });
    return { allowed: true };
  }

  async function scheduleDirectBarkSecondReminder(notifyCfg, payload, barkKey, soundOverride) {
    const delaySec = Math.max(10, Number(notifyCfg.secondReminderDelaySeconds || 30));
    const alarmName = `${ALARM_NAMES.SECOND_REMINDER_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const data = await storageGet([STORAGE_KEYS.PENDING_SECOND_REMINDERS]);
    const pending = Object.assign({}, data[STORAGE_KEYS.PENDING_SECOND_REMINDERS] || {});
    pending[alarmName] = {
      barkKey,
      soundOverride: soundOverride || '',
      customerName: payload.customerName || '美团客户',
      wechatLabel: payload.wechatRemark || payload.wechatId || '客服微信',
      delaySec,
      createdAt: Date.now()
    };
    await storageSet({ [STORAGE_KEYS.PENDING_SECOND_REMINDERS]: pending });
    chrome.alarms.create(alarmName, { delayInMinutes: Math.max(0.5, delaySec / 60) });
    return { alarmName, delaySec };
  }

  async function handleSecondReminderAlarm(alarmName) {
    const data = await storageGet([STORAGE_KEYS.PENDING_SECOND_REMINDERS]);
    const pending = Object.assign({}, data[STORAGE_KEYS.PENDING_SECOND_REMINDERS] || {});
    const item = pending[alarmName];
    if (!item) return;
    delete pending[alarmName];
    await storageSet({ [STORAGE_KEYS.PENDING_SECOND_REMINDERS]: pending });

    const state = await getAllConfigAndState();
    const notifyCfg = state.wechatNotify || {};
    if (!notifyCfg.enabled) return;

    try {
      const res = await sendDirectBarkPush(notifyCfg.directBark || {}, item.barkKey, {
        title: `【二次提醒】查看微信「新的朋友」· ${item.customerName}`,
        body: `美团客户「${item.customerName}」（已发 ${item.wechatLabel}），请确认微信「新的朋友」是否收到好友申请并及时通过！`,
        isCritical: false,
        soundOverride: item.soundOverride
      });
      await appendLog({
        category: LOG_CATEGORIES.NOTIFY,
        level: res.ok ? 'info' : 'warn',
        customerName: item.customerName,
        detail: res.ok ? '直连 Bark 二次提醒已发送' : `直连 Bark 二次提醒失败：${res.error}`
      });
    } catch (err) {
      await appendLog({
        category: LOG_CATEGORIES.NOTIFY,
        level: 'error',
        customerName: item.customerName,
        detail: `直连 Bark 二次提醒异常：${err.message}`
      });
    }
  }

  /**
   * Phase 2 notification dispatcher:
   * - gateway: POST to MTPlung-in-Wechat Node.js gateway (WeCom App Private Message + Bark iOS Ring + Delayed 2nd Reminder + Shift Routing)
   * - direct_bark: Zero-server direct Bark APNs push with shift Bark Key routing & chrome.alarms 2nd reminder
   * - wecom_webhook / pushplus: Legacy direct channels
   */
  async function handleNotifyEvent(event) {
    if (!event || !event.eventName) return { ok: false, error: 'Missing eventName' };
    const { eventName, payload = {} } = event;
    const state = await getAllConfigAndState();
    const notifyCfg = state.wechatNotify || {};
    const eventsCfg = notifyCfg.events || {};

    if (eventName === 'onCriticalAlert' && !payload.isTest) {
      if (payload.type === 'login_required') {
        await handleLoginAlert(payload.reason || '检测到登录态失效');
      } else {
        showDesktopNotification(
          payload.type || 'critical',
          payload.title || '美团开店宝插件告警',
          payload.message || '请检查插件运行状态'
        );
      }
    }

    if (!notifyCfg.enabled && !payload.forceSendTest) {
      return { ok: true, disabled: true };
    }

    // Event-level switch filtering
    if (!payload.forceSendTest) {
      if (eventName === 'onNewInquiry' && eventsCfg.onNewCustomer === false) {
        return { ok: true, skippedByEventToggle: true };
      }
      if (eventName === 'onFollowUp' && !eventsCfg.onFollowUp) {
        return { ok: true, skippedByEventToggle: true };
      }
      if (eventName === 'onKeywordMatch' && !eventsCfg.onUrgentKeyword) {
        return { ok: true, skippedByEventToggle: true };
      }
      if (eventName === 'onCriticalAlert' && eventsCfg.onCriticalAlert === false) {
        return { ok: true, skippedByEventToggle: true };
      }
    }

    const customerKey = `${eventName}:${payload.customerId || payload.customerName || 'global'}`;
    if (!payload.skipCooldown && !payload.forceSendTest) {
      const cd = await checkAndRecordNotifyCooldown(
        eventName,
        customerKey,
        Math.max(0, Number(notifyCfg.notifyCooldownMinutes !== undefined ? notifyCfg.notifyCooldownMinutes : 5))
      );
      if (!cd.allowed) {
        await appendLog({
          category: LOG_CATEGORIES.NOTIFY,
          level: 'info',
          customerName: payload.customerName || '',
          detail: `跳过推送（命中同客户通知冷却，剩余 ${cd.remainingSec} 秒）`
        });
        return { ok: true, throttled: true, remainingSec: cd.remainingSec };
      }
    }

    const mode = notifyCfg.mode || 'gateway';
    const shiftBindings = notifyCfg.shiftBindings || {};
    const shiftBinding = payload.timeRuleId ? shiftBindings[payload.timeRuleId] : null;

    try {
      if (mode === 'gateway') {
        const baseUrl = normalizeGatewayUrl(notifyCfg.gatewayUrl);
        if (!baseUrl) {
          return { ok: false, error: '未配置通知网关地址（MTPlung-in-Wechat）' };
        }

        const headers = { 'Content-Type': 'application/json' };
        const secret = String(notifyCfg.gatewaySecret || '').trim();
        if (secret) {
          headers.Authorization = `Bearer ${secret}`;
        }

        const enrichedPayload = Object.assign({}, payload, {
          secondReminderEnabled: Boolean(notifyCfg.secondReminderEnabled),
          secondReminderDelaySeconds: Number(notifyCfg.secondReminderDelaySeconds || 30)
        });
        if (shiftBinding) {
          if (Array.isArray(shiftBinding.staffIds) && shiftBinding.staffIds.length > 0) {
            enrichedPayload.targetStaffIds = shiftBinding.staffIds;
          }
          if (shiftBinding.barkKey) {
            enrichedPayload.directBarkKey = shiftBinding.barkKey;
          }
        }

        const resp = await fetch(`${baseUrl}/api/events`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            eventName,
            timestamp: event.timestamp || Date.now(),
            payload: enrichedPayload
          })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || data.ok === false) {
          const errMsg = data.error || `网关返回 HTTP ${resp.status}`;
          await appendLog({
            category: LOG_CATEGORIES.NOTIFY,
            level: 'error',
            customerName: payload.customerName || '',
            detail: `通知网关推送失败：${errMsg}`
          });
          return { ok: false, error: errMsg, response: data };
        }

        await appendLog({
          category: LOG_CATEGORIES.NOTIFY,
          level: data.dispatched ? 'info' : 'warn',
          customerName: payload.customerName || '',
          detail: data.dispatched
            ? `已通过通知网关推送（${eventName}${data.scheduledSecondReminder ? `，已预约 ${data.scheduledSecondReminder.delaySeconds}s 后二次提醒` : ''}）`
            : `网关已接收但未发送（请检查网关中客服的 Bark Key 或企业微信配置）`
        });
        return Object.assign({ ok: true }, data);
      }

      if (mode === 'direct_bark') {
        const barkCfg = notifyCfg.directBark || {};
        const barkKey = (shiftBinding && shiftBinding.barkKey) || barkCfg.defaultKey || '';
        const isCritical = eventName === 'onCriticalAlert';
        const title = isCritical
          ? payload.title || '【P0紧急告警】美团开店宝异常'
          : `美团新客加微信提醒 · ${payload.customerName || '新客户'}`;
        const body = isCritical
          ? payload.message || payload.reason || '检测到掉登录或风控拦截，请立即处理！'
          : `已下发微信号「${payload.wechatRemark || payload.wechatId || ''}」${payload.timeRuleName ? `（${payload.timeRuleName}）` : ''}\n客户消息：${String(payload.messageText || '').slice(0, 60)}\n请留意微信「新的朋友」及时通过好友！`;

        const res = await sendDirectBarkPush(barkCfg, barkKey, {
          title,
          body,
          isCritical,
          soundOverride: shiftBinding && shiftBinding.barkSound
        });

        if (res.ok && eventName === 'onNewInquiry' && notifyCfg.secondReminderEnabled) {
          await scheduleDirectBarkSecondReminder(notifyCfg, payload, barkKey, shiftBinding && shiftBinding.barkSound);
        }

        await appendLog({
          category: LOG_CATEGORIES.NOTIFY,
          level: res.ok ? 'info' : 'error',
          customerName: payload.customerName || '',
          detail: res.ok ? `直连 Bark 推送成功（${title}）` : `直连 Bark 推送失败：${res.error}`
        });
        return Object.assign({ dispatched: res.ok }, res);
      }

      // Legacy wecom_webhook / pushplus direct channel
      const channel = Array.isArray(notifyCfg.channels) && notifyCfg.channels[0];
      if (!channel || !channel.webhookOrToken) {
        return { ok: false, noChannelConfigured: true, error: '未配置 Webhook 或 Token' };
      }

      if (mode === 'wecom_webhook' || (channel.provider === 'wecom_webhook' && /^https:\/\/qyapi\.weixin\.qq\.com\//i.test(channel.webhookOrToken))) {
        const textContent = payload.message || `[${eventName}] ${payload.customerName || ''}`;
        const resp = await fetch(channel.webhookOrToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msgtype: 'text',
            text: {
              content: textContent,
              mentioned_mobile_list: Array.isArray(channel.mentionMobileList) ? channel.mentionMobileList : []
            }
          })
        });
        const data = await resp.json().catch(() => ({}));
        const ok = resp.ok && Number(data.errcode || 0) === 0;
        await appendLog({
          category: LOG_CATEGORIES.NOTIFY,
          level: ok ? 'info' : 'error',
          customerName: payload.customerName || '',
          detail: ok ? '企业微信群机器人推送成功' : `企微群机器人推送失败：${data.errmsg || resp.status}`
        });
        return { ok, dispatched: ok, error: ok ? '' : data.errmsg || `HTTP ${resp.status}` };
      }

      if (mode === 'pushplus' || channel.provider === 'pushplus') {
        const resp = await fetch('https://www.pushplus.plus/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: channel.webhookOrToken,
            title: payload.title || '美团开店宝客服提醒',
            content: payload.message || JSON.stringify(payload)
          })
        });
        const data = await resp.json().catch(() => ({}));
        const ok = resp.ok && Number(data.code || 200) === 200;
        return { ok, dispatched: ok, error: ok ? '' : data.msg || `HTTP ${resp.status}` };
      }

      return { ok: false, error: `不支持的通知模式：${mode}` };
    } catch (err) {
      await appendLog({
        category: LOG_CATEGORIES.NOTIFY,
        level: 'error',
        customerName: payload.customerName || '',
        detail: `通知发送异常：${err.message}`
      });
      return { ok: false, error: err.message };
    }
  }

  const CONTENT_SCRIPT_FILES = [
    'src/shared/constants.js',
    'src/shared/utils.js',
    'src/shared/routing.js',
    'src/shared/storage.js',
    'src/shared/notification_dispatcher.js',
    'src/content/dom_adapter.js',
    'src/content/element_picker.js',
    'src/content/reply_engine.js',
    'src/content/main.js'
  ];

  async function injectIntoTabIfNeeded(tab) {
    if (!tab || !tab.id || !tab.url || tab.discarded || tab.status === 'unloaded') return;
    if (!/^https:\/\/([a-z0-9-]+\.)*(meituan\.com|dianping\.com)\//i.test(tab.url)) return;
    if (!chrome.scripting || !chrome.scripting.executeScript) return;
    const ping = await sendMessageToTab(tab.id, { type: MESSAGE_TYPES.PING_CONTENT }, 800);
    if (ping && ping.ok) return;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: CONTENT_SCRIPT_FILES
      });
    } catch (_err) {
      // Ignore tabs that disallow script injection (e.g. error pages or restricted frames)
    }
  }

  async function injectContentScriptsIntoOpenTabs() {
    const tabs = await queryTargetTabs();
    for (let i = 0; i < tabs.length; i += 1) {
      await injectIntoTabIfNeeded(tabs[i]);
    }
  }

  chrome.runtime.onInstalled.addListener(async () => {
    await ensureInitialized();
    await syncAutoRefreshAlarm(true);
    syncWatchdogAlarm();
    await injectContentScriptsIntoOpenTabs();
    await keepTargetTabsAwakeAndScan();
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
    }
  });

  chrome.runtime.onStartup.addListener(async () => {
    await ensureInitialized();
    await syncAutoRefreshAlarm(false);
    syncWatchdogAlarm();
    await injectContentScriptsIntoOpenTabs();
    await keepTargetTabsAwakeAndScan();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm) return;
    if (alarm.name === ALARM_NAMES.WATCHDOG_SCAN) {
      keepTargetTabsAwakeAndScan();
      return;
    }
    if (alarm.name === ALARM_NAMES.AUTO_REFRESH || alarm.name === ALARM_NAMES.REFRESH_DEFER) {
      performSafeRefreshFlow({ manual: false });
      return;
    }
    if (alarm.name.startsWith(ALARM_NAMES.SECOND_REMINDER_PREFIX)) {
      handleSecondReminderAlarm(alarm.name);
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === MESSAGE_TYPES.GET_STATUS) {
      (async () => {
        const state = await getAllConfigAndState();
        const tabs = await queryTargetTabs();
        const lastHb = Number((state.runtimeState && state.runtimeState.lastHeartbeatAt) || 0);
        if (tabs.length > 0 && Date.now() - lastHb > 6000) {
          await injectContentScriptsIntoOpenTabs();
        }
        const isAllowedIncognitoAccess = await new Promise((resolve) => {
          if (chrome.extension && chrome.extension.isAllowedIncognitoAccess) {
            chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(Boolean(allowed)));
          } else {
            resolve(false);
          }
        });
        sendResponse({
          ok: true,
          state,
          isAllowedIncognitoAccess,
          targetTabs: tabs.map((t) => ({
            id: t.id,
            title: t.title,
            url: t.url,
            active: t.active,
            incognito: Boolean(t.incognito)
          }))
        });
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.TOGGLE_ENABLED) {
      (async () => {
        const state = await getAllConfigAndState();
        const nextEnabled = typeof msg.enabled === 'boolean' ? msg.enabled : !state.settings.enabled;
        const nextSettings = Object.assign({}, state.settings, { enabled: nextEnabled });
        await storageSet({ [STORAGE_KEYS.SETTINGS]: nextSettings });
        if (nextEnabled) {
          await updateRuntimeState({
            isLoginRequiredAlert: false,
            consecutiveErrors: 0
          });
        }
        await syncAutoRefreshAlarm(nextEnabled);
        await appendLog({
          category: LOG_CATEGORIES.SYSTEM,
          level: 'info',
          detail: nextEnabled ? '插件监听与自动回复已开启' : '插件监听与自动回复已暂停'
        });
        sendResponse({ ok: true, enabled: nextEnabled });
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.UPDATE_ALARM) {
      (async () => {
        await syncAutoRefreshAlarm(Boolean(msg.resetTimer));
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.FORCE_SAFE_REFRESH) {
      (async () => {
        const res = await performSafeRefreshFlow({
          manual: true,
          targetTabId: msg.tabId || null
        });
        sendResponse(res);
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.GET_QR_IMAGE) {
      (async () => {
        try {
          const record = await getQrImage(msg.key);
          sendResponse({ ok: Boolean(record), record });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.DISPATCH_NOTIFY_EVENT) {
      (async () => {
        const res = await handleNotifyEvent(msg.event);
        sendResponse(res);
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.CHECK_NOTIFY_GATEWAY) {
      (async () => {
        try {
          const state = await getAllConfigAndState();
          const notifyCfg = state.wechatNotify || {};
          const baseUrl = normalizeGatewayUrl(msg.gatewayUrl || notifyCfg.gatewayUrl);
          const secret = String(msg.gatewaySecret !== undefined ? msg.gatewaySecret : notifyCfg.gatewaySecret || '').trim();
          if (!baseUrl) {
            sendResponse({ ok: false, error: '请先填写通知网关地址，例如 http://192.168.100.11:3890' });
            return;
          }
          const healthResp = await fetch(`${baseUrl}/api/health`);
          const healthData = await healthResp.json().catch(() => ({}));
          if (!healthResp.ok || !healthData.ok) {
            sendResponse({ ok: false, error: `网关健康检查失败（HTTP ${healthResp.status}）` });
            return;
          }
          const headers = {};
          if (secret) headers.Authorization = `Bearer ${secret}`;
          const cfgResp = await fetch(`${baseUrl}/api/config`, { headers });
          const cfgData = await cfgResp.json().catch(() => ({}));
          if (cfgResp.status === 401) {
            sendResponse({ ok: false, error: '网络已通，但 API Secret 密钥不匹配（HTTP 401），请核对网关密钥！' });
            return;
          }
          if (!cfgResp.ok || !cfgData.ok) {
            sendResponse({ ok: false, error: cfgData.error || `读取网关配置失败（HTTP ${cfgResp.status}）` });
            return;
          }
          const staff = (cfgData.config && cfgData.config.staffList) || [];
          const enabledBark = staff.filter((s) => s.enabled !== false && s.barkKey).length;
          sendResponse({
            ok: true,
            baseUrl,
            version: healthData.version || '1.0.0',
            staffCount: staff.length,
            enabledBark
          });
        } catch (err) {
          sendResponse({
            ok: false,
            error: `无法连接到网关（${err && err.message ? err.message : String(err)}）。请检查网关地址是否包含 http://、端口 3890 是否放行、以及扩展是否已刷新至 v1.2.0。`
          });
        }
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.TEST_NOTIFY_GATEWAY) {
      (async () => {
        const state = await getAllConfigAndState();
        const activeRule = matchTimeRule(state.timeRules, new Date());
        const firstWx =
          (state.wechatPool || []).find((w) => w.enabled !== false && w.wechatId) ||
          (state.wechatPool || [])[0];
        const testWechatId = msg.wechatId || (firstWx && firstWx.wechatId) || 'kefu_zaoban01';
        const testWechatRemark = (firstWx && firstWx.remark) || '测试值班微信';
        const kind = msg.kind === 'critical' ? 'critical' : 'lead';
        const testEvent =
          kind === 'critical'
            ? {
                eventName: 'onCriticalAlert',
                timestamp: Date.now(),
                payload: {
                  isTest: true,
                  forceSendTest: true,
                  skipCooldown: true,
                  type: 'test_critical',
                  title: '【P0破静音测试】美团开店宝掉登录模拟',
                  message: '来自 MTPlug-in 浏览器插件的 P0 破静音告警测试，请确认手机响铃与企微私信！'
                }
              }
            : {
                eventName: 'onNewInquiry',
                timestamp: Date.now(),
                payload: {
                  isTest: true,
                  forceSendTest: true,
                  skipCooldown: true,
                  customerId: `test_${Date.now()}`,
                  customerName: '插件联调测试客户',
                  messageText: '你好，微信号发我一下，我现在加你',
                  wechatId: testWechatId,
                  wechatRemark: testWechatRemark,
                  sendMode: (firstWx && firstWx.sendMode) || 'qr_with_greeting',
                  timeRuleId: (activeRule && activeRule.id) || msg.timeRuleId || '',
                  timeRuleName: (activeRule && activeRule.name) || msg.timeRuleName || '插件测试',
                  title: '【美团新咨询测试】插件联调测试客户',
                  message: `客户：插件联调测试客户\n已下发微信号：${testWechatId}，请留意微信「新的朋友」！`
                }
              };
        const res = await handleNotifyEvent(testEvent);
        sendResponse(res);
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.HEARTBEAT_PAGE_STATE) {
      (async () => {
        const data = await storageGet([STORAGE_KEYS.RUNTIME_STATE]);
        const curRuntime = data[STORAGE_KEYS.RUNTIME_STATE] || {};
        const tabId = sender && sender.tab ? sender.tab.id : null;
        const url = sender && sender.tab ? sender.tab.url : '';
        const now = Date.now();
        const patch = {
          lastConnectedTabId: tabId,
          lastConnectedUrl: url,
          lastHeartbeatAt: now
        };
        if (msg.hasIM) {
          patch.lastIMHeartbeatAt = now;
          patch.pageDiag = msg.pageDiag || { hasIM: true, updatedAt: now };
        } else {
          const lastIM = Number(curRuntime.lastIMHeartbeatAt || 0);
          if (now - lastIM > 5000) {
            patch.pageDiag = msg.pageDiag || { hasIM: false, updatedAt: now };
          }
        }
        if (msg.isLoginPage === false) {
          patch.isLoginRequiredAlert = false;
        }
        await updateRuntimeState(patch);
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.START_PICKER_ON_ACTIVE_TAB) {
      (async () => {
        const tabs = await queryTargetTabs();
        tabs.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
        let targetTab = tabs[0];
        if (!targetTab) {
          const allActive = await new Promise((resolve) => {
            chrome.tabs.query({ active: true, currentWindow: true }, (res) => resolve(res || []));
          });
          targetTab = allActive[0];
        }
        if (!targetTab) {
          sendResponse({ ok: false, error: '未找到可用标签页' });
          return;
        }
        if (!isTargetMeituanUrl(targetTab.url)) {
          sendResponse({
            ok: false,
            error: '当前活动标签页不是美团/点评页面，请先切换到美团开店宝网页后再点选元素'
          });
          return;
        }
        const res = await sendMessageToTab(targetTab.id, {
          type: MESSAGE_TYPES.START_ELEMENT_PICKER,
          field: msg.field
        });
        sendResponse(res);
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.RESET_CONSECUTIVE_ERRORS) {
      (async () => {
        await updateRuntimeState({ consecutiveErrors: 0, isLoginRequiredAlert: false });
        sendResponse({ ok: true });
      })();
      return true;
    }

    if (msg.type === MESSAGE_TYPES.DETACH_TO_WINDOW) {
      (async () => {
        const tabs = await queryTargetTabs();
        tabs.sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
        const targetTab = tabs[0];
        if (!targetTab) {
          sendResponse({ ok: false, error: '未找到已打开的美团页面' });
          return;
        }
        if (chrome.windows && chrome.windows.create) {
          chrome.windows.create(
            {
              tabId: targetTab.id,
              focused: true,
              width: 1200,
              height: 820
            },
            () => {
              const err = chrome.runtime.lastError;
              sendResponse({ ok: !err, error: err ? err.message : '' });
            }
          );
          return;
        }
        sendResponse({ ok: false, error: '当前浏览器不支持独立窗口 API' });
      })();
      return true;
    }

    return false;
  });
})();
