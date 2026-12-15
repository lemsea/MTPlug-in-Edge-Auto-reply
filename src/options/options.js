(function () {
  'use strict';

  const {
    STORAGE_KEYS,
    MESSAGE_TYPES,
    SEND_MODES,
    DEFAULT_SELECTORS
  } = globalThis.MTPlugin.CONSTANTS;
  const { deepClone, escapeHtml } = globalThis.MTPlugin.UTILS;
  const { saveQrImage, getQrImage, deleteQrImage } = globalThis.MTPlugin.IDB;
  const { ensureInitialized, storageGet, storageSet } = globalThis.MTPlugin.STORAGE;

  let draftState = null;

  const SELECTOR_META = [
    ['sessionListContainer', '会话列表容器'],
    ['sessionItem', '单个会话项'],
    ['unreadBadge', '未读角标'],
    ['sessionName', '会话客户名称'],
    ['activeSessionName', '当前聊天客户标题'],
    ['messageListContainer', '消息列表容器'],
    ['messageItem', '单条消息气泡'],
    ['customerMessageItem', '客户消息气泡'],
    ['merchantMessageItem', '商家回复气泡'],
    ['systemMessageItem', '系统消息'],
    ['messageText', '消息正文文本'],
    ['messageTime', '消息时间戳'],
    ['chatInput', '聊天输入框'],
    ['sendButton', '发送按钮'],
    ['imageFileInput', '图片上传控件 (file)'],
    ['imageConfirmButton', '图片发送确认按钮']
  ];

  const WEEKDAY_LABELS = [
    [1, '周一'], [2, '周二'], [3, '周三'], [4, '周四'],
    [5, '周五'], [6, '周六'], [7, '周日']
  ];

  function showToast(text = '已保存设置') {
    const el = document.getElementById('save-toast');
    el.textContent = text;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 2200);
  }

  function renderGeneralTab() {
    const s = draftState.settings;
    document.getElementById('set-enabled').checked = Boolean(s.enabled);
    document.getElementById('set-autorefresh-enabled').checked = Boolean(s.autoRefresh.enabled);
    document.getElementById('set-refresh-interval').value = s.autoRefresh.intervalMinutes || 15;
    document.getElementById('set-busy-defer').value = s.autoRefresh.busyDeferSeconds || 30;
    document.getElementById('set-idle-seconds').value = s.autoRefresh.idleAfterInputSeconds || 10;
    document.getElementById('set-reload-disconnect').checked = Boolean(s.autoRefresh.reloadOnDisconnectText);
    document.getElementById('set-stop-login').checked = Boolean(s.autoRefresh.stopIfLoginRequired);
    document.getElementById('set-auto-switch-unread').checked = Boolean(s.autoSwitchUnreadSession);

    document.getElementById('delay-reply-min').value = s.replyDelayRangeMs[0];
    document.getElementById('delay-reply-max').value = s.replyDelayRangeMs[1];
    document.getElementById('delay-seg-min').value = s.segmentDelayRangeMs[0];
    document.getElementById('delay-seg-max').value = s.segmentDelayRangeMs[1];
    document.getElementById('delay-qr-min').value = s.imageAfterGreetingDelayRangeMs[0];
    document.getElementById('delay-qr-max').value = s.imageAfterGreetingDelayRangeMs[1];
    document.getElementById('delay-follow-min').value = s.followUp.delayRangeMs[0];
    document.getElementById('delay-follow-max').value = s.followUp.delayRangeMs[1];

    document.getElementById('set-cooldown-mode').value = s.cooldownMode || 'calendar_day';
    document.getElementById('set-cooldown-hours').value = s.cooldownHours || 24;
    document.getElementById('set-followup-enabled').checked = Boolean(s.followUp.enabled);
    document.getElementById('set-followup-max').value =
      s.followUp.maxDailyPerCustomer !== undefined ? Number(s.followUp.maxDailyPerCustomer) : 0;
    document.getElementById('set-max-errors').value = s.maxConsecutiveErrors || 3;
  }

  async function renderWechatPoolTab() {
    const container = document.getElementById('wechat-list');
    container.innerHTML = '';

    for (let idx = 0; idx < draftState.wechatPool.length; idx += 1) {
      const w = draftState.wechatPool[idx];
      const card = document.createElement('div');
      card.className = 'item-card';

      const qrRecord = w.qrImageKey ? await getQrImage(w.qrImageKey).catch(() => null) : null;
      const qrImgHtml = qrRecord && qrRecord.dataUrl
        ? `<img class="qr-preview-img" src="${qrRecord.dataUrl}" alt="二维码" />`
        : '<span class="hint">未上传图片</span>';

      const limitNum = w.dailyLimit !== undefined && w.dailyLimit !== null ? Number(w.dailyLimit) : 30;
      const limitDisplay = limitNum === 0 ? '不限' : String(limitNum);
      card.setAttribute('data-wx-idx', String(idx));

      card.innerHTML = `
        <div class="item-head">
          <strong data-role="wx-head-title">${escapeHtml(w.remark || w.wechatId || '新微信号')} · 今日已发 ${Number(w.todayCount || 0)}/${limitDisplay}</strong>
          <div>
            <label class="chip-check" style="margin-right:8px;">
              <input type="checkbox" data-role="wx-enabled" ${w.enabled ? 'checked' : ''} /> 启用
            </label>
            <button class="btn btn-danger-outline btn-sm" data-role="wx-delete">删除</button>
          </div>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>备注名称</span>
            <input type="text" data-role="wx-remark" value="${escapeHtml(w.remark)}" />
          </label>
          <label class="field">
            <span>微信号</span>
            <input type="text" data-role="wx-id" value="${escapeHtml(w.wechatId)}" />
          </label>
          <label class="field">
            <span>发送模式</span>
            <select data-role="wx-mode">
              <option value="single" ${w.sendMode === SEND_MODES.SINGLE ? 'selected' : ''}>单条直发</option>
              <option value="split" ${w.sendMode === SEND_MODES.SPLIT ? 'selected' : ''}>分段拆分防风控（段间1~3s随机）</option>
              <option value="qr_with_greeting" ${w.sendMode === SEND_MODES.QR_WITH_GREETING ? 'selected' : ''}>先问候 + 再发二维码图片</option>
            </select>
          </label>
          <label class="field">
            <span>每日发送上限（0 = 不限）</span>
            <input type="number" data-role="wx-limit" min="0" max="99999" value="${limitNum}" />
          </label>
          <label class="field full-span">
            <span>问候语（支持 {wechat} 占位符；图文模式会先发此句再发二维码）</span>
            <input type="text" data-role="wx-greeting" value="${escapeHtml(w.greetingMessage)}" />
          </label>
          <label class="field full-span">
            <span>分段微信号内容（每行一段，例如第1行 wuyougu，第2行 888）</span>
            <textarea rows="2" data-role="wx-segments">${escapeHtml((w.segments || []).join('\n'))}</textarea>
          </label>
          <div class="field full-span">
            <span>微信二维码图片（用于「先问候 + 再发二维码」模式，本地 IndexedDB 持久化）</span>
            <div class="qr-preview-box">
              ${qrImgHtml}
              <label class="btn btn-outline btn-sm file-btn">
                上传/更换二维码
                <input type="file" accept="image/*" data-role="wx-qr-upload" hidden />
              </label>
              <button class="btn btn-outline btn-sm" data-role="wx-qr-clear">清除图片</button>
              <label class="checkbox-field">
                <input type="checkbox" data-role="wx-fallback" ${w.fallbackToTextIfImageFails ? 'checked' : ''} />
                <span>发图失败自动降级为文本发送</span>
              </label>
            </div>
          </div>
        </div>
      `;

      const updateCardTitle = () => {
        const titleEl = card.querySelector('[data-role="wx-head-title"]');
        if (titleEl) {
          const disp = Number(w.dailyLimit) === 0 ? '不限' : String(Number(w.dailyLimit));
          titleEl.textContent = `${w.remark || w.wechatId || '新微信号'} · 今日已发 ${Number(w.todayCount || 0)}/${disp}`;
        }
      };

      card.querySelector('[data-role="wx-enabled"]').addEventListener('change', (e) => {
        w.enabled = e.target.checked;
      });
      card.querySelector('[data-role="wx-remark"]').addEventListener('input', (e) => {
        w.remark = e.target.value;
        updateCardTitle();
      });
      card.querySelector('[data-role="wx-id"]').addEventListener('input', (e) => {
        w.wechatId = e.target.value;
        updateCardTitle();
      });
      card.querySelector('[data-role="wx-mode"]').addEventListener('change', (e) => {
        w.sendMode = e.target.value;
      });
      const onLimitChange = (e) => {
        const raw = Number(e.target.value);
        w.dailyLimit = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
        updateCardTitle();
      };
      card.querySelector('[data-role="wx-limit"]').addEventListener('input', onLimitChange);
      card.querySelector('[data-role="wx-limit"]').addEventListener('change', async (e) => {
        onLimitChange(e);
        await saveWechatPoolPreservingCounts();
        showToast('每日发送上限已自动保存');
      });
      card.querySelector('[data-role="wx-greeting"]').addEventListener('input', (e) => {
        w.greetingMessage = e.target.value;
      });
      card.querySelector('[data-role="wx-segments"]').addEventListener('input', (e) => {
        w.segments = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
      });
      card.querySelector('[data-role="wx-fallback"]').addEventListener('change', (e) => {
        w.fallbackToTextIfImageFails = e.target.checked;
      });

      card.querySelector('[data-role="wx-qr-upload"]').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const key = w.qrImageKey || `qr_${w.id}`;
        await saveQrImage(key, file);
        w.qrImageKey = key;
        await renderWechatPoolTab();
        showToast('二维码已保存至本地 IndexedDB');
      });

      card.querySelector('[data-role="wx-qr-clear"]').addEventListener('click', async () => {
        if (w.qrImageKey) {
          await deleteQrImage(w.qrImageKey).catch(() => {});
          w.qrImageKey = '';
          await renderWechatPoolTab();
        }
      });

      card.querySelector('[data-role="wx-delete"]').addEventListener('click', () => {
        const deletedId = w.id;
        draftState.wechatPool.splice(idx, 1);
        draftState.timeRules = (draftState.timeRules || []).map((r) =>
          Object.assign({}, r, {
            wechatIds: (r.wechatIds || []).filter((id) => id !== deletedId)
          })
        );
        renderWechatPoolTab();
        renderTimeRulesTab();
      });

      container.appendChild(card);
    }
  }

  function renderTimeRulesTab() {
    const s = draftState.settings;
    document.getElementById('set-unmatched-behavior').value = s.unmatchedTimeBehavior || 'pause';

    const fbSelect = document.getElementById('set-fallback-wechat');
    fbSelect.innerHTML = '<option value="">-- 请选择 --</option>' +
      draftState.wechatPool
        .map((w) => `<option value="${escapeHtml(w.id)}" ${s.fallbackWechatId === w.id ? 'selected' : ''}>${escapeHtml(w.remark || w.wechatId)}</option>`)
        .join('');

    const container = document.getElementById('timerules-list');
    container.innerHTML = '';

    draftState.timeRules.forEach((rule, idx) => {
      const card = document.createElement('div');
      card.className = 'item-card';

      const wxCheckboxes = draftState.wechatPool
        .map((w) => {
          const checked = (rule.wechatIds || []).includes(w.id) ? 'checked' : '';
          return `
            <label class="chip-check">
              <input type="checkbox" data-wx-bind="${escapeHtml(w.id)}" ${checked} />
              ${escapeHtml(w.remark || w.wechatId)}
            </label>
          `;
        })
        .join('');

      const dayCheckboxes = WEEKDAY_LABELS
        .map(([num, label]) => {
          const checked = (rule.weekdays || []).includes(num) ? 'checked' : '';
          return `
            <label class="chip-check">
              <input type="checkbox" data-day-bind="${num}" ${checked} />
              ${label}
            </label>
          `;
        })
        .join('');

      const boundEnabledCount = (rule.wechatIds || []).filter((id) =>
        draftState.wechatPool.some((w) => w.id === id && w.enabled)
      ).length;
      const unboundWarn =
        rule.enabled && boundEnabledCount === 0
          ? '<div style="color:#dc2626;font-size:12px;margin-top:4px;">⚠️ 当前时段未勾选任何已启用的微信号，命中此时段将无法发送微信号！</div>'
          : '';

      card.innerHTML = `
        <div class="item-head">
          <strong>${escapeHtml(rule.name)} (${escapeHtml(rule.startTime)} ~ ${escapeHtml(rule.endTime)})</strong>
          <div>
            <label class="chip-check" style="margin-right:8px;">
              <input type="checkbox" data-role="rule-enabled" ${rule.enabled ? 'checked' : ''} /> 启用
            </label>
            <button class="btn btn-danger-outline btn-sm" data-role="rule-delete">删除</button>
          </div>
        </div>
        ${unboundWarn}
        <div class="form-grid">
          <label class="field">
            <span>时段名称</span>
            <input type="text" data-role="rule-name" value="${escapeHtml(rule.name)}" />
          </label>
          <label class="field">
            <span>微信号分配策略</span>
            <select data-role="rule-strategy">
              <option value="round_robin" ${rule.allocationStrategy === 'round_robin' ? 'selected' : ''}>轮询切换</option>
              <option value="random" ${rule.allocationStrategy === 'random' ? 'selected' : ''}>随机选取</option>
              <option value="quota_priority" ${rule.allocationStrategy === 'quota_priority' ? 'selected' : ''}>剩余额度优先</option>
            </select>
          </label>
          <label class="field">
            <span>开始时间</span>
            <input type="time" data-role="rule-start" value="${escapeHtml(rule.startTime)}" />
          </label>
          <label class="field">
            <span>结束时间（小于开始时间即自动跨天）</span>
            <input type="time" data-role="rule-end" value="${escapeHtml(rule.endTime)}" />
          </label>
          <div class="field full-span">
            <span>生效星期</span>
            <div class="chips-row">${dayCheckboxes}</div>
          </div>
          <div class="field full-span">
            <span>绑定微信号</span>
            <div class="chips-row">${wxCheckboxes || '<span class="hint">请先添加微信号</span>'}</div>
          </div>
        </div>
      `;

      card.querySelector('[data-role="rule-enabled"]').addEventListener('change', (e) => {
        rule.enabled = e.target.checked;
      });
      card.querySelector('[data-role="rule-name"]').addEventListener('input', (e) => {
        rule.name = e.target.value;
      });
      card.querySelector('[data-role="rule-strategy"]').addEventListener('change', (e) => {
        rule.allocationStrategy = e.target.value;
      });
      card.querySelector('[data-role="rule-start"]').addEventListener('change', (e) => {
        rule.startTime = e.target.value;
      });
      card.querySelector('[data-role="rule-end"]').addEventListener('change', (e) => {
        rule.endTime = e.target.value;
      });

      card.querySelectorAll('[data-day-bind]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const days = [];
          card.querySelectorAll('[data-day-bind]').forEach((c) => {
            if (c.checked) days.push(Number(c.getAttribute('data-day-bind')));
          });
          rule.weekdays = days;
        });
      });

      card.querySelectorAll('[data-wx-bind]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const ids = [];
          card.querySelectorAll('[data-wx-bind]').forEach((c) => {
            if (c.checked) ids.push(c.getAttribute('data-wx-bind'));
          });
          rule.wechatIds = ids;
        });
      });

      card.querySelector('[data-role="rule-delete"]').addEventListener('click', () => {
        draftState.timeRules.splice(idx, 1);
        renderTimeRulesTab();
      });

      container.appendChild(card);
    });
  }

  function renderKeywordRules() {
    const container = document.getElementById('keyword-rules-list');
    container.innerHTML = '';
    const rules = draftState.keywordRules || [];
    if (rules.length === 0) {
      container.innerHTML = '<div class="hint">暂无关键词规则，未命中时将直接使用通用兜底话术。</div>';
      return;
    }

    rules.forEach((rule, idx) => {
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="item-head">
          <strong>${escapeHtml(rule.name || '关键词规则')}</strong>
          <div>
            <label class="chip-check" style="margin-right:8px;">
              <input type="checkbox" data-role="kw-enabled" ${rule.enabled ? 'checked' : ''} /> 启用
            </label>
            <button class="btn btn-danger-outline btn-sm" data-role="kw-delete">删除</button>
          </div>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>规则名称</span>
            <input type="text" data-role="kw-name" value="${escapeHtml(rule.name || '')}" />
          </label>
          <label class="field">
            <span>匹配方式</span>
            <select data-role="kw-match">
              <option value="contains" ${rule.matchMode !== 'exact' ? 'selected' : ''}>包含任一关键词</option>
              <option value="exact" ${rule.matchMode === 'exact' ? 'selected' : ''}>完全一致</option>
            </select>
          </label>
          <label class="field full-span">
            <span>触发关键词（逗号分隔，如：多少钱,价格,收费）</span>
            <input type="text" data-role="kw-words" value="${escapeHtml((rule.keywords || []).join(', '))}" />
          </label>
          <label class="field full-span">
            <span>命中后自动回复内容（支持多行：每行一条话术，命中时随机选一条不重复发送）</span>
            <textarea rows="3" data-role="kw-reply">${escapeHtml(rule.replyText || '')}</textarea>
          </label>
        </div>
      `;

      card.querySelector('[data-role="kw-enabled"]').addEventListener('change', (e) => {
        rule.enabled = e.target.checked;
      });
      card.querySelector('[data-role="kw-name"]').addEventListener('input', (e) => {
        rule.name = e.target.value;
      });
      card.querySelector('[data-role="kw-match"]').addEventListener('change', (e) => {
        rule.matchMode = e.target.value;
      });
      card.querySelector('[data-role="kw-words"]').addEventListener('input', (e) => {
        rule.keywords = e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      });
      card.querySelector('[data-role="kw-reply"]').addEventListener('input', (e) => {
        rule.replyText = e.target.value;
      });
      card.querySelector('[data-role="kw-delete"]').addEventListener('click', () => {
        draftState.keywordRules.splice(idx, 1);
        renderKeywordRules();
      });

      container.appendChild(card);
    });
  }

  function renderFollowUpTab() {
    renderKeywordRules();
    document.getElementById('set-followup-templates').value =
      (draftState.followUpTemplates || []).join('\n');
    document.getElementById('set-keyword-mode').value =
      draftState.settings.keywordFilterMode || 'all';
    document.getElementById('set-trigger-keywords').value =
      (draftState.settings.triggerKeywords || []).join(', ');
    document.getElementById('set-blacklist').value = (draftState.blacklist || []).join('\n');
    document.getElementById('set-whitelist').value = (draftState.whitelist || []).join('\n');
  }

  function renderSelectorsTab() {
    const container = document.getElementById('selectors-list');
    container.innerHTML = '';

    SELECTOR_META.forEach(([key, label]) => {
      const row = document.createElement('div');
      row.className = 'selector-row';
      row.innerHTML = `
        <span><strong>${escapeHtml(label)}</strong><br><small class="hint">${escapeHtml(key)}</small></span>
        <input type="text" data-sel-key="${escapeHtml(key)}" value="${escapeHtml(draftState.selectors[key] || '')}" />
        <button class="btn btn-outline btn-sm" data-pick-key="${escapeHtml(key)}">在开店宝页面点选</button>
      `;

      row.querySelector('[data-sel-key]').addEventListener('input', (e) => {
        draftState.selectors[key] = e.target.value;
      });
      row.querySelector('[data-pick-key]').addEventListener('click', async () => {
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.START_PICKER_ON_ACTIVE_TAB,
          field: key
        });
        if (!res || !res.ok) {
          alert((res && res.error) || '请先在 Edge 中打开美团开店宝网页标签页');
        } else {
          showToast(`已激活点选器，请切到美团开店宝页面点击「${label}」`);
        }
      });

      container.appendChild(row);
    });
  }

  function updateNotifyModeVisibility() {
    const mode = document.getElementById('notify-mode').value || 'gateway';
    document.getElementById('notify-gateway-box').classList.toggle('hidden', mode !== 'gateway');
    document.getElementById('notify-direct-bark-box').classList.toggle('hidden', mode !== 'direct_bark');
    document.getElementById('notify-legacy-box').classList.toggle(
      'hidden',
      mode !== 'wecom_webhook' && mode !== 'pushplus'
    );
  }

  function renderNotifyShiftBindings() {
    const container = document.getElementById('notify-shift-bindings');
    if (!container) return;
    container.innerHTML = '';

    const rules = draftState.timeRules || [];
    const bindings = (draftState.wechatNotify && draftState.wechatNotify.shiftBindings) || {};

    if (rules.length === 0) {
      container.innerHTML = '<div class="hint">暂无一期时段规则，请先在「分时段排班路由」中添加。</div>';
      return;
    }

    rules.forEach((rule) => {
      const b = bindings[rule.id] || { staffIds: [], barkKey: '', barkSound: '' };
      const card = document.createElement('div');
      card.className = 'item-card';
      card.innerHTML = `
        <div class="item-head">
          <strong>${escapeHtml(rule.name)}（${escapeHtml(rule.startTime)} ~ ${escapeHtml(rule.endTime)}）</strong>
          <small class="hint">时段 ID: <code>${escapeHtml(rule.id)}</code></small>
        </div>
        <div class="form-grid">
          <label class="field">
            <span>网关指定客服 ID（逗号分隔，留空走网关默认路由）</span>
            <input type="text" data-bind-rule="${escapeHtml(rule.id)}" data-bind-field="staffIds" placeholder="例如：staff_day_1" value="${escapeHtml((b.staffIds || []).join(', '))}" />
          </label>
          <label class="field">
            <span>专属 iPhone Bark Key（直连模式或临时覆盖用）</span>
            <input type="text" data-bind-rule="${escapeHtml(rule.id)}" data-bind-field="barkKey" placeholder="留空则使用默认 Key 或网关配置" value="${escapeHtml(b.barkKey || '')}" />
          </label>
        </div>
      `;

      card.querySelectorAll('[data-bind-rule]').forEach((input) => {
        input.addEventListener('input', (e) => {
          const rId = e.target.getAttribute('data-bind-rule');
          const field = e.target.getAttribute('data-bind-field');
          if (!draftState.wechatNotify.shiftBindings) draftState.wechatNotify.shiftBindings = {};
          const cur = Object.assign(
            { staffIds: [], barkKey: '', barkSound: '' },
            draftState.wechatNotify.shiftBindings[rId] || {}
          );
          if (field === 'staffIds') {
            cur.staffIds = e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
          } else {
            cur[field] = e.target.value.trim();
          }
          draftState.wechatNotify.shiftBindings[rId] = cur;
        });
      });

      container.appendChild(card);
    });
  }

  function renderNotifyTab() {
    const n = draftState.wechatNotify || {};
    const events = n.events || {};
    const bark = n.directBark || {};
    document.getElementById('notify-enabled').checked = Boolean(n.enabled);
    document.getElementById('notify-mode').value = n.mode || 'gateway';
    document.getElementById('notify-gateway-url').value = n.gatewayUrl || 'http://127.0.0.1:3890';
    document.getElementById('notify-gateway-secret').value = n.gatewaySecret || '';

    document.getElementById('notify-bark-server').value = bark.serverUrl || 'https://api.day.app';
    document.getElementById('notify-bark-key').value = bark.defaultKey || '';
    document.getElementById('notify-bark-sound').value = bark.sound || 'minuet';
    document.getElementById('notify-bark-critical-sound').value = bark.criticalSound || 'alarm';
    document.getElementById('notify-bark-call').checked = bark.callRing !== false;
    document.getElementById('notify-bark-open-wechat').checked = bark.openWechatOnTap !== false;

    const ch = (n.channels && n.channels[0]) || { webhookOrToken: '' };
    document.getElementById('notify-webhook-token').value = ch.webhookOrToken || '';

    document.getElementById('notify-event-new').checked = events.onNewCustomer !== false;
    document.getElementById('notify-second-enabled').checked = n.secondReminderEnabled !== false;
    document.getElementById('notify-second-delay').value = n.secondReminderDelaySeconds || 30;
    document.getElementById('notify-event-critical').checked = events.onCriticalAlert !== false;
    document.getElementById('notify-event-followup').checked = Boolean(events.onFollowUp);
    document.getElementById('notify-event-keyword').checked = Boolean(events.onUrgentKeyword);
    document.getElementById('notify-cooldown').value =
      n.notifyCooldownMinutes !== undefined ? n.notifyCooldownMinutes : 5;
    document.getElementById('notify-urgent-keywords').value = (n.urgentKeywords || []).join(', ');

    updateNotifyModeVisibility();
  }

  function syncWechatPoolFromDom() {
    const cards = document.querySelectorAll('#wechat-list .item-card[data-wx-idx]');
    cards.forEach((card) => {
      const idx = Number(card.getAttribute('data-wx-idx'));
      const w = draftState.wechatPool[idx];
      if (!w) return;
      const enabledEl = card.querySelector('[data-role="wx-enabled"]');
      const remarkEl = card.querySelector('[data-role="wx-remark"]');
      const idEl = card.querySelector('[data-role="wx-id"]');
      const modeEl = card.querySelector('[data-role="wx-mode"]');
      const limitEl = card.querySelector('[data-role="wx-limit"]');
      const greetEl = card.querySelector('[data-role="wx-greeting"]');
      const segEl = card.querySelector('[data-role="wx-segments"]');
      const fbEl = card.querySelector('[data-role="wx-fallback"]');
      if (enabledEl) w.enabled = Boolean(enabledEl.checked);
      if (remarkEl) w.remark = remarkEl.value;
      if (idEl) w.wechatId = idEl.value;
      if (modeEl) w.sendMode = modeEl.value;
      if (limitEl) {
        const raw = Number(limitEl.value);
        w.dailyLimit = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
      }
      if (greetEl) w.greetingMessage = greetEl.value;
      if (segEl) w.segments = segEl.value.split('\n').map((s) => s.trim()).filter(Boolean);
      if (fbEl) w.fallbackToTextIfImageFails = Boolean(fbEl.checked);
    });
  }

  async function saveWechatPoolPreservingCounts() {
    syncWechatPoolFromDom();
    const latestData = await storageGet([STORAGE_KEYS.WECHAT_POOL]);
    const latestList = Array.isArray(latestData[STORAGE_KEYS.WECHAT_POOL])
      ? latestData[STORAGE_KEYS.WECHAT_POOL]
      : [];
    const liveCountMap = new Map(latestList.map((item) => [item.id, Number(item.todayCount || 0)]));
    draftState.wechatPool = draftState.wechatPool.map((w) =>
      Object.assign({}, w, {
        todayCount: liveCountMap.has(w.id) ? liveCountMap.get(w.id) : Number(w.todayCount || 0)
      })
    );
    await storageSet({ [STORAGE_KEYS.WECHAT_POOL]: draftState.wechatPool });
  }

  function collectFormValues() {
    syncWechatPoolFromDom();
    const s = draftState.settings;
    s.enabled = document.getElementById('set-enabled').checked;
    s.autoRefresh.enabled = document.getElementById('set-autorefresh-enabled').checked;
    s.autoRefresh.intervalMinutes = Math.max(1, Number(document.getElementById('set-refresh-interval').value || 15));
    s.autoRefresh.busyDeferSeconds = Math.max(15, Number(document.getElementById('set-busy-defer').value || 30));
    s.autoRefresh.idleAfterInputSeconds = Math.max(3, Number(document.getElementById('set-idle-seconds').value || 10));
    s.autoRefresh.reloadOnDisconnectText = document.getElementById('set-reload-disconnect').checked;
    s.autoRefresh.stopIfLoginRequired = document.getElementById('set-stop-login').checked;
    s.autoSwitchUnreadSession = document.getElementById('set-auto-switch-unread').checked;

    const readRange = (minId, maxId) => {
      const min = Math.max(1000, Number(document.getElementById(minId).value || 1000));
      const max = Math.max(min, Number(document.getElementById(maxId).value || 3000));
      return [min, max];
    };
    s.replyDelayRangeMs = readRange('delay-reply-min', 'delay-reply-max');
    s.segmentDelayRangeMs = readRange('delay-seg-min', 'delay-seg-max');
    s.imageAfterGreetingDelayRangeMs = readRange('delay-qr-min', 'delay-qr-max');
    s.followUp.delayRangeMs = readRange('delay-follow-min', 'delay-follow-max');

    s.cooldownMode = document.getElementById('set-cooldown-mode').value || 'calendar_day';
    s.cooldownHours = Math.max(1, Number(document.getElementById('set-cooldown-hours').value || 24));
    s.followUp.enabled = document.getElementById('set-followup-enabled').checked;
    const maxFollowRaw = Number(document.getElementById('set-followup-max').value);
    s.followUp.maxDailyPerCustomer = Number.isFinite(maxFollowRaw) && maxFollowRaw >= 0 ? maxFollowRaw : 0;
    s.maxConsecutiveErrors = Math.max(1, Number(document.getElementById('set-max-errors').value || 3));

    s.unmatchedTimeBehavior = document.getElementById('set-unmatched-behavior').value;
    s.fallbackWechatId = document.getElementById('set-fallback-wechat').value;

    draftState.followUpTemplates = document.getElementById('set-followup-templates').value
      .split('\n').map((t) => t.trim()).filter(Boolean);

    s.keywordFilterMode = document.getElementById('set-keyword-mode').value;
    s.triggerKeywords = document.getElementById('set-trigger-keywords').value
      .split(/[,，]/).map((t) => t.trim()).filter(Boolean);

    draftState.blacklist = document.getElementById('set-blacklist').value
      .split('\n').map((t) => t.trim()).filter(Boolean);
    draftState.whitelist = document.getElementById('set-whitelist').value
      .split('\n').map((t) => t.trim()).filter(Boolean);

    const n = draftState.wechatNotify;
    n.enabled = document.getElementById('notify-enabled').checked;
    n.mode = document.getElementById('notify-mode').value || 'gateway';
    n.provider = n.mode === 'pushplus' ? 'pushplus' : 'wecom_webhook';
    const rawGw = document.getElementById('notify-gateway-url').value.trim();
    n.gatewayUrl = rawGw
      ? (/^https?:\/\//i.test(rawGw) ? rawGw : `http://${rawGw}`).replace(/\/+$/, '').replace(/\/api\/(events|health|config)$/i, '')
      : 'http://127.0.0.1:3890';
    document.getElementById('notify-gateway-url').value = n.gatewayUrl;
    n.gatewaySecret = document.getElementById('notify-gateway-secret').value.trim();

    n.directBark = Object.assign({}, n.directBark || {}, {
      serverUrl: document.getElementById('notify-bark-server').value.trim() || 'https://api.day.app',
      defaultKey: document.getElementById('notify-bark-key').value.trim(),
      sound: document.getElementById('notify-bark-sound').value.trim() || 'minuet',
      criticalSound: document.getElementById('notify-bark-critical-sound').value.trim() || 'alarm',
      callRing: document.getElementById('notify-bark-call').checked,
      openWechatOnTap: document.getElementById('notify-bark-open-wechat').checked
    });

    n.events = Object.assign({}, n.events || {}, {
      onNewCustomer: document.getElementById('notify-event-new').checked,
      onCriticalAlert: document.getElementById('notify-event-critical').checked,
      onFollowUp: document.getElementById('notify-event-followup').checked,
      onUrgentKeyword: document.getElementById('notify-event-keyword').checked
    });
    n.secondReminderEnabled = document.getElementById('notify-second-enabled').checked;
    n.secondReminderDelaySeconds = Math.max(5, Number(document.getElementById('notify-second-delay').value || 30));
    const cdRaw = Number(document.getElementById('notify-cooldown').value);
    n.notifyCooldownMinutes = Number.isFinite(cdRaw) && cdRaw >= 0 ? cdRaw : 5;
    n.urgentKeywords = document.getElementById('notify-urgent-keywords').value
      .split(/[,，]/).map((t) => t.trim()).filter(Boolean);
    n.channels = [
      {
        id: 'notify_default',
        name: '默认通知通道',
        provider: n.provider,
        webhookOrToken: document.getElementById('notify-webhook-token').value.trim(),
        mentionMobileList: []
      }
    ];
  }

  async function saveAll() {
    collectFormValues();
    await saveWechatPoolPreservingCounts();
    await storageSet({
      [STORAGE_KEYS.SETTINGS]: draftState.settings,
      [STORAGE_KEYS.WECHAT_POOL]: draftState.wechatPool,
      [STORAGE_KEYS.TIME_RULES]: draftState.timeRules,
      [STORAGE_KEYS.FOLLOW_UP_TEMPLATES]: draftState.followUpTemplates,
      [STORAGE_KEYS.KEYWORD_RULES]: draftState.keywordRules,
      [STORAGE_KEYS.SELECTORS]: draftState.selectors,
      [STORAGE_KEYS.BLACKLIST]: draftState.blacklist,
      [STORAGE_KEYS.WHITELIST]: draftState.whitelist,
      [STORAGE_KEYS.WECHAT_NOTIFY]: draftState.wechatNotify
    });
    await renderWechatPoolTab();
    renderTimeRulesTab();
    try {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.UPDATE_ALARM, resetTimer: true });
    } catch (_err) {
      // ignore if service worker is temporarily restarting
    }
    showToast('全部配置已保存并立即生效');
  }

  async function init() {
    draftState = deepClone(await ensureInitialized());

    renderGeneralTab();
    await renderWechatPoolTab();
    renderTimeRulesTab();
    renderFollowUpTab();
    renderSelectorsTab();
    renderNotifyTab();

    // Navigation tabs
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.getAttribute('data-tab')}`).classList.add('active');
      });
    });

    document.getElementById('save-all-btn').addEventListener('click', saveAll);
    const saveWechatBtn = document.getElementById('save-wechat-btn');
    if (saveWechatBtn) {
      saveWechatBtn.addEventListener('click', saveAll);
    }

    document.getElementById('add-wechat-btn').addEventListener('click', async () => {
      const id = `wx_${Date.now().toString(36)}`;
      draftState.wechatPool.push({
        id,
        remark: '新客服微信号',
        wechatId: '',
        sendMode: SEND_MODES.SPLIT,
        segments: ['', ''],
        greetingMessage: '您好，请问有什么可以帮您？',
        qrImageKey: '',
        fallbackToTextIfImageFails: true,
        dailyLimit: 30,
        todayCount: 0,
        enabled: true
      });
      await renderWechatPoolTab();
      renderTimeRulesTab();
    });

    document.getElementById('reset-today-counts-btn').addEventListener('click', async () => {
      draftState.wechatPool = draftState.wechatPool.map((w) => Object.assign({}, w, { todayCount: 0 }));
      await storageSet({ [STORAGE_KEYS.WECHAT_POOL]: draftState.wechatPool });
      await renderWechatPoolTab();
      showToast('今日发送计数已清零');
    });

    document.getElementById('add-rule-btn').addEventListener('click', () => {
      draftState.timeRules.push({
        id: `slot_${Date.now().toString(36)}`,
        name: '新时段规则',
        enabled: true,
        startTime: '09:00',
        endTime: '18:00',
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        wechatIds: [],
        allocationStrategy: 'round_robin'
      });
      renderTimeRulesTab();
    });

    document.getElementById('notify-mode').addEventListener('change', updateNotifyModeVisibility);

    function showNotifyDiag(text, status = 'info') {
      const resultEl = document.getElementById('notify-test-result');
      resultEl.classList.remove('hidden');
      resultEl.textContent = text;
      if (status === 'ok') {
        resultEl.style.color = '#065f46';
        resultEl.style.background = '#ecfdf5';
        resultEl.style.borderColor = '#a7f3d0';
      } else if (status === 'error') {
        resultEl.style.color = '#991b1b';
        resultEl.style.background = '#fef2f2';
        resultEl.style.borderColor = '#fecaca';
      } else {
        resultEl.style.color = '#374151';
        resultEl.style.background = '#f9fafb';
        resultEl.style.borderColor = '#e5e7eb';
      }
    }

    async function ensureHostPermissionForUrl(urlStr) {
      if (!chrome.permissions || !chrome.permissions.request) return;
      try {
        const u = new URL(/^https?:\/\//i.test(urlStr) ? urlStr : `http://${urlStr}`);
        const originPattern = `${u.protocol}//${u.hostname}/*`;
        const already = await chrome.permissions.contains({ origins: [originPattern] });
        if (!already) {
          await chrome.permissions.request({ origins: [originPattern] });
        }
      } catch (_err) {
        // ignore invalid URL or unsupported browser permission prompt
      }
    }

    document.getElementById('open-gateway-console-btn').addEventListener('click', () => {
      const raw = document.getElementById('notify-gateway-url').value.trim() || 'http://127.0.0.1:3890';
      const base = (/^https?:\/\//i.test(raw) ? raw : `http://${raw}`).replace(/\/+$/, '');
      chrome.tabs.create({ url: `${base}/` });
    });

    document.getElementById('reload-ext-btn').addEventListener('click', () => {
      chrome.runtime.reload();
    });

    document.getElementById('check-gateway-btn').addEventListener('click', async () => {
      try {
        const rawGw = document.getElementById('notify-gateway-url').value.trim();
        if (rawGw) {
          await ensureHostPermissionForUrl(rawGw);
        }
        showNotifyDiag('正在检测通知网关连通性与密钥...', 'info');
        await saveAll();
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.CHECK_NOTIFY_GATEWAY,
          gatewayUrl: draftState.wechatNotify.gatewayUrl,
          gatewaySecret: draftState.wechatNotify.gatewaySecret
        });
        if (!res) {
          showNotifyDiag(
            '检测到后台 Service Worker 仍是旧版本缓存！请点击上方「重载扩展后台」按钮（或到 chrome://extensions/ 点击本扩展的刷新 ↻ 图标，确认版本变为 1.2.1）后再点检测！',
            'error'
          );
          return;
        }
        if (res.ok) {
          showNotifyDiag(
            `连通成功！已连上 ${res.baseUrl} (v${res.version})，密钥验证通过，当前已配置 ${res.staffCount} 位客服（其中 ${res.enabledBark} 位已填 Bark Key）。`,
            'ok'
          );
        } else {
          showNotifyDiag(`连通检查失败：${res.error || '未知错误'}`, 'error');
        }
      } catch (err) {
        showNotifyDiag(`连通检查异常：${err && err.message ? err.message : String(err)}`, 'error');
      }
    });

    async function runNotifyTest(kind) {
      try {
        const rawGw = document.getElementById('notify-gateway-url').value.trim();
        if (document.getElementById('notify-mode').value === 'gateway' && rawGw) {
          await ensureHostPermissionForUrl(rawGw);
        }
        showNotifyDiag('正在保存设置并发送测试推送...', 'info');
        await saveAll();
        const firstRule = draftState.timeRules && draftState.timeRules[0];
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.TEST_NOTIFY_GATEWAY,
          kind,
          timeRuleId: firstRule ? firstRule.id : '',
          timeRuleName: firstRule ? firstRule.name : '测试时段'
        });
        if (!res) {
          showNotifyDiag(
            '后台 Service Worker 仍是旧版本缓存，未能处理测试请求！请先点击「重载扩展后台」或到 chrome://extensions/ 刷新扩展（确认版本为 1.2.1）后再试！',
            'error'
          );
          return;
        }
        if (res.ok && res.dispatched) {
          showNotifyDiag(
            kind === 'critical'
              ? '测试成功：已触发 P0 破静音告警推送，请检查 iPhone 响铃与企业微信私信！'
              : `测试成功：已触发新客提醒推送${res.scheduledSecondReminder ? `（${res.scheduledSecondReminder.delaySeconds}秒后将补发二次提醒）` : ''}！`,
            'ok'
          );
        } else {
          showNotifyDiag(
            `测试未送达：${res.error || '请先点击「检测网关连通性」，确认网关地址与密钥是否正确'}`,
            'error'
          );
        }
      } catch (err) {
        showNotifyDiag(`测试发送异常：${err && err.message ? err.message : String(err)}`, 'error');
      }
    }

    document.getElementById('test-notify-lead-btn').addEventListener('click', () => runNotifyTest('lead'));
    document.getElementById('test-notify-critical-btn').addEventListener('click', () => runNotifyTest('critical'));
    document.getElementById('test-bark-lead-btn').addEventListener('click', () => runNotifyTest('lead'));
    document.getElementById('test-bark-critical-btn').addEventListener('click', () => runNotifyTest('critical'));

    document.getElementById('clear-notify-cooldown-btn').addEventListener('click', async () => {
      await storageSet({
        [STORAGE_KEYS.CUSTOMER_STATES]: {},
        [STORAGE_KEYS.NOTIFY_COOLDOWNS]: {}
      });
      showNotifyDiag('已清空今日客户引流冷却与通知冷却：现在用老测试号发消息也会立即触发首响发号与手机推送！', 'ok');
    });

    document.getElementById('add-keyword-rule-btn').addEventListener('click', () => {
      draftState.keywordRules = draftState.keywordRules || [];
      draftState.keywordRules.push({
        id: `kw_${Date.now().toString(36)}`,
        enabled: true,
        name: '新关键词规则',
        keywords: [],
        matchMode: 'contains',
        replyText: ''
      });
      renderKeywordRules();
    });

    document.getElementById('reset-selectors-btn').addEventListener('click', () => {
      draftState.selectors = deepClone(DEFAULT_SELECTORS);
      renderSelectorsTab();
      showToast('已恢复默认选择器（请点击保存）');
    });

    document.getElementById('export-config-btn').addEventListener('click', () => {
      collectFormValues();
      const exportData = {
        settings: draftState.settings,
        wechatPool: draftState.wechatPool,
        timeRules: draftState.timeRules,
        followUpTemplates: draftState.followUpTemplates,
        keywordRules: draftState.keywordRules,
        selectors: draftState.selectors,
        blacklist: draftState.blacklist,
        whitelist: draftState.whitelist,
        wechatNotify: draftState.wechatNotify
      };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mt-plugin-config-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('import-config-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (parsed.settings) draftState.settings = parsed.settings;
        if (Array.isArray(parsed.wechatPool)) draftState.wechatPool = parsed.wechatPool;
        if (Array.isArray(parsed.timeRules)) draftState.timeRules = parsed.timeRules;
        if (Array.isArray(parsed.followUpTemplates)) draftState.followUpTemplates = parsed.followUpTemplates;
        if (Array.isArray(parsed.keywordRules)) draftState.keywordRules = parsed.keywordRules;
        if (parsed.selectors) draftState.selectors = parsed.selectors;
        if (Array.isArray(parsed.blacklist)) draftState.blacklist = parsed.blacklist;
        if (Array.isArray(parsed.whitelist)) draftState.whitelist = parsed.whitelist;
        if (parsed.wechatNotify) draftState.wechatNotify = parsed.wechatNotify;

        renderGeneralTab();
        await renderWechatPoolTab();
        renderTimeRulesTab();
        renderFollowUpTab();
        renderSelectorsTab();
        renderNotifyTab();
        showToast('配置已导入，请点击「保存全部设置」生效');
      } catch (err) {
        alert(`导入失败：${err.message}`);
      }
    });

    // Live sync if user picks elements on the Meituan page
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[STORAGE_KEYS.SELECTORS]) {
        draftState.selectors = changes[STORAGE_KEYS.SELECTORS].newValue;
        renderSelectorsTab();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
