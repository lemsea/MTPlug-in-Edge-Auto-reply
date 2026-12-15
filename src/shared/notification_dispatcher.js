(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const { MESSAGE_TYPES } = MT.CONSTANTS;

  /**
   * Phase 2 forward-compatible NotificationDispatcher interface (PRD Section 8.3).
   * In Phase 1, dispatches structured events to the Service Worker so Phase 2
   * WeCom Webhook / PushPlus / WxPusher channels can subscribe without altering
   * the core monitoring or reply engine.
   */
  const NotificationDispatcher = {
    async emit(eventName, payload) {
      const event = {
        eventName,
        timestamp: Date.now(),
        payload: payload || {}
      };
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage) {
          return await chrome.runtime.sendMessage({
            type: MESSAGE_TYPES.DISPATCH_NOTIFY_EVENT,
            event
          });
        }
      } catch (_err) {
        return { ok: false, deferred: true };
      }
      return { ok: true, localOnly: true };
    },

    onNewInquiry(payload) {
      return this.emit('onNewInquiry', payload);
    },

    onKeywordMatch(payload) {
      return this.emit('onKeywordMatch', payload);
    },

    onFollowUp(payload) {
      return this.emit('onFollowUp', payload);
    },

    onCriticalAlert(payload) {
      return this.emit('onCriticalAlert', payload);
    }
  };

  MT.NotificationDispatcher = NotificationDispatcher;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NotificationDispatcher;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
