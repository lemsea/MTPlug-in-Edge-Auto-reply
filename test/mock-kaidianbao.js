(function () {
  'use strict';

  const list = document.getElementById('msg-list');
  const input = document.getElementById('chat-input');
  const sendBtn = document.getElementById('send-btn');
  const imgInput = document.getElementById('img-input');
  const activeNameEl = document.getElementById('active-name');
  const noticeEl = document.getElementById('sim-notice');
  const noticeTextEl = document.getElementById('sim-notice-text');

  // If opened inside extension context (chrome-extension://<id>/test/mock-kaidianbao.html),
  // load the extension's content script stack directly so testing works without file:// permissions.
  if (location.protocol === 'chrome-extension:' && !globalThis.MTPlugin) {
    const scripts = [
      '../src/shared/constants.js',
      '../src/shared/utils.js',
      '../src/shared/routing.js',
      '../src/shared/storage.js',
      '../src/shared/notification_dispatcher.js',
      '../src/content/dom_adapter.js',
      '../src/content/element_picker.js',
      '../src/content/reply_engine.js',
      '../src/content/main.js'
    ];
    scripts.forEach((src) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      document.head.appendChild(s);
    });
  }

  function appendMsg(role, text, imgUrl = '') {
    const wrap = document.createElement('div');
    wrap.className = `message-item ${role === 'customer' ? 'is-customer' : 'is-merchant'}`;
    wrap.setAttribute('data-testid', 'message-item');
    wrap.setAttribute('data-role', role);

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');

    const contentDiv = document.createElement('div');
    contentDiv.className = 'message-content';
    contentDiv.setAttribute('data-testid', 'message-text');
    contentDiv.textContent = text;
    wrap.appendChild(contentDiv);

    if (imgUrl) {
      const img = document.createElement('img');
      img.className = 'qr-thumb';
      img.src = imgUrl;
      img.alt = '二维码图片';
      wrap.appendChild(img);
    }

    const timeDiv = document.createElement('div');
    timeDiv.className = 'message-time';
    timeDiv.setAttribute('data-testid', 'message-time');
    timeDiv.textContent = `${hh}:${mm}:${ss}`;
    wrap.appendChild(timeDiv);

    list.appendChild(wrap);
    list.scrollTop = list.scrollHeight;
  }

  function showNotice(text) {
    noticeTextEl.textContent = text;
    noticeEl.classList.add('show');
  }

  function clearNotice() {
    noticeTextEl.textContent = '';
    noticeEl.classList.remove('show');
  }

  sendBtn.addEventListener('click', () => {
    const val = input.value.trim();
    if (!val) return;
    appendMsg('merchant', val);
    input.value = '';
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendBtn.click();
    }
  });

  imgInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      appendMsg('merchant', `[图片] ${f.name}`, String(reader.result || ''));
    };
    reader.readAsDataURL(f);
  });

  document.querySelectorAll('[data-testid="session-item"]').forEach((item) => {
    item.addEventListener('click', () => {
      document.querySelectorAll('[data-testid="session-item"]').forEach((s) => s.classList.remove('active'));
      item.classList.add('active');
      const badge = item.querySelector('[data-testid="unread-badge"]');
      if (badge) badge.remove();
      const nameEl = item.querySelector('[data-testid="session-name"]');
      activeNameEl.textContent = nameEl ? nameEl.textContent : '客户';
    });
  });

  const customerSamples = [
    '请问微信号多少？',
    '好的，怎么收费？',
    '今天下午能安排吗？',
    '加不上微信，可以发二维码吗？'
  ];
  let sampleIdx = 0;

  document.getElementById('sim-customer-btn').addEventListener('click', () => {
    const msg = customerSamples[sampleIdx % customerSamples.length];
    sampleIdx += 1;
    appendMsg('customer', msg);
  });

  document.getElementById('sim-typing-btn').addEventListener('click', () => {
    input.focus();
    input.value = '人工正在输入中的草稿...';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: input.value }));
  });

  document.getElementById('sim-disconnect-btn').addEventListener('click', () => {
    showNotice('连接断开：网络异常请刷新页面恢复');
  });

  document.getElementById('sim-risk-btn').addEventListener('click', () => {
    showNotice('发送失败：消息违规，触发风控系统拦截');
  });

  document.getElementById('sim-login-btn').addEventListener('click', () => {
    showNotice('登录已过期，请先登录（扫码登录）');
  });

  document.getElementById('clear-notice-btn').addEventListener('click', clearNotice);

  document.getElementById('clear-chat-btn').addEventListener('click', () => {
    list.innerHTML = '';
    clearNotice();
  });

  const resetBtn = document.getElementById('reset-cooldown-btn');
  resetBtn.addEventListener('click', async () => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({
        customerStates: {},
        processedFingerprints: {}
      });
      showNotice('已清空冷却期与消息指纹记录，可重新触发首次引流回复！');
      setTimeout(clearNotice, 2500);
    } else {
      showNotice('提示：请在插件侧边栏打开模拟页，或到设置页调整冷却时间');
    }
  });

  // Live plugin diagnostic status bar
  const diagBar = document.getElementById('plugin-diag-bar');
  const diagText = document.getElementById('plugin-diag-text');
  function updateDiagBar() {
    if (!diagBar || !diagText) return;
    const isContentScriptActive =
      document.documentElement.getAttribute('data-mt-plugin-active') === 'true';
    const isExtContext = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;

    if (!isContentScriptActive && !isExtContext) {
      diagBar.style.background = '#fef2f2';
      diagBar.style.borderColor = '#fecaca';
      diagBar.style.color = '#991b1b';
      diagText.textContent =
        '❌ 插件未注入当前页面！请从扩展侧边栏点击「打开模拟测试页」，或在 edge://extensions -> 详情 中开启「允许访问文件 URL」后刷新本页。';
      return;
    }

    if (!isContentScriptActive && !(globalThis.MTPlugin && globalThis.MTPlugin.__BOOTSTRAPPED__)) {
      diagBar.style.background = '#fffbeb';
      diagBar.style.borderColor = '#fde68a';
      diagBar.style.color = '#92400e';
      diagText.textContent = '⏳ 正在等待插件脚本初始化（若长时间未就绪，请到 edge://extensions 刷新扩展后重试）';
      return;
    }

    if (isExtContext && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['settings'], (res) => {
        const enabled = res && res.settings ? res.settings.enabled : true;
        if (enabled) {
          diagBar.style.background = '#ecfdf5';
          diagBar.style.borderColor = '#a7f3d0';
          diagBar.style.color = '#065f46';
          diagText.textContent = '✅ 插件监听已激活，点击右上角「模拟客户发消息」后会在 1~3 秒内自动回复';
        } else {
          diagBar.style.background = '#fef2f2';
          diagBar.style.borderColor = '#fecaca';
          diagBar.style.color = '#991b1b';
          diagText.textContent = '⚠️ 插件当前处于「已暂停」状态，请在扩展侧边栏或设置页开启后再测试';
        }
      });
    } else {
      diagBar.style.background = '#ecfdf5';
      diagBar.style.borderColor = '#a7f3d0';
      diagBar.style.color = '#065f46';
      diagText.textContent = '✅ 插件 Content Script 已注入并激活，点击右上角「模拟客户发消息」后会在 1~3 秒内自动回复';
    }
  }
  setTimeout(updateDiagBar, 600);
  setInterval(updateDiagBar, 2000);
})();
