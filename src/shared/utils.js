(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});

  function clampDelayRange(rangeOrMin, maxMs) {
    let min = 1000;
    let max = 3000;
    if (Array.isArray(rangeOrMin)) {
      min = Number(rangeOrMin[0]);
      max = Number(rangeOrMin[1]);
    } else if (typeof rangeOrMin === 'number') {
      min = Number(rangeOrMin);
      max = typeof maxMs === 'number' ? Number(maxMs) : min;
    }
    if (!Number.isFinite(min) || min < 1000) min = 1000;
    if (!Number.isFinite(max) || max < min) max = Math.max(min, 3000);
    return [Math.round(min), Math.round(max)];
  }

  /**
   * Uniform random integer in [min, max] (inclusive). Safe for array indexing [0, n-1].
   */
  function randomInt(min, max) {
    const lo = Math.ceil(Number(min));
    const hi = Math.floor(Number(max));
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return Number.isFinite(lo) ? lo : 0;
    const span = hi - lo + 1;
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return lo + (buf[0] % span);
    }
    return lo + Math.floor(Math.random() * span);
  }

  /**
   * Generate a random integer delay in milliseconds within [min, max] (default 1000~3000ms).
   * Avoids fixed 1000ms intervals by sampling uniformly across the full range.
   */
  function randomDelayMs(rangeOrMin = 1000, maxMs = 3000) {
    const [min, max] = clampDelayRange(rangeOrMin, maxMs);
    return randomInt(min, max);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function randomDelay(rangeOrMin = 1000, maxMs = 3000) {
    const ms = randomDelayMs(rangeOrMin, maxMs);
    await sleep(ms);
    return ms;
  }

  function getTodayDateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseHHMM(hhmm) {
    if (typeof hhmm !== 'string') return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  }

  function formatTime(ts) {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function formatCountdown(targetTs, now = Date.now()) {
    const diffSec = Math.max(0, Math.floor((targetTs - now) / 1000));
    const min = String(Math.floor(diffSec / 60)).padStart(2, '0');
    const sec = String(diffSec % 60).padStart(2, '0');
    return `${min}:${sec}`;
  }

  /**
   * FNV-1a 32-bit hash safe for Unicode strings (no btoa Latin1 limitations).
   */
  function hashFingerprint(customerId, msgText, extra = '') {
    const raw = `${String(customerId || '')}::${String(msgText || '').trim()}::${String(extra || '')}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return `fp_${(hash >>> 0).toString(16).padStart(8, '0')}`;
  }

  function pickNonRepeatingTemplate(templates, lastUsedText) {
    const list = (Array.isArray(templates) ? templates : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean);
    if (list.length === 0) return '';
    if (list.length === 1) return list[0];

    const candidates = list.filter((t) => t !== lastUsedText);
    const pool = candidates.length > 0 ? candidates : list;
    const idx = randomInt(0, pool.length - 1);
    return pool[idx];
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function isTargetMeituanUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (/^https:\/\/([a-z0-9-]+\.)*(meituan\.com|dianping\.com)(\/|$)/i.test(url)) {
      return true;
    }
    return /^(chrome-extension|file|http):\/\/.*\/mock-kaidianbao\.html(\?|#|$)/i.test(url);
  }

  MT.UTILS = {
    clampDelayRange,
    randomInt,
    randomDelayMs,
    sleep,
    randomDelay,
    getTodayDateKey,
    parseHHMM,
    formatTime,
    formatCountdown,
    hashFingerprint,
    pickNonRepeatingTemplate,
    escapeHtml,
    deepClone,
    isTargetMeituanUrl
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = MT.UTILS;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
