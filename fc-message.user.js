// ==UserScript==
// @name         美团FC-短信模板手动发送（仅本人）
// @namespace    http://tampermonkey.net/
// @version      1.9.0
// @description  新增:分期模板功能,最长六个月
// @author       张元庆
// @match        https://fc-ops.sankuai.com/*
// @grant        GM_info
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';
    if (window.__FC_SMS_HELPER__) return;
    window.__FC_SMS_HELPER__ = true;

    /* =========================================================
     * 单标签页独占：用浏览器原生 Web Locks 占用一个锁，
     * 只有持有锁的那个标签页运行脚本，其它标签页只显示提示，不会互相抢。
     * ========================================================= */
    const FORCE_KEY = 'fc_sms_force';
    let MY_TAB = '';
    try {
        MY_TAB = sessionStorage.getItem('fc_sms_tab_id') || '';
        if (!MY_TAB) {
            MY_TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
            sessionStorage.setItem('fc_sms_tab_id', MY_TAB);
        }
    } catch (e) {
        MY_TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    let leaderStarted = false;
    let releaseLock = null;

    // 不带按钮的提示（或带按钮，由调用方决定行为）
    function showLockTip(text, onClick) {
        let tip = document.getElementById('fcSmsLockTip');
        if (!tip) {
            tip = document.createElement('div');
            tip.id = 'fcSmsLockTip';
            document.body.appendChild(tip);
        }
        tip.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;align-items:center;gap:8px;' +
            'background:#1f2430;border:1px solid #333a48;border-radius:8px;padding:8px 10px;color:#9aa7bd;' +
            'font:12px/1.5 -apple-system,"Microsoft YaHei",Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35)';
        tip.innerHTML = '<span>' + text + '</span>';
        if (onClick) {
            const btn = document.createElement('button');
            btn.textContent = '在本页启用';
            btn.style.cssText = 'border:0;border-radius:6px;padding:4px 8px;background:#3b6ef6;color:#fff;cursor:pointer;font:inherit';
            btn.addEventListener('click', onClick);
            tip.appendChild(btn);
        }
        return tip;
    }

    function hideLockTip() {
        const tip = document.getElementById('fcSmsLockTip');
        if (tip) tip.style.display = 'none';
    }

    /* 归属锁定：把「由哪个标签页运行」记在本地存储里，刷新也不释放，
       只有你主动在别的页面点「在本页启用」才会换人。 */
    const OWNER_KEY = 'fc_sms_owner';

    function readOwner() {
        try { return localStorage.getItem(OWNER_KEY) || ''; } catch (e) { return ''; }
    }
    function writeOwner() {
        try { localStorage.setItem(OWNER_KEY, MY_TAB); } catch (e) { }
    }

    function startGate() {
        const owner = readOwner();
        if (!owner || owner === MY_TAB) {
            writeOwner();
            startLeader();
            return;
        }
        // 已被其它页面占用：只提示，不抢、不排队
        showLockTip('短信助手已在另一个标签页运行，本页不启用', onEnableHere);
    }

    function onEnableHere() {
        writeOwner();
        // 手动交接：直接把本页接管，无需刷新
        startLeader();
        try { localStorage.setItem(FORCE_KEY, MY_TAB + '|' + Date.now()); } catch (e) { }
    }

    function startLeader() {
        if (leaderStarted) return;
        leaderStarted = true;
        hideLockTip();
        initPanel();
    }

    function initPanel() {
    /* =========================================================
     * 配置
     * ========================================================= */
    const CFG = {
        rate: 0.8,          // 本金折扣
        roundTo: 100,       // 折后金额向上取整到百元
        hoverWait: 800,     // 每次悬浮后等待弹层出现
        selfGap: 2500,      // 同一案件：发完一个本人号码后，等多久再发下一个
        autoScan: 2000,     // 自动识别间隔
        autoNextTask: false, // 是否自动点「下一任务」：false=本案件发完即停，需手动点
        nextTaskTimeout: 20000,
        maxIdleWait: 60000
    };

    const state = { busy: false, lastSig: '', textDirty: false, textDirtySig: '', dirtyTipShown: false, confirmCancel: null };

    /* ---------- 在线更新 ---------- */
    // 版本号以脚本文件头部的 @version 为准（开源更新后自动跟随）
    const SCRIPT_VER = (function () {
        try {
            if (typeof GM_info !== 'undefined' && GM_info && GM_info.script && GM_info.script.version) {
                return String(GM_info.script.version);
            }
        } catch (e) { }
        return '1.9.0';
    })();
    const UPDATE_URLS = [
        'https://raw.githubusercontent.com/xback111/fc-message/refs/heads/main/fc-message.user.js',
        'https://raw.githubusercontent.com/xback111/fc-message/refs/heads/main/fc-message.js'
    ];
    const UPDATE_PROXIES = [
        'https://gh-proxy.com/',
        'https://ghfast.top/',
        ''
    ];

    function parseVer(v) {
        return String(v || '0').split('.').map(n => parseInt(n, 10) || 0);
    }
    function compareVer(a, b) {
        const x = parseVer(a), y = parseVer(b);
        const len = Math.max(x.length, y.length);
        for (let i = 0; i < len; i++) {
            const d = (x[i] || 0) - (y[i] || 0);
            if (d !== 0) return d > 0 ? 1 : -1;
        }
        return 0;
    }
    async function fetchRemoteScript() {
        let lastErr = null;
        for (const base of UPDATE_URLS) {
            for (const prefix of UPDATE_PROXIES) {
                const url = (prefix ? prefix : '') + base + '?t=' + Date.now();
                try {
                    const ctrl = ('AbortController' in window) ? new AbortController() : null;
                    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
                    const res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
                    if (timer) clearTimeout(timer);
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    const text = await res.text();
                    if (!/@version\s+[\d.]+/.test(text)) throw new Error('内容异常');
                    return { text: text, from: url, url: (prefix ? prefix : '') + base };
                } catch (e) { lastErr = e; }
            }
        }
        throw lastErr || new Error('全部线路失败');
    }

    // 案件结束后是否自动点「下一任务」：手动 / 自动
    const NEXT_KEY = 'fc_sms_auto_next';
    function applyNextMode(mode) {
        CFG.autoNextTask = (mode === 'auto');
        try { localStorage.setItem(NEXT_KEY, mode); } catch (e) { }
        const seg = document.getElementById('fcsSeg');
        if (seg) {
            seg.querySelectorAll('button[data-next]').forEach(b => {
                b.classList.toggle('on', b.getAttribute('data-next') === mode);
            });
        }
        log(mode === 'auto' ? '🔁 已切换为自动：本案件发完自动点「下一任务」循环' : '✋ 已切换为手动：本案件发完即停，需手动点「下一任务」', 'blue');
    }
    (function initNextMode() {
        let saved = 'manual';
        try { saved = localStorage.getItem(NEXT_KEY) || 'manual'; } catch (e) { }
        CFG.autoNextTask = (saved === 'auto');
    })();
    let autoContinueTimer = null;

    // 运行状态 / 已发送记录持久化（刷新、切案后不丢）
    const RUN_KEY = 'fc_sms_running';
    const SENT_KEY = 'fc_sms_sent';
    function setRunFlag(on) {
        try { localStorage.setItem(RUN_KEY, on ? '1' : '0'); } catch (e) { }
    }
    function saveSent() {
        try { localStorage.setItem(SENT_KEY, JSON.stringify(Array.from(BATCH.sentKeys).slice(-800))); } catch (e) { }
    }
    function loadSent() {
        try {
            const arr = JSON.parse(localStorage.getItem(SENT_KEY) || '[]');
            if (Array.isArray(arr)) arr.forEach(k => BATCH.sentKeys.add(k));
        } catch (e) { }
    }

    const BATCH = {
        running: false,
        stop: false,
        caseSig: '',
        lastContactSig: '',
        lastAutoSig: '',
        userStopped: false,
        wanted: false,
        hardStop: false,
        finishedByDone: false,
        sentKeys: new Set(),
        giveUp: new Set(),
        skippedLogged: new Set(),
        fails: {}
    };

    /* =========================================================
     * 基础工具
     * ========================================================= */
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // 可被「■ 停止」立即打断的等待（只用于等待类，不用于点击时序）
    const stopSleep = ms => new Promise(r => {
        const step = 100;
        let left = ms;
        const t = setInterval(() => {
            left -= step;
            if (BATCH.stop || left <= 0) { clearInterval(t); r(); }
        }, Math.min(step, ms));
    });

    function docOf(el) { return (el && el.ownerDocument) || document; }
    function winOf(el) { const d = docOf(el); return (d && d.defaultView) || window; }

    // 主文档 + 同源 iframe 一起查（页面若把表格放进 iframe 也能找到）
    function qsaAll(selector) {
        const out = [];
        const docs = [document];
        document.querySelectorAll('iframe').forEach(f => {
            try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) { }
        });
        docs.forEach(d => {
            try { d.querySelectorAll(selector).forEach(el => out.push(el)); } catch (e) { }
        });
        return out;
    }

    function visible(el) {
        if (!el || !el.getBoundingClientRect) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const s = winOf(el).getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0.05;
    }

    function textOf(el) {
        return (((el && el.innerText) || (el && el.textContent)) || '').replace(/\u00a0/g, ' ');
    }

    function clsOf(el) {
        if (!el) return '';
        const c = el.className;
        const cs = typeof c === 'string' ? c : (c && c.baseVal) || '';
        const title = (el.getAttribute && (el.getAttribute('title') || el.getAttribute('aria-label'))) || '';
        return (cs + ' ' + title).toLowerCase();
    }

    function simulateRealClick(el) {
        if (!el) return;
        try { el.scrollIntoView({ block: 'center', inline: 'center' }); } catch (e) { }
        const W = winOf(el);
        const r = el.getBoundingClientRect();
        const o = {
            bubbles: true, cancelable: true, view: W,
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0
        };
        el.dispatchEvent(new W.MouseEvent('mousedown', o));
        el.dispatchEvent(new W.MouseEvent('mouseup', o));
        el.dispatchEvent(new W.MouseEvent('click', o));
    }

    function hoverEl(el) {
        if (!el) return;
        const W = winOf(el);
        const r = el.getBoundingClientRect();
        const o = {
            bubbles: true, cancelable: true, view: W,
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
            screenX: r.left + r.width / 2, screenY: r.top + r.height / 2
        };
        ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'].forEach(type => {
            try {
                const ev = type.indexOf('pointer') === 0
                    ? new W.PointerEvent(type, Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, o))
                    : new W.MouseEvent(type, o);
                el.dispatchEvent(ev);
            } catch (e) { }
        });
    }

    function setValue(el, value) {
        el.focus();
        if (el.isContentEditable) {
            el.innerText = value;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
            return;
        }
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && desc.set) desc.set.call(el, value); else el.value = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /* =========================================================
     * 1. 案件信息识别
     * ========================================================= */
    let cachedScope = null;

    function findInfoScope() {
        if (cachedScope && document.body.contains(cachedScope) && visible(cachedScope)) {
            const t = textOf(cachedScope);
            if (t.indexOf('提前结清金额') !== -1 && t.indexOf('剩余本金') !== -1 && t.indexOf('姓名') !== -1) return cachedScope;
        }
        let best = null;
        document.querySelectorAll('div,section,table,tbody,tr').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return;
            const t = textOf(el);
            if (t.length > 1600) return;
            if (!/姓名/.test(t) || !/剩余本金/.test(t) || !/提前结清金额/.test(t)) return;
            if (!best || t.length < best.len) best = { el: el, len: t.length };
        });
        cachedScope = best ? best.el : null;
        return cachedScope || document.body;
    }

    function pickNumber(text, labels) {
        for (let i = 0; i < labels.length; i++) {
            const re = new RegExp(labels[i] + '\\s*[:：]?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)');
            const m = text.match(re);
            if (m) return m[1].replace(/,/g, '');
        }
        return '';
    }

    function cleanName(raw) {
        return (raw || '').replace(/(性别|年龄|证件|身份证|手机号|手机|电话|产品|授信|额度|账号|客户|关系|地址|备注).*$/, '');
    }

    function pickName(text) {
        const m = text.match(/姓名\s*[:：]?\s*([\u4e00-\u9fa5·]{2,8})/);
        return m ? cleanName(m[1]) : '';
    }

    function pickNameFromDom() {
        const nodes = document.querySelectorAll('span,div,label,b,strong,p,td');
        for (const el of nodes) {
            if (el.closest('#fcSmsPanel') || el.children.length || !visible(el)) continue;
            const t = (el.textContent || '').replace(/\s/g, '');
            if (t !== '姓名' && t !== '姓名：' && t !== '姓名:') continue;
            let sib = el.nextElementSibling, guard = 0;
            while (sib && guard++ < 4) {
                const sv = textOf(sib).trim();
                if (sv && /^[\u4e00-\u9fa5·]{2,6}$/.test(sv)) return sv;
                sib = sib.nextElementSibling;
            }
            const pTxt = textOf(el.parentElement).trim();
            const m = pTxt.match(/姓名\s*[:：]?\s*([\u4e00-\u9fa5·]{2,6})/);
            if (m && cleanName(m[1])) return cleanName(m[1]);
        }
        return '';
    }

    function allText() {
        let t = textOf(document.body);
        document.querySelectorAll('iframe').forEach(f => {
            try {
                if (f.contentDocument && f.contentDocument.body) t += '\n' + textOf(f.contentDocument.body);
            } catch (e) { }
        });
        return t;
    }

    // 判断联系人表格是否为空（暂无数据），用于「无号码案件直接跳过」
    // 只要页面上没有任何号码文本，且出现空表提示，就认为该案件确实没有联系电话
    function isContactTableEmpty() {
        const phoneN = phoneLeafs().length;
        const relN = relNodes().length;
        const txt = allText();
        const hasEmptyTip = /暂无数据|暂无联系电话|无数据|没有数据|未查询到/.test(txt);
        if (phoneN === 0 && hasEmptyTip) return true;
        return false;
    }

    function emptyDiag() {
        return '号码节点 ' + phoneLeafs().length + ' 个，关系节点 ' + relNodes().length + ' 个，空表提示 ' +
            (/暂无数据|暂无联系电话|无数据|没有数据|未查询到/.test(allText()) ? '有' : '无');
    }

    function readPage() {
        const scope = findInfoScope();
        let text = textOf(scope);
        if (scope !== document.body) {
            ['姓名', '剩余本金', '提前结清金额'].forEach(k => {
                if (text.indexOf(k) === -1) text += '\n' + allText();
            });
        } else {
            text = allText();
        }
        let name = pickName(text);
        if (!name) name = pickNameFromDom();
        const idm = text.match(/客户号\s*[:：]?\s*([0-9]{6,})/);
        return {
            name: name,
            overdue: pickNumber(text, ['提前结清金额', '逾期金额']),
            principal: pickNumber(text, ['剩余本金', '未还本金']),
            customerId: idm ? idm[1] : ''
        };
    }

    function caseSig() {
        const d = readPage();
        if (!d.name && !d.principal) return '';
        return [d.name, d.overdue, d.principal, d.customerId].join('|');
    }

    // 折扣档位：5~9 折，默认 8 折
    const DISC_KEY_PREFIX = 'fc_sms_disc_';
    const DISC_MIN = 5, DISC_MAX = 9, DISC_DEFAULT = 8;
    const DISC_CN = { 5: '五', 6: '六', 7: '七', 8: '八', 9: '九' };
    const discCache = { p80: DISC_DEFAULT, f80: DISC_DEFAULT };
    function loadDisc(mode) {
        try {
            const v = parseInt(localStorage.getItem(DISC_KEY_PREFIX + mode) || '', 10);
            if (v >= DISC_MIN && v <= DISC_MAX) discCache[mode] = v;
        } catch (e) { }
        return discCache[mode];
    }
    function getDisc(mode) {
        const m = (mode === 'f80') ? 'f80' : 'p80';
        return discCache[m] || loadDisc(m);
    }
    function setDisc(mode, val) {
        const m = (mode === 'f80') ? 'f80' : 'p80';
        const v = Math.min(DISC_MAX, Math.max(DISC_MIN, val));
        discCache[m] = v;
        try { localStorage.setItem(DISC_KEY_PREFIX + m, String(v)); } catch (e) { }
        return v;
    }

    // 分期期数：1~6 期（最长 6 个月），默认 6 期
    const INST_KEY = 'fc_sms_inst_months';
    const INST_MIN = 1, INST_MAX = 6, INST_DEFAULT = 6;
    let instMonths = INST_DEFAULT;
    function loadInstMonths() {
        try {
            const v = parseInt(localStorage.getItem(INST_KEY) || '', 10);
            if (v >= INST_MIN && v <= INST_MAX) instMonths = v;
        } catch (e) { }
        return instMonths;
    }
    function getInstMonths() {
        return instMonths || loadInstMonths();
    }
    function setInstMonths(val) {
        const v = Math.min(INST_MAX, Math.max(INST_MIN, val));
        instMonths = v;
        try { localStorage.setItem(INST_KEY, String(v)); } catch (e) { }
        return v;
    }

    // 计算申请金额：p80=本金按折扣，p=本金原值，f80=提前结清金额按折扣，inst=逾期金额按分期期数均摊
    function calcOffer(principal, overdue, mode) {
        mode = mode || currentMode();
        const p = parseFloat(principal);
        const o = parseFloat(overdue);
        if (mode === 'inst') {
            const n = getInstMonths();
            if (!isFinite(o) || o <= 0 || !n) return '';
            return (Math.ceil(o / n * 100) / 100).toFixed(2);
        }
        if (mode === 'p') {
            return (isFinite(p) && p > 0) ? String(p) : '';
        }
        const rate = getDisc(mode) / 10;
        if (mode === 'f80') {
            if (!isFinite(o) || o <= 0) return '';
            return String(Math.ceil(o * rate / CFG.roundTo) * CFG.roundTo);
        }
        if (!isFinite(p) || !(p > 0)) return '';
        return String(Math.ceil(p * rate / CFG.roundTo) * CFG.roundTo);
    }

    /* ---------- 短信模板（可自定义 / 可恢复默认） ---------- */
    const TPL_KEY = 'fc_sms_tpl';
    const TPL_PREFIX = 'fc_sms_tpl_';
    const MODE_NAME = { p80: '本金八折', p: '本金', f80: '全额八折', inst: '分期' };
    const TOKENS = ['姓名', '逾期金额', '剩余本金', '申请金额', '分期金额', '分期期数'];
    const TOKEN_RE = /\{(姓名|逾期金额|剩余本金|申请金额|分期金额|分期期数)\}/g;
    const DEFAULT_TPL = '{姓名}你好，美团借钱全额{逾期金额}，本金{剩余本金}，现可申请至{申请金额}结清，有意愿回复本机号码来电沟通';
    const DEFAULT_TPL_F80 = '{姓名}你好，美团借钱全额{逾期金额}，现可申请至{申请金额}结清，有意愿回复本机号码来电沟通';
    const DEFAULT_TPL_INST = '{姓名}你好,美团借钱全额{逾期金额},现可申请分期{分期期数}个月每期还款{分期金额},缓解资金压力,避免后续开展相应流程;';

    function defaultTplOf(mode) {
        mode = mode || currentMode();
        if (mode === 'f80') return DEFAULT_TPL_F80;
        if (mode === 'inst') return DEFAULT_TPL_INST;
        return DEFAULT_TPL;
    }

    function tplKeyOf(mode) { return TPL_PREFIX + (mode || currentMode()); }

    // 旧版本只有一个全局模板：首次加载迁移到各模式各一份，之后各模式独立
    (function migrateTpl() {
        let old = '';
        try { old = localStorage.getItem(TPL_KEY) || ''; } catch (e) { return; }
        if (!old) return;
        ['p80', 'p', 'f80'].forEach(m => {
            try { if (!localStorage.getItem(TPL_PREFIX + m)) localStorage.setItem(TPL_PREFIX + m, old); } catch (e) { }
        });
    })();

    function removedKeyOf(mode) { return 'fc_sms_removed_' + (mode || currentMode()); }
    function getRemoved(mode) {
        try {
            const v = JSON.parse(localStorage.getItem(removedKeyOf(mode)) || '[]');
            return Array.isArray(v) ? v.filter(k => TOKENS.indexOf(k) !== -1) : [];
        } catch (e) { return []; }
    }
    function setRemoved(arr, mode) {
        try {
            const list = (arr || []).filter(k => TOKENS.indexOf(k) !== -1);
            if (list.length) localStorage.setItem(removedKeyOf(mode), JSON.stringify(list));
            else localStorage.removeItem(removedKeyOf(mode));
        } catch (e) { }
    }

    function getCustomTpl(mode) {
        try { return localStorage.getItem(tplKeyOf(mode)) || ''; } catch (e) { return ''; }
    }
    function setCustomTpl(v, mode) {
        const k = tplKeyOf(mode);
        try {
            if (v) localStorage.setItem(k, v);
            else localStorage.removeItem(k);
        } catch (e) { }
    }

    function buildSms(d) {
        const custom = getCustomTpl(currentMode());
        const tpl = custom || defaultTplOf();
        const months = getInstMonths();
        const map = {
            '姓名': d.name || '',
            '逾期金额': d.overdue || '',
            '剩余本金': d.principal || '',
            '申请金额': d.offer || '',
            '分期金额': d.offer || '',
            '分期期数': String(d.months || months)
        };
        return tpl.replace(TOKEN_RE, (m, key) => (map[key] === undefined ? '' : map[key]));
    }

    // 金额行的名称：普通模式叫「申请金额」，分期模式叫「分期金额」
    function offerLabelText() {
        return currentMode() === 'inst' ? '分期金额' : '申请金额';
    }

    // 模式显示名（带当前折扣 / 期数）
    function modeTitle(mode) {
        mode = mode || currentMode();
        if (mode === 'p') return '本金';
        if (mode === 'inst') return '分期' + getInstMonths() + '期';
        return (mode === 'p80' ? '本金' : '全额') + (DISC_CN[getDisc(mode)] || '') + '折';
    }

    // 案件字段是否齐全：分期模式只需要「姓名 + 逾期金额」，其它模式还要「剩余本金」
    function caseComplete(d) {
        if (!d || !d.name || !d.overdue) return false;
        if (currentMode() === 'inst') return true;
        return !!d.principal;
    }
    function panelComplete(d) {
        return caseComplete(d) && !!d.offer;
    }

    /* =========================================================
     * 2. 界面
     * ========================================================= */
    const style = document.createElement('style');
    style.textContent = `
#fcSmsPanel{position:fixed;right:16px;bottom:16px;width:352px;z-index:2147483000;background:#1f2430;border:1px solid #333a48;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.35);color:#d7dde8;font:12px/1.6 -apple-system,"Microsoft YaHei",Arial,sans-serif;overflow:hidden}
#fcSmsPanel .fcsms-hd{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#272e3c;cursor:move;font-size:13px;font-weight:600;color:#fff}
#fcSmsPanel .fcsms-hd .ver{font-weight:400;color:#7e8aa0;font-size:11px;margin-left:6px}
#fcSmsPanel .fcsms-hd button{background:none;border:0;color:#9aa7bd;cursor:pointer;font-size:14px;line-height:1;padding:0 4px}
#fcSmsPanel .fcsms-seg{display:flex;gap:4px;margin-left:auto;margin-right:6px}
#fcSmsPanel .fcsms-seg button{font-size:11px;line-height:1;padding:4px 9px;border:1px solid #3a4152;border-radius:10px;background:#232936;color:#9aa7bd}
#fcSmsPanel .fcsms-seg button.on{background:#3b6ef6;border-color:#3b6ef6;color:#fff}
#fcSmsPanel .fcsms-bd{padding:10px}
#fcSmsPanel .fcsms-row{display:flex;align-items:center;gap:8px;margin-bottom:6px}
#fcSmsPanel .fcsms-row label{width:66px;flex:none;color:#9aa7bd}
#fcSmsPanel .fcsms-row input{flex:1;min-width:0;background:#171b24;border:1px solid #333a48;border-radius:6px;color:#e8edf6;padding:4px 8px;font:inherit;outline:none}
#fcSmsPanel .fcsms-row input:focus{border-color:#3b6ef6}
#fcSmsPanel textarea{width:100%;box-sizing:border-box;height:60px;margin-top:4px;background:#171b24;border:1px solid #333a48;border-radius:6px;color:#e8edf6;padding:6px 8px;resize:vertical;font:inherit;outline:none}
#fcSmsPanel .fcsms-modes{display:flex;gap:6px;margin-top:8px}
#fcSmsPanel .fcsms-modes label{flex:1;display:flex;align-items:center;justify-content:center;gap:4px;padding:5px 2px;border:1px solid #333a48;border-radius:6px;color:#9aa7bd;cursor:pointer;user-select:none;font-size:12px}
#fcSmsPanel .fcsms-modes label.on{background:#22304d;border-color:#3b6ef6;color:#cfe0ff}
#fcSmsPanel .fcsms-modes input{display:none}
#fcSmsPanel .fcsms-modes label{padding:5px 4px;gap:3px;position:relative}
#fcSmsPanel .fcsms-modes label.fcsms-half{flex:.5;padding:5px 2px}
#fcSmsPanel .fcsms-modes .fcsms-dstep{display:flex;flex-direction:column;gap:1px;flex:none}
#fcSmsPanel .fcsms-modes .fcsms-dstep button{width:16px;height:11px;line-height:9px;font-size:7px;padding:0;border:1px solid #3a4152;border-radius:3px;background:#232936;color:#9aa7bd;cursor:pointer;text-align:center;overflow:hidden}
#fcSmsPanel .fcsms-modes .fcsms-dstep button:hover:not(:disabled){color:#fff;border-color:#3b6ef6;background:#2f3a55}
#fcSmsPanel .fcsms-modes .fcsms-dstep button:disabled{opacity:.28;cursor:not-allowed}
#fcSmsPanel .fcsms-tplbar{display:flex;gap:6px;margin-top:8px}
#fcSmsPanel .fcsms-tplbar button{flex:1;border:1px solid #333a48;background:#232936;color:#9aa7bd;border-radius:6px;padding:5px 2px;cursor:pointer;font:inherit;font-size:12px}
#fcSmsPanel .fcsms-tplbar button:hover{color:#cfe0ff;border-color:#3b6ef6}
#fcTplMask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:2147483600;display:flex;align-items:center;justify-content:center}
#fcTplBox{width:640px;max-width:94vw;background:#1f2430;border:1px solid #333a48;border-radius:10px;padding:16px 18px;color:#d7dde8;font:13px/1.7 -apple-system,"Microsoft YaHei",Arial,sans-serif;box-sizing:border-box}
#fcTplBox .fcsms-tip{color:#7e8aa0;font-size:12px;margin-bottom:10px}
#fcTplEditor{min-height:96px;max-height:280px;overflow:auto;background:#171b24;border:1px solid #333a48;border-radius:8px;padding:10px 12px;color:#e8edf6;line-height:2;outline:none;white-space:pre-wrap}
#fcTplEditor .fcsTok{display:inline-block;padding:1px 8px;margin:0 2px;border-radius:4px;background:#2f4a7a;border:1px solid #3b6ef6;color:#cfe0ff;cursor:grab;user-select:none}
#fcTplEditor .fcsTok.dragging{opacity:.4}
#fcTplPool{min-height:44px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px;padding:8px 10px;background:#141821;border:1px dashed #4a5568;border-radius:8px;transition:border-color .15s,background .15s}
#fcTplPool.hot{border-color:#3b6ef6;background:#1a2333}
#fcTplPool .fcTplPoolHint{color:#6b7688;font-size:12px}
#fcTplPool .fcsTok{display:inline-block;padding:1px 8px;border-radius:4px;background:#2f4a7a;border:1px solid #3b6ef6;color:#cfe0ff;cursor:pointer;user-select:none}
#fcTplPool .fcsTok:hover{background:#3b6ef6;color:#fff}
#fcTplBox .fcsms-tplbtns{display:flex;justify-content:flex-end;gap:10px;margin-top:14px}
#fcTplBox button{min-width:88px;height:32px;border-radius:6px;cursor:pointer;font:inherit;border:1px solid #3a4152;background:#28303f;color:#c9d3e3}
#fcTplBox button.primary{background:#3b6ef6;border-color:#3b6ef6;color:#fff}
#fcSmsPanel .fcsms-btns{display:flex;gap:6px;margin-top:8px}
#fcSmsPanel .fcsms-btns button{flex:1;border:0;border-radius:6px;padding:6px 4px;cursor:pointer;font:inherit;color:#fff;background:#3b6ef6}
#fcSmsPanel .fcsms-btns button.gray{background:#394155}
#fcSmsPanel .fcsms-btns button.stop{background:#d4380d}
#fcSmsPanel .fcsms-btns button:disabled{opacity:.5;cursor:not-allowed}
#fcSmsPanel .fcsms-chk{display:flex;align-items:center;gap:6px;margin-top:7px;color:#9aa7bd;cursor:pointer;user-select:none;line-height:1.4}
#fcSmsPanel .fcsms-log{margin-top:8px;height:110px;overflow:auto;background:#14171f;border:1px solid #262c38;border-radius:6px;padding:6px;font:11px/1.5 Consolas,Menlo,monospace;color:#8f9bb0;white-space:pre-wrap;word-break:break-all}
#fcSmsPanel .fcsms-log .c-red{color:#ff6b6b}
#fcSmsPanel .fcsms-log .c-green{color:#52c41a}
#fcSmsPanel .fcsms-log .c-orange{color:#faad14}
#fcSmsPanel .fcsms-log .c-blue{color:#4d9bff}
`;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'fcSmsPanel';
    panel.innerHTML = `
<div class="fcsms-hd"><span>短信助手<span class="ver"></span></span><span class="fcsms-seg" id="fcsSeg">
  <button type="button" id="fcsUpdate" title="检查并安装最新版">更新</button>
  <button type="button" data-next="manual">手动</button>
  <button type="button" data-next="auto">自动</button>
</span><button class="fcsms-min" title="收起">—</button></div>
<div class="fcsms-bd">
  <div class="fcsms-row"><label>姓名</label><input id="fcsName" placeholder="杜浩"></div>
  <div class="fcsms-row"><label>逾期金额</label><input id="fcsOverdue" placeholder="12115.57"></div>
  <div class="fcsms-row"><label>剩余本金</label><input id="fcsPrincipal" placeholder="10828.54"></div>
  <div class="fcsms-row"><label id="fcsOfferLabel">申请金额</label><input id="fcsOffer" placeholder="8700" readonly></div>
  <textarea id="fcsText" spellcheck="false"></textarea>
  <div class="fcsms-tplbar">
    <button id="fcsSetDefault">编辑默认</button>
    <button id="fcsResetDefault">恢复默认</button>
  </div>
  <div class="fcsms-modes" id="fcsModes">
    <label data-mode="p80"><input type="radio" name="fcsMode" value="p80"><span class="fcsms-mtext">本金八折</span><span class="fcsms-dstep"><button type="button" class="fcs-up" data-step="up" title="提高折扣">▲</button><button type="button" class="fcs-down" data-step="down" title="降低折扣">▼</button></span></label>
    <label data-mode="p" class="fcsms-half"><input type="radio" name="fcsMode" value="p">本金</label>
    <label data-mode="f80"><input type="radio" name="fcsMode" value="f80"><span class="fcsms-mtext">全额八折</span><span class="fcsms-dstep"><button type="button" class="fcs-up" data-step="up" title="提高折扣">▲</button><button type="button" class="fcs-down" data-step="down" title="降低折扣">▼</button></span></label>
    <label data-mode="inst"><input type="radio" name="fcsMode" value="inst"><span class="fcsms-mtext">分期6期</span><span class="fcsms-dstep"><button type="button" class="fcs-up" data-step="up" title="增加分期期数（最长6期）">▲</button><button type="button" class="fcs-down" data-step="down" title="减少分期期数">▼</button></span></label>
  </div>
  <div class="fcsms-btns">
    <button id="fcsRead">① 识别并生成</button>
    <button id="fcsSend" class="gray">② 开始发送</button>
    <button id="fcsCopy" class="gray">复制文案</button>
  </div>
  <label class="fcsms-chk"><input type="checkbox" id="fcsConfirm" checked> 发送前二次确认（测试用，正式使用请取消勾选）</label>
  <div class="fcsms-log" id="fcsLog"></div>
</div>`;
    document.body.appendChild(panel);
    // 位置记忆：恢复上次拖到的位置（刷新/切案后不回到默认右下角）
    const POS_KEY = 'fc_sms_pos';
    function clampPos(left, top) {
        const w = panel.offsetWidth || 352;
        const h = panel.offsetHeight || 60;
        const maxL = Math.max(0, (window.innerWidth || document.documentElement.clientWidth || 1280) - 60);
        const maxT = Math.max(0, (window.innerHeight || document.documentElement.clientHeight || 800) - 40);
        return {
            left: Math.min(Math.max(0, left), maxL),
            top: Math.min(Math.max(0, top), maxT)
        };
    }
    function savePos() {
        const r = panel.getBoundingClientRect();
        try { localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) })); } catch (e) { }
    }
    function restorePos() {
        let pos = null;
        try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (e) { }
        if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') return;
        const c = clampPos(pos.left, pos.top);
        panel.style.left = c.left + 'px';
        panel.style.top = c.top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
    }
    restorePos();
    window.addEventListener('resize', () => { if (panel.style.left) restorePos(); });
    (function setVerLabel() {
        const el = panel.querySelector('.fcsms-hd .ver');
        if (el) el.textContent = 'v' + SCRIPT_VER;
    })();

    const els = {
        name: panel.querySelector('#fcsName'),
        overdue: panel.querySelector('#fcsOverdue'),
        principal: panel.querySelector('#fcsPrincipal'),
        offer: panel.querySelector('#fcsOffer'),
        offerLabel: panel.querySelector('#fcsOfferLabel'),
        text: panel.querySelector('#fcsText'),
        read: panel.querySelector('#fcsRead'),
        send: panel.querySelector('#fcsSend'),
        copy: panel.querySelector('#fcsCopy'),
        chk: panel.querySelector('#fcsConfirm'),
        modes: panel.querySelector('#fcsModes'),
        log: panel.querySelector('#fcsLog')
    };

    // 模式（本金八折 / 本金 / 全额八折 / 分期）
    const MODE_KEY = 'fc_sms_mode';
    function currentMode() {
        const checked = els.modes.querySelector('input[name="fcsMode"]:checked');
        return checked ? checked.value : 'p80';
    }
    function syncDiscUI() {
        els.modes.querySelectorAll('label[data-mode]').forEach(lb => {
            const m = lb.getAttribute('data-mode');
            const up = lb.querySelector('.fcs-up'), down = lb.querySelector('.fcs-down');
            if (m === 'inst') {
                const n = getInstMonths();
                const txt = lb.querySelector('.fcsms-mtext');
                if (txt) txt.textContent = '分期' + n + '期';
                if (up) up.disabled = (n >= INST_MAX);
                if (down) down.disabled = (n <= INST_MIN);
                return;
            }
            if (m !== 'p80' && m !== 'f80') return;
            const d = getDisc(m);
            const txt = lb.querySelector('.fcsms-mtext');
            if (txt) txt.textContent = (m === 'p80' ? '本金' : '全额') + (DISC_CN[d] || d) + '折';
            if (up) up.disabled = (d >= DISC_MAX);
            if (down) down.disabled = (d <= DISC_MIN);
        });
        // 金额行名称：分期模式改为「分期金额」
        if (els.offerLabel) els.offerLabel.textContent = offerLabelText();
        if (els.offer) els.offer.placeholder = (currentMode() === 'inst') ? '逾期金额÷期数' : '8700';
    }
    function syncModeUI() {
        const mode = currentMode();
        els.modes.querySelectorAll('label').forEach(lb => {
            lb.classList.toggle('on', lb.getAttribute('data-mode') === mode);
        });
        syncDiscUI();
    }
    function setMode(mode) {
        const input = els.modes.querySelector('input[value="' + mode + '"]');
        if (input) input.checked = true;
        syncModeUI();
        refreshOffer();
        state.textDirty = false;
        state.textDirtySig = '';
        state.dirtyTipShown = false;
        refreshText(true);
        try { localStorage.setItem(MODE_KEY, mode); } catch (e) { }
    }
    (function initMode() {
        let saved = 'p80';
        try { saved = localStorage.getItem(MODE_KEY) || 'p80'; } catch (e) { }
        if (['p80', 'p', 'f80', 'inst'].indexOf(saved) === -1) saved = 'p80';
        loadDisc('p80');
        loadDisc('f80');
        loadInstMonths();
        const input = els.modes.querySelector('input[value="' + saved + '"]');
        if (input) input.checked = true;
        syncModeUI();
    })();

    // 勾选状态记忆（localStorage）
    const CONFIRM_KEY = 'fc_sms_confirm_enabled';
    try {
        const saved = localStorage.getItem(CONFIRM_KEY);
        els.chk.checked = (saved === null) ? true : (saved === '1');
    } catch (e) { }
    els.chk.addEventListener('change', () => {
        try { localStorage.setItem(CONFIRM_KEY, els.chk.checked ? '1' : '0'); } catch (e) { }
    });

    function log(msg, color) {
        const line = document.createElement('div');
        if (color) line.className = 'c-' + color;
        line.textContent = '[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] ' + msg;
        els.log.appendChild(line);
        while (els.log.childElementCount > 300) els.log.removeChild(els.log.firstChild);
        els.log.scrollTop = els.log.scrollHeight;
        console.log('[FC短信]', msg);
    }

    function readFromPanel() {
        return {
            name: els.name.value.trim(),
            overdue: els.overdue.value.trim(),
            principal: els.principal.value.trim(),
            offer: els.offer.value.trim(),
            months: getInstMonths()
        };
    }

    function refreshOffer() {
        els.offer.value = calcOffer(els.principal.value.trim(), els.overdue.value.trim());
    }

    function refreshText(force) {
        if (!force && state.textDirty) return; // 用户手动改过文案，不再覆盖
        const d = readFromPanel();
        if (panelComplete(d)) els.text.value = buildSms(d);
    }

    function fillPanel(d) {
        if (d.name) els.name.value = d.name;
        if (d.overdue) els.overdue.value = d.overdue;
        if (d.principal) els.principal.value = d.principal;
        else if (currentMode() === 'inst') els.principal.value = '';
        refreshOffer();
        refreshText();
    }

    /* ---------- 更新结果弹窗：直接给出源码，一键复制去替换 ---------- */
    function showUpdateBox(remoteVer, code, fromUrl) {
        const old = document.getElementById('fcUpdMask');
        if (old) old.remove();
        const mask = document.createElement('div');
        mask.id = 'fcUpdMask';
        mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:2147483600;display:flex;align-items:center;justify-content:center;';
        mask.innerHTML = '' +
            '<div style="width:680px;max-width:94vw;background:#1f2430;border:1px solid #333a48;border-radius:10px;padding:16px 18px;color:#d7dde8;font:13px/1.7 -apple-system,\"Microsoft YaHei\",Arial,sans-serif;box-sizing:border-box;">' +
            '<div style="font-size:15px;font-weight:600;color:#fff;margin-bottom:6px;">发现新版 v' + remoteVer + '（当前 v' + SCRIPT_VER + '）</div>' +
            '<div style="color:#7e8aa0;font-size:12px;line-height:1.7;margin-bottom:10px;">' +
            '远端文件后缀是 .js，篡改猴不会自动接管安装页，所以这里直接把源码给你：<br>' +
            '① 点「复制全部」→ ② 打开篡改猴 → 找到这个脚本 → 编辑（全选删除）→ 粘贴 → 保存 → 刷新页面。' +
            '</div>' +
            '<textarea id="fcUpdCode" readonly spellcheck="false" style="width:100%;height:220px;background:#14171f;border:1px solid #333a48;border-radius:8px;color:#8f9bb0;font:11px/1.5 Consolas,Menlo,monospace;padding:8px;box-sizing:border-box;resize:vertical;"></textarea>' +
            '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:12px;">' +
            '<button id="fcUpdOpen" style="min-width:96px;height:32px;border-radius:6px;cursor:pointer;border:1px solid #3a4152;background:#28303f;color:#c9d3e3;font:inherit;">查看源地址</button>' +
            '<button id="fcUpdCopy" style="min-width:96px;height:32px;border-radius:6px;cursor:pointer;border:0;background:#3b6ef6;color:#fff;font:inherit;">复制全部</button>' +
            '<button id="fcUpdClose" style="min-width:80px;height:32px;border-radius:6px;cursor:pointer;border:1px solid #3a4152;background:#28303f;color:#c9d3e3;font:inherit;">关闭</button>' +
            '</div></div>';
        document.body.appendChild(mask);
        mask.querySelector('#fcUpdCode').value = code;
        mask.querySelector('#fcUpdClose').addEventListener('click', () => mask.remove());
        mask.addEventListener('click', e => { if (e.target === mask) mask.remove(); });
        mask.querySelector('#fcUpdOpen').addEventListener('click', () => window.open(fromUrl, '_blank'));
        mask.querySelector('#fcUpdCopy').addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(code);
                log('📋 新版代码已复制，去篡改猴里粘贴保存', 'green');
            } catch (e) {
                const ta = mask.querySelector('#fcUpdCode');
                ta.select();
                document.execCommand('copy');
                log('📋 新版代码已复制（兼容模式）', 'green');
            }
        });
    }

    /* ---------- 模板编辑器 ---------- */
    function makeTok(key) {
        const sp = document.createElement('span');
        sp.className = 'fcsTok';
        sp.setAttribute('data-k', key);
        sp.setAttribute('contenteditable', 'false');
        sp.setAttribute('draggable', 'true');
        sp.textContent = key;
        return sp;
    }

    function tplToEditor(box, tpl) {
        box.innerHTML = '';
        let last = 0, m;
        const re = new RegExp(TOKEN_RE.source, 'g');
        while ((m = re.exec(tpl))) {
            if (m.index > last) box.appendChild(document.createTextNode(tpl.slice(last, m.index)));
            box.appendChild(makeTok(m[1]));
            last = re.lastIndex;
        }
        if (last < tpl.length) box.appendChild(document.createTextNode(tpl.slice(last)));
    }

    function editorToTpl(box) {
        let out = '';
        box.childNodes.forEach(n => {
            if (n.nodeType === 3) { out += n.textContent; return; }
            if (n.nodeType !== 1) return;
            const k = n.getAttribute && n.getAttribute('data-k');
            if (k) out += '{' + k + '}';
            else if (n.tagName === 'BR') out += '\n';
            else out += n.textContent || '';
        });
        return out.replace(/\u00a0/g, ' ');
    }

    let dragTokGlobal = null;

    function openTplEditor() {
        if (document.getElementById('fcTplMask')) return;
        const mask = document.createElement('div');
        mask.id = 'fcTplMask';
        mask.innerHTML = '' +
            '<div id="fcTplBox">' +
            '<div style="font-size:15px;font-weight:600;margin-bottom:8px;color:#fff;">编辑默认短信模板 · ' + modeTitle(currentMode()) + '模式</div>' +
            '<div class="fcsms-tip">模板里的蓝色字段块可以按住拖动，换到任意位置；拖到下面的虚线框里即从模板中删除；其它文字可直接点击修改、增删。保存后所有案件都按这个模板生成文案。</div>' +
            '<div id="fcTplPool" title="把字段拖到这里可删除；点击框里的字段可放回模板"><span class="fcTplPoolHint">已移除的字段会放在这里（点击可放回模板）</span></div>' +
            '<div id="fcTplEditor" contenteditable="true" spellcheck="false"></div>' +
            '<div class="fcsms-tplbtns">' +
            '<button id="fcTplCancel">取消</button>' +
            '<button id="fcTplSave" class="primary">保存为默认</button>' +
            '</div></div>';
        document.body.appendChild(mask);

        const editor = mask.querySelector('#fcTplEditor');
        const pool = mask.querySelector('#fcTplPool');
        const initTpl = getCustomTpl(currentMode()) || defaultTplOf();
        tplToEditor(editor, initTpl);

        // 移除池：显示已从模板删除的字段，点击放回模板
        const poolChip = (k, idx) => {
            const chip = makeTok(k);
            chip.classList.add('fcTokPool');
            chip.setAttribute('data-idx', String(idx));
            if (pool.querySelector('.fcTplPoolHint')) pool.querySelector('.fcTplPoolHint').remove();
            pool.appendChild(chip);
        };
        const syncPoolHint = () => {
            if (!pool.querySelector('.fcsTok')) {
                pool.innerHTML = '<span class="fcTplPoolHint">已移除的字段会放在这里（点击可放回模板）</span>';
            }
        };
        const moveToPool = tok => {
            const nodes = Array.from(editor.childNodes);
            const idx = nodes.indexOf(tok);
            const k = tok.getAttribute('data-k');
            if (tok.parentNode) tok.parentNode.removeChild(tok);
            poolChip(k, idx);
        };
        // 上次保存时被移除的字段，重新打开时回到移除区
        getRemoved(currentMode()).forEach(k => {
            if (!Array.from(editor.querySelectorAll('.fcsTok')).some(t => t.getAttribute('data-k') === k)) poolChip(k, 9999);
        });

        pool.addEventListener('dragover', e => { if (dragTokGlobal) { e.preventDefault(); pool.classList.add('hot'); } });
        pool.addEventListener('dragleave', () => pool.classList.remove('hot'));
        pool.addEventListener('drop', e => {
            if (!dragTokGlobal) return;
            e.preventDefault();
            pool.classList.remove('hot');
            moveToPool(dragTokGlobal);
            dragTokGlobal.classList.remove('dragging');
            dragTokGlobal = null;
        });
        pool.addEventListener('click', e => {
            const chip = e.target.closest ? e.target.closest('.fcsTok') : null;
            if (!chip) return;
            const k = chip.getAttribute('data-k');
            const idx = parseInt(chip.getAttribute('data-idx') || '9999', 10);
            chip.remove();
            const tok = makeTok(k);
            const kids = Array.from(editor.childNodes);
            const at = isFinite(idx) ? Math.min(Math.max(idx, 0), kids.length) : kids.length;
            if (at >= kids.length) editor.appendChild(tok);
            else editor.insertBefore(tok, kids[at]);
            syncPoolHint();
        });

        let dragTok = null;
        dragTokGlobal = null;
        editor.addEventListener('dragstart', e => {
            const t = e.target.closest ? e.target.closest('.fcsTok') : null;
            if (!t) return;
            dragTok = t;
            dragTokGlobal = t;
            t.classList.add('dragging');
            try { e.dataTransfer.setData('text/plain', ''); e.dataTransfer.effectAllowed = 'move'; } catch (err) { }
        });
        editor.addEventListener('dragend', () => {
            if (dragTok) dragTok.classList.remove('dragging');
            dragTok = null;
            dragTokGlobal = null;
        });
        editor.addEventListener('dragover', e => { if (dragTok) { e.preventDefault(); } });
        editor.addEventListener('drop', e => {
            if (!dragTok) return;
            e.preventDefault();
            let range = null;
            if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
            else if (document.caretPositionFromPoint) {
                const p = document.caretPositionFromPoint(e.clientX, e.clientY);
                if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); range.collapse(true); }
            }
            if (range && editor.contains(range.startContainer)) {
                dragTok.parentNode && dragTok.parentNode.removeChild(dragTok);
                range.insertNode(dragTok);
            } else {
                editor.appendChild(dragTok);
            }
            dragTok.classList.remove('dragging');
            dragTok = null;
            dragTokGlobal = null;
            syncPoolHint();
        });

        mask.querySelector('#fcTplCancel').addEventListener('click', () => mask.remove());
        mask.addEventListener('click', e => { if (e.target === mask) mask.remove(); });
        mask.querySelector('#fcTplSave').addEventListener('click', () => {
            const tpl = editorToTpl(editor);
            if (!tpl.trim()) { log('⚠️ 模板为空，未保存', 'orange'); return; }
            const removedNow = Array.from(pool.querySelectorAll('.fcsTok')).map(c => c.getAttribute('data-k')).filter(Boolean);
            setCustomTpl(tpl, currentMode());
            setRemoved(removedNow, currentMode());
            mask.remove();
            state.textDirty = false;
            state.textDirtySig = '';
            refreshText(true);
            log('✅ 已设为「' + (MODE_NAME[currentMode()] || currentMode()) + '」模式的默认模板：' + tpl, 'green');
        });
    }

    function attachPanelEvents() {
        ['input', 'change'].forEach(evt => {
            els.name.addEventListener(evt, () => { state.textDirty = false; state.textDirtySig = ''; refreshText(true); });
            els.overdue.addEventListener(evt, () => { refreshOffer(); state.textDirty = false; state.textDirtySig = ''; refreshText(true); });
            els.principal.addEventListener(evt, () => { refreshOffer(); state.textDirty = false; state.textDirtySig = ''; refreshText(true); });
        });
        els.text.addEventListener('input', () => {
            if (!state.textDirty) state.textDirtySig = caseSig(); // 只在首次编辑时记一次案件
            state.textDirty = true;
            state.dirtyTipShown = false;
        });
        els.modes.addEventListener('click', e => {
            const lb = e.target.closest('label[data-mode]');
            if (!lb) return;
            const stepBtn = e.target.closest('button[data-step]');
            if (stepBtn) {
                e.preventDefault();
                e.stopPropagation();
                if (stepBtn.disabled) return;
                const m = lb.getAttribute('data-mode');
                const dir = (stepBtn.getAttribute('data-step') === 'up' ? 1 : -1);
                let changed = false;
                if (m === 'inst') {
                    const curM = getInstMonths();
                    changed = setInstMonths(curM + dir) !== curM;
                } else {
                    const cur = getDisc(m);
                    changed = setDisc(m, cur + dir) !== cur;
                }
                if (!changed) return;
                if (currentMode() !== m) setMode(m);
                else {
                    syncDiscUI();
                    refreshOffer();
                    state.textDirty = false;
                    state.textDirtySig = '';
                    state.dirtyTipShown = false;
                    refreshText(true);
                }
                return;
            }
            setMode(lb.getAttribute('data-mode'));
        });
        // ========== 模板自定义：设为默认 / 恢复默认 ==========
        const updBtn = panel.querySelector('#fcsUpdate');
        if (updBtn) updBtn.addEventListener('click', async () => {
            if (updBtn.disabled) return;
            updBtn.disabled = true;
            const oldTxt = updBtn.textContent;
            updBtn.textContent = '检查中';
            try {
                const r = await fetchRemoteScript();
                const m = r.text.match(/@version\s+([\d.]+)/);
                const remoteVer = m ? m[1] : '';
                if (!remoteVer) { log('⚠️ 更新源没有版本号，已取消', 'orange'); return; }
                if (compareVer(remoteVer, SCRIPT_VER) <= 0) {
                    log('✅ 已是最新版（本地 v' + SCRIPT_VER + '，远端 v' + remoteVer + '）', 'green');
                    return;
                }
                log('🆕 发现新版 v' + remoteVer + '（当前 v' + SCRIPT_VER + '）', 'green');
                if (/\.user\.js$/i.test(r.url)) {
                    // .user.js 地址：篡改猴会接管，直接唤起安装页
                    window.open(r.url, '_blank');
                    log('👉 已打开安装页，点「安装/更新」即可；装完刷新本页', 'blue');
                } else {
                    showUpdateBox(remoteVer, r.text, r.url);
                }
            } catch (e) {
                log('❌ 检查更新失败：' + (e && e.message ? e.message : e), 'red');
            } finally {
                updBtn.disabled = false;
                updBtn.textContent = oldTxt;
            }
        });

        const seg = document.getElementById('fcsSeg');
        if (seg) {
            seg.addEventListener('click', e => {
                const b = e.target.closest('button[data-next]');
                if (!b) return;
                applyNextMode(b.getAttribute('data-next'));
            });
            seg.querySelectorAll('button[data-next]').forEach(b => {
                b.classList.toggle('on', b.getAttribute('data-next') === (CFG.autoNextTask ? 'auto' : 'manual'));
            });
        }

        panel.querySelector('#fcsSetDefault').addEventListener('click', openTplEditor);
        panel.querySelector('#fcsResetDefault').addEventListener('click', () => {
            setCustomTpl('', currentMode());
            setRemoved([], currentMode());
            state.textDirty = false;
            state.textDirtySig = '';
            refreshText(true);
            log('♻️ 已恢复「' + (MODE_NAME[currentMode()] || currentMode()) + '」模式的默认短信模板', 'green');
        });

        els.read.addEventListener('click', () => doRead(true));
        els.send.addEventListener('click', () => startBatch());
        els.copy.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(els.text.value); log('📋 文案已复制', 'green'); }
            catch (e) { els.text.select(); document.execCommand('copy'); log('📋 文案已复制（兼容模式）', 'green'); }
        });

        const hd = panel.querySelector('.fcsms-hd');
        let drag = null;
        hd.addEventListener('mousedown', e => {
            if (e.target.tagName === 'BUTTON') return;
            const r = panel.getBoundingClientRect();
            drag = { x: e.clientX - r.left, y: e.clientY - r.top };
            e.preventDefault();
        });
        document.addEventListener('mousemove', e => {
            if (!drag) return;
            panel.style.left = Math.max(0, e.clientX - drag.x) + 'px';
            panel.style.top = Math.max(0, e.clientY - drag.y) + 'px';
            panel.style.right = 'auto';
            panel.style.bottom = 'auto';
        });
        document.addEventListener('mouseup', () => {
            if (!drag) return;
            drag = null;
            savePos();
        });
        panel.querySelector('.fcsms-min').addEventListener('click', () => {
            const bd = panel.querySelector('.fcsms-bd');
            bd.style.display = bd.style.display === 'none' ? 'block' : 'none';
        });
    }

    function doRead(manual) {
        const d = readPage();
        const ok = caseComplete(d);
        if (manual) { state.textDirty = false; state.textDirtySig = ''; state.dirtyTipShown = false; }
        if (manual) log('🔍 识别：' + (d.name || '未识别') + ' / ' + (d.overdue || '未识别') + ' / ' + (d.principal || '未识别'), ok ? 'green' : 'orange');
        fillPanel(d);
        if (!ok && manual) log('⚠️ 有字段未识别到，可手动填写或展开案件详情后再试', 'orange');
        return d;
    }

    // 进入案件 / 切换案件后自动识别（固定开启）
    function autoTick() {
        if (state.disabled || state.busy || BATCH.running) return;
        const d = readPage();
        if (!caseComplete(d)) return;
        const sig = [d.name, d.overdue, d.principal, d.customerId].join('|');
        if (sig === state.lastSig) return;
        state.lastSig = sig;
        state.textDirty = false;
        state.textDirtySig = '';
        state.dirtyTipShown = false;
        fillPanel(d);
        log('🔄 自动识别：' + d.name + ' / 逾期' + d.overdue + ' / 本金' + d.principal + ' → ' + offerLabelText() + ' ' + calcOffer(d.principal, d.overdue), 'green');
        log('⏸ 已就绪，点「② 开始发送」后开始发送', 'blue');
    }

    /* =========================================================
     * 3. 联系人行识别（按「与客户关系」过滤）
     * ========================================================= */
    // 号码文本：兼容 139****57 / 156****2018 / 完整手机号 / 座机
    const PHONE_TEXT_RE = /^(?:1[3-9]\d{9}|\d{3,4}\*{2,4}\d{2,4}|0\d{2,3}-?\d{7,8})$/;
    const PHONE_ANY_RE = /(?:1[3-9]\d{9}|\d{3,4}\*{2,4}\d{2,4}|0\d{2,3}-?\d{7,8})/;
    const REL_WORDS = ['本人', '其他', '父母', '配偶', '子女', '朋友', '同事', '亲属', '紧急联系人'];

    // 关系列取值：select/input 的值 → title/aria-label → 叶子文本 → 整行唯一关系词
    function relationOf(row) {
        const found = {};
        row.querySelectorAll('select, input').forEach(el => {
            const v = (el.value || '').trim();
            if (v && REL_WORDS.indexOf(v) !== -1) found[v] = 1;
        });
        row.querySelectorAll('[title], [aria-label]').forEach(el => {
            const t = (el.getAttribute('title') || el.getAttribute('aria-label') || '').trim();
            if (t && REL_WORDS.indexOf(t) !== -1) found[t] = 1;
        });
        row.querySelectorAll('span,div,td,label,p,em,b').forEach(el => {
            if (el.children.length) return;
            const t = (el.textContent || '').trim();
            if (t && REL_WORDS.indexOf(t) !== -1) found[t] = 1;
        });
        const keys = Object.keys(found);
        if (keys.length === 1) return keys[0];
        if (keys.length > 1) return '';

        const t = textOf(row);
        const hits = REL_WORDS.filter(w => t.indexOf(w) !== -1);
        return hits.length === 1 ? hits[0] : '';
    }

    // 从号码节点向上找“行”：同时含可读关系和操作图标的最近容器
    function rowOf(phoneEl) {
        let n = phoneEl;
        for (let i = 0; i < 10 && n && n !== n.ownerDocument.body; i++, n = n.parentElement) {
            const r = n.getBoundingClientRect();
            if (r.height > 200 || r.width < 220) break;
            const t = textOf(n);
            if (t.length > 700) break;
            if (!relationOf(n)) continue;
            if (!n.querySelector('span[class*="icon"], i, svg, button')) continue;
            return n;
        }
        return null;
    }

    // 页面里所有“号码”节点（允许外层包裹，取最内层）
    function phoneLeafs() {
        const out = [];
        qsaAll('span,div,td,a,p,b,strong,em,i').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return;
            const t = (el.textContent || '').replace(/\s/g, '');
            const m = t.match(PHONE_ANY_RE);
            if (!m) return;
            for (const ch of el.children) {
                if (PHONE_ANY_RE.test((ch.textContent || '').replace(/\s/g, ''))) return; // 不是最内层
            }
            if (t.length > m[0].length + 4) return; // 混入了别的文字，不算纯号码节点
            out.push(el);
        });
        return out;
    }

    function smsIconIn(row) {
        const direct = row.querySelector('[class*="duanxin"], [class*="icon-sms"], [class*="icon-message"], [title*="短信"]');
        if (direct && visible(direct)) return direct;

        const nodes = Array.from(row.querySelectorAll('span[class*="icon"], i, svg, button')).filter(visible);
        const list = nodes.filter(el => !nodes.some(o => o !== el && o.contains(el)));
        const scored = list.map((el, i) => {
            const meta = clsOf(el) + ' ' + clsOf(el.parentElement);
            let score = 5;
            if (/duanxin|短信|sms|msg|message|chat|comment/.test(meta)) score = 0;
            else if (/phone|call|tel|dianhua|语音|wechat|weixin|云|cloud|sync|refresh|更新|同步/.test(meta)) score = 8;
            return { el: el, score: score, i: i };
        }).sort((a, b) => a.score - b.score || a.i - b.i);
        return scored.length ? scored[0].el : null;
    }

    // 关系单元格候选（支持 select / input / title / 普通文本）
    function relNodes() {
        const list = [];
        qsaAll('select, input').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return;
            const v = (el.value || '').trim();
            if (REL_WORDS.indexOf(v) !== -1) list.push({ el: el, rel: v });
        });
        qsaAll('[title], [aria-label]').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return;
            const t = (el.getAttribute('title') || el.getAttribute('aria-label') || '').trim();
            if (REL_WORDS.indexOf(t) !== -1) list.push({ el: el, rel: t });
        });
        qsaAll('span,div,td,label,p,em,b').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el) || el.children.length) return;
            const t = (el.textContent || '').trim();
            if (REL_WORDS.indexOf(t) !== -1) list.push({ el: el, rel: t });
        });

        return list;
    }

    // 方式一：以关系单元格为起点
    function scanByRelation() {
        const out = [];
        const seen = {};

        relNodes().forEach(item => {
            let row = item.el, hit = null;
            for (let i = 0; i < 12 && row && row !== row.ownerDocument.body; i++, row = row.parentElement) {
                const r = row.getBoundingClientRect();
                if (r.height > 200 || r.width < 200) break;
                const t = textOf(row);
                if (t.length > 700) break;
                if (!PHONE_ANY_RE.test(t)) continue;
                if (!row.querySelector('span[class*="icon"], i, svg, button')) continue;
                hit = row;
                break;
            }
            if (!hit) return;

            const icon = smsIconIn(hit);
            if (!icon) return;
            const m = textOf(hit).match(PHONE_ANY_RE);
            const phone = m ? m[0] : '';
            const key = (phone || '') + '@' + Math.round(hit.getBoundingClientRect().top);
            if (seen[key]) return;
            seen[key] = true;
            out.push({ phone: phone || '（未取到号码）', relation: item.rel, row: hit, icon: icon });
        });
        return out;
    }

    // 方式二：先找号码节点，再向上取行读关系
    function scanByPhone() {
        const out = [];
        const seen = {};
        phoneLeafs().forEach(pel => {
            const mm = (pel.textContent || '').replace(/\s/g, '').match(PHONE_ANY_RE);
            const phone = mm ? mm[0] : '';
            if (!phone || seen[phone]) return;
            const row = rowOf(pel);
            if (!row) return;
            const icon = smsIconIn(row);
            if (!icon) return;
            seen[phone] = true;
            out.push({ phone: phone, relation: relationOf(row), row: row, icon: icon });
        });
        return out;
    }

    // 方式三：整行扫描（结构不标准时兜底）
    function scanByRow() {
        const out = [];
        const seen = {};
        qsaAll('tr, [role="row"], .mtd-table-row, div').forEach(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return;
            const r = el.getBoundingClientRect();
            if (r.height < 26 || r.height > 160 || r.width < 260) return;
            const t = textOf(el);
            if (t.length > 400) return;
            const m = t.match(PHONE_ANY_RE);
            if (!m) return;
            const icons = Array.from(el.querySelectorAll('span[class*="icon"], i, svg, button')).filter(visible);
            if (icons.length < 2) return;
            const rel = relationOf(el);
            if (!rel) return;
            const phone = m[0];
            const key = phone + '@' + Math.round(r.top);
            if (seen[key]) return;
            seen[key] = true;
            out.push({ phone: phone, relation: rel, row: el, icon: smsIconIn(el) });
        });
        return out;
    }

    // 汇总：关系优先 → 号码 → 整行
    function scanContacts() {
        let list = scanByRelation();
        if (!list.length) list = scanByPhone();
        if (!list.length) list = scanByRow();
        list = list.filter(c => c.icon);
        list.sort((a, b) => a.row.getBoundingClientRect().top - b.row.getBoundingClientRect().top);
        return list;
    }

    // 只取「与客户关系 = 本人」
    function findSelfRows() {
        return scanContacts()
            .filter(c => c.relation === '本人')
            .map(c => ({ row: c.row, phone: c.phone, icon: c.icon }));
    }

    // 座机判断：0 开头区号（029****9399 / 029-88888888），或非 1 开头的 11 位号码
    function isLandline(phone) {
        const p = (phone || '').replace(/[\s\-]/g, '');
        if (!p) return false;
        if (/^0\d{2,3}\*+\d{2,4}$/.test(p)) return true;   // 029****9399
        if (/^0\d{9,11}$/.test(p)) return true;              // 02988888888
        if (/^1[3-9]\d{9}$/.test(p)) return false;          // 手机号
        if (/^\d[\d\*]{6,}$/.test(p) && p.charAt(0) !== '1') return true;
        return false;
    }

    function isDisabled(el) {
        if (!el) return true;
        if (el.disabled) return true;
        if (/disabled/.test(clsOf(el))) return true;
        const s = winOf(el).getComputedStyle(el);
        if (s.pointerEvents === 'none') return true;
        if (parseFloat(s.opacity || '1') < 0.45) return true;
        return false;
    }

    /* =========================================================
     * 4. 短信菜单 / 窗口
     * ========================================================= */
    function findMenuLeaf(text) {
        const target = text.replace(/\s/g, '');
        let best = null;
        qsaAll('li,div,span,button,a,p').forEach(el => {
            if (el.closest('#fcSmsPanel')) return;
            if ((el.textContent || '').replace(/\s/g, '') !== target) return;
            if (!visible(el)) return;
            if (/disabled/.test(clsOf(el))) return;
            const r = el.getBoundingClientRect();
            const area = r.width * r.height;
            if (!best || area < best.area) best = { el: el, area: area };
        });
        return best ? best.el : null;
    }

    // 只取离目标图标最近的那个菜单项（一个页面可能同时存在多个悬浮菜单）
    function findMenuLeafNear(text, anchor) {
        if (!anchor) return findMenuLeaf(text);
        const target = text.replace(/\s/g, '');
        const ar = anchor.getBoundingClientRect();
        const ax = ar.left + ar.width / 2, ay = ar.top + ar.height / 2;
        let best = null, bestScore = Infinity;
        qsaAll('li,div,span,button,a,p').forEach(el => {
            if (el.closest('#fcSmsPanel')) return;
            if ((el.textContent || '').replace(/\s/g, '') !== target) return;
            if (!visible(el)) return;
            if (/disabled/.test(clsOf(el))) return;
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            if (r.bottom < 0 || r.top > innerHeight) return;
            const score = Math.abs(cy - ay) + Math.abs(cx - ax) * 0.35;
            if (score < bestScore) { bestScore = score; best = el; }
        });
        return best;
    }

    // 把鼠标移开，收掉上一个号码残留的悬浮菜单
    async function dismissMenus() {
        try {
            const x = 2, y = 2;
            const t = document.elementFromPoint(x, y) || document.body;
            ['mouseover', 'mouseenter', 'mousemove'].forEach(type => {
                t.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
            });
        } catch (e) { }
        await sleep(350);
    }

    async function openMenuFor(icon) {
        await dismissMenus();
        const chain = [];
        let n = icon;
        for (let i = 0; i < 3 && n; i++, n = n.parentElement) chain.push(n);

        for (const node of chain) {
            hoverEl(node);
            await sleep(CFG.hoverWait);
            const item = findMenuLeafNear('手机短信', node);
            if (item) return { item: item, trigger: node };
        }
        simulateRealClick(icon);
        await sleep(700);
        if (findChatInput()) return { dialogOpened: true };
        const item = findMenuLeafNear('手机短信', icon);
        if (item) return { item: item, trigger: icon };
        return null;
    }

    async function clickMenuItem(item, trigger) {
        const tries = [item, item.closest('li'), item.parentElement].filter(Boolean);
        for (const el of tries) {
            simulateRealClick(el);
            for (let i = 0; i < 8; i++) {
                await sleep(300);
                if (findChatInput()) return true;
            }
            if (trigger) {
                hoverEl(trigger);
                await sleep(700);
                const again = findMenuLeafNear('手机短信', trigger);
                if (again && again !== el) {
                    simulateRealClick(again);
                    for (let j = 0; j < 8; j++) {
                        await sleep(300);
                        if (findChatInput()) return true;
                    }
                }
            }
        }
        return false;
    }

    function findChatInput() {
        const selector = 'textarea, [contenteditable="true"], input[type="text"], input:not([type])';
        const cands = qsaAll(selector).filter(el => {
            if (el.closest('#fcSmsPanel') || !visible(el)) return false;
            if (el.readOnly || el.disabled) return false;
            const rr = el.getBoundingClientRect();
            if (rr.width < 100 || rr.height < 14) return false;
            return true;
        });

        const scored = cands.map(el => {
            const r = el.getBoundingClientRect();
            const ph = (el.getAttribute('placeholder') || '') + (el.getAttribute('data-placeholder') || '');
            const isMulti = el.tagName === 'TEXTAREA' || el.isContentEditable ||
                el.getAttribute('contenteditable') === 'true';

            let inDialog = false;
            let inSms = false;
            let p = el.parentElement;
            for (let i = 0; i < 14 && p; i++, p = p.parentElement) {
                const t = textOf(p);
                if (t.indexOf('短信聊天') !== -1) { inDialog = true; inSms = true; break; }
                if (!inSms && t.indexOf('短信') !== -1) inSms = true;   // 每层最多计一次，避免累加
            }

            let score = 0;
            if (inDialog) score += 12;
            else if (inSms) score += 2;
            if (isMulti) score += 5;
            if (/请输入/.test(ph)) score += 4;
            if (r.width * r.height > 20000) score += 3;

            return { el: el, score: score, inDialog: inDialog, isMulti: isMulti, area: r.width * r.height };
        });

        // 只要检测到「短信聊天」弹窗，就只在弹窗内的输入框里选
        const dialogCands = scored.filter(o => o.inDialog);
        let pool = dialogCands.length ? dialogCands : scored.filter(o => o.isMulti && o.score >= 3);   // 没弹窗时只认多行/富文本输入框，避免误填页面单行框
        if (!pool.length) return null;

        pool.sort((a, b) => b.score - a.score || b.area - a.area);
        return pool[0].el;
    }

    // 往短信输入框写入内容：原生 setter + execCommand 双保险，并读回校验
    async function fillChatInput(el, text) {
        const win = winOf(el);
        const doc = docOf(el);
        el.focus();
        await sleep(120);

        const isCE = el.isContentEditable || el.getAttribute('contenteditable') === 'true';

        if (isCE) {
            try {
                const sel = doc.getSelection();
                sel.removeAllRanges();
                const range = doc.createRange();
                range.selectNodeContents(el);
                sel.addRange(range);
            } catch (e) { }
            try { doc.execCommand('insertText', false, text); } catch (e) { }
            if (!(el.innerText || '').trim()) {
                el.innerText = text;
                el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
            }
        } else {
            const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            const set = desc && desc.set;
            const apply = v => { if (set) set.call(el, v); else el.value = v; };

            apply('');
            el.dispatchEvent(new win.Event('input', { bubbles: true }));
            apply(text);
            el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
            el.dispatchEvent(new win.Event('change', { bubbles: true }));

            if ((el.value || '') !== text) {
                el.select();
                try { doc.execCommand('insertText', false, text); } catch (e) { }
            }
        }

        await sleep(260);
        return (isCE ? (el.innerText || '') : (el.value || '')).trim();
    }

    function findSendButton(input) {
        const ir = input.getBoundingClientRect();
        let box = input.parentElement;
        for (let i = 0; i < 10 && box; i++, box = box.parentElement) {
            if (textOf(box).indexOf('短信聊天') !== -1) break;
        }
        if (!box) box = input.closest('[class*="modal"],[class*="dialog"],[class*="chat"]') || document.body;

        const textBtns = Array.from(box.querySelectorAll('button, a, span, div')).filter(el => {
            if (el.children.length > 0 || !visible(el)) return false;
            return /^(发送|发送短信|发 送)$/.test((el.textContent || '').trim());
        });
        if (textBtns.length) return textBtns[textBtns.length - 1];

        const cands = Array.from(box.querySelectorAll('button, i, svg, span, div, a')).filter(el => {
            if (!visible(el)) return false;
            const r = el.getBoundingClientRect();
            if (r.left < ir.right - 8) return false;
            const cy = r.top + r.height / 2;
            if (cy < ir.top - 6 || cy > ir.bottom + 6) return false;
            if (r.width > Math.max(60, ir.width * 0.5)) return false;
            const s = getComputedStyle(el);
            return s.cursor === 'pointer' || /send|arrow|submit/.test(clsOf(el)) ||
                ['BUTTON', 'I', 'SVG'].indexOf(el.tagName) !== -1;
        });
        const midY = ir.top + ir.height / 2;
        cands.sort((a, b) => {
            const sa = /send|arrow|submit/.test(clsOf(a)) ? 0 : 1;
            const sb = /send|arrow|submit/.test(clsOf(b)) ? 0 : 1;
            if (sa !== sb) return sa - sb;
            const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
            return Math.abs(ra.top + ra.height / 2 - midY) - Math.abs(rb.top + rb.height / 2 - midY);
        });
        return cands[0] || null;
    }

    function closeChatDialog(input) {
        if (!input) return;
        let box = input.parentElement, best = input;
        for (let i = 0; i < 10 && box; i++, box = box.parentElement) {
            if (/modal|dialog|chat|drawer/.test(clsOf(box))) best = box;
        }
        const closers = Array.from(best.querySelectorAll('[class*="close"], i, span, button, a')).filter(el => {
            if (!visible(el)) return false;
            const t = (el.textContent || '').trim();
            return /close/.test(clsOf(el)) || t === '×' || t === '✕' || t === '✖';
        });
        if (closers.length) simulateRealClick(closers[0]);
        else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }

    /* =========================================================
     * 5. 二次确认弹窗
     * ========================================================= */
    function askConfirm(text) {
        return new Promise(resolve => {
            const mask = document.createElement('div');
            mask.id = 'fcSmsConfirmMask';
            mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483600;display:flex;align-items:center;justify-content:center;';
            const box = document.createElement('div');
            box.style.cssText = 'width:520px;max-width:92vw;background:#fff;border-radius:10px;padding:20px 22px;box-shadow:0 16px 48px rgba(0,0,0,.3);font:14px/1.7 -apple-system,"Microsoft YaHei",Arial,sans-serif;color:#222;box-sizing:border-box;';
            box.innerHTML = [
                '<div style="font-size:16px;font-weight:600;margin-bottom:10px;">确认发送以下短信？</div>',
                '<div class="fcsms-msg" style="background:#f6f8fa;border:1px solid #e6e9ee;border-radius:8px;padding:10px 12px;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-all;"></div>',
                '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">',
                '<button class="fcsms-no" style="min-width:88px;height:34px;border:1px solid #d9dde3;background:#fff;border-radius:6px;cursor:pointer;font:inherit;">取消</button>',
                '<button class="fcsms-yes" style="min-width:88px;height:34px;border:0;background:#1677ff;color:#fff;border-radius:6px;cursor:pointer;font:inherit;">确定发送</button>',
                '</div>'
            ].join('');
            box.querySelector('.fcsms-msg').textContent = text;
            mask.appendChild(box);
            document.body.appendChild(mask);

            let settled = false;
            function done(v) {
                if (settled) return;
                settled = true;
                state.confirmCancel = null;
                mask.remove();
                document.removeEventListener('keydown', onKey);
                resolve(v);
            }
            state.confirmCancel = () => done(false);
            if (BATCH.stop) { done(false); return; }
            function onKey(e) { if (e.key === 'Escape') done(false); }
            box.querySelector('.fcsms-yes').addEventListener('click', () => done(true));
            box.querySelector('.fcsms-no').addEventListener('click', () => done(false));
            mask.addEventListener('click', e => { if (e.target === mask) done(false); });
            document.addEventListener('keydown', onKey);
        });
    }

    /* =========================================================
     * 6. 单号码发送
     * ========================================================= */
    async function sendOne(target, sig) {
        const d = readFromPanel();
        if (!panelComplete(d)) {
            log('❌ 面板信息不完整，停止', 'red');
            return false;
        }
        if (BATCH.stop) return false;
        const content = (els.text.value || '').trim();
        if (!content) { log('❌ 短信内容为空', 'red'); return false; }
        if (state.textDirty && !state.dirtyTipShown) {
            state.dirtyTipShown = true;
            log('✍️ 检测到文案被手动修改，本次按文案框里的内容发送', 'blue');
        }
        if (isDisabled(target.icon)) {
            log('⚠️ ' + target.phone + ' 短信按钮不可用（置灰），跳过', 'orange');
            return false;
        }

        log('📨 向本人『' + target.phone + '』发送…', 'blue');
        state.busy = true;
        try {
            for (let i = 0; i < 3; i++) {
                const leftover = findChatInput();
                if (!leftover) break;
                closeChatDialog(leftover);
                await sleep(500);
            }
            await dismissMenus();

            const menu = await openMenuFor(target.icon);
            if (!menu) { log('⚠️ ' + target.phone + ' 未弹出短信菜单，跳过', 'orange'); return false; }

            if (!menu.dialogOpened) {
                log('📨 点击「手机短信」…');
                const opened = await clickMenuItem(menu.item, menu.trigger);
                if (!opened) { log('⚠️ ' + target.phone + ' 未打开短信聊天窗口，跳过', 'orange'); return false; }
            }

            const input = findChatInput();
            if (!input) { log('⚠️ ' + target.phone + ' 未找到输入框，跳过', 'orange'); return false; }

            let written = await fillChatInput(input, content);
            if (written !== content) {
                log('↻ 第一次写入未生效，换方式重试', 'orange');
                written = await fillChatInput(input, content);
            }
            if (written !== content) {
                log('⚠️ ' + target.phone + ' 内容写入失败（写入读回不一致），跳过', 'orange');
                log('🔧 输入框：<' + input.tagName.toLowerCase() + ' class="' + (typeof input.className === 'string' ? input.className : '') +
                    '" placeholder="' + (input.getAttribute('placeholder') || '') + '">', 'blue');
                return false;
            }
            log('✍️ 已填入内容', 'green');

            // ↓↓↓ 测试用二次确认：正式使用取消勾选即可跳过 ↓↓↓
            if (els.chk.checked) {
                const ok = await askConfirm(content);
                if (!ok) { log('⏹ 已取消发送（' + target.phone + '）', 'orange'); return false; }
            }
            // ↑↑↑

            const nowVal = (input.isContentEditable ? (input.innerText || '') : (input.value || '')).trim();
            if (nowVal !== content) {
                log('↻ 确认后内容被清空，重新写入', 'orange');
                await fillChatInput(input, content);
            }

            if (BATCH.stop) {
                log('⏹ 已停止发送（' + target.phone + ' 未发出）', 'orange');
                closeChatDialog(input);
                return false;
            }
            const sendBtn = findSendButton(input);
            if (!sendBtn) { log('⚠️ ' + target.phone + ' 未找到发送按钮，跳过', 'orange'); return false; }

            simulateRealClick(sendBtn);
            await sleep(900);
            const left = input.isContentEditable ? (input.innerText || '').trim() : (input.value || '').trim();
            log(left ? ('⚠️ ' + target.phone + ' 点击后输入框仍有内容，请人工确认') : ('✅ ' + target.phone + ' 发送完成'),
                left ? 'orange' : 'green');

            closeChatDialog(input);
            await sleep(450);
            if (findChatInput()) {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                await sleep(300);
            }
            if (!left) {
                BATCH.sentKeys.add(sig + '|' + target.phone);
                saveSent();
            } else {
                log('⚠️ ' + target.phone + ' 未能确认发送成功，不记为已发送，下次还会重试', 'orange');
            }
            return !left;
        } finally {
            state.busy = false;
        }
    }

    /* =========================================================
     * 7. 下一任务 / 批量循环
     * ========================================================= */
    async function goNextTask(oldSig) {
        const btn = findMenuLeaf('下一任务');
        if (!btn) { log('⚠️ 未找到「下一任务」按钮，稍后重试', 'orange'); await sleep(1500); return false; }
        log('⏭ 点击「下一任务」…', 'blue');
        const before = contactFingerprint();
        simulateRealClick(btn);
        const start = Date.now();
        while (Date.now() - start < CFG.nextTaskTimeout) {
            if (BATCH.stop) return false;
            await stopSleep(250);
            const cur = caseSig();
            if (cur && cur !== oldSig) return true;
            if (contactFingerprint() !== before) return true;   // 联系人表换了，说明已切到新案件
        }
        // 超时也不再中断整个批次：交给主循环重新读页面判断
        log('⚠️ 未确认切换（20 秒），继续尝试下一个', 'orange');
        return true;
    }

    // 联系人指纹：号码 + 关系拼起来，用于判断案件是否已切换
    function contactFingerprint() {
        try {
            return scanContacts().map(c => c.relation + ':' + c.phone).join(',');
        } catch (e) { return ''; }
    }

    function setBatchUI(running) {
        els.send.textContent = running ? '■ 停止' : '② 开始发送';
        els.send.classList.toggle('stop', running);
        els.send.classList.toggle('gray', !running);
        els.read.disabled = running;
        els.copy.disabled = running;
    }

    async function startBatch(keepSent) {
        // 已在运行：这一步就是「停止」
        if (BATCH.wanted) {
            BATCH.wanted = false;
            BATCH.stop = true;
            BATCH.userStopped = true;
            if (autoContinueTimer) { clearTimeout(autoContinueTimer); autoContinueTimer = null; }
            setRunFlag(false);
            setBatchUI(false);
            if (state.confirmCancel) { try { state.confirmCancel(); } catch (e) { } state.confirmCancel = null; }
            log('⏹ 已停止', 'orange');
            return;
        }
        if (state.busy) return;

        const d = readFromPanel();
        if (!panelComplete(d)) {
            doRead(true);
            const d2 = readFromPanel();
            if (!panelComplete(d2)) {
                log('❌ 案件信息不完整，无法开始批量（请手动补全输入框）', 'red');
                return;
            }
        }

        // 手动点「开始发送」时清空上一次的已发送记录，保证本次会重新发送；
        // 刷新/切案后自动恢复的那次不清，避免同一案件已发的号码被重发
        if (!keepSent) {
            BATCH.sentKeys.clear();
            try { localStorage.removeItem(SENT_KEY); } catch (e) { }
        }
        BATCH.giveUp.clear();
        BATCH.skippedLogged.clear();
        BATCH.fails = {};

        BATCH.wanted = true;
        BATCH.running = false;
        BATCH.stop = false;
        BATCH.userStopped = false;
        BATCH.hardStop = false;
        if (autoContinueTimer) { clearTimeout(autoContinueTimer); autoContinueTimer = null; }
        setRunFlag(true);
        setBatchUI(true);
        log('▶️ 开始批量：只发「与客户关系=本人」的号码（只有点「■ 停止」才会停）', 'green');
        runSupervisor();
    }

    // 常驻守护：只要没点停止，批次中断后自动接着跑，按钮一直保持「停止」
    async function runSupervisor() {
        while (BATCH.wanted) {
            BATCH.running = true;
            BATCH.stop = false;
            BATCH.caseSig = '';
            BATCH.fails = {};
            setBatchUI(true);
            try {
                await batchLoop();
            } catch (e) {
                log('❌ 批量异常：' + (e && e.message ? e.message : e), 'red');
            }
            BATCH.running = false;
            if (!BATCH.wanted) break;
            log('↻ 批次中断，2 秒后自动继续', 'blue');
            await stopSleep(2000);
        }
        BATCH.wanted = false;
        BATCH.stop = true;
        BATCH.running = false;
        state.busy = false;
        setBatchUI(false);
        setRunFlag(false);
        if (!BATCH.finishedByDone) log('⏹ 批量结束（已手动停止）', 'blue');
        BATCH.finishedByDone = false;
    }

    // 本案件处理完毕：结束本次批量，不自动跳「下一任务」
    function stopAfterDone(msg) {
        BATCH.finishedByDone = true;
        BATCH.wanted = false;
        BATCH.stop = true;
        if (autoContinueTimer) { clearTimeout(autoContinueTimer); autoContinueTimer = null; }
        setRunFlag(false);
        if (msg) log(msg, 'green');
    }

    async function batchLoop() {
        let idleStart = 0;
        let switchFail = 0;

        while (!BATCH.stop) {
            const d = readPage();
            if (!caseComplete(d)) {
                if (!idleStart) idleStart = Date.now();
                if (Date.now() - idleStart > CFG.maxIdleWait) {
                    log('⚠️ 长时间读不到案件信息，继续等待（只有点「■ 停止」才会停）', 'orange');
                    idleStart = Date.now();
                }
                log('⌛ 等待案件详情加载…');
                await stopSleep(1500);
                continue;
            }
            idleStart = 0;

            const sig = [d.name, d.overdue, d.principal, d.customerId].join('|');
            if (sig !== BATCH.caseSig) {
                const prevSig = BATCH.caseSig;
                BATCH.caseSig = sig;
                // 只有确实换了案件，才丢弃手改文案；首次进入保持用户刚改的内容
                if (state.textDirty && state.textDirtySig && state.textDirtySig !== sig) {
                    log('✍️ 已切换案件，手改文案作废，按模板重新生成', 'orange');
                    state.textDirty = false;
                    state.textDirtySig = '';
                    state.dirtyTipShown = false;
                }
                fillPanel(d);
                log('📄 案件：' + d.name + '｜逾期 ' + d.overdue + '｜本金 ' + d.principal + ' → ' + offerLabelText() + ' ' + calcOffer(d.principal, d.overdue), 'green');
                await stopSleep(600); // 等联系人表格渲染
            }

            // 每次重新扫描，避免页面重渲染后旧节点失效
            let contacts = scanContacts();
            if (!contacts.length) {
                // 首轮未识别：只做一次 0.8 秒的极短复查，仍未识别则直接跳过该案件
                log('⚠️ 未识别到联系人行，稍等复查（' + emptyDiag() + '）', 'orange');
                await stopSleep(800);
                contacts = scanContacts();
                if (!contacts.length) {
                    if (!CFG.autoNextTask) {
                        log('📭 本案件无可用联系人（手动模式，已停止，请手动点「下一任务」）', 'orange');
                        stopAfterDone();
                        return;
                    }
                    log('📭 本案件无可用联系人，直接跳过（' + emptyDiag() + '）', 'orange');
                    const okSkip = await goNextTask(sig);
                    switchFail = okSkip ? 0 : switchFail + 1;
                    if (!okSkip) { log('⚠️ 未切换案件，3 秒后重试（第 ' + switchFail + ' 次）', 'orange'); await stopSleep(3000); }
                    await stopSleep(800);
                    continue;
                }
                log('✅ 联系人已出现（' + contacts.length + ' 行），继续', 'green');
            }

            const selfAll = contacts.filter(c => c.relation === '本人');
            // 过滤：座机、短信按钮置灰禁用的默认跳过（不发送）
            const allSelf = [];
            selfAll.forEach(c => {
                const key = sig + '|' + c.phone + '|skip';
                let reason = '';
                if (isLandline(c.phone)) reason = '座机';
                else if (isDisabled(c.icon)) reason = '短信按钮置灰/禁用';
                if (reason) {
                    if (!BATCH.skippedLogged.has(key)) {
                        BATCH.skippedLogged.add(key);
                        log('⏭ ' + c.phone + ' 属于' + reason + '，跳过不发', 'orange');
                    }
                    return;
                }
                allSelf.push({ row: c.row, phone: c.phone, icon: c.icon });
            });
            const pending = allSelf.filter(r => {
                const k = sig + '|' + r.phone;
                return !BATCH.sentKeys.has(k) && !BATCH.giveUp.has(k);
            });

            if (BATCH.lastContactSig !== sig) {
                BATCH.lastContactSig = sig;
                log('👥 联系人 ' + contacts.length + ' 个，本人 ' + selfAll.length + ' 个（可发 ' + allSelf.length + ' 个）' +
                    (allSelf.length ? '：' + allSelf.map(r => r.phone).join('、') : ''), allSelf.length ? 'blue' : 'orange');
            }

            if (!selfAll.length) {
                log('ℹ️ 本案件无「本人」号码（明细：' + contacts.map(c => c.relation + ':' + c.phone).join('、') + '）', 'orange');
            } else if (!allSelf.length) {
                log('ℹ️ 本案件本人号码均不可发（座机或按钮置灰）', 'orange');
            }

            if (!pending.length) {
                // 说清楚为什么没有可发的号码
                if (!selfAll.length) {
                    log('🚫 本案件没有「与客户关系=本人」的号码，未发送', 'orange');
                } else if (!allSelf.length) {
                    log('🚫 本人号码都是座机或短信按钮置灰，未发送', 'orange');
                } else {
                    const already = allSelf.map(r => r.phone).join('、');
                    log('🚫 本人号码（' + already + '）本轮已发送过，不重复发送', 'orange');
                }
                // 本人号码已全部发完（或无本人号码）
                if (!CFG.autoNextTask) {
                    stopAfterDone('✅ 本案件已处理完毕，批量已停止。请手动点「下一任务」后再点「② 开始发送」');
                    return;
                }
                const ok = await goNextTask(sig);
                switchFail = ok ? 0 : switchFail + 1;
                if (!ok) { log('⚠️ 未切换案件，3 秒后重试（第 ' + switchFail + ' 次）', 'orange'); await stopSleep(3000); }
                await stopSleep(800);
                continue;
            }

            for (const row of pending) {
                if (BATCH.stop) break;
                const fresh = findSelfRows().find(r => r.phone === row.phone) || row;
                const key = sig + '|' + row.phone;
                if (BATCH.sentKeys.has(key)) continue;
                if (isDisabled(fresh.icon)) {
                    log('⏭ ' + row.phone + ' 短信按钮置灰，本次跳过', 'orange');
                    BATCH.giveUp.add(key);
                    continue;
                }
                const ok = await sendOne(fresh, sig);
                if (BATCH.stop) break;
                if (!ok) {
                    BATCH.fails[key] = (BATCH.fails[key] || 0) + 1;
                    log('⚠️ ' + row.phone + ' 第 ' + BATCH.fails[key] + ' 次发送失败', 'orange');
                    if (BATCH.fails[key] >= 2) {
                        log('❌ ' + row.phone + ' 连续失败 2 次，本次跳过该号码继续（不写入已发送记录）', 'red');
                        BATCH.giveUp.add(key);
                        continue;
                    }
                } else {
                    saveSent();
                    BATCH.fails[key] = 0;
                }

                // 同一案件还有下一个本人号码时，间隔 2.5 秒再发
                const hasMore = pending.some(r2 => r2 !== row && !BATCH.sentKeys.has(sig + '|' + r2.phone));
                if (hasMore) {
                    log('⏳ 还有本人号码，等待 ' + (CFG.selfGap / 1000) + ' 秒后继续', 'blue');
                    await stopSleep(CFG.selfGap);
                } else {
                    await sleep(500);
                }
            }
        }
    }

    /* =========================================================
     * 启动
     * ========================================================= */
    // 别的标签页点「在本页启用」时：立即停止并让出控制权
    window.addEventListener('storage', e => {
        if (e.key !== OWNER_KEY) return;
        if (!e.newValue || e.newValue === MY_TAB) return;
        BATCH.wanted = false;
        BATCH.stop = true;
        const pnl = document.getElementById('fcSmsPanel');
        if (pnl && pnl.parentNode) pnl.parentNode.removeChild(pnl);
        if (releaseLock) { try { releaseLock(); } catch (err) { } releaseLock = null; }
        leaderStarted = false;
        state.disabled = true;
        if (autoTickTimer) { clearInterval(autoTickTimer); autoTickTimer = null; }
        showLockTip('已被另一个标签页接管，本页已停止', onEnableHere);
    });

    attachPanelEvents();
    refreshOffer();
    loadSent();
    (function resumeIfNeeded() {
        let want = false;
        try { want = localStorage.getItem(RUN_KEY) === '1'; } catch (e) { }
        if (!want) return;
        log('↻ 检测到上次正在运行，页面刷新/切案后自动恢复发送', 'blue');
        const timer = setInterval(() => {
            if (BATCH.wanted) { clearInterval(timer); return; }
            const d = readPage();
            if (!caseComplete(d)) return;
            clearInterval(timer);
            fillPanel(d);
            refreshOffer();
            refreshText();
            setTimeout(() => { if (!BATCH.wanted) startBatch(true); }, 800);
        }, 1000);
        setTimeout(() => clearInterval(timer), 180000);
    })();
    let autoTickTimer = setInterval(autoTick, CFG.autoScan);
    log('v' + SCRIPT_VER + ' 已加载：点「② 开始发送」后按「手动/自动」决定本案件发完是否自动下一任务', 'green');

    window.FC_SMS = {
        read: () => doRead(true),
        start: () => startBatch(),
        stop: () => { BATCH.wanted = false; BATCH.stop = true; setBatchUI(false); },
        readPage: readPage,
        selfRows: () => findSelfRows().map(r => ({ phone: r.phone, disabled: isDisabled(r.icon), landline: isLandline(r.phone) })),
        allRows: () => scanContacts().map(r => ({ phone: r.phone, relation: r.relation, disabled: isDisabled(r.icon) })),
        resetSent: () => {
            BATCH.sentKeys.clear();
            BATCH.giveUp.clear();
            BATCH.fails = {};
            try { localStorage.removeItem(SENT_KEY); } catch (e) { }
            log('🧹 已清空已发送记录', 'blue');
        }
    };
    }

    startGate();
})();
