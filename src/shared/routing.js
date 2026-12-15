(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const { parseHHMM, randomInt } = MT.UTILS;

  /**
   * Convert JS Date.getDay() (0=Sun..6=Sat) to ISO weekday (1=Mon..7=Sun).
   */
  function getIsoWeekday(date) {
    const day = date.getDay();
    return day === 0 ? 7 : day;
  }

  /**
   * Check whether a Date falls inside a timeRule, including cross-day slots (e.g. 18:00 ~ 09:00).
   */
  function isTimeInRule(rule, now = new Date()) {
    if (!rule || !rule.enabled) return false;
    const startMin = parseHHMM(rule.startTime);
    const endMin = parseHHMM(rule.endTime);
    if (startMin === null || endMin === null) return false;

    const nowMin = now.getHours() * 60 + now.getMinutes();
    const weekdays = Array.isArray(rule.weekdays) && rule.weekdays.length > 0
      ? rule.weekdays
      : [1, 2, 3, 4, 5, 6, 7];

    const todayIso = getIsoWeekday(now);

    if (startMin === endMin) {
      return weekdays.includes(todayIso);
    }

    if (startMin < endMin) {
      return weekdays.includes(todayIso) && nowMin >= startMin && nowMin < endMin;
    }

    // Cross-day window (e.g., 18:00 ~ 09:00):
    // - Pre-midnight portion [startMin, 1440) belongs to today's weekday
    // - Post-midnight portion [0, endMin) belongs to yesterday's weekday
    if (nowMin >= startMin) {
      return weekdays.includes(todayIso);
    }
    if (nowMin < endMin) {
      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      return weekdays.includes(getIsoWeekday(yesterday));
    }
    return false;
  }

  function matchTimeRule(timeRules, now = new Date()) {
    const list = Array.isArray(timeRules) ? timeRules : [];
    for (let i = 0; i < list.length; i += 1) {
      if (isTimeInRule(list[i], now)) {
        return list[i];
      }
    }
    return null;
  }

  function hasRemainingQuota(w) {
    if (!w || !w.enabled) return false;
    const limit = Number(w.dailyLimit);
    if (!Number.isFinite(limit) || limit <= 0) return true;
    return Number(w.todayCount || 0) < limit;
  }

  /**
   * Select an available WeChat account for the current time rule.
   * Returns { ok, account, rule, nextRoundRobinMap, reason }.
   */
  function selectWechatAccount({
    wechatPool = [],
    timeRules = [],
    settings = {},
    roundRobinIndexMap = {},
    now = new Date()
  }) {
    const rule = matchTimeRule(timeRules, now);
    const nextMap = Object.assign({}, roundRobinIndexMap || {});

    if (!rule) {
      if (settings.unmatchedTimeBehavior === 'fallback_wechat' && settings.fallbackWechatId) {
        const fb = wechatPool.find((w) => w.id === settings.fallbackWechatId && hasRemainingQuota(w));
        if (fb) {
          return { ok: true, account: fb, rule: null, nextRoundRobinMap: nextMap, isFallback: true };
        }
      }
      return { ok: false, reason: 'unmatched_time', rule: null, nextRoundRobinMap: nextMap };
    }

    const boundIds = Array.isArray(rule.wechatIds) ? rule.wechatIds : [];
    const boundEnabled = boundIds
      .map((id) => wechatPool.find((w) => w.id === id))
      .filter((w) => w && w.enabled);

    if (boundEnabled.length === 0) {
      if (settings.unmatchedTimeBehavior === 'fallback_wechat' && settings.fallbackWechatId) {
        const fb = wechatPool.find((w) => w.id === settings.fallbackWechatId && hasRemainingQuota(w));
        if (fb) {
          return { ok: true, account: fb, rule, nextRoundRobinMap: nextMap, isFallback: true };
        }
      }
      return { ok: false, reason: 'no_bound_wechat', rule, nextRoundRobinMap: nextMap, boundDetails: '' };
    }

    const available = boundEnabled.filter((w) => hasRemainingQuota(w));

    if (available.length === 0) {
      if (settings.unmatchedTimeBehavior === 'fallback_wechat' && settings.fallbackWechatId) {
        const fb = wechatPool.find((w) => w.id === settings.fallbackWechatId && hasRemainingQuota(w));
        if (fb) {
          return { ok: true, account: fb, rule, nextRoundRobinMap: nextMap, isFallback: true };
        }
      }
      const boundDetails = boundEnabled
        .map((w) => `${w.remark || w.wechatId || w.id}(${Number(w.todayCount || 0)}/${Number(w.dailyLimit || 0)})`)
        .join('、');
      return { ok: false, reason: 'quota_exhausted', rule, nextRoundRobinMap: nextMap, boundDetails };
    }

    const strategy = rule.allocationStrategy || 'round_robin';
    let chosen = available[0];

    if (strategy === 'random') {
      chosen = available[randomInt(0, available.length - 1)];
    } else if (strategy === 'quota_priority') {
      chosen = available.slice().sort((a, b) => {
        const limitA = Number(a.dailyLimit) <= 0 ? 1e9 : Number(a.dailyLimit);
        const limitB = Number(b.dailyLimit) <= 0 ? 1e9 : Number(b.dailyLimit);
        const remA = limitA - Number(a.todayCount || 0);
        const remB = limitB - Number(b.todayCount || 0);
        return remB - remA;
      })[0];
    } else {
      const prevIdx = Number.isInteger(nextMap[rule.id]) ? nextMap[rule.id] : -1;
      const nextIdx = (prevIdx + 1) % available.length;
      chosen = available[nextIdx];
      nextMap[rule.id] = nextIdx;
    }

    return { ok: true, account: chosen, rule, nextRoundRobinMap: nextMap, isFallback: false };
  }

  function matchKeywordRule(keywordRules, messageText) {
    const text = String(messageText || '').trim();
    if (!text) return null;
    const rules = Array.isArray(keywordRules) ? keywordRules : [];
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      if (!rule || !rule.enabled || !rule.replyText) continue;
      const keywords = (Array.isArray(rule.keywords) ? rule.keywords : [])
        .map((k) => String(k || '').trim())
        .filter(Boolean);
      if (keywords.length === 0) continue;

      const hit =
        rule.matchMode === 'exact'
          ? keywords.some((kw) => text === kw)
          : keywords.some((kw) => text.includes(kw));
      if (hit) return rule;
    }
    return null;
  }

  MT.ROUTING = {
    getIsoWeekday,
    isTimeInRule,
    matchTimeRule,
    selectWechatAccount,
    matchKeywordRule
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = MT.ROUTING;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
