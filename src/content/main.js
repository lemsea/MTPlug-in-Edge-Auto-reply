(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const { MESSAGE_TYPES, STORAGE_KEYS } = MT.CONSTANTS;
  const { ensureInitialized } = MT.STORAGE;
  const DomAdapter = MT.DomAdapter;
  const VisualElementPicker = MT.VisualElementPicker;
  const ReplyEngine = MT.ReplyEngine;

  let domAdapter = null;
  let picker = null;
  let engine = null;
  let scanTimer = null;
  let pendingScanDeadline = 0;
  let heartbeatTimer = null;
  let domObserver = null;
  let observedBody = null;

  function isContextAlive() {
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    } catch (_err) {
      return false;
    }
  }

  function teardownIfInvalid() {
    if (isContextAlive()) return false;
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = null;
    pendingScanDeadline = 0;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (domObserver) domObserver.disconnect();
    return true;
  }

  function scheduleDebouncedScan(delayMs = 180) {
    if (teardownIfInvalid()) return;
    const now = Date.now();
    if (!pendingScanDeadline || now >= pendingScanDeadline) {
      pendingScanDeadline = now + 450;
    }
    const waitMs = Math.max(0, Math.min(delayMs, pendingScanDeadline - now));
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      pendingScanDeadline = 0;
      if (teardownIfInvalid()) return;
      if (engine) engine.scanAndProcess();
    }, waitMs);
  }

  function attachDomObserver() {
    if (!domObserver || !document.body || observedBody === document.body) return;
    domObserver.disconnect();
    domObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    observedBody = document.body;
  }

  async function bootstrap() {
    if (MT.__BOOTSTRAPPED__) return;
    if (teardownIfInvalid()) return;
    MT.__BOOTSTRAPPED__ = true;
    if (document.documentElement) {
      document.documentElement.setAttribute('data-mt-plugin-active', 'true');
    }
    const state = await ensureInitialized();
    if (teardownIfInvalid()) return;
    domAdapter = new DomAdapter(state.selectors);
    engine = new ReplyEngine(domAdapter);
    picker = new VisualElementPicker((nextSelectors) => {
      if (domAdapter) domAdapter.updateSelectors(nextSelectors);
    });

    // Observe DOM mutations in the IM workbench
    domObserver = new MutationObserver((mutations) => {
      if (teardownIfInvalid()) return;
      let hasRelevantMutation = false;
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        const target = m.target;
        const elTarget = target && target.nodeType === 1 ? target : target && target.parentElement;
        if (elTarget && elTarget.closest) {
          if (elTarget.closest('#mt-plugin-picker-root')) continue;
          if (m.type === 'characterData' && elTarget.closest('[class*="countdown"]')) continue;
        }
        hasRelevantMutation = true;
        break;
      }
      if (hasRelevantMutation) {
        scheduleDebouncedScan(180);
      }
    });

    attachDomObserver();

    // Heartbeat fallback scan every 1.5 seconds (covers virtualized DOM & disconnect detection)
    heartbeatTimer = setInterval(() => {
      if (teardownIfInvalid()) return;
      attachDomObserver();
      if (engine) engine.scanAndProcess();
    }, 1500);

    // Sync selector changes live from Options / Side Panel
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.SELECTORS] && domAdapter) {
        domAdapter.updateSelectors(changes[STORAGE_KEYS.SELECTORS].newValue);
      }
      if (changes[STORAGE_KEYS.SETTINGS]) {
        scheduleDebouncedScan(200);
      }
    });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || !msg.type) return false;

      if (msg.type === MESSAGE_TYPES.PING_CONTENT) {
        if (window.top !== window && !domAdapter.hasIMWorkbench()) return false;
        sendResponse({ ok: true, url: location.href, hasIM: domAdapter.hasIMWorkbench() });
        return false;
      }

      if (msg.type === MESSAGE_TYPES.CHECK_SAFE_TO_REFRESH) {
        // If inside a sub-frame that doesn't host the IM workbench, let the IM frame or top frame respond
        if (window.top !== window && !domAdapter.hasIMWorkbench()) {
          return false;
        }
        (async () => {
          const curState = await ensureInitialized();
          const loginCheck = domAdapter.detectLoginRequired(curState.settings.loginKeywords);
          if (loginCheck.detected) {
            sendResponse({ ok: true, safe: false, isLoginPage: true, reason: loginCheck.reason });
            return;
          }
          if (engine.isBusy()) {
            sendResponse({ ok: true, safe: false, isLoginPage: false, reason: '插件正在执行自动回复队列' });
            return;
          }
          const busy = domAdapter.isHumanBusy(curState.settings.autoRefresh.idleAfterInputSeconds);
          if (busy.busy) {
            sendResponse({ ok: true, safe: false, isLoginPage: false, reason: busy.reason });
            return;
          }
          sendResponse({ ok: true, safe: true, isLoginPage: false });
        })();
        return true;
      }

      if (msg.type === MESSAGE_TYPES.START_ELEMENT_PICKER) {
        if (!domAdapter.hasIMWorkbench() && (window.top !== window || document.querySelectorAll('iframe').length > 0)) {
          return false;
        }
        picker.start(msg.field);
        sendResponse({ ok: true });
        return false;
      }

      if (msg.type === MESSAGE_TYPES.TRIGGER_MANUAL_SCAN) {
        if (!teardownIfInvalid() && engine) {
          Promise.resolve().then(() => {
            if (!teardownIfInvalid() && engine) engine.scanAndProcess();
          });
        }
        sendResponse({ ok: true });
        return false;
      }

      return false;
    });

    // Initial scan after page load/reload
    scheduleDebouncedScan(800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
