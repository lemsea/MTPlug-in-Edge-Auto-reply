(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const { sleep, hashFingerprint } = MT.UTILS;

  class DomAdapter {
    constructor(selectors) {
      this.selectors = Object.assign({}, selectors || {});
      this.isPluginTyping = false;
      this.lastHumanInputAt = 0;
      this._boundListeners = false;
      this.bindHumanActivityListeners();
    }

    updateSelectors(selectors) {
      this.selectors = Object.assign({}, selectors || {});
    }

    bindHumanActivityListeners() {
      if (this._boundListeners || typeof document === 'undefined') return;
      this._boundListeners = true;

      const onUserActivity = (evt) => {
        if (this.isPluginTyping) return;
        const target = evt && evt.target;
        if (!target || !(target instanceof Element)) return;
        if (target.closest && target.closest('#mt-plugin-picker-root')) return;

        const isEditable =
          target.tagName === 'TEXTAREA' ||
          (target.tagName === 'INPUT' && target.type !== 'file') ||
          target.isContentEditable ||
          this.matchesSelectorList(target, this.selectors.chatInput);

        if (isEditable) {
          this.lastHumanInputAt = Date.now();
        }
      };

      document.addEventListener('keydown', onUserActivity, true);
      document.addEventListener('input', onUserActivity, true);
      document.addEventListener('compositionstart', onUserActivity, true);
      document.addEventListener('paste', onUserActivity, true);
    }

    splitSelectors(selectorStr) {
      if (!selectorStr || typeof selectorStr !== 'string') return [];
      return selectorStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }

    matchesSelectorList(el, selectorStr) {
      if (!el || typeof el.matches !== 'function') return false;
      const parts = this.splitSelectors(selectorStr);
      for (let i = 0; i < parts.length; i += 1) {
        try {
          if (el.matches(parts[i])) return true;
        } catch (_err) {
          // Ignore invalid selector fragment
        }
      }
      return false;
    }

    isDefinitelyHidden(el) {
      if (!el || typeof el !== 'object') return true;
      if (el.hidden) return true;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function' && typeof Element !== 'undefined' && el instanceof Element) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return true;
        }
      } else if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden' || el.style.opacity === '0')) {
        return true;
      }
      return false;
    }

    isElementVisible(el) {
      if (!el || !(el instanceof Element)) return false;
      if (this.isDefinitelyHidden(el)) return false;
      const rects = el.getClientRects();
      return rects && rects.length > 0;
    }

    queryFirstVisible(selectorStr, scope = document) {
      const candidates = this.queryAll(selectorStr, scope);
      for (let i = 0; i < candidates.length; i += 1) {
        if (this.isElementVisible(candidates[i])) return candidates[i];
      }
      return null;
    }

    queryAll(selectorStr, scope = document) {
      const rootNode = scope || document;
      const parts = this.splitSelectors(selectorStr);
      const seen = new Set();
      const results = [];
      for (let i = 0; i < parts.length; i += 1) {
        try {
          const list = rootNode.querySelectorAll(parts[i]);
          for (let j = 0; j < list.length; j += 1) {
            if (!seen.has(list[j])) {
              seen.add(list[j]);
              results.push(list[j]);
            }
          }
        } catch (_err) {
          // Ignore invalid selector fragment
        }
      }
      return results;
    }

    queryFirst(selectorStr, scope = document, requireVisible = true) {
      const candidates = this.queryAll(selectorStr, scope);
      if (!requireVisible) return candidates[0] || null;
      for (let i = 0; i < candidates.length; i += 1) {
        if (this.isElementVisible(candidates[i])) return candidates[i];
      }
      return candidates[0] || null;
    }

    getChatInput() {
      const el = this.queryFirst(this.selectors.chatInput, document, true);
      if (el) return el;
      const fallback = MT.CONSTANTS && MT.CONSTANTS.DEFAULT_SELECTORS && MT.CONSTANTS.DEFAULT_SELECTORS.chatInput;
      return fallback && fallback !== this.selectors.chatInput
        ? this.queryFirst(fallback, document, true)
        : null;
    }

    hasConversationView() {
      if (this.getChatInput()) return true;
      const msgContainer = this.queryFirst(this.selectors.messageListContainer, document, false);
      if (msgContainer) return true;
      const fallback = MT.CONSTANTS && MT.CONSTANTS.DEFAULT_SELECTORS && MT.CONSTANTS.DEFAULT_SELECTORS.messageListContainer;
      return Boolean(fallback && this.queryFirst(fallback, document, false));
    }

    hasSessionPanel() {
      const strictPanel = this.queryFirst(
        '#session-list-panel, [class*="style-module_sessionList_"], [data-testid="session-list"], [data-conversation-id], [class*="style-module_sessionItemWrapper_"]',
        document,
        true
      );
      if (strictPanel) return true;
      const hasIframes = Boolean(document.querySelector && document.querySelector('iframe'));
      if (hasIframes) return false;
      const customPanel = this.queryFirst(this.selectors.sessionListContainer, document, true);
      if (customPanel) return true;
      return Boolean(this.queryFirst(this.selectors.sessionItem, document, true));
    }

    hasIMWorkbench() {
      return this.hasConversationView() || this.hasSessionPanel();
    }

    getInputText(el) {
      if (!el) return '';
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        return String(el.value || '');
      }
      return String(el.innerText || el.textContent || '');
    }

    hasUnsentUserText() {
      if (this.isPluginTyping) return false;
      const input = this.getChatInput();
      if (!input) return false;
      return this.getInputText(input).trim().length > 0;
    }

    isHumanBusy(idleSeconds = 10) {
      if (this.hasUnsentUserText()) return { busy: true, reason: '输入框存在未发送文本' };
      const elapsed = Date.now() - this.lastHumanInputAt;
      if (this.lastHumanInputAt > 0 && elapsed < Number(idleSeconds || 10) * 1000) {
        return { busy: true, reason: '人工刚刚正在输入' };
      }
      return { busy: false, reason: '' };
    }

    getVisiblePageTextSample() {
      if (!document.body) return '';
      return String(document.body.innerText || '').slice(0, 6000);
    }

    detectLoginRequired(loginKeywords = []) {
      const url = location.href || '';
      if (/passport\.meituan\.com|\/login|account\.meituan\.com|sso\./i.test(url)) {
        return { detected: true, reason: 'URL 跳转至登录页' };
      }
      const text = this.getVisiblePageTextSample();
      for (let i = 0; i < loginKeywords.length; i += 1) {
        const kw = String(loginKeywords[i] || '').trim();
        if (kw && text.includes(kw)) {
          // Ensure there is no active chat input or it's an explicit login prompt
          const hasChat = Boolean(this.getChatInput());
          if (!hasChat || /登录已过期|请先登录|扫码登录/.test(kw)) {
            return { detected: true, reason: `页面命中登录关键词「${kw}」` };
          }
        }
      }
      return { detected: false, reason: '' };
    }

    detectDisconnectText(disconnectKeywords = []) {
      const text = this.getVisiblePageTextSample();
      for (let i = 0; i < disconnectKeywords.length; i += 1) {
        const kw = String(disconnectKeywords[i] || '').trim();
        if (kw && text.includes(kw)) {
          return { detected: true, keyword: kw };
        }
      }
      return { detected: false, keyword: '' };
    }

    detectRiskWarning(riskKeywords = []) {
      // 1. Check transient toast/alert popups only (not historical chat messages)
      const toastEls = this.queryAll('[role="alert"], .roo-message, .ant-message, .toast, [class*="toast"]');
      for (let t = 0; t < toastEls.length; t += 1) {
        if (!this.isElementVisible(toastEls[t])) continue;
        const txt = String(toastEls[t].innerText || toastEls[t].textContent || '').trim();
        for (let i = 0; i < riskKeywords.length; i += 1) {
          const kw = String(riskKeywords[i] || '').trim();
          if (kw && txt.includes(kw)) {
            return { detected: true, keyword: kw };
          }
        }
      }

      // 2. Check only the newest merchant message bubble (ignore old historical warnings)
      const info = this.getActiveCustomerInfo();
      const msgs = this.getMessages(info.customerId).filter((m) => m.role === 'merchant');
      const newestMerchant = msgs[msgs.length - 1];
      if (newestMerchant && newestMerchant.element) {
        const bubbleText = String(newestMerchant.element.innerText || newestMerchant.element.textContent || '');
        for (let i = 0; i < riskKeywords.length; i += 1) {
          const kw = String(riskKeywords[i] || '').trim();
          if (kw && bubbleText.includes(kw)) {
            return { detected: true, keyword: kw };
          }
        }
      }

      return { detected: false, keyword: '' };
    }

    getActiveCustomerInfo() {
      const nameEl = this.queryFirst(this.selectors.activeSessionName, document, true);
      const rawName = nameEl ? String(nameEl.innerText || nameEl.textContent || '').trim() : '';
      const activeSession = this.queryAll(this.selectors.sessionItem).find(
        (el) =>
          el.classList.contains('active') ||
          el.getAttribute('aria-selected') === 'true' ||
          /sessionItemActive/i.test(String(el.className || '')) ||
          Boolean(el.querySelector('[class*="sessionItemActive"]'))
      );

      let customerId = '';
      if (activeSession) {
        const convWrapper = activeSession.closest ? activeSession.closest('[data-conversation-id]') : null;
        customerId =
          activeSession.getAttribute('data-conversation-id') ||
          (convWrapper && convWrapper.getAttribute('data-conversation-id')) ||
          activeSession.getAttribute('data-customer-id') ||
          activeSession.getAttribute('data-session-id') ||
          activeSession.getAttribute('data-id') ||
          '';
      }

      let customerName = rawName;
      if (!customerName && activeSession) {
        const sNameEl = this.queryFirst(this.selectors.sessionName, activeSession, false);
        customerName = sNameEl ? String(sNameEl.innerText || sNameEl.textContent || '').trim() : '';
      }

      if (!customerName) {
        customerName = '当前咨询客户';
      }
      if (!customerId) {
        customerId = `cust_${hashFingerprint(customerName, '', '')}`;
      }

      return { customerId, customerName };
    }

    classifyMessageElement(el) {
      if (this.matchesSelectorList(el, this.selectors.systemMessageItem)) return 'system';
      if (this.matchesSelectorList(el, this.selectors.merchantMessageItem)) return 'merchant';
      if (this.matchesSelectorList(el, this.selectors.customerMessageItem)) return 'customer';

      // Meituan Kaidianbao / Dianping IM inner wrapper detection
      if (el.querySelector && el.querySelector('.im-card_message-tips-container, .im-card_timestamp-message')) {
        if (!el.querySelector('.im-card_message-cell-container')) return 'system';
      }
      if (el.querySelector && el.querySelector('.right-message')) return 'merchant';
      if (el.querySelector && el.querySelector('.left-message')) return 'customer';

      const roleAttr = (el.getAttribute('data-role') || el.getAttribute('data-sender') || '').toLowerCase();
      if (roleAttr.includes('system')) return 'system';
      if (roleAttr.includes('merchant') || roleAttr.includes('self') || roleAttr.includes('agent')) {
        return 'merchant';
      }
      if (roleAttr.includes('customer') || roleAttr.includes('buyer') || roleAttr.includes('user')) {
        return 'customer';
      }

      const cls = String(el.className || '').toLowerCase();
      if (cls.includes('system') || cls.includes('notice')) return 'system';
      if (cls.includes('right') || cls.includes('self') || cls.includes('merchant') || cls.includes('outgoing')) {
        return 'merchant';
      }
      if (cls.includes('left') || cls.includes('customer') || cls.includes('incoming')) {
        return 'customer';
      }

      return 'unknown';
    }

    isReverseOrderedList(container, items) {
      if (container && container !== document) {
        const dir = window.getComputedStyle(container).flexDirection;
        if (dir === 'column-reverse') return true;
      }
      if (items && items.length > 0 && items[0].parentElement) {
        const pDir = window.getComputedStyle(items[0].parentElement).flexDirection;
        if (pDir === 'column-reverse') return true;
      }
      return false;
    }

    getMessages(customerId) {
      let container = this.queryFirst(this.selectors.messageListContainer, document, true);
      if (!container && MT.CONSTANTS && MT.CONSTANTS.DEFAULT_SELECTORS) {
        container = this.queryFirst(MT.CONSTANTS.DEFAULT_SELECTORS.messageListContainer, document, true);
      }
      container = container || document;

      let items = this.queryAll(this.selectors.messageItem, container);
      if (items.length === 0 && MT.CONSTANTS && MT.CONSTANTS.DEFAULT_SELECTORS) {
        items = this.queryAll(MT.CONSTANTS.DEFAULT_SELECTORS.messageItem, container);
      }
      if (this.isReverseOrderedList(container, items)) {
        items = items.slice().reverse();
      }
      const occurrenceCounter = new Map();
      const parsed = [];

      for (let i = 0; i < items.length; i += 1) {
        const el = items[i];
        const role = this.classifyMessageElement(el);
        const textEl = this.queryFirst(this.selectors.messageText, el, false);
        let rawText = textEl
          ? String(textEl.innerText || textEl.textContent || '').trim()
          : String(el.innerText || el.textContent || '').trim();
        if (!rawText && el.querySelector && el.querySelector('img, video, audio, [data-card-content]')) {
          rawText = '[图片/媒体消息]';
        }
        const timeEl = this.queryFirst(this.selectors.messageTime, el, false);
        const timeText = timeEl ? String(timeEl.innerText || timeEl.textContent || '').trim() : '';

        const explicitId =
          el.getAttribute('data-msg-id') ||
          el.getAttribute('data-message-id') ||
          el.getAttribute('id') ||
          '';

        const countKey = `${role}::${rawText}::${timeText}`;
        const occ = (occurrenceCounter.get(countKey) || 0) + 1;
        occurrenceCounter.set(countKey, occ);

        const uniqueSuffix = explicitId || `${timeText}#${occ}`;
        const fingerprint = hashFingerprint(customerId, rawText, uniqueSuffix);

        parsed.push({
          index: i,
          role,
          text: rawText,
          timeText,
          explicitId,
          fingerprint,
          element: el
        });
      }

      return parsed;
    }

    getUnreadSessions() {
      const container = this.queryFirst(this.selectors.sessionListContainer, document, true) || document;
      const sessions = this.queryAll(this.selectors.sessionItem, container);
      const unread = [];

      for (let i = 0; i < sessions.length; i += 1) {
        const item = sessions[i];
        if (this.isDefinitelyHidden(item)) continue;

        const badgeSelector = `${this.selectors.unreadBadge}, [class*="roo-badge-dot"], [class*="mtd-badge-dot"], [class*="roo-badge-count"], [class*="mtd-badge-text"]`;
        const badges = this.queryAll(badgeSelector, item);
        let hasUnread = false;
        let badgeText = '';

        for (let b = 0; b < badges.length; b += 1) {
          const badge = badges[b];
          if (this.isDefinitelyHidden(badge)) continue;
          if (typeof Element !== 'undefined' && badge instanceof Element && !this.isElementVisible(badge)) {
            continue;
          }
          const badgeCls = String(badge.className || '');
          if (/Gray|hidden|muted|doNotDisturb|finished/i.test(badgeCls)) continue;
          const rawTxt = String(badge.innerText || badge.textContent || '').trim();
          const num = Number(rawTxt);
          if (rawTxt === '' || /^\d+\+?$/.test(rawTxt) || (!Number.isNaN(num) && num > 0)) {
            if (!Number.isNaN(num) && num <= 0 && rawTxt !== '') continue;
            hasUnread = true;
            badgeText = rawTxt;
            break;
          }
        }

        const prefixEl = this.queryFirst('[class*="summaryPrefix"], [class*="summaryText"]', item, false);
        const prefixText = prefixEl ? String(prefixEl.innerText || prefixEl.textContent || '').trim() : '';
        if (!hasUnread && /^\[?\s*未读\s*\]?[:：]?/i.test(prefixText)) {
          hasUnread = true;
          badgeText = '未读';
        }

        // Also detect sessions under an "Unreplied / 待回复 / 未回复" group in Meituan IM
        if (!hasUnread && item.closest) {
          const group = item.closest('[class*="sessionGroup"]');
          if (group) {
            const header = group.querySelector('[class*="groupHeader"]');
            const headerText = header ? String(header.innerText || header.textContent || '') : '';
            if (/待回复|未回复|新咨询|未读/.test(headerText) || group.querySelector('[id*="UNREPLIED"], [id*="WAITING"]')) {
              hasUnread = true;
              badgeText = '待回复';
            }
          }
        }

        if (!hasUnread) continue;

        const convWrapper = item.closest ? item.closest('[data-conversation-id]') : null;
        const conversationId =
          item.getAttribute('data-conversation-id') ||
          (convWrapper && convWrapper.getAttribute('data-conversation-id')) ||
          item.getAttribute('data-customer-id') ||
          item.getAttribute('data-session-id') ||
          item.getAttribute('data-id') ||
          '';
        const nameEl = this.queryFirst(this.selectors.sessionName, item, false);
        const name = nameEl ? String(nameEl.innerText || nameEl.textContent || '').trim() : `会话${i + 1}`;
        const summaryEl = this.queryFirst('[class*="summaryText"], [class*="sessionRow2"]', item, false);
        const summaryText = summaryEl ? String(summaryEl.innerText || summaryEl.textContent || '').trim() : '';
        const sessionKey = conversationId || `name:${name}`;
        const isActive =
          item.classList.contains('active') ||
          item.getAttribute('aria-selected') === 'true' ||
          /sessionItemActive/i.test(String(item.className || '')) ||
          Boolean(item.querySelector('[class*="sessionItemActive"]'));

        unread.push({
          element: item,
          conversationId,
          sessionKey,
          name,
          badgeText,
          summaryText,
          isActive
        });
      }
      return unread;
    }

    scrollToBottomIfNewMessageBubble() {
      const bubble = this.queryFirstVisible(
        '[class*="style-module_newMessageBubble_"], [class*="newMessageBubble"]',
        document
      );
      if (bubble) {
        try {
          bubble.click();
          return true;
        } catch (_err) {
          return false;
        }
      }
      return false;
    }

    clickSessionElement(item) {
      if (!item) return false;
      const target =
        (item.querySelector && item.querySelector('[class*="style-module_sessionItem_"]')) || item;
      try {
        if (typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'nearest' });
        }
      } catch (_err) {
        // ignore if unsupported
      }
      try {
        if (typeof MouseEvent === 'function' && typeof target.dispatchEvent === 'function') {
          target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        }
      } catch (_err) {
        // ignore
      }
      if (typeof target.click === 'function') {
        target.click();
        return true;
      }
      if (typeof target.dispatchEvent === 'function') {
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
      return true;
    }

    async setInputValue(el, text) {
      if (!el) throw new Error('未找到聊天输入框');
      el.focus();

      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const proto =
          el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, text);
        } else {
          el.value = text;
        }
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }

      // contenteditable element
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }

      let inserted = false;
      try {
        inserted = document.execCommand('insertText', false, text);
      } catch (_err) {
        inserted = false;
      }
      if (!inserted) {
        el.innerText = text;
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text })
        );
      }
    }

    async sendTextMessage(text) {
      const input = this.getChatInput();
      if (!input) {
        throw new Error('未找到聊天输入框，请通过「元素点选器」重新绑定输入框');
      }

      this.isPluginTyping = true;
      try {
        await this.setInputValue(input, text);

        // Wait briefly for React/Vue controlled state to enable the Send button
        let sendBtn = null;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          await sleep(60);
          sendBtn = this.queryFirst(this.selectors.sendButton, document, true);
          if (sendBtn && !sendBtn.disabled && !sendBtn.classList.contains('disabled')) {
            break;
          }
        }

        if (sendBtn && !sendBtn.disabled && !sendBtn.classList.contains('disabled')) {
          sendBtn.click();
        } else {
          input.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true
            })
          );
          input.dispatchEvent(
            new KeyboardEvent('keyup', {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true
            })
          );
        }
        await sleep(120);
        return { ok: true };
      } finally {
        this.isPluginTyping = false;
      }
    }

    dataUrlToFile(dataUrl, fileName = 'wechat_qr.png', mimeType = 'image/png') {
      const parts = String(dataUrl || '').split(',');
      if (parts.length < 2) throw new Error('无效的二维码图片数据');
      const mimeMatch = /data:([^;]+);/.exec(parts[0]);
      const finalMime = (mimeMatch && mimeMatch[1]) || mimeType;
      const binary = atob(parts[1]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new File([bytes], fileName, { type: finalMime });
    }

    async clickConfirmIfPresent() {
      const fallbackSelector =
        MT.CONSTANTS &&
        MT.CONSTANTS.DEFAULT_SELECTORS &&
        MT.CONSTANTS.DEFAULT_SELECTORS.imageConfirmButton;

      for (let attempt = 0; attempt < 12; attempt += 1) {
        await sleep(200);
        let confirmBtn = this.queryFirst(this.selectors.imageConfirmButton, document, true);
        if (!confirmBtn && fallbackSelector && fallbackSelector !== this.selectors.imageConfirmButton) {
          confirmBtn = this.queryFirst(fallbackSelector, document, true);
        }

        if (confirmBtn && !confirmBtn.disabled && !confirmBtn.classList.contains('disabled')) {
          confirmBtn.click();
          await sleep(260);

          // If Meituan's confirm modal is still open after click, send Enter as backup ("Esc取消，Enter发送")
          const modalStillOpen = this.queryFirst('.confirm-send-image-modal, .roo-modal-dialog', document, true);
          if (modalStillOpen) {
            const modalRoot = modalStillOpen.closest('.roo-modal') || modalStillOpen;
            modalRoot.focus && modalRoot.focus();
            modalRoot.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'Enter',
                code: 'Enter',
                keyCode: 13,
                which: 13,
                bubbles: true,
                cancelable: true
              })
            );
            await sleep(200);
          }
          return true;
        }
      }
      return false;
    }

    async sendImageMessage(qrRecord) {
      if (!qrRecord || !qrRecord.dataUrl) {
        return { ok: false, error: '未配置或未上传二维码图片' };
      }

      let file;
      try {
        file = this.dataUrlToFile(
          qrRecord.dataUrl,
          qrRecord.fileName || 'wechat_qr.png',
          qrRecord.mimeType || 'image/png'
        );
      } catch (err) {
        return { ok: false, error: err.message };
      }

      // Method 1: File input DataTransfer injection
      const fileInput = this.queryFirst(this.selectors.imageFileInput, document, false);
      if (fileInput) {
        try {
          try {
            fileInput.value = '';
          } catch (_e) {
            // ignore read-only reset issues
          }
          const dt = new DataTransfer();
          dt.items.add(file);
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await this.clickConfirmIfPresent();
          return { ok: true, method: 'file_input' };
        } catch (_err) {
          // Fall through to clipboard paste
        }
      }

      // Method 2: Clipboard paste fallback
      const input = this.getChatInput();
      if (input) {
        try {
          input.focus();
          const dt = new DataTransfer();
          dt.items.add(file);
          const pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt
          });
          input.dispatchEvent(pasteEvt);
          await this.clickConfirmIfPresent();
          return { ok: true, method: 'clipboard_paste' };
        } catch (err) {
          return { ok: false, error: `图片粘贴失败: ${err.message}` };
        }
      }

      return { ok: false, error: '未找到图片上传控件或聊天输入框' };
    }
  }

  MT.DomAdapter = DomAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : self);
