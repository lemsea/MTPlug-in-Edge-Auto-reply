(function () {
  'use strict';

  const { MESSAGE_TYPES } = globalThis.MTPlugin.CONSTANTS;
  const { formatCountdown } = globalThis.MTPlugin.UTILS;
  const { matchTimeRule } = globalThis.MTPlugin.ROUTING;

  let cached = null;

  async function loadStatus() {
    const res = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_STATUS });
    if (!res || !res.ok) return;
    cached = res;
    const { state, targetTabs = [] } = res;
    const { settings, timeRules, dailyStats } = state;

    document.getElementById('pop-toggle').checked = Boolean(settings.enabled);
    document.getElementById('pop-status').textContent = !settings.enabled
      ? '已暂停自动回复'
      : targetTabs.length > 0
        ? `监测中 (${targetTabs.length} 个美团页面)`
        : '开启中 · 请打开美团开店宝页面';

    const rule = matchTimeRule(timeRules, new Date());
    document.getElementById('pop-slot').textContent = rule ? rule.name : '未匹配';
    document.getElementById('pop-lead').textContent = String(dailyStats.leadReplies || 0);
    document.getElementById('pop-followup').textContent = String(dailyStats.followUpReplies || 0);
    updateCountdown();
  }

  function updateCountdown() {
    if (!cached) return;
    const { settings, runtimeState } = cached.state;
    const el = document.getElementById('pop-countdown');
    if (!settings.enabled || !settings.autoRefresh.enabled) {
      el.textContent = '已关闭';
      return;
    }
    el.textContent = formatCountdown(runtimeState.nextRefreshAt || Date.now());
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadStatus();
    setInterval(updateCountdown, 1000);

    document.getElementById('pop-toggle').addEventListener('change', async (e) => {
      await chrome.runtime.sendMessage({
        type: MESSAGE_TYPES.TOGGLE_ENABLED,
        enabled: e.target.checked
      });
      loadStatus();
    });

    document.getElementById('open-sidepanel-btn').addEventListener('click', async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && chrome.sidePanel && chrome.sidePanel.open) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      }
      window.close();
    });

    document.getElementById('pop-refresh-btn').addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.FORCE_SAFE_REFRESH });
      loadStatus();
    });

    document.getElementById('pop-options-btn').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  });
})();
