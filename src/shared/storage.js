(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const {
    SELECTORS_VERSION,
    STORAGE_KEYS,
    DEFAULT_SETTINGS,
    DEFAULT_WECHAT_POOL,
    DEFAULT_TIME_RULES,
    DEFAULT_FOLLOW_UP_TEMPLATES,
    DEFAULT_KEYWORD_RULES,
    DEFAULT_SELECTORS,
    DEFAULT_WECHAT_NOTIFY
  } = MT.CONSTANTS;
  const { getTodayDateKey, deepClone } = MT.UTILS;

  const MAX_LOGS = 300;
  const MAX_FINGERPRINTS = 4000;
  const FINGERPRINT_TTL_MS = 48 * 60 * 60 * 1000;
  const MAX_CUSTOMER_STATES = 1500;
  const CUSTOMER_STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  function isExtensionContextValid() {
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local);
    } catch (_err) {
      return false;
    }
  }

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (!isExtensionContextValid()) {
        resolve({});
        return;
      }
      try {
        chrome.storage.local.get(keys, (res) => {
          try {
            void chrome.runtime.lastError;
          } catch (_e) {
            // ignore invalidated context
          }
          resolve(res || {});
        });
      } catch (_err) {
        resolve({});
      }
    });
  }

  function storageSet(items) {
    return new Promise((resolve) => {
      if (!isExtensionContextValid()) {
        resolve();
        return;
      }
      try {
        chrome.storage.local.set(items, () => {
          try {
            void chrome.runtime.lastError;
          } catch (_e) {
            // ignore invalidated context
          }
          resolve();
        });
      } catch (_err) {
        resolve();
      }
    });
  }

  function mergeSettings(saved) {
    const base = deepClone(DEFAULT_SETTINGS);
    if (!saved || typeof saved !== 'object') return base;
    return Object.assign({}, base, saved, {
      autoRefresh: Object.assign({}, base.autoRefresh, saved.autoRefresh || {}),
      followUp: Object.assign({}, base.followUp, saved.followUp || {})
    });
  }

  function mergeWechatNotify(saved) {
    const base = deepClone(DEFAULT_WECHAT_NOTIFY);
    if (!saved || typeof saved !== 'object') return base;
    const merged = Object.assign({}, base, saved, {
      events: Object.assign({}, base.events, saved.events || {}),
      directBark: Object.assign({}, base.directBark, saved.directBark || {}),
      shiftBindings: Object.assign({}, base.shiftBindings, saved.shiftBindings || {})
    });
    if (!saved.mode && saved.provider && saved.channels && saved.channels[0] && saved.channels[0].webhookOrToken) {
      merged.mode = saved.provider;
    }
    return merged;
  }

  function createDefaultRuntimeState() {
    const today = getTodayDateKey();
    return {
      dateKey: today,
      nextRefreshAt: Date.now() + DEFAULT_SETTINGS.autoRefresh.intervalMinutes * 60 * 1000,
      refreshDeferredUntil: 0,
      refreshDeferReason: '',
      lastRefreshAt: 0,
      isLoginRequiredAlert: false,
      consecutiveErrors: 0,
      lastConnectedTabId: null,
      lastConnectedUrl: '',
      lastHeartbeatAt: 0,
      roundRobinIndexMap: {}
    };
  }

  function createDefaultDailyStats() {
    return {
      dateKey: getTodayDateKey(),
      leadReplies: 0,
      keywordFollowUpReplies: 0,
      followUpReplies: 0,
      qrReplies: 0,
      splitReplies: 0,
      alerts: 0,
      refreshes: 0
    };
  }

  async function ensureInitialized() {
    const data = await storageGet(Object.values(STORAGE_KEYS));
    const updates = {};

    if (!data[STORAGE_KEYS.SETTINGS]) {
      updates[STORAGE_KEYS.SETTINGS] = deepClone(DEFAULT_SETTINGS);
    } else {
      const merged = mergeSettings(data[STORAGE_KEYS.SETTINGS]);
      if (JSON.stringify(merged) !== JSON.stringify(data[STORAGE_KEYS.SETTINGS])) {
        updates[STORAGE_KEYS.SETTINGS] = merged;
      }
    }

    if (!Array.isArray(data[STORAGE_KEYS.WECHAT_POOL])) {
      updates[STORAGE_KEYS.WECHAT_POOL] = deepClone(DEFAULT_WECHAT_POOL);
    }
    if (!Array.isArray(data[STORAGE_KEYS.TIME_RULES])) {
      updates[STORAGE_KEYS.TIME_RULES] = deepClone(DEFAULT_TIME_RULES);
    }
    if (!Array.isArray(data[STORAGE_KEYS.FOLLOW_UP_TEMPLATES])) {
      updates[STORAGE_KEYS.FOLLOW_UP_TEMPLATES] = deepClone(DEFAULT_FOLLOW_UP_TEMPLATES);
    }
    if (!Array.isArray(data[STORAGE_KEYS.KEYWORD_RULES])) {
      updates[STORAGE_KEYS.KEYWORD_RULES] = deepClone(DEFAULT_KEYWORD_RULES);
    }
    if (!data[STORAGE_KEYS.SELECTORS] || Number(data[STORAGE_KEYS.SELECTORS_VERSION] || 1) < SELECTORS_VERSION) {
      // Upgrade stale default selectors while preserving user custom selectors (strip noisy v4 tokens)
      const mergedSelectors = deepClone(DEFAULT_SELECTORS);
      const oldSel = data[STORAGE_KEYS.SELECTORS];
      if (oldSel && typeof oldSel === 'object') {
        Object.keys(mergedSelectors).forEach((k) => {
          let custom = String(oldSel[k] || '').trim();
          if (k === 'unreadBadge' && custom) {
            custom = custom
              .replace(/,\s*\[class\*="badgeNumber"\]:not\(\[class\*="Gray"\]\)/g, '')
              .replace(/,\s*\[class\*="countdownBadgeWrap"\]/g, '')
              .replace(/\[class\*="badgeNumber"\]:not\(\[class\*="Gray"\]\)\s*,?\s*/g, '')
              .replace(/\[class\*="countdownBadgeWrap"\]\s*,?\s*/g, '')
              .trim();
          }
          if (custom && !mergedSelectors[k].includes(custom)) {
            mergedSelectors[k] = `${custom}, ${mergedSelectors[k]}`;
          }
        });
      }
      updates[STORAGE_KEYS.SELECTORS] = mergedSelectors;
      updates[STORAGE_KEYS.SELECTORS_VERSION] = SELECTORS_VERSION;
    }
    if (!Array.isArray(data[STORAGE_KEYS.BLACKLIST])) {
      updates[STORAGE_KEYS.BLACKLIST] = [];
    }
    if (!Array.isArray(data[STORAGE_KEYS.WHITELIST])) {
      updates[STORAGE_KEYS.WHITELIST] = [];
    }
    if (!data[STORAGE_KEYS.WECHAT_NOTIFY]) {
      updates[STORAGE_KEYS.WECHAT_NOTIFY] = deepClone(DEFAULT_WECHAT_NOTIFY);
    } else {
      const mergedNotify = mergeWechatNotify(data[STORAGE_KEYS.WECHAT_NOTIFY]);
      if (JSON.stringify(mergedNotify) !== JSON.stringify(data[STORAGE_KEYS.WECHAT_NOTIFY])) {
        updates[STORAGE_KEYS.WECHAT_NOTIFY] = mergedNotify;
      }
    }
    if (!data[STORAGE_KEYS.NOTIFY_COOLDOWNS]) {
      updates[STORAGE_KEYS.NOTIFY_COOLDOWNS] = {};
    }
    if (!data[STORAGE_KEYS.PENDING_SECOND_REMINDERS]) {
      updates[STORAGE_KEYS.PENDING_SECOND_REMINDERS] = {};
    }
    if (!data[STORAGE_KEYS.RUNTIME_STATE]) {
      updates[STORAGE_KEYS.RUNTIME_STATE] = createDefaultRuntimeState();
    }
    if (!data[STORAGE_KEYS.CUSTOMER_STATES]) {
      updates[STORAGE_KEYS.CUSTOMER_STATES] = {};
    }
    if (!data[STORAGE_KEYS.PROCESSED_FINGERPRINTS]) {
      updates[STORAGE_KEYS.PROCESSED_FINGERPRINTS] = {};
    }
    if (!Array.isArray(data[STORAGE_KEYS.LOGS])) {
      updates[STORAGE_KEYS.LOGS] = [];
    }
    if (!data[STORAGE_KEYS.DAILY_STATS]) {
      updates[STORAGE_KEYS.DAILY_STATS] = createDefaultDailyStats();
    }

    if (Object.keys(updates).length > 0) {
      await storageSet(updates);
    }

    return rolloverDailyCountsIfNeeded();
  }

  const SCAN_STATE_KEYS = [
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.WECHAT_POOL,
    STORAGE_KEYS.TIME_RULES,
    STORAGE_KEYS.FOLLOW_UP_TEMPLATES,
    STORAGE_KEYS.KEYWORD_RULES,
    STORAGE_KEYS.SELECTORS,
    STORAGE_KEYS.BLACKLIST,
    STORAGE_KEYS.WHITELIST,
    STORAGE_KEYS.WECHAT_NOTIFY,
    STORAGE_KEYS.RUNTIME_STATE,
    STORAGE_KEYS.CUSTOMER_STATES,
    STORAGE_KEYS.PROCESSED_FINGERPRINTS,
    STORAGE_KEYS.DAILY_STATS
  ];

  function hydrateStateFromData(data) {
    return {
      settings: mergeSettings(data[STORAGE_KEYS.SETTINGS]),
      wechatPool: Array.isArray(data[STORAGE_KEYS.WECHAT_POOL])
        ? data[STORAGE_KEYS.WECHAT_POOL]
        : deepClone(DEFAULT_WECHAT_POOL),
      timeRules: Array.isArray(data[STORAGE_KEYS.TIME_RULES])
        ? data[STORAGE_KEYS.TIME_RULES]
        : deepClone(DEFAULT_TIME_RULES),
      followUpTemplates: Array.isArray(data[STORAGE_KEYS.FOLLOW_UP_TEMPLATES])
        ? data[STORAGE_KEYS.FOLLOW_UP_TEMPLATES]
        : deepClone(DEFAULT_FOLLOW_UP_TEMPLATES),
      keywordRules: Array.isArray(data[STORAGE_KEYS.KEYWORD_RULES])
        ? data[STORAGE_KEYS.KEYWORD_RULES]
        : deepClone(DEFAULT_KEYWORD_RULES),
      selectors: Object.assign({}, deepClone(DEFAULT_SELECTORS), data[STORAGE_KEYS.SELECTORS] || {}),
      blacklist: Array.isArray(data[STORAGE_KEYS.BLACKLIST]) ? data[STORAGE_KEYS.BLACKLIST] : [],
      whitelist: Array.isArray(data[STORAGE_KEYS.WHITELIST]) ? data[STORAGE_KEYS.WHITELIST] : [],
      wechatNotify: mergeWechatNotify(data[STORAGE_KEYS.WECHAT_NOTIFY]),
      notifyCooldowns: data[STORAGE_KEYS.NOTIFY_COOLDOWNS] || {},
      pendingSecondReminders: data[STORAGE_KEYS.PENDING_SECOND_REMINDERS] || {},
      runtimeState: Object.assign(
        {},
        createDefaultRuntimeState(),
        data[STORAGE_KEYS.RUNTIME_STATE] || {}
      ),
      customerStates: data[STORAGE_KEYS.CUSTOMER_STATES] || {},
      processedFingerprints: data[STORAGE_KEYS.PROCESSED_FINGERPRINTS] || {},
      logs: Array.isArray(data[STORAGE_KEYS.LOGS]) ? data[STORAGE_KEYS.LOGS] : [],
      dailyStats: Object.assign(
        {},
        createDefaultDailyStats(),
        data[STORAGE_KEYS.DAILY_STATS] || {}
      )
    };
  }

  async function getAllConfigAndState() {
    const data = await storageGet(Object.values(STORAGE_KEYS));
    return hydrateStateFromData(data);
  }

  function pruneCustomerStates(customerStates, now = Date.now()) {
    const map = customerStates && typeof customerStates === 'object' ? customerStates : {};
    const keys = Object.keys(map);
    if (keys.length === 0) return { map: {}, changed: false };

    const today = getTodayDateKey(new Date(now));
    const cutoff = now - CUSTOMER_STATE_TTL_MS;
    const todayEntries = [];
    const olderEntries = [];
    let dropped = false;

    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const cs = map[k];
      if (!cs || typeof cs !== 'object') {
        dropped = true;
        continue;
      }
      const isToday = cs.lastWechatSentDateKey === today || cs.followUpDate === today;
      const lastTs = Number(cs.updatedAt || cs.lastWechatSentAt || 0);
      if (isToday) {
        todayEntries.push([k, cs, lastTs || now]);
      } else if (lastTs === 0 || lastTs >= cutoff) {
        olderEntries.push([k, cs, lastTs]);
      } else {
        dropped = true;
      }
    }

    const remainingSlots = Math.max(0, MAX_CUSTOMER_STATES - todayEntries.length);
    if (olderEntries.length > remainingSlots) {
      dropped = true;
      olderEntries.sort((a, b) => b[2] - a[2]);
      olderEntries.length = remainingSlots;
    }

    if (!dropped) return { map, changed: false };

    const pruned = {};
    for (let i = 0; i < todayEntries.length; i += 1) {
      pruned[todayEntries[i][0]] = todayEntries[i][1];
    }
    for (let i = 0; i < olderEntries.length; i += 1) {
      pruned[olderEntries[i][0]] = olderEntries[i][1];
    }
    return { map: pruned, changed: true };
  }

  async function applyDailyRollover(state) {
    const today = getTodayDateKey();
    const updates = {};
    const isDayRollover = state.runtimeState.dateKey !== today;

    if (isDayRollover) {
      state.runtimeState.dateKey = today;
      updates[STORAGE_KEYS.RUNTIME_STATE] = state.runtimeState;
      state.wechatPool = state.wechatPool.map((w) => Object.assign({}, w, { todayCount: 0 }));
      updates[STORAGE_KEYS.WECHAT_POOL] = state.wechatPool;
    }

    if (state.dailyStats.dateKey !== today) {
      state.dailyStats = createDefaultDailyStats();
      updates[STORAGE_KEYS.DAILY_STATS] = state.dailyStats;
    }

    if (isDayRollover || Object.keys(state.customerStates || {}).length > MAX_CUSTOMER_STATES) {
      const pruned = pruneCustomerStates(state.customerStates, Date.now());
      if (pruned.changed) {
        state.customerStates = pruned.map;
        updates[STORAGE_KEYS.CUSTOMER_STATES] = pruned.map;
      }
    }

    if (Object.keys(updates).length > 0) {
      await storageSet(updates);
    }
    return state;
  }

  async function rolloverDailyCountsIfNeeded() {
    const state = await getAllConfigAndState();
    return applyDailyRollover(state);
  }

  async function getScanStateAndRollover() {
    const data = await storageGet(SCAN_STATE_KEYS);
    const state = hydrateStateFromData(data);
    return applyDailyRollover(state);
  }

  function isInCooldown(customerState, cooldownHours = 24, now = Date.now(), cooldownMode = 'calendar_day') {
    if (!customerState || !customerState.lastWechatSentAt) return false;
    if (cooldownMode === 'calendar_day') {
      const todayKey = getTodayDateKey(new Date(now));
      const lastKey = customerState.lastWechatSentDateKey || getTodayDateKey(new Date(customerState.lastWechatSentAt));
      return lastKey === todayKey;
    }
    const ms = Math.max(0, Number(cooldownHours || 24)) * 60 * 60 * 1000;
    return now - customerState.lastWechatSentAt < ms;
  }

  async function markFingerprintProcessed(fingerprint) {
    const data = await storageGet([STORAGE_KEYS.PROCESSED_FINGERPRINTS]);
    const map = Object.assign({}, data[STORAGE_KEYS.PROCESSED_FINGERPRINTS] || {});
    const now = Date.now();
    map[fingerprint] = now;

    // Prune expired and excess entries
    const entries = Object.entries(map)
      .filter(([, ts]) => now - Number(ts) < FINGERPRINT_TTL_MS)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, MAX_FINGERPRINTS);

    const pruned = {};
    for (let i = 0; i < entries.length; i += 1) {
      pruned[entries[i][0]] = entries[i][1];
    }
    await storageSet({ [STORAGE_KEYS.PROCESSED_FINGERPRINTS]: pruned });
  }

  async function appendLog(entry) {
    const data = await storageGet([STORAGE_KEYS.LOGS]);
    const logs = Array.isArray(data[STORAGE_KEYS.LOGS]) ? data[STORAGE_KEYS.LOGS].slice() : [];
    const logItem = Object.assign(
      {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        category: 'system',
        level: 'info',
        customerName: '',
        wechatId: '',
        delayMs: null,
        detail: ''
      },
      entry
    );
    logs.unshift(logItem);
    if (logs.length > MAX_LOGS) {
      logs.length = MAX_LOGS;
    }
    await storageSet({ [STORAGE_KEYS.LOGS]: logs });
    return logItem;
  }

  async function incrementDailyStat(field) {
    const state = await rolloverDailyCountsIfNeeded();
    const stats = Object.assign({}, state.dailyStats);
    stats[field] = Number(stats[field] || 0) + 1;
    await storageSet({ [STORAGE_KEYS.DAILY_STATS]: stats });
    return stats;
  }

  async function updateRuntimeState(patch) {
    const data = await storageGet([STORAGE_KEYS.RUNTIME_STATE]);
    const current = Object.assign({}, createDefaultRuntimeState(), data[STORAGE_KEYS.RUNTIME_STATE] || {});
    const next = Object.assign(current, patch || {});
    await storageSet({ [STORAGE_KEYS.RUNTIME_STATE]: next });
    return next;
  }

  MT.STORAGE = {
    storageGet,
    storageSet,
    mergeSettings,
    mergeWechatNotify,
    createDefaultRuntimeState,
    createDefaultDailyStats,
    ensureInitialized,
    getAllConfigAndState,
    rolloverDailyCountsIfNeeded,
    getScanStateAndRollover,
    pruneCustomerStates,
    isInCooldown,
    markFingerprintProcessed,
    appendLog,
    incrementDailyStat,
    updateRuntimeState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = MT.STORAGE;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
