(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const { STORAGE_KEYS, MESSAGE_TYPES } = MT.CONSTANTS;
  const { storageGet, storageSet } = MT.STORAGE;

  const FIELD_LABELS = {
    sessionListContainer: '会话列表容器',
    sessionItem: '单个会话项',
    unreadBadge: '未读消息角标',
    sessionName: '会话客户名称',
    activeSessionName: '当前聊天标题(客户名)',
    messageListContainer: '消息列表容器',
    messageItem: '单条消息气泡',
    customerMessageItem: '客户发出的消息气泡',
    merchantMessageItem: '商家自己发出的消息气泡',
    systemMessageItem: '系统提示消息',
    messageText: '消息正文文本',
    messageTime: '消息时间戳',
    chatInput: '聊天输入框',
    sendButton: '发送按钮',
    imageFileInput: '图片上传控件 (input[type=file])',
    imageConfirmButton: '图片发送确认按钮'
  };

  class VisualElementPicker {
    constructor(onUpdateSelectors) {
      this.active = false;
      this.currentField = '';
      this.rootEl = null;
      this.highlightEl = null;
      this.bannerEl = null;
      this.lastHovered = null;
      this.onUpdateSelectors = onUpdateSelectors;

      this._onMouseMove = this.handleMouseMove.bind(this);
      this._onClick = this.handleClick.bind(this);
      this._onKeyDown = this.handleKeyDown.bind(this);
    }

    start(field) {
      if (this.active) this.stop();
      this.active = true;
      this.currentField = field || 'chatInput';
      this.createOverlay();
      document.addEventListener('mousemove', this._onMouseMove, true);
      document.addEventListener('click', this._onClick, true);
      document.addEventListener('keydown', this._onKeyDown, true);
    }

    stop() {
      this.active = false;
      this.lastHovered = null;
      document.removeEventListener('mousemove', this._onMouseMove, true);
      document.removeEventListener('click', this._onClick, true);
      document.removeEventListener('keydown', this._onKeyDown, true);
      if (this.rootEl && this.rootEl.parentNode) {
        this.rootEl.parentNode.removeChild(this.rootEl);
      }
      this.rootEl = null;
      this.highlightEl = null;
      this.bannerEl = null;
    }

    createOverlay() {
      const container = document.createElement('div');
      container.id = 'mt-plugin-picker-root';
      container.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';

      const banner = document.createElement('div');
      banner.style.cssText =
        'position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:10px 18px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,0.3);display:flex;align-items:center;gap:12px;font-size:13px;pointer-events:auto;border:1px solid #f59e0b;';

      const label = FIELD_LABELS[this.currentField] || this.currentField;
      const textSpan = document.createElement('span');
      textSpan.innerHTML = `<strong style="color:#fbbf24;">[元素点选器]</strong> 请点击页面中的：<strong>${label}</strong> <span id="mt-picker-preview" style="color:#9ca3af;margin-left:8px;"></span>`;

      const cancelBtn = document.createElement('button');
      cancelBtn.textContent = '取消 (ESC)';
      cancelBtn.style.cssText =
        'background:#374151;color:#fff;border:none;padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;';
      cancelBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.stop();
        chrome.runtime.sendMessage({ type: MESSAGE_TYPES.PICKER_CANCELLED }).catch(() => {});
      });

      banner.appendChild(textSpan);
      banner.appendChild(cancelBtn);

      const highlight = document.createElement('div');
      highlight.style.cssText =
        'position:fixed;border:2px solid #f59e0b;background:rgba(245,158,11,0.16);border-radius:4px;pointer-events:none;transition:all 60ms ease;display:none;';

      container.appendChild(highlight);
      container.appendChild(banner);
      document.documentElement.appendChild(container);

      this.rootEl = container;
      this.highlightEl = highlight;
      this.bannerEl = banner;
    }

    buildSelector(el) {
      if (!el || !(el instanceof Element)) return '';

      const testId = el.getAttribute('data-testid');
      if (testId) return `[data-testid="${CSS.escape(testId)}"]`;

      if (el.id && !/\d{5,}/.test(el.id)) {
        return `#${CSS.escape(el.id)}`;
      }

      const path = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && cur !== document.body && depth < 4) {
        let seg = cur.tagName.toLowerCase();
        if (cur.id && !/\d{5,}/.test(cur.id)) {
          seg = `#${CSS.escape(cur.id)}`;
          path.unshift(seg);
          break;
        }
        const classes = Array.from(cur.classList || [])
          .filter((c) => c && c.length < 32 && !/^[a-z]{1,2}-[0-9a-f]{5,}$/i.test(c) && !/active|hover|focus/i.test(c))
          .slice(0, 2);
        if (classes.length > 0) {
          seg += '.' + classes.map((c) => CSS.escape(c)).join('.');
        } else if (cur.getAttribute('data-role')) {
          seg += `[data-role="${CSS.escape(cur.getAttribute('data-role'))}"]`;
        } else if (cur.tagName === 'INPUT' && cur.type) {
          seg += `[type="${CSS.escape(cur.type)}"]`;
        }
        path.unshift(seg);

        const joined = path.join(' > ');
        try {
          if (document.querySelectorAll(joined).length === 1) {
            return joined;
          }
        } catch (_err) {
          // continue
        }
        cur = cur.parentElement;
        depth += 1;
      }

      return path.join(' > ');
    }

    handleMouseMove(evt) {
      if (!this.active) return;
      const target = evt.target;
      if (!target || !(target instanceof Element)) return;
      if (target.closest('#mt-plugin-picker-root')) return;

      this.lastHovered = target;
      const rect = target.getBoundingClientRect();
      this.highlightEl.style.display = 'block';
      this.highlightEl.style.left = `${rect.left}px`;
      this.highlightEl.style.top = `${rect.top}px`;
      this.highlightEl.style.width = `${rect.width}px`;
      this.highlightEl.style.height = `${rect.height}px`;

      const preview = document.getElementById('mt-picker-preview');
      if (preview) {
        const sel = this.buildSelector(target);
        let count = 0;
        try {
          count = document.querySelectorAll(sel).length;
        } catch (_err) {
          count = 0;
        }
        preview.textContent = `${sel} (匹配 ${count} 处)`;
      }
    }

    async handleClick(evt) {
      if (!this.active) return;
      const target = evt.target;
      if (target && target.closest && target.closest('#mt-plugin-picker-root')) return;

      evt.preventDefault();
      evt.stopPropagation();

      const el = target instanceof Element ? target : this.lastHovered;
      if (!el) return;

      const selector = this.buildSelector(el);
      const field = this.currentField;
      this.stop();

      const data = await storageGet([STORAGE_KEYS.SELECTORS]);
      const current = Object.assign({}, data[STORAGE_KEYS.SELECTORS] || {});
      current[field] = selector;
      await storageSet({ [STORAGE_KEYS.SELECTORS]: current });

      if (typeof this.onUpdateSelectors === 'function') {
        this.onUpdateSelectors(current);
      }

      this.showToast(`已绑定「${FIELD_LABELS[field] || field}」: ${selector}`);
      chrome.runtime.sendMessage({
        type: MESSAGE_TYPES.ELEMENT_PICKED,
        field,
        selector
      }).catch(() => {});
    }

    handleKeyDown(evt) {
      if (!this.active) return;
      if (evt.key === 'Escape') {
        evt.preventDefault();
        evt.stopPropagation();
        this.stop();
        chrome.runtime.sendMessage({ type: MESSAGE_TYPES.PICKER_CANCELLED }).catch(() => {});
      }
    }

    showToast(message) {
      const toast = document.createElement('div');
      toast.textContent = message;
      toast.style.cssText =
        'position:fixed;bottom:24px;right:24px;z-index:2147483647;background:#065f46;color:#fff;padding:10px 16px;border-radius:8px;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,0.25);';
      document.documentElement.appendChild(toast);
      setTimeout(() => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 3000);
    }
  }

  MT.VisualElementPicker = VisualElementPicker;
})(typeof globalThis !== 'undefined' ? globalThis : self);
