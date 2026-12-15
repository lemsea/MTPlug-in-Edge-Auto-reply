(function () {
  'use strict';

  const { MESSAGE_TYPES, STORAGE_KEYS } = globalThis.MTPlugin.CONSTANTS;
  const { formatTime, formatCountdown, escapeHtml } = globalThis.MTPlugin.UTILS;
  const { matchTimeRule } = globalThis.MTPlugin.ROUTING;
  const { storageSet } = globalThis.MTPlugin.STORAGE;

  let currentFilter = 'all';
  let latestStatus = null;

  const MODE_NAMES = {
    single: '单条直发',
    split: '分段拆分',
    qr_with_greeting: '问候+二维码'
  };

  const CAT_NAMES = {
    lead: '引流',
    split: '分段',
    qr: '图文',
    keyword_follow_up: '关键词兜底',
    follow_up: '通用兜底',
    refresh: '刷新',
    notify: '通知',
    alert: '告警',
    system: '系统'
  };

  async function refreshStatus() {
    try {
      const res = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_STATUS });
      if (res && res.ok) {
        latestStatus = res;
        render(res);
      }
    } catch (_err) {
      // ignore transient errors
    }
  }

  function render(res) {
    const { state, targetTabs = [] } = res;
    const { settings, wechatPool, timeRules, runtimeState, logs, dailyStats } = state;

    // Connection badge
    const badge = document.getElementById('conn-badge');
    const isFreshHeartbeat =
      runtimeState.lastHeartbeatAt && Date.now() - runtimeState.lastHeartbeatAt < 15000;
    if (!settings.enabled) {
      badge.className = 'badge badge-warn';
      badge.textContent = '已暂停监控';
    } else if (targetTabs.length > 0 && isFreshHeartbeat) {
      badge.className = 'badge badge-ok';
      badge.textContent = `已连接开店宝 (${targetTabs.length}个页面)`;
    } else if (targetTabs.length > 0) {
      badge.className = 'badge badge-warn';
      badge.textContent = '检测到美团页面，等待页面就绪';
    } else {
      badge.className = 'badge badge-muted';
      badge.textContent = '未检测到开店宝标签页';
    }

    // Master toggle button
    const toggleBtn = document.getElementById('toggle-btn');
    if (settings.enabled) {
      toggleBtn.className = 'btn btn-danger';
      toggleBtn.textContent = '暂停插件';
    } else {
      toggleBtn.className = 'btn btn-primary';
      toggleBtn.textContent = '开启插件';
    }

    // Alert banner
    const alertBanner = document.getElementById('alert-banner');
    const alertText = document.getElementById('alert-text');
    if (runtimeState.isLoginRequiredAlert) {
      alertBanner.classList.remove('hidden');
      alertText.textContent = '美团开店宝登录已失效，自动刷新已暂停，请重新扫码登录！';
    } else if (runtimeState.consecutiveErrors >= settings.maxConsecutiveErrors) {
      alertBanner.classList.remove('hidden');
      alertText.textContent = `连续风控/发送异常 ${runtimeState.consecutiveErrors} 次，插件已自动暂停！`;
    } else {
      alertBanner.classList.add('hidden');
    }

    const autoOpenBtn = document.getElementById('toggle-auto-open-btn');
    if (autoOpenBtn) {
      const autoOpenOn = settings.autoSwitchUnreadSession !== false;
      autoOpenBtn.textContent = autoOpenOn ? '自动开未读: 开启' : '自动开未读: 关闭';
      autoOpenBtn.style.borderColor = autoOpenOn ? '#10b981' : '';
      autoOpenBtn.style.color = autoOpenOn ? '#047857' : '';
    }

    // Live DOM diagnostic line
    const diagEl = document.getElementById('dom-diag-line');
    if (diagEl) {
      const diag = runtimeState.pageDiag;
      const incognitoNote = res.isAllowedIncognitoAccess === false ? ' | 未开启无痕权限' : '';
      if (!isFreshHeartbeat || targetTabs.length === 0) {
        diagEl.textContent = `页面DOM诊断：未连接美团/点评 IM 页面（请在目标页刷新后重试${incognitoNote}）`;
      } else if (!diag || !diag.hasIM) {
        diagEl.textContent = `页面DOM诊断：已注入页面，但未识别到聊天消息区或输入框，请点击下方元素点选器重新绑定${incognitoNote}`;
      } else {
        const roleMap = { customer: '客户', merchant: '我方', unknown: '未识别角色', none: '无消息' };
        const lastRoleStr = roleMap[diag.lastRole] || diag.lastRole;
        const unopenedCount =
          typeof diag.unopenedUnreadCount === 'number' ? diag.unopenedUnreadCount : diag.unreadCount || 0;
        diagEl.textContent = `DOM诊断：客户「${diag.customerName || '未知'}」| 消息 ${diag.messageCount || 0} 条 | 尾消息：${lastRoleStr}${diag.lastText ? '（' + diag.lastText + '）' : ''} | 未读会话：${diag.unreadCount || 0}（未打开 ${unopenedCount}）${incognitoNote}`;
      }
    }

    // Countdown & active slot
    renderCountdownOnly();
    const matchedRule = matchTimeRule(timeRules, new Date());
    document.getElementById('active-slot-name').textContent = matchedRule
      ? matchedRule.name
      : '当前无匹配时段';
    document.getElementById('active-slot-range').textContent = matchedRule
      ? `${matchedRule.startTime} ~ ${matchedRule.endTime}`
      : settings.unmatchedTimeBehavior === 'fallback_wechat'
        ? '已启用兜底微信号'
        : '当前时段暂停派号';

    // Daily stats
    document.getElementById('today-date').textContent = dailyStats.dateKey || '';
    document.getElementById('stat-lead').textContent = String(dailyStats.leadReplies || 0);
    document.getElementById('stat-split').textContent = String(dailyStats.splitReplies || 0);
    document.getElementById('stat-qr').textContent = String(dailyStats.qrReplies || 0);
    document.getElementById('stat-kw-followup').textContent = String(dailyStats.keywordFollowUpReplies || 0);
    document.getElementById('stat-followup').textContent = String(dailyStats.followUpReplies || 0);
    document.getElementById('stat-alerts').textContent = String(dailyStats.alerts || 0);

    // WeChat pool
    const poolEl = document.getElementById('wechat-pool-list');
    poolEl.innerHTML = (wechatPool || [])
      .map((w) => {
        const rawLimit = w.dailyLimit !== undefined && w.dailyLimit !== null ? Number(w.dailyLimit) : 30;
        const used = Number(w.todayCount || 0);
        const isUnlimited = !Number.isFinite(rawLimit) || rawLimit <= 0;
        const limitLabel = isUnlimited ? '不限' : String(rawLimit);
        const pct = isUnlimited ? 0 : Math.min(100, Math.round((used / rawLimit) * 100));
        return `
          <div class="pool-item">
            <div class="pool-top">
              <span class="pool-name">${escapeHtml(w.remark || w.wechatId)}${w.enabled ? '' : ' (停用)'}</span>
              <span class="pool-mode">${escapeHtml(MODE_NAMES[w.sendMode] || w.sendMode)} · ${used}/${limitLabel}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Logs
    const logsEl = document.getElementById('logs-list');
    const filtered = (logs || []).filter((l) =>
      currentFilter === 'all' ? true : l.category === currentFilter
    );
    if (filtered.length === 0) {
      logsEl.innerHTML = '<div class="sub-text">暂无日志记录</div>';
    } else {
      logsEl.innerHTML = filtered
        .slice(0, 80)
        .map((l) => {
          const catLabel = CAT_NAMES[l.category] || l.category;
          const cust = l.customerName ? ` · ${escapeHtml(l.customerName)}` : '';
          const delayBadge = l.delayMs ? ` · 延时 ${l.delayMs}ms` : '';
          return `
            <div class="log-item cat-${escapeHtml(l.category)}">
              <div class="log-meta">
                <span>[${escapeHtml(catLabel)}]${cust}${delayBadge}</span>
                <span>${formatTime(l.timestamp)}</span>
              </div>
              <div class="log-detail">${escapeHtml(l.detail)}</div>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderCountdownOnly() {
    if (!latestStatus) return;
    const { settings, runtimeState } = latestStatus.state;
    const countdownEl = document.getElementById('refresh-countdown');
    const subEl = document.getElementById('refresh-sub');

    if (!settings.enabled || !settings.autoRefresh.enabled) {
      countdownEl.textContent = '--:--';
      subEl.textContent = '定时刷新已关闭';
      return;
    }
    if (runtimeState.isLoginRequiredAlert) {
      countdownEl.textContent = '已停刷';
      subEl.textContent = '等待重新登录';
      return;
    }

    const now = Date.now();
    if (runtimeState.refreshDeferredUntil && runtimeState.refreshDeferredUntil > now) {
      countdownEl.textContent = formatCountdown(runtimeState.refreshDeferredUntil, now);
      subEl.textContent = `忙碌顺延中: ${runtimeState.refreshDeferReason || '人工输入中'}`;
    } else if (runtimeState.nextRefreshAt) {
      countdownEl.textContent = formatCountdown(runtimeState.nextRefreshAt, now);
      subEl.textContent = `周期: 每 ${settings.autoRefresh.intervalMinutes} 分钟`;
    }
  }

  function bindEvents() {
    document.getElementById('toggle-btn').addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.TOGGLE_ENABLED });
      await refreshStatus();
    });

    document.getElementById('open-options-btn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });

    document.getElementById('manage-pool-btn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });

    document.getElementById('open-mock-btn').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('test/mock-kaidianbao.html') });
    });

    document.getElementById('refresh-now-btn').addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.FORCE_SAFE_REFRESH });
      await refreshStatus();
    });

    document.getElementById('detach-window-btn').addEventListener('click', async () => {
      const res = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.DETACH_TO_WINDOW });
      if (res && !res.ok && res.error) {
        document.getElementById('picker-status').textContent = res.error;
      }
    });

    const autoOpenBtn = document.getElementById('toggle-auto-open-btn');
    if (autoOpenBtn) {
      autoOpenBtn.addEventListener('click', async () => {
        if (!latestStatus || !latestStatus.state) return;
        const curSettings = latestStatus.state.settings || {};
        const nextVal = !curSettings.autoSwitchUnreadSession;
        const nextSettings = Object.assign({}, curSettings, { autoSwitchUnreadSession: nextVal });
        await storageSet({ [STORAGE_KEYS.SETTINGS]: nextSettings });
        await refreshStatus();
      });
    }

    document.getElementById('clear-alert-btn').addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.RESET_CONSECUTIVE_ERRORS });
      await refreshStatus();
    });

    document.getElementById('log-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('.tab');
      if (!btn) return;
      document.querySelectorAll('#log-filters .tab').forEach((t) => t.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.getAttribute('data-cat') || 'all';
      if (latestStatus) render(latestStatus);
    });

    document.getElementById('clear-logs-btn').addEventListener('click', async () => {
      await storageSet({ [STORAGE_KEYS.LOGS]: [] });
      await refreshStatus();
    });

    document.getElementById('export-logs-btn').addEventListener('click', () => {
      if (!latestStatus) return;
      const logs = latestStatus.state.logs || [];
      const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meituan-auto-reply-logs-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.querySelectorAll('.picker-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const field = btn.getAttribute('data-field');
        const statusEl = document.getElementById('picker-status');
        statusEl.textContent = '正在美团开店宝页面激活元素点选器，请前往网页点击对应元素...';
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.START_PICKER_ON_ACTIVE_TAB,
          field
        });
        if (!res || !res.ok) {
          statusEl.textContent = (res && res.error) || '激活失败，请先打开美团开店宝网页';
        }
      });
    });

    chrome.storage.onChanged.addListener(() => {
      refreshStatus();
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === MESSAGE_TYPES.ELEMENT_PICKED) {
        document.getElementById('picker-status').textContent = `绑定成功 [${msg.field}]: ${msg.selector}`;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    refreshStatus();
    setInterval(renderCountdownOnly, 1000);
    setInterval(refreshStatus, 5000);
  });
})();
