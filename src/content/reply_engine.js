(function (root) {
  'use strict';

  const MT = (root.MTPlugin = root.MTPlugin || {});
  const {
    STORAGE_KEYS,
    MESSAGE_TYPES,
    SEND_MODES,
    LOG_CATEGORIES,
    DEFAULT_FOLLOW_UP_TEMPLATES
  } = MT.CONSTANTS;
  const {
    randomDelay,
    sleep,
    getTodayDateKey,
    pickNonRepeatingTemplate
  } = MT.UTILS;
  const { selectWechatAccount, matchKeywordRule, matchTimeRule } = MT.ROUTING;
  const {
    storageSet,
    rolloverDailyCountsIfNeeded,
    getScanStateAndRollover,
    isInCooldown,
    markFingerprintProcessed,
    appendLog,
    incrementDailyStat,
    updateRuntimeState
  } = MT.STORAGE;
  const NotificationDispatcher = MT.NotificationDispatcher;

  class ReplyEngine {
    constructor(domAdapter) {
      this.dom = domAdapter;
      this.isProcessing = false;
      this.processingStartedAt = 0;
      this.activeRunId = 0;
      this.lastLoginAlertAt = 0;
      this.lastDisconnectTriggerAt = 0;
      this.lastQuotaAlertAt = 0;
      this.rescanRequested = false;
      this.rescanDelayMs = 120;
      this.sessionSkipMap = new Map();
      this.lastAutoOpenLogMap = new Map();
      this.lastSwitchAt = 0;
      this.lastReplySentAt = 0;
      this.lastHeartbeatSentAt = 0;
      this.lastHeartbeatSummary = '';
    }

    isRunActive(runId) {
      return runId == null || runId === this.activeRunId;
    }

    async loadScanState() {
      if (typeof getScanStateAndRollover === 'function') {
        return getScanStateAndRollover();
      }
      return rolloverDailyCountsIfNeeded();
    }

    getUnreadSignature(session) {
      return `${String((session && session.badgeText) || '')}::${String((session && session.summaryText) || '')}`;
    }

    recordSessionSkip(customerInfo, unreadSessions, ttlMs = 20000) {
      if (!Array.isArray(unreadSessions) || unreadSessions.length === 0) return;
      const until = Date.now() + ttlMs;
      const activeMatch = unreadSessions.find(
        (s) =>
          s.isActive ||
          (customerInfo &&
            ((s.conversationId && s.conversationId === customerInfo.customerId) ||
              (s.name && s.name === customerInfo.customerName)))
      );
      if (activeMatch && activeMatch.sessionKey) {
        this.sessionSkipMap.set(activeMatch.sessionKey, {
          until,
          sig: this.getUnreadSignature(activeMatch)
        });
      }
    }

    trySwitchToNextUnreadSession(settings, unreadSessions, customerInfo = null) {
      if (!settings || !settings.autoSwitchUnreadSession) return false;
      if (!Array.isArray(unreadSessions) || unreadSessions.length === 0) return false;
      const now = Date.now();
      if (now - this.lastSwitchAt < 1500) return false;
      if (now - this.lastReplySentAt < 2500) {
        const hasOtherUnread = unreadSessions.some((s) => s && !s.isActive);
        if (hasOtherUnread) {
          this.rescanRequested = true;
          this.rescanDelayMs = Math.max(200, 2550 - (now - this.lastReplySentAt));
        }
        return false;
      }

      // Prune expired skip entries
      for (const [k, v] of this.sessionSkipMap.entries()) {
        if (!v || v.until <= now) {
          this.sessionSkipMap.delete(k);
        }
      }

      const candidates = unreadSessions.filter((s) => {
        if (!s || s.isActive) return false;
        if (
          customerInfo &&
          ((s.conversationId && s.conversationId === customerInfo.customerId) ||
            (s.name && s.name === customerInfo.customerName && customerInfo.customerName !== '当前咨询客户'))
        ) {
          return false;
        }
        const skipEntry = this.sessionSkipMap.get(s.sessionKey);
        if (skipEntry && skipEntry.until > now && skipEntry.sig === this.getUnreadSignature(s)) {
          return false;
        }
        return true;
      });

      if (candidates.length === 0) return false;
      const nextSession = candidates[0];
      const clicked =
        typeof this.dom.clickSessionElement === 'function'
          ? this.dom.clickSessionElement(nextSession.element)
          : Boolean(nextSession.element && nextSession.element.click && (nextSession.element.click(), true));
      if (clicked) {
        this.lastSwitchAt = now;
        this.rescanRequested = true;
        this.rescanDelayMs = 900;
        const logKey = nextSession.sessionKey || nextSession.name;
        const lastLogAt = this.lastAutoOpenLogMap.get(logKey) || 0;
        if (now - lastLogAt > 10000) {
          this.lastAutoOpenLogMap.set(logKey, now);
          appendLog({
            category: LOG_CATEGORIES.SYSTEM,
            level: 'info',
            customerName: nextSession.name,
            detail: `检测到未打开的未读会话（${nextSession.badgeText || '未读'}），已自动点开准备回复`
          }).catch(() => {});
        }
      }
      return clicked;
    }

    isBusy() {
      return this.isProcessing;
    }

    buildSingleWechatText(account) {
      const greeting = String(account.greetingMessage || '').trim();
      const wx = String(account.wechatId || '').trim();
      if (!greeting) return wx;
      if (greeting.includes('{wechat}')) {
        return greeting.replace(/\{wechat\}/g, wx);
      }
      if (wx && !greeting.includes(wx)) {
        return `${greeting} ${wx}`;
      }
      return greeting;
    }

    isCustomerAllowed(customerInfo, blacklist, whitelist) {
      const name = String(customerInfo.customerName || '').trim().toLowerCase();
      const id = String(customerInfo.customerId || '').trim().toLowerCase();

      const matchesList = (list) =>
        (Array.isArray(list) ? list : []).some((entry) => {
          const val = String(entry || '').trim().toLowerCase();
          return val && (val === name || val === id || (name && name.includes(val)));
        });

      if (matchesList(blacklist)) {
        return { allowed: false, reason: '命中黑名单' };
      }
      if (Array.isArray(whitelist) && whitelist.length > 0 && !matchesList(whitelist)) {
        return { allowed: false, reason: '未在白名单中' };
      }
      return { allowed: true };
    }

    async verifyAfterDelay(expectedFingerprint, idleSeconds) {
      const latestState = await this.loadScanState();
      if (!latestState.settings.enabled) {
        return { ok: false, reason: '插件已暂停' };
      }
      const busyCheck = this.dom.isHumanBusy(idleSeconds);
      if (busyCheck.busy) {
        return { ok: false, reason: busyCheck.reason };
      }
      const customerInfo = this.dom.getActiveCustomerInfo();
      const messages = this.dom.getMessages(customerInfo.customerId);
      const nonSystem = messages.filter((m) => m.role !== 'system');
      const tail = nonSystem[nonSystem.length - 1];
      if (!tail || tail.role !== 'customer') {
        return { ok: false, reason: '人工已抢先回复或尾消息已变更' };
      }
      if (tail.fingerprint !== expectedFingerprint) {
        this.rescanRequested = true;
        return { ok: false, reason: '客户发送了更新消息，转下一轮处理' };
      }
      return { ok: true, latestState };
    }

    async checkPageHealth(settings) {
      const loginCheck = this.dom.detectLoginRequired(settings.loginKeywords);
      if (loginCheck.detected) {
        if (Date.now() - this.lastLoginAlertAt > 60 * 1000) {
          this.lastLoginAlertAt = Date.now();
          await NotificationDispatcher.onCriticalAlert({
            type: 'login_required',
            reason: loginCheck.reason
          });
        }
        return { healthy: false, isLoginPage: true, reason: loginCheck.reason };
      }

      if (settings.autoRefresh && settings.autoRefresh.reloadOnDisconnectText) {
        const dc = this.dom.detectDisconnectText(settings.disconnectKeywords);
        if (dc.detected && Date.now() - this.lastDisconnectTriggerAt > 20 * 1000) {
          this.lastDisconnectTriggerAt = Date.now();
          await appendLog({
            category: LOG_CATEGORIES.REFRESH,
            level: 'warn',
            detail: `检测到页面异常提示「${dc.keyword}」，立即请求安全刷新恢复`
          });
          chrome.runtime.sendMessage({ type: MESSAGE_TYPES.FORCE_SAFE_REFRESH }).catch(() => {});
          return { healthy: false, isLoginPage: false, reason: dc.keyword };
        }
      }

      return { healthy: true, isLoginPage: false };
    }

    async handleRiskCheckAfterSend(settings, runtimeState) {
      await sleep(400);
      const risk = this.dom.detectRiskWarning(settings.riskKeywords);
      if (!risk.detected) {
        if (runtimeState.consecutiveErrors > 0) {
          await updateRuntimeState({ consecutiveErrors: 0 });
        }
        return;
      }

      const nextErrors = Number(runtimeState.consecutiveErrors || 0) + 1;
      await updateRuntimeState({ consecutiveErrors: nextErrors });
      await incrementDailyStat('alerts');
      await appendLog({
        category: LOG_CATEGORIES.ALERT,
        level: 'error',
        detail: `检测到风控/发送异常提示「${risk.keyword}」（连续第 ${nextErrors} 次）`
      });

      await NotificationDispatcher.onCriticalAlert({
        type: 'risk_warning',
        title: '【风控告警】美团开店宝消息发送异常',
        message: `页面出现「${risk.keyword}」（连续 ${nextErrors} 次），请及时核查！`
      });

      if (nextErrors >= Number(settings.maxConsecutiveErrors || 3)) {
        const nextSettings = Object.assign({}, settings, { enabled: false });
        await storageSet({ [STORAGE_KEYS.SETTINGS]: nextSettings });
        await appendLog({
          category: LOG_CATEGORIES.ALERT,
          level: 'error',
          detail: `连续异常达到 ${nextErrors} 次，已自动暂停插件以防账号风控！`
        });
      }
    }

    async fetchQrImageFromBackground(qrImageKey) {
      if (!qrImageKey) return null;
      try {
        const res = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.GET_QR_IMAGE,
          key: qrImageKey
        });
        if (res && res.ok && res.record && res.record.dataUrl) {
          return res.record;
        }
      } catch (_err) {
        return null;
      }
      return null;
    }

    async executeLeadReply(state, customerInfo, lastMsg, runId = null) {
      const { settings, wechatPool, timeRules, runtimeState } = state;

      if (
        settings.keywordFilterMode === 'keywords' &&
        Array.isArray(settings.triggerKeywords) &&
        settings.triggerKeywords.length > 0
      ) {
        const hit = settings.triggerKeywords.some((kw) => kw && lastMsg.text.includes(kw));
        if (!hit) {
          return this.executeFollowUpReply(
            state,
            customerInfo,
            lastMsg,
            state.customerStates[customerInfo.customerId],
            runId
          );
        }
      }

      const selection = selectWechatAccount({
        wechatPool,
        timeRules,
        settings,
        roundRobinIndexMap: runtimeState.roundRobinIndexMap,
        now: new Date()
      });

      if (!selection.ok) {
        if (
          (selection.reason === 'quota_exhausted' || selection.reason === 'no_bound_wechat') &&
          Date.now() - this.lastQuotaAlertAt > 10 * 60 * 1000
        ) {
          this.lastQuotaAlertAt = Date.now();
          await incrementDailyStat('alerts');
          const isUnbound = selection.reason === 'no_bound_wechat';
          const ruleName = selection.rule ? selection.rule.name : '';
          const detailText = isUnbound
            ? `当前时段「${ruleName}」未绑定任何已启用的微信号，请前往「设置 -> 分时段排班路由」勾选微信号`
            : `当前时段「${ruleName}」绑定微信号今日额度已全部耗尽（${selection.boundDetails || ''}）`;
          await appendLog({
            category: LOG_CATEGORIES.ALERT,
            level: 'warn',
            customerName: customerInfo.customerName,
            detail: detailText
          });
          await NotificationDispatcher.onCriticalAlert({
            type: selection.reason,
            timeRuleId: selection.rule ? selection.rule.id : '',
            timeRuleName: ruleName,
            title: isUnbound ? '【配置告警】当前时段未绑定可用微信号' : '【额度告警】微信号今日发送上限已满',
            message: detailText
          });
        }
        return { skipped: true, reason: selection.reason || 'routing_failed' };
      }

      const account = selection.account;
      const firstDelayMs = await randomDelay(settings.replyDelayRangeMs);
      if (!this.isRunActive(runId)) {
        return { cancelled: true };
      }

      const verify = await this.verifyAfterDelay(
        lastMsg.fingerprint,
        settings.autoRefresh.idleAfterInputSeconds
      );
      if (!verify.ok) {
        await appendLog({
          category: LOG_CATEGORIES.SYSTEM,
          level: 'info',
          customerName: customerInfo.customerName,
          detail: `首响取消：${verify.reason}`
        });
        return { skipped: true, reason: verify.reason };
      }

      const delayNotes = [`首响 ${firstDelayMs}ms`];
      let logCategory = LOG_CATEGORIES.LEAD;

      if (account.sendMode === SEND_MODES.SPLIT) {
        logCategory = LOG_CATEGORIES.SPLIT;
        const greeting = String(account.greetingMessage || '').trim();
        const segments = (Array.isArray(account.segments) ? account.segments : [])
          .map((s) => String(s || '').trim())
          .filter(Boolean);

        if (greeting) {
          await this.dom.sendTextMessage(greeting);
          if (segments.length > 0) {
            const d0 = await randomDelay(settings.segmentDelayRangeMs);
            delayNotes.push(`问候后 ${d0}ms`);
          }
        }

        for (let i = 0; i < segments.length; i += 1) {
          if (!this.isRunActive(runId)) return { cancelled: true };
          const busyCheck = this.dom.isHumanBusy(settings.autoRefresh.idleAfterInputSeconds);
          if (busyCheck.busy) {
            await appendLog({
              category: LOG_CATEGORIES.ALERT,
              level: 'warn',
              customerName: customerInfo.customerName,
              wechatId: account.wechatId,
              detail: `分段发送中断（${busyCheck.reason}）`
            });
            break;
          }
          await this.dom.sendTextMessage(segments[i]);
          if (i < segments.length - 1) {
            const segDelay = await randomDelay(settings.segmentDelayRangeMs);
            delayNotes.push(`段${i + 1}->${i + 2} ${segDelay}ms`);
          }
        }
        await incrementDailyStat('splitReplies');
      } else if (account.sendMode === SEND_MODES.QR_WITH_GREETING) {
        logCategory = LOG_CATEGORIES.QR;
        // PRD rule: Strictly send greeting first -> random 1~3s delay -> send QR code image
        const greeting =
          String(account.greetingMessage || '').trim() ||
          '您好，很高兴为您服务！您可以直接扫码添加下方客服微信~';
        await this.dom.sendTextMessage(greeting);

        const imgDelay = await randomDelay(settings.imageAfterGreetingDelayRangeMs);
        if (!this.isRunActive(runId)) return { cancelled: true };
        delayNotes.push(`图文间隔 ${imgDelay}ms`);

        const qrRecord = await this.fetchQrImageFromBackground(account.qrImageKey);
        const imgResult = await this.dom.sendImageMessage(qrRecord);
        if (!imgResult.ok) {
          await appendLog({
            category: LOG_CATEGORIES.ALERT,
            level: 'warn',
            customerName: customerInfo.customerName,
            wechatId: account.wechatId,
            detail: `二维码发送失败（${imgResult.error}）`
          });

          if (account.fallbackToTextIfImageFails) {
            const fallbackParts =
              Array.isArray(account.segments) && account.segments.length > 0
                ? account.segments.filter(Boolean)
                : [account.wechatId].filter(Boolean);
            for (let i = 0; i < fallbackParts.length; i += 1) {
              const fbDelay = await randomDelay(settings.segmentDelayRangeMs);
              if (!this.isRunActive(runId)) return { cancelled: true };
              delayNotes.push(`降级文本 ${fbDelay}ms`);
              await this.dom.sendTextMessage(fallbackParts[i]);
            }
          }
        }
        await incrementDailyStat('qrReplies');
      } else {
        const text = this.buildSingleWechatText(account);
        await this.dom.sendTextMessage(text);
      }

      // Persist processed fingerprint, customer cooldown, quota count & stats
      this.lastReplySentAt = Date.now();
      await markFingerprintProcessed(lastMsg.fingerprint);

      const latest = await this.loadScanState();
      const updatedCustomerStates = Object.assign({}, latest.customerStates);
      const prevCust = updatedCustomerStates[customerInfo.customerId] || {};
      const nowTs = Date.now();
      updatedCustomerStates[customerInfo.customerId] = Object.assign({}, prevCust, {
        customerName: customerInfo.customerName,
        lastWechatSentAt: nowTs,
        lastWechatSentDateKey: getTodayDateKey(),
        lastWechatId: account.id,
        lastMessageFingerprint: lastMsg.fingerprint,
        updatedAt: nowTs
      });

      const updatedPool = latest.wechatPool.map((w) =>
        w.id === account.id ? Object.assign({}, w, { todayCount: Number(w.todayCount || 0) + 1 }) : w
      );

      await storageSet({
        [STORAGE_KEYS.CUSTOMER_STATES]: updatedCustomerStates,
        [STORAGE_KEYS.WECHAT_POOL]: updatedPool
      });
      await updateRuntimeState({ roundRobinIndexMap: selection.nextRoundRobinMap });
      await incrementDailyStat('leadReplies');

      await appendLog({
        category: logCategory,
        level: 'info',
        customerName: customerInfo.customerName,
        wechatId: account.wechatId,
        delayMs: firstDelayMs,
        detail: `[${selection.rule ? selection.rule.name : '兜底号'}] 模式=${account.sendMode} | ${delayNotes.join('，')}`
      });

      await NotificationDispatcher.onNewInquiry({
        customerId: customerInfo.customerId,
        customerName: customerInfo.customerName,
        messageText: lastMsg.text,
        wechatId: account.wechatId,
        wechatRemark: account.remark || '',
        wechatPoolId: account.id,
        sendMode: account.sendMode,
        timeRuleId: selection.rule ? selection.rule.id : '',
        timeRuleName: selection.rule ? selection.rule.name : '兜底号',
        title: `【美团新咨询】${customerInfo.customerName}`,
        message: `客户：${customerInfo.customerName}\n咨询内容：${lastMsg.text}\n处理状态：已自动下发(${account.remark || account.wechatId})`
      });

      await this.handleRiskCheckAfterSend(latest.settings, latest.runtimeState);
    }

    async executeFollowUpReply(state, customerInfo, lastMsg, customerState, runId = null) {
      const { settings, followUpTemplates, keywordRules, wechatNotify } = state;
      if (!settings.followUp || !settings.followUp.enabled) {
        return { skipped: true, reason: 'follow_up_disabled' };
      }

      const today = getTodayDateKey();
      const countToday =
        customerState && customerState.followUpDate === today
          ? Number(customerState.followUpCountToday || 0)
          : 0;
      const maxDaily = Number(settings.followUp.maxDailyPerCustomer || 0);

      // maxDaily === 0 means unlimited: always reply with a follow-up so merchant is the last sender
      if (maxDaily > 0 && countToday >= maxDaily) {
        await markFingerprintProcessed(lastMsg.fingerprint);
        await appendLog({
          category: LOG_CATEGORIES.FOLLOW_UP,
          level: 'info',
          customerName: customerInfo.customerName,
          detail: `客户今日兜底次数已达上限 (${maxDaily}次)，不再自动补发`
        });
        return { skipped: true, reason: 'max_daily_reached' };
      }

      const delayMs = await randomDelay(settings.followUp.delayRangeMs);
      if (!this.isRunActive(runId)) {
        return { cancelled: true };
      }
      const verify = await this.verifyAfterDelay(
        lastMsg.fingerprint,
        settings.autoRefresh.idleAfterInputSeconds
      );
      if (!verify.ok) {
        return { skipped: true, reason: verify.reason };
      }

      const matchedKeywordRule = matchKeywordRule(keywordRules, lastMsg.text);
      let replyText = '';
      if (matchedKeywordRule) {
        const kwVariants = String(matchedKeywordRule.replyText || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        const prevKwMap = (customerState && customerState.lastKeywordReplies) || {};
        replyText = pickNonRepeatingTemplate(kwVariants, prevKwMap[matchedKeywordRule.id] || '');
      } else {
        const templatePool =
          Array.isArray(followUpTemplates) && followUpTemplates.length > 0
            ? followUpTemplates
            : DEFAULT_FOLLOW_UP_TEMPLATES;
        replyText = pickNonRepeatingTemplate(
          templatePool,
          customerState ? customerState.lastFollowUpText : ''
        );
      }
      if (!replyText) return;

      this.lastReplySentAt = Date.now();
      await this.dom.sendTextMessage(replyText);
      await markFingerprintProcessed(lastMsg.fingerprint);

      const latest = await this.loadScanState();
      const updatedCustomerStates = Object.assign({}, latest.customerStates);
      const prev = updatedCustomerStates[customerInfo.customerId] || {};
      const nextKwMap = Object.assign({}, prev.lastKeywordReplies || {});
      if (matchedKeywordRule) {
        nextKwMap[matchedKeywordRule.id] = replyText;
      }
      updatedCustomerStates[customerInfo.customerId] = Object.assign({}, prev, {
        customerName: customerInfo.customerName,
        followUpDate: today,
        followUpCountToday: countToday + 1,
        lastFollowUpText: matchedKeywordRule ? prev.lastFollowUpText : replyText,
        lastKeywordReplies: nextKwMap,
        lastMessageFingerprint: lastMsg.fingerprint,
        updatedAt: Date.now()
      });

      await storageSet({ [STORAGE_KEYS.CUSTOMER_STATES]: updatedCustomerStates });
      await incrementDailyStat(matchedKeywordRule ? 'keywordFollowUpReplies' : 'followUpReplies');

      const limitNote = maxDaily > 0 ? `${countToday + 1}/${maxDaily}` : `第 ${countToday + 1} 次`;
      const actionNote = matchedKeywordRule
        ? `关键词兜底「${matchedKeywordRule.name || matchedKeywordRule.keywords.join('/')}」`
        : '通用兜底回复';
      await appendLog({
        category: matchedKeywordRule ? LOG_CATEGORIES.KEYWORD_FOLLOW_UP : LOG_CATEGORIES.FOLLOW_UP,
        level: 'info',
        customerName: customerInfo.customerName,
        delayMs,
        detail: `${actionNote}（${limitNote}）：${replyText}`
      });

      // Phase 2 hook: urgent keyword detection or optional follow-up notification
      const activeRule = matchTimeRule(state.timeRules, new Date());
      const lastAccount =
        customerState && customerState.lastWechatId
          ? (state.wechatPool || []).find((w) => w.id === customerState.lastWechatId)
          : null;
      const lastWechatId = lastAccount ? lastAccount.wechatId : '';
      const lastWechatRemark = lastAccount ? lastAccount.remark || '' : '';
      const urgentKeywords = (wechatNotify && wechatNotify.urgentKeywords) || [];
      const hitKw = urgentKeywords.find((kw) => kw && lastMsg.text.includes(kw));
      if (hitKw) {
        await NotificationDispatcher.onKeywordMatch({
          customerId: customerInfo.customerId,
          customerName: customerInfo.customerName,
          keyword: hitKw,
          messageText: lastMsg.text,
          wechatId: lastWechatId,
          wechatRemark: lastWechatRemark,
          timeRuleId: activeRule ? activeRule.id : '',
          timeRuleName: activeRule ? activeRule.name : '',
          title: `【建议人工跟进】命中关键词「${hitKw}」`,
          message: `客户：${customerInfo.customerName}\n最新消息：${lastMsg.text}`
        });
      } else if (wechatNotify && wechatNotify.events && wechatNotify.events.onFollowUp) {
        await NotificationDispatcher.onFollowUp({
          customerId: customerInfo.customerId,
          customerName: customerInfo.customerName,
          messageText: lastMsg.text,
          wechatId: lastWechatId,
          wechatRemark: lastWechatRemark,
          timeRuleId: activeRule ? activeRule.id : '',
          timeRuleName: activeRule ? activeRule.name : '',
          title: `【美团客户追问】${customerInfo.customerName}`,
          message: `客户：${customerInfo.customerName}\n追问内容：${lastMsg.text}\n已自动兜底回复：${replyText}`
        });
      }

      await this.handleRiskCheckAfterSend(latest.settings, latest.runtimeState);
    }

    async scanAndProcess() {
      if (this.isProcessing) {
        if (this.processingStartedAt > 0 && Date.now() - this.processingStartedAt > 30000) {
          this.activeRunId += 1;
          this.isProcessing = false;
          this.processingStartedAt = 0;
          await appendLog({
            category: LOG_CATEGORIES.ALERT,
            level: 'warn',
            detail: '检测到回复队列超时卡死（可能页面曾被浏览器降频挂起），已自动解锁恢复'
          });
        } else {
          return;
        }
      }
      const runId = ++this.activeRunId;
      this.isProcessing = true;
      this.processingStartedAt = Date.now();

      try {
        const state = await this.loadScanState();
        const { settings, blacklist, whitelist, customerStates, processedFingerprints } = state;

        this.dom.updateSelectors(state.selectors);

        const hasConv =
          typeof this.dom.hasConversationView === 'function'
            ? this.dom.hasConversationView()
            : Boolean(this.dom.getChatInput());
        const hasIM = this.dom.hasIMWorkbench();
        const isSubFrame = typeof window !== 'undefined' && window.top !== window;
        if (!hasIM && isSubFrame) {
          return;
        }

        const health = await this.checkPageHealth(settings);
        if (hasConv && typeof this.dom.scrollToBottomIfNewMessageBubble === 'function') {
          if (this.dom.scrollToBottomIfNewMessageBubble()) {
            await sleep(80);
          }
        }
        const customerInfo = hasConv ? this.dom.getActiveCustomerInfo() : { customerId: '', customerName: '' };
        const messages = hasConv ? this.dom.getMessages(customerInfo.customerId) : [];
        const nonSystem = messages.filter((m) => m.role !== 'system');
        const lastMsg = nonSystem[nonSystem.length - 1];
        const unreadSessions = hasIM ? this.dom.getUnreadSessions() : [];

        try {
          if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
            const hbSummary = `${hasIM}:${hasConv}:${health.isLoginPage}:${customerInfo.customerName}:${nonSystem.length}:${lastMsg ? lastMsg.role : 'none'}:${unreadSessions.length}`;
            const nowHb = Date.now();
            if (hbSummary !== this.lastHeartbeatSummary || nowHb - this.lastHeartbeatSentAt >= 5000) {
              this.lastHeartbeatSentAt = nowHb;
              this.lastHeartbeatSummary = hbSummary;
              Promise.resolve(
                chrome.runtime.sendMessage({
                  type: MESSAGE_TYPES.HEARTBEAT_PAGE_STATE,
                  hasIM,
                  isLoginPage: health.isLoginPage,
                  pageDiag: hasIM
                    ? {
                        hasIM: true,
                        hasConv,
                        customerName: customerInfo.customerName || (hasConv ? '' : '未选中会话(监听列表)'),
                        messageCount: nonSystem.length,
                        lastRole: lastMsg ? lastMsg.role : 'none',
                        lastText: lastMsg ? String(lastMsg.text || '').slice(0, 40) : '',
                        unreadCount: unreadSessions.length,
                        unopenedUnreadCount: unreadSessions.filter((s) => !s.isActive).length,
                        updatedAt: nowHb
                      }
                    : { hasIM: false, updatedAt: nowHb }
                })
              ).catch(() => {});
            }
          }
        } catch (_err) {
          // ignore invalidated context
        }

        if (!hasIM || !health.healthy || !settings.enabled) {
          return;
        }

        const nowScan = Date.now();
        if (this.lastSwitchAt > 0 && nowScan - this.lastSwitchAt < 650) {
          // Wait briefly for React/network to finish mounting the newly clicked session
          return;
        }

        const busy = this.dom.isHumanBusy(settings.autoRefresh.idleAfterInputSeconds);
        if (busy.busy) {
          return;
        }

        const recentlySwitched = this.lastSwitchAt > 0 && nowScan - this.lastSwitchAt < 2500;
        const recentlyReplied = this.lastReplySentAt > 0 && nowScan - this.lastReplySentAt < 2500;

        // Empty right-hand view after refresh or before clicking any session: inspect left unread panel
        if (!hasConv) {
          this.trySwitchToNextUnreadSession(settings, unreadSessions, null);
          return;
        }

        if (!lastMsg || lastMsg.role !== 'customer') {
          if (!recentlySwitched && !recentlyReplied) {
            this.recordSessionSkip(customerInfo, unreadSessions, 15000);
            this.trySwitchToNextUnreadSession(settings, unreadSessions, customerInfo);
          }
          return;
        }

        if (processedFingerprints[lastMsg.fingerprint]) {
          if (!recentlySwitched && !recentlyReplied) {
            this.recordSessionSkip(customerInfo, unreadSessions, 20000);
            this.trySwitchToNextUnreadSession(settings, unreadSessions, customerInfo);
          }
          return;
        }

        const allow = this.isCustomerAllowed(customerInfo, blacklist, whitelist);
        if (!allow.allowed) {
          await markFingerprintProcessed(lastMsg.fingerprint);
          await appendLog({
            category: LOG_CATEGORIES.SYSTEM,
            level: 'info',
            customerName: customerInfo.customerName,
            detail: `跳过回复（${allow.reason}）`
          });
          this.recordSessionSkip(customerInfo, unreadSessions, 30000);
          this.trySwitchToNextUnreadSession(settings, unreadSessions, customerInfo);
          return;
        }

        const customerState = customerStates[customerInfo.customerId];
        let execResult = null;
        if (isInCooldown(customerState, settings.cooldownHours, Date.now(), settings.cooldownMode || 'calendar_day')) {
          execResult = await this.executeFollowUpReply(state, customerInfo, lastMsg, customerState, runId);
        } else {
          execResult = await this.executeLeadReply(state, customerInfo, lastMsg, runId);
        }

        if (!this.isRunActive(runId)) return;
        if (execResult && execResult.skipped) {
          this.recordSessionSkip(customerInfo, unreadSessions, 30000);
          this.trySwitchToNextUnreadSession(settings, unreadSessions, customerInfo);
        } else {
          this.rescanRequested = true;
          this.rescanDelayMs = 120;
        }
      } catch (err) {
        await appendLog({
          category: LOG_CATEGORIES.ALERT,
          level: 'error',
          detail: `处理消息异常：${err && err.message ? err.message : String(err)}`
        });
      } finally {
        if (this.activeRunId === runId) {
          this.isProcessing = false;
          this.processingStartedAt = 0;
          if (this.rescanRequested) {
            const delay = Math.max(120, Number(this.rescanDelayMs || 120));
            this.rescanRequested = false;
            this.rescanDelayMs = 120;
            setTimeout(() => this.scanAndProcess(), delay);
          }
        }
      }
    }
  }

  MT.ReplyEngine = ReplyEngine;
})(typeof globalThis !== 'undefined' ? globalThis : self);
