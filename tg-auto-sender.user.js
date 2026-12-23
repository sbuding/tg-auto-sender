// ==UserScript==
// @name         Telegram消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      3.0.1
// @description  Liquid Glass 液态玻璃悬浮面板：多用户高精度定时发送、自定义逐条队列、排队消息实时存本地、本地OCR高速图片算术验证、表情一致验证、多步按钮链、运行日志、每日签到与一键更新
// @author       sbuding
// @match        https://web.telegram.org/k/*
// @match        https://web.telegram.org/a/*
// @updateURL    https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @downloadURL  https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_info
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_notification
// @grant        unsafeWindow
// @connect      api.github.com
// @connect      raw.githubusercontent.com
// @connect      127.0.0.1
// @connect      localhost
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js';
    const SCRIPT_API_URL = 'https://api.github.com/repos/sbuding/tg-auto-sender/contents/tg-auto-sender.user.js?ref=main';
    const STORAGE_KEY = 'tg_auto_sender_config_v4';
    const SAVED_RECORDS_KEY = 'tg_auto_sender_saved_v1';
    const LEGACY_LOCAL_KEY = 'tg_auto_sender_config_v3';
    const MAX_LOGS = 120;
    const MAX_SAVED_RECORDS = 1000;

    const EMOJI_TOKEN_RE = /(?:\p{RI}\p{RI}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/gu;

    function createDefaultTarget(overrides = {}) {
        const base = Object.assign({
            id: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name: '未命名聊天',
            hash: '',
            enabled: true,
            msg: '',
            queueMode: false,
            queueItems: [],
            loopQueue: false,
            queueIndex: 0,
            interval: 5,
            jitter: 0,
            maxCount: 0,
            maxDurationMin: 0,
            enableRules: true,
            useRegex: false,
            caseSensitive: false,
            nextItemKeywords: '',
            saveOnQueueNext: false,
            saveMsgKeywords: '',
            mathVerifyKeywords: '',
            mathWaitSec: 2.5,
            mathFailPause: true,
            emojiVerifyKeywords: '',
            emojiWaitSec: 2.2,
            clickKeywords: '',
            delayKeywords: '',
            delayBuffer: 0.3,
            ignoreKeywords: '',
            autoReplies: '',
            stopKeywords: ''
        }, overrides);

        if (!Array.isArray(overrides.queueItems)) {
            if (base.queueMode && (base.msg || '').trim()) {
                base.queueItems = (base.msg || '').split('\n').map(s => s.trim()).filter(Boolean);
            } else {
                base.queueItems = [];
            }
        } else {
            base.queueItems = overrides.queueItems.map(s => String(s)).filter(s => s.trim());
        }
        return base;
    }

    function createDefaultCheckinBot(overrides = {}) {
        return Object.assign({
            id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name: '未命名机器人',
            hash: '',
            cmd: '',
            clickKeyword: '',
            lastCheckinDate: '',
            lastStatus: 'pending',
            lastTime: '',
            lastReplySummary: ''
        }, overrides);
    }

    function createEmptyStore() {
        return {
            theme: 'light',
            collapsed: false,
            pos: null,
            activeTab: 'sender',
            activeTargetId: null,
            targets: [],
            presets: [],
            settings: {
                protectDraft: true,
                notify: true,
                ocrUrl: 'http://127.0.0.1:8765/solve'
            },
            checkin: {
                enabled: false,
                time: '09:00',
                bots: []
            }
        };
    }

    const workerTimer = (() => {
        let worker = null;
        let useFallback = false;
        let seq = 0;
        const activeHandles = new Map();

        function ensureWorker() {
            if (worker || useFallback) return;
            try {
                const code = `
                    const map = new Map();
                    self.onmessage = (e) => {
                        const { cmd, id, ms } = e.data;
                        if (cmd === 'start') {
                            if (map.has(id)) clearInterval(map.get(id));
                            map.set(id, setInterval(() => self.postMessage(id), ms));
                        } else if (cmd === 'stop') {
                            if (map.has(id)) {
                                clearInterval(map.get(id));
                                map.delete(id);
                            }
                        }
                    };
                `;
                const blob = new Blob([code], { type: 'application/javascript' });
                const url = URL.createObjectURL(blob);
                worker = new Worker(url);
                URL.revokeObjectURL(url);
                worker.onmessage = (e) => {
                    const h = activeHandles.get(e.data);
                    if (h && typeof h.cb === 'function') h.cb();
                };
                worker.onerror = () => {
                    useFallback = true;
                    worker = null;
                    activeHandles.forEach((h) => {
                        if (!h.nativeId) h.nativeId = window.setInterval(h.cb, h.ms);
                    });
                };
            } catch (e) {
                useFallback = true;
            }
        }

        return {
            setInterval(cb, ms) {
                ensureWorker();
                const id = ++seq;
                const entry = { cb, ms, nativeId: null };
                activeHandles.set(id, entry);
                if (!useFallback && worker) {
                    worker.postMessage({ cmd: 'start', id, ms });
                } else {
                    entry.nativeId = window.setInterval(cb, ms);
                }
                return id;
            },
            clearInterval(id) {
                if (id == null) return;
                const entry = activeHandles.get(id);
                if (!entry) return;
                if (entry.nativeId != null) {
                    window.clearInterval(entry.nativeId);
                } else if (worker) {
                    worker.postMessage({ cmd: 'stop', id });
                }
                activeHandles.delete(id);
            }
        };
    })();

    function gmReadJson(key, fallbackKey = null) {
        try {
            if (typeof GM_getValue === 'function') {
                const gmRaw = GM_getValue(key, null);
                if (gmRaw) return typeof gmRaw === 'string' ? JSON.parse(gmRaw) : gmRaw;
            }
        } catch (e) {}
        try {
            const raw = localStorage.getItem(key);
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        if (fallbackKey) {
            try {
                const legacyRaw = localStorage.getItem(fallbackKey);
                if (legacyRaw) return JSON.parse(legacyRaw);
            } catch (e) {}
        }
        return null;
    }

    function gmWriteJson(key, val) {
        const serialized = JSON.stringify(val);
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(key, serialized);
                return;
            }
        } catch (e) {}
        try {
            localStorage.setItem(key, serialized);
        } catch (e) {}
    }

    function saveStore() {
        gmWriteJson(STORAGE_KEY, store);
    }

    function loadSavedRecords() {
        const data = gmReadJson(SAVED_RECORDS_KEY);
        return Array.isArray(data) ? data : [];
    }

    function persistSavedRecords() {
        gmWriteJson(SAVED_RECORDS_KEY, savedRecords);
    }

    function normalizeStore(data) {
        const base = createEmptyStore();
        if (!data || typeof data !== 'object') return base;
        const merged = Object.assign(base, data);
        merged.settings = Object.assign({
            protectDraft: true,
            notify: true,
            ocrUrl: 'http://127.0.0.1:8765/solve'
        }, data.settings || {});
        merged.presets = Array.isArray(data.presets) ? data.presets : [];
        merged.targets = Array.isArray(data.targets)
            ? data.targets.map(t => createDefaultTarget(t))
            : [];
        if (merged.targets.length === 0) {
            merged.activeTargetId = null;
        } else if (!merged.targets.some(t => t.id === merged.activeTargetId)) {
            merged.activeTargetId = merged.targets[0].id;
        }
        merged.checkin = Object.assign({ enabled: false, time: '09:00', bots: [] }, data.checkin || {});
        merged.checkin.bots = Array.isArray(merged.checkin.bots)
            ? merged.checkin.bots.map(b => createDefaultCheckinBot(b))
            : [];
        return merged;
    }

    let store = normalizeStore(gmReadJson(STORAGE_KEY, LEGACY_LOCAL_KEY));
    let savedRecords = loadSavedRecords();
    let shadow = null;
    let hostEl = null;

    let localFileHandle = null;
    let fileWriteChain = Promise.resolve();

    let isRunning = false;
    let isPaused = false;
    let pausedAt = 0;
    let isCheckinRunning = false;
    let isSwitchingOrBusy = false;
    let isScriptInjecting = false;
    let lastUserKeyAt = 0;
    let lastSentAttemptText = '';
    let lastSentAttemptAt = 0;

    let schedulerTimer = null;
    let watchTimer = null;
    let countdownTimer = null;
    let checkinMonitorTimer = null;
    let mutationObserver = null;
    let mutationDebounceTimer = null;
    let observedRoot = null;

    let currentStateType = 'idle';
    let transientStatusUntil = 0;

    const runtimeMap = new Map();
    const logs = [];
    const nodeFallbackIds = new WeakMap();
    const badRegexLogged = new Set();
    let fallbackIdSeq = 0;

    function getTodayStr() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function getNowTimeStr() {
        const d = new Date();
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    }

    function getNowFullTimeStr() {
        return `${getTodayStr()} ${getNowTimeStr()}`;
    }

    function addLog(msg, level = 'info') {
        logs.push({ time: getNowTimeStr(), msg: String(msg), level });
        if (logs.length > MAX_LOGS) logs.shift();
        renderLogs();
    }

    function sendNotification(title, text) {
        if (!store.settings.notify) return;
        try {
            if (typeof GM_notification === 'function') {
                GM_notification({ title, text, timeout: 6000 });
            }
        } catch (e) {}
    }

    function playAlertBeep() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            gain.gain.setValueAtTime(0.08, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.26);
        } catch (e) {}
    }

    function getActiveTarget() {
        if (!store.targets.length) return null;
        return store.targets.find(t => t.id === store.activeTargetId) || store.targets[0];
    }

    function getRuntime(targetId) {
        if (!runtimeMap.has(targetId)) {
            runtimeMap.set(targetId, {
                sentCount: 0,
                startedAt: 0,
                nextRunAt: 0,
                isCooldown: false,
                stopped: false,
                stateType: 'idle',
                lastSentText: '',
                msgStateMap: new Map(),
                clickedKeys: new Set(),
                chainProgress: new Map()
            });
        }
        return runtimeMap.get(targetId);
    }

    function parseLines(str) {
        return (str || '').split('\n').map(s => s.trim()).filter(Boolean);
    }

    function getQueueItems(target) {
        if (!target) return [];
        if (!Array.isArray(target.queueItems)) target.queueItems = [];
        return target.queueItems;
    }

    function ensureValidQueueIndex(target) {
        const items = getQueueItems(target);
        if (!items.length) {
            target.queueIndex = 0;
            return { items, index: 0 };
        }
        let idx = parseInt(target.queueIndex, 10);
        if (isNaN(idx) || idx < 0 || idx >= items.length) idx = 0;
        target.queueIndex = idx;
        return { items, index: idx };
    }

    function parseAutoReplyLines(str) {
        const res = [];
        for (const line of parseLines(str)) {
            let idx = line.indexOf('=>');
            let sepLen = 2;
            if (idx === -1) {
                idx = line.indexOf('->');
                sepLen = 2;
            }
            if (idx > 0) {
                const pattern = line.slice(0, idx).trim();
                const reply = line.slice(idx + sepLen).trim();
                if (pattern && reply) res.push({ raw: line, pattern, reply });
            }
        }
        return res;
    }

    function findMatchRange(text, pattern, useRegex, caseSensitive) {
        if (!pattern) return null;
        if (useRegex) {
            try {
                const re = new RegExp(pattern, caseSensitive ? '' : 'i');
                const m = re.exec(text);
                return m ? { start: m.index, end: m.index + m[0].length } : null;
            } catch (e) {
                if (!badRegexLogged.has(pattern)) {
                    badRegexLogged.add(pattern);
                    addLog(`正则语法错误: ${pattern}`, 'error');
                }
                return null;
            }
        }
        const hay = caseSensitive ? text : text.toLowerCase();
        const needle = caseSensitive ? pattern : pattern.toLowerCase();
        const idx = hay.indexOf(needle);
        return idx !== -1 ? { start: idx, end: idx + needle.length } : null;
    }

    function matchKeyword(text, pattern, useRegex, caseSensitive) {
        return findMatchRange(text, pattern, useRegex, caseSensitive) !== null;
    }

    function findRuleMatchRange(text, line, useRegex, caseSensitive) {
        if (!line) return null;
        const parts = line.split('&&').map(s => s.trim()).filter(Boolean);
        if (!parts.length) return null;
        let lastRange = null;
        for (const part of parts) {
            const r = findMatchRange(text, part, useRegex, caseSensitive);
            if (!r) return null;
            lastRange = r;
        }
        return lastRange;
    }

    function matchRuleLine(text, line, useRegex, caseSensitive) {
        return findRuleMatchRange(text, line, useRegex, caseSensitive) !== null;
    }

    function normalizeEmoji(str) {
        return (str || '').replace(/\uFE0F/g, '').trim();
    }

    function extractEmojis(str) {
        if (!str) return [];
        const matches = str.match(EMOJI_TOKEN_RE);
        return matches ? matches.map(normalizeEmoji).filter(Boolean) : [];
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    }

    function getCurrentChatInfo() {
        const hash = window.location.hash || '';
        const titleEl =
            document.querySelector('.top .peer-title') ||
            document.querySelector('.chat-info .peer-title') ||
            document.querySelector('.ChatInfo .fullName') ||
            document.querySelector('.MiddleHeader .fullName');
        let name = titleEl ? (titleEl.innerText || titleEl.textContent || '').trim() : '';
        if (!name) {
            name = hash ? hash.replace(/^#/, '') : '未命名聊天';
        }
        return { name: name.slice(0, 26), hash };
    }

    function calcNextIntervalMs(target) {
        const base = Math.max(0.1, parseFloat(target.interval) || 5);
        const jitter = Math.max(0, parseFloat(target.jitter) || 0);
        const delta = jitter > 0 ? (Math.random() * 2 - 1) * jitter : 0;
        return Math.max(100, Math.round((base + delta) * 1000));
    }

    function formatRemaining(ms) {
        if (ms <= 0) return '0.0s';
        if (ms >= 60000) {
            const m = Math.floor(ms / 60000);
            const s = ((ms % 60000) / 1000).toFixed(0);
            return `${m}m${s}s`;
        }
        return `${(ms / 1000).toFixed(1)}s`;
    }

    function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    function formatRecordAsTxt(rec) {
        const lines = [
            '========================================',
            `[${rec.time}] ${rec.targetName}`
        ];
        if (rec.sentText) lines.push(`发送内容: ${rec.sentText}`);
        lines.push('消息内容:');
        lines.push(rec.text || '');
        if (Array.isArray(rec.links) && rec.links.length) {
            lines.push(`附带链接: ${rec.links.join(' | ')}`);
        }
        lines.push('');
        return lines.join('\n');
    }

    function escapeCsvField(val) {
        const s = String(val == null ? '' : val);
        return `"${s.replace(/"/g, '""')}"`;
    }

    async function toggleBindLocalFile() {
        if (localFileHandle) {
            localFileHandle = null;
            updateLocalFileUI();
            addLog('已解绑本地实时写入文件', 'warn');
            updateGlobalStatus('已解绑本地文件', currentStateType, true);
            return;
        }
        const picker = (typeof unsafeWindow !== 'undefined' && unsafeWindow.showSaveFilePicker) || window.showSaveFilePicker;
        if (typeof picker !== 'function') {
            updateGlobalStatus('当前浏览器不支持直写本地文件，请用导出 TXT/CSV', 'error', true);
            return;
        }
        try {
            localFileHandle = await picker({
                suggestedName: `tg-saved-messages-${getTodayStr()}.txt`,
                types: [{
                    description: '文本文件 (.txt)',
                    accept: { 'text/plain': ['.txt'] }
                }]
            });
            updateLocalFileUI();
            addLog(`已绑定本地文件: ${localFileHandle.name}（命中将实时追加写入）`, 'success');
            updateGlobalStatus(`已绑定本地文件「${localFileHandle.name}」`, currentStateType, true);
        } catch (e) {
            if (e && e.name !== 'AbortError') {
                addLog(`绑定本地文件失败: ${e.message}`, 'error');
                updateGlobalStatus('绑定本地文件失败', 'error', true);
            }
        }
    }

    function appendRecordToLocalFile(rec) {
        if (!localFileHandle) return;
        const block = formatRecordAsTxt(rec);
        fileWriteChain = fileWriteChain.then(async () => {
            if (!localFileHandle) return;
            const file = await localFileHandle.getFile();
            const writable = await localFileHandle.createWritable({ keepExistingData: true });
            await writable.seek(file.size);
            await writable.write(block);
            await writable.close();
        }).catch((err) => {
            addLog(`写入本地文件失败: ${err.message}`, 'error');
            localFileHandle = null;
            updateLocalFileUI();
        });
    }

    function saveCapturedMessage(target, rt, snap, reasonLabel) {
        let sentText = rt.lastSentText || '';
        if (!sentText && target.queueMode) {
            const { items, index } = ensureValidQueueIndex(target);
            if (items.length) sentText = items[index] || '';
        }
        const rec = {
            id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
            time: getNowFullTimeStr(),
            targetName: target.name,
            sentText,
            text: snap.textOnly,
            links: snap.bodyLinks || []
        };
        savedRecords.unshift(rec);
        if (savedRecords.length > MAX_SAVED_RECORDS) {
            savedRecords.length = MAX_SAVED_RECORDS;
        }
        persistSavedRecords();
        renderSavedRecords();
        appendRecordToLocalFile(rec);
        const dest = localFileHandle ? `并写入 ${localFileHandle.name}` : '已存记录库';
        addLog(`[${target.name}] 保存回执（${reasonLabel}），${dest}`, 'success');
    }

    function getOcrSolveUrl() {
        return (store.settings.ocrUrl || 'http://127.0.0.1:8765/solve').trim();
    }

    function testLocalOcrServer() {
        const solveUrl = getOcrSolveUrl();
        const healthUrl = solveUrl.replace(/\/solve\/?$/i, '/health');
        const statusEl = shadow ? shadow.getElementById('tg-as-ocr-status') : null;
        if (statusEl) {
            statusEl.textContent = '正在连接本地识别服务...';
            statusEl.style.color = 'var(--text-muted)';
        }
        GM_xmlhttpRequest({
            method: 'GET',
            url: `${healthUrl}?t=${Date.now()}`,
            timeout: 4000,
            onload: (res) => {
                if (res.status === 200) {
                    let info = '';
                    try {
                        const j = JSON.parse(res.responseText);
                        const cvTag = j.opencv ? ' + OpenCV' : '';
                        if (j.engines) info = `（${j.engines} 模型${cvTag}已就绪）`;
                    } catch (e) {}
                    if (statusEl) {
                        statusEl.textContent = `连接成功 ${info}`;
                        statusEl.style.color = 'var(--success)';
                    }
                    addLog(`本地 OCR 服务连接正常 ${info}`, 'success');
                } else {
                    if (statusEl) {
                        statusEl.textContent = `响应异常 (HTTP ${res.status})`;
                        statusEl.style.color = 'var(--danger)';
                    }
                }
            },
            onerror: () => {
                if (statusEl) {
                    statusEl.textContent = '连接失败，请确认已运行 python captcha_server.py';
                    statusEl.style.color = 'var(--danger)';
                }
            },
            ontimeout: () => {
                if (statusEl) {
                    statusEl.textContent = '连接超时，请检查本地服务是否启动';
                    statusEl.style.color = 'var(--danger)';
                }
            }
        });
    }

    function requestLocalOcrSolve(imageBase64, options) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'POST',
                url: getOcrSolveUrl(),
                headers: { 'Content-Type': 'application/json' },
                data: JSON.stringify({ image: imageBase64, options }),
                timeout: 10000,
                onload: (res) => {
                    if (res.status !== 200) {
                        resolve({ ok: false, error: `HTTP ${res.status}` });
                        return;
                    }
                    try {
                        resolve(JSON.parse(res.responseText));
                    } catch (e) {
                        resolve({ ok: false, error: '返回数据非 JSON' });
                    }
                },
                onerror: () => resolve({ ok: false, error: '无法连接本地 OCR 服务（请检查 captcha_server.py）' }),
                ontimeout: () => resolve({ ok: false, error: '本地 OCR 识别超时' })
            });
        });
    }

    const ICONS = {
        sun: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
        moon: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
        save: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
        sliders: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>`,
        log: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>`,
        settings: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
        refresh: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
        minimize: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>`,
        plus: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
        edit: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
        trash: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
        up: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`,
        down: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
        play: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8V4z"/></svg>`,
        pause: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
        stop: `<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`,
        check: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
        reset: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`
    };

    const STYLES = `
        :host {
            all: initial;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
            -webkit-font-smoothing: antialiased;
        }
        * { box-sizing: border-box; }

        .root {
            --glass-bg: rgba(255, 255, 255, 0.78);
            --glass-border: rgba(255, 255, 255, 0.7);
            --glass-outer-ring: rgba(15, 23, 42, 0.08);
            --glass-highlight: rgba(255, 255, 255, 0.94);
            --glass-shadow: 0 22px 48px -12px rgba(15, 23, 42, 0.2), 0 4px 14px rgba(15, 23, 42, 0.06);
            --surface-bg: rgba(255, 255, 255, 0.58);
            --surface-hover: rgba(255, 255, 255, 0.85);
            --surface-border: rgba(15, 23, 42, 0.09);
            --option-bg: #ffffff;
            --text-primary: #0f172a;
            --text-secondary: #475569;
            --text-muted: #64748b;
            --accent: #007aff;
            --accent-glow: rgba(0, 122, 255, 0.22);
            --danger: #ff3b30;
            --danger-glow: rgba(255, 59, 48, 0.25);
            --success: #10b981;
            --warning: #f59e0b;
            --purple: #8b5cf6;
            --cyan: #0891b2;
            --pink: #db2777;
            --teal: #0d9488;
            --orange: #ea580c;
            --scroll-thumb: rgba(15, 23, 42, 0.18);
            --pill-bg: rgba(255, 255, 255, 0.84);
            color: var(--text-primary);
            user-select: none;
        }

        .root[data-theme="dark"] {
            --glass-bg: rgba(18, 20, 26, 0.8);
            --glass-border: rgba(255, 255, 255, 0.12);
            --glass-outer-ring: rgba(0, 0, 0, 0.48);
            --glass-highlight: rgba(255, 255, 255, 0.22);
            --glass-shadow: 0 24px 52px -12px rgba(0, 0, 0, 0.65), 0 6px 16px rgba(0, 0, 0, 0.35);
            --surface-bg: rgba(255, 255, 255, 0.06);
            --surface-hover: rgba(255, 255, 255, 0.12);
            --surface-border: rgba(255, 255, 255, 0.1);
            --option-bg: #1e222b;
            --text-primary: #f8fafc;
            --text-secondary: #cbd5e1;
            --text-muted: #94a3b8;
            --accent: #38bdf8;
            --accent-glow: rgba(56, 189, 248, 0.26);
            --danger: #fb7185;
            --danger-glow: rgba(251, 113, 133, 0.28);
            --success: #34d399;
            --warning: #fbbf24;
            --purple: #a78bfa;
            --cyan: #22d3ee;
            --pink: #f472b6;
            --teal: #2dd4bf;
            --orange: #fb923c;
            --scroll-thumb: rgba(255, 255, 255, 0.2);
            --pill-bg: rgba(18, 20, 26, 0.86);
        }

        .panel {
            width: 348px;
            background: var(--glass-bg);
            backdrop-filter: blur(28px) saturate(190%);
            -webkit-backdrop-filter: blur(28px) saturate(190%);
            border-radius: 22px;
            padding: 13px;
            box-shadow:
                inset 0 1px 0 var(--glass-highlight),
                inset 0 0 0 1px var(--glass-border),
                0 0 0 1px var(--glass-outer-ring),
                var(--glass-shadow);
            max-height: calc(100vh - 32px);
            overflow-y: auto;
        }
        .panel.hidden { display: none; }
        .panel::-webkit-scrollbar { width: 4px; }
        .panel::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 99px; }

        .pill {
            display: none;
            align-items: center;
            gap: 8px;
            padding: 8px 14px;
            border-radius: 999px;
            background: var(--pill-bg);
            backdrop-filter: blur(24px) saturate(190%);
            -webkit-backdrop-filter: blur(24px) saturate(190%);
            box-shadow:
                inset 0 1px 0 var(--glass-highlight),
                inset 0 0 0 1px var(--glass-border),
                0 0 0 1px var(--glass-outer-ring),
                var(--glass-shadow);
            cursor: grab;
            font-size: 12.5px;
            font-weight: 600;
            color: var(--text-primary);
            transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .pill:hover { transform: scale(1.03); }
        .pill:active { cursor: grabbing; transform: scale(0.98); }
        .pill.visible { display: inline-flex; }

        .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 10px;
            cursor: grab;
            padding: 1px 2px 0;
        }
        .header:active { cursor: grabbing; }

        .brand { display: flex; align-items: center; gap: 6px; }
        .title { font-size: 13.5px; font-weight: 700; letter-spacing: -0.01em; white-space: nowrap; }
        .ver-badge {
            font-size: 10px; font-weight: 600; padding: 1.5px 6px; border-radius: 999px;
            background: var(--surface-bg); border: 1px solid var(--surface-border); color: var(--text-muted);
        }
        .actions { display: flex; align-items: center; gap: 2px; }

        .icon-btn {
            position: relative;
            width: 24px; height: 24px; border-radius: 7px; border: 1px solid transparent;
            background: transparent; color: var(--text-secondary);
            display: inline-flex; align-items: center; justify-content: center;
            cursor: pointer; padding: 0; transition: all 0.16s ease;
        }
        .icon-btn:hover { background: var(--surface-hover); border-color: var(--surface-border); color: var(--text-primary); }
        .icon-btn.active { background: var(--accent-glow); color: var(--accent); }
        .icon-btn.file-bound { color: var(--success); }
        .icon-btn:disabled { opacity: 0.3; cursor: not-allowed; pointer-events: none; }
        .update-dot {
            display: none; position: absolute; top: 3px; right: 3px;
            width: 6px; height: 6px; border-radius: 50%; background: var(--danger);
            box-shadow: 0 0 0 1.5px var(--option-bg);
        }
        .icon-btn.has-update .update-dot { display: block; }
        .save-count-dot {
            display: none; position: absolute; top: 1px; right: 1px;
            width: 6px; height: 6px; border-radius: 50%; background: var(--success);
            box-shadow: 0 0 0 1.5px var(--option-bg);
        }
        .icon-btn.has-saved .save-count-dot { display: block; }

        .segmented {
            display: grid; grid-template-columns: 1fr 1fr; gap: 4px;
            padding: 3px; border-radius: 12px; background: var(--surface-bg);
            border: 1px solid var(--surface-border); margin-bottom: 9px;
        }
        .seg-btn {
            border: none; background: transparent; color: var(--text-secondary);
            font-family: inherit; font-size: 12px; font-weight: 600;
            padding: 5px 0; border-radius: 9px; cursor: pointer; transition: all 0.2s ease;
        }
        .seg-btn.active {
            background: var(--option-bg); color: var(--accent);
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
        }

        .view-pane { display: none; }
        .view-pane.active { display: block; }

        .target-selector-row { display: flex; align-items: center; gap: 5px; margin-bottom: 7px; }
        .target-select {
            flex: 1; min-width: 0; height: 29px; padding: 0 8px; border-radius: 10px;
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            color: var(--text-primary); font-family: inherit; font-size: 12px; font-weight: 600;
            outline: none; cursor: pointer;
        }
        .target-select:hover { background: var(--surface-hover); }
        .target-select:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-glow); }
        .target-select:disabled { opacity: 0.6; cursor: default; }
        .target-select option { background: var(--option-bg); color: var(--text-primary); }

        .square-btn {
            width: 29px; height: 29px; border-radius: 9px; flex-shrink: 0;
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            color: var(--accent); cursor: pointer;
            display: inline-flex; align-items: center; justify-content: center;
            transition: all 0.16s ease; padding: 0;
        }
        .square-btn:hover { background: var(--accent-glow); border-color: var(--accent); }
        .square-btn.subtle { color: var(--text-secondary); }
        .square-btn.danger { color: var(--text-muted); }
        .square-btn.danger:hover { background: var(--danger-glow); border-color: var(--danger); color: var(--danger); }
        .square-btn:disabled { opacity: 0.35; cursor: not-allowed; pointer-events: none; }

        .target-meta {
            display: flex; align-items: center; justify-content: space-between;
            font-size: 11px; color: var(--text-muted); margin-bottom: 7px; padding: 0 2px; gap: 6px;
        }
        .meta-left { display: flex; align-items: center; gap: 5px; min-width: 0; }
        .target-hash {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 10.5px; opacity: 0.85; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 135px;
        }
        .mismatch-tag {
            display: none; font-size: 9.5px; font-weight: 600; padding: 1px 5px; border-radius: 5px;
            background: rgba(245, 158, 11, 0.16); color: var(--warning); white-space: nowrap;
        }
        .mismatch-tag.show { display: inline-block; }

        .dot {
            width: 7px; height: 7px; border-radius: 50%;
            background: var(--text-muted); flex-shrink: 0; transition: background 0.2s ease;
        }
        .dot.running { background: var(--success); animation: pulse-green 1.8s infinite; }
        .dot.waiting { background: var(--warning); animation: pulse-amber 1.4s infinite; }
        .dot.paused { background: var(--purple); }
        .dot.error { background: var(--danger); }

        @keyframes pulse-green {
            0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
            70% { box-shadow: 0 0 0 5px rgba(16, 185, 129, 0); }
            100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
        }
        @keyframes pulse-amber {
            0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55); }
            70% { box-shadow: 0 0 0 5px rgba(245, 158, 11, 0); }
            100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
        }

        textarea, input[type="number"], input[type="text"], input[type="time"], select {
            font-family: inherit; color: var(--text-primary);
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 9px; outline: none;
            transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
        }
        textarea:focus, input:focus, select:focus {
            border-color: var(--accent); box-shadow: 0 0 0 2.5px var(--accent-glow); background: var(--surface-hover);
        }
        textarea::placeholder, input::placeholder { color: var(--text-muted); }

        textarea::-webkit-scrollbar, .drawer::-webkit-scrollbar, .checkin-list::-webkit-scrollbar, .log-list::-webkit-scrollbar, .saved-list::-webkit-scrollbar, .queue-items-list::-webkit-scrollbar { width: 5px; }
        textarea::-webkit-scrollbar-track, .drawer::-webkit-scrollbar-track, .checkin-list::-webkit-scrollbar-track, .log-list::-webkit-scrollbar-track, .saved-list::-webkit-scrollbar-track, .queue-items-list::-webkit-scrollbar-track { background: transparent; }
        textarea::-webkit-scrollbar-thumb, .drawer::-webkit-scrollbar-thumb, .checkin-list::-webkit-scrollbar-thumb, .log-list::-webkit-scrollbar-thumb, .saved-list::-webkit-scrollbar-thumb, .queue-items-list::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 99px; }

        .main-textarea {
            width: 100%; min-height: 60px; padding: 8px 10px;
            font-size: 12.5px; line-height: 1.45; resize: vertical;
            margin-bottom: 7px; display: block; border-radius: 12px;
        }

        .queue-strip {
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 12px;
            padding: 7px 8px;
            margin-bottom: 8px;
        }
        .queue-strip-top {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
        }
        .queue-toggle-wrap {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 11.5px;
            font-weight: 600;
            color: var(--text-secondary);
            cursor: pointer;
            white-space: nowrap;
        }
        .queue-controls {
            display: none;
            align-items: center;
            gap: 4px;
        }
        .queue-controls.show { display: flex; }
        .queue-badge {
            font-size: 10px;
            font-weight: 700;
            padding: 2px 6px;
            border-radius: 999px;
            background: var(--accent-glow);
            color: var(--accent);
            white-space: nowrap;
        }
        .queue-body {
            display: none;
            margin-top: 7px;
            padding-top: 7px;
            border-top: 1px dashed var(--surface-border);
        }
        .queue-body.show { display: block; }

        .queue-add-input {
            width: 100%;
            min-height: 44px;
            padding: 6px 8px;
            font-size: 11.5px;
            line-height: 1.4;
            resize: vertical;
            display: block;
            border-radius: 9px;
            background: var(--option-bg);
        }
        .queue-add-actions {
            display: flex;
            align-items: center;
            gap: 5px;
            margin-top: 5px;
            margin-bottom: 7px;
        }
        .queue-add-btn {
            flex: 1;
            height: 26px;
            border: 1px solid var(--accent);
            border-radius: 8px;
            background: var(--accent-glow);
            color: var(--accent);
            font-family: inherit;
            font-size: 11.5px;
            font-weight: 600;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 4px;
            transition: all 0.15s ease;
        }
        .queue-add-btn:hover { background: var(--accent); color: #ffffff; }

        .queue-items-list {
            max-height: 150px;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
        .queue-empty-tip {
            text-align: center;
            font-size: 11px;
            color: var(--text-muted);
            padding: 10px 6px;
            border-radius: 8px;
            background: var(--option-bg);
            border: 1px dashed var(--surface-border);
        }
        .queue-item-card {
            display: flex;
            align-items: center;
            gap: 5px;
            padding: 4px 6px;
            border-radius: 8px;
            background: var(--option-bg);
            border: 1px solid var(--surface-border);
            transition: border-color 0.15s ease, background 0.15s ease;
        }
        .queue-item-card.current {
            border-color: var(--accent);
            box-shadow: 0 0 0 1.5px var(--accent-glow);
        }
        .queue-item-idx {
            font-size: 10px;
            font-weight: 700;
            padding: 1px 5px;
            border-radius: 5px;
            background: var(--surface-bg);
            color: var(--text-muted);
            flex-shrink: 0;
            cursor: pointer;
        }
        .queue-item-card.current .queue-item-idx {
            background: var(--accent);
            color: #ffffff;
        }
        .queue-item-text {
            flex: 1;
            min-width: 0;
            font-size: 11px;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            color: var(--text-primary);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            cursor: pointer;
        }
        .queue-item-text:hover { color: var(--accent); }
        .queue-item-btns {
            display: flex;
            align-items: center;
            gap: 1px;
            flex-shrink: 0;
        }

        .bento-row { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 8px; }
        .bento-card {
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 12px; padding: 6px 8px;
            display: flex; align-items: center; justify-content: space-between; gap: 5px;
        }
        .bento-label { font-size: 11px; font-weight: 500; color: var(--text-secondary); white-space: nowrap; }
        .num-input { width: 56px; padding: 2.5px 4px; font-size: 11.5px; font-weight: 600; text-align: center; border-radius: 7px; }
        .num-input.mini { width: 42px; }
        .time-input { padding: 2px 5px; font-size: 11.5px; font-weight: 600; border-radius: 7px; width: 78px; }

        .switch {
            position: relative; width: 32px; height: 18px; border-radius: 999px;
            background: rgba(120, 120, 128, 0.32); border: none; cursor: pointer;
            padding: 0; flex-shrink: 0; transition: background 0.22s ease;
        }
        .switch[aria-checked="true"] { background: var(--success); }
        .switch-thumb {
            position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
            border-radius: 50%; background: #ffffff; box-shadow: 0 2px 4px rgba(0, 0, 0, 0.22);
            transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .switch[aria-checked="true"] .switch-thumb { transform: translateX(14px); }

        .drawer {
            display: none; background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 13px; padding: 9px; margin-bottom: 8px;
            max-height: 270px; overflow-y: auto;
        }
        .drawer.open { display: block; }
        .drawer-title {
            display: flex; align-items: center; justify-content: space-between;
            font-size: 11.5px; font-weight: 700; color: var(--text-primary);
            margin-bottom: 7px; gap: 6px;
        }

        .chip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-bottom: 8px; }
        .mini-btn {
            border: 1px solid var(--surface-border); background: var(--option-bg); color: var(--text-secondary);
            font-family: inherit; font-size: 10.5px; font-weight: 600;
            padding: 2.5px 6px; border-radius: 7px; cursor: pointer; transition: all 0.15s ease;
        }
        .mini-btn:hover { border-color: var(--accent); color: var(--accent); }
        .mini-btn.danger:hover { border-color: var(--danger); color: var(--danger); }
        .mini-btn.active { background: var(--accent-glow); border-color: var(--accent); color: var(--accent); }
        .mini-btn.bound { background: rgba(16, 185, 129, 0.16); border-color: var(--success); color: var(--success); }

        .rule-group { margin-bottom: 8px; }
        .rule-group:last-child { margin-bottom: 0; }
        .rule-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 3px; font-size: 11px; font-weight: 600; gap: 4px; }
        .tag-pink { color: var(--pink); }
        .tag-teal { color: var(--teal); }
        .tag-orange { color: var(--orange); }
        .tag-cyan { color: var(--cyan); }
        .tag-blue { color: var(--accent); }
        .tag-amber { color: var(--warning); }
        .tag-slate { color: var(--text-secondary); }
        .tag-green { color: var(--success); }
        .tag-purple { color: var(--purple); }
        .rule-textarea { width: 100%; padding: 5px 7px; font-size: 11.5px; line-height: 1.4; border-radius: 8px; resize: vertical; display: block; }
        .buffer-row { display: flex; align-items: center; justify-content: space-between; margin-top: 5px; font-size: 11px; color: var(--text-muted); }

        .preset-row { display: flex; align-items: center; gap: 4px; margin-bottom: 8px; }
        .preset-select { flex: 1; min-width: 0; height: 25px; font-size: 11px; padding: 0 6px; border-radius: 7px; }
        .preset-select option { background: var(--option-bg); color: var(--text-primary); }

        .empty-box {
            text-align: center; font-size: 11.5px; line-height: 1.5; color: var(--text-muted);
            padding: 15px 10px; background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 12px;
        }

        .file-status-line {
            font-size: 10.5px; color: var(--text-muted); margin-bottom: 6px;
            overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .file-status-line.active { color: var(--success); font-weight: 600; }
        .saved-list {
            max-height: 160px; overflow-y: auto; display: flex; flex-direction: column; gap: 5px;
            user-select: text;
        }
        .saved-card {
            background: var(--option-bg); border: 1px solid var(--surface-border);
            border-radius: 9px; padding: 6px 7px; font-size: 10.5px; line-height: 1.4;
        }
        .saved-card-head {
            display: flex; align-items: center; justify-content: space-between; gap: 4px;
            color: var(--text-muted); font-size: 10px; margin-bottom: 3px;
        }
        .saved-card-body {
            color: var(--text-primary); white-space: pre-wrap; word-break: break-word;
            max-height: 68px; overflow-y: auto;
        }
        .saved-card-meta {
            margin-top: 3px; font-size: 10px; color: var(--accent);
            overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }

        .checkin-add-btn {
            width: 100%; height: 30px; border-radius: 10px; background: var(--surface-bg);
            border: 1px dashed var(--accent); color: var(--accent);
            font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
            display: flex; align-items: center; justify-content: center; gap: 5px; margin-bottom: 8px;
        }
        .checkin-add-btn:hover { background: var(--accent-glow); }
        .checkin-list { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 7px; margin-bottom: 9px; }
        .checkin-card { background: var(--surface-bg); border: 1px solid var(--surface-border); border-radius: 12px; padding: 7px 8px; }
        .checkin-card-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; gap: 4px; }
        .checkin-bot-name { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; flex: 1; min-width: 0; }
        .checkin-bot-name:hover { color: var(--accent); }
        .checkin-badge {
            font-size: 9.5px; font-weight: 600; padding: 1.5px 6px; border-radius: 999px; white-space: nowrap;
            background: rgba(148, 163, 184, 0.16); color: var(--text-muted);
        }
        .checkin-badge.done { background: rgba(16, 185, 129, 0.16); color: var(--success); }
        .checkin-badge.warn { background: rgba(245, 158, 11, 0.16); color: var(--warning); }
        .checkin-badge.fail { background: rgba(239, 68, 68, 0.16); color: var(--danger); }
        .checkin-inputs { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
        .checkin-input { width: 100%; padding: 4px 6px; font-size: 11px; border-radius: 7px; }
        .checkin-summary {
            margin-top: 4px; font-size: 10px; color: var(--text-muted);
            overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }

        .log-list {
            max-height: 150px; overflow-y: auto; display: flex; flex-direction: column; gap: 3px;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; line-height: 1.38;
            user-select: text;
        }
        .log-item { padding: 2px 4px; border-radius: 5px; color: var(--text-secondary); word-break: break-word; }
        .log-item.success { color: var(--success); }
        .log-item.warn { color: var(--warning); }
        .log-item.error { color: var(--danger); }
        .log-time { opacity: 0.65; margin-right: 4px; }

        .setting-row {
            display: flex; align-items: center; justify-content: space-between;
            font-size: 11.5px; color: var(--text-secondary); padding: 4px 0;
        }
        .ocr-config-box {
            margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--surface-border);
        }
        .ocr-url-row {
            display: flex; align-items: center; gap: 5px; margin-top: 4px;
        }
        .ocr-url-input {
            flex: 1; min-width: 0; padding: 4px 7px; font-size: 11px;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .setting-hint { font-size: 10.5px; color: var(--text-muted); line-height: 1.4; margin-top: 4px; }

        .cta-row { display: flex; gap: 6px; }
        .cta-btn {
            flex: 1; height: 36px; border: none; border-radius: 12px;
            font-family: inherit; font-size: 12.5px; font-weight: 600; color: #ffffff;
            cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 5px;
            background: linear-gradient(135deg, #007aff 0%, #0ea5e9 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 6px 14px -4px var(--accent-glow);
            transition: transform 0.14s ease, filter 0.18s ease, opacity 0.18s ease;
        }
        .cta-btn:hover { filter: brightness(1.06); }
        .cta-btn:active { transform: scale(0.97); }
        .cta-btn.running {
            background: linear-gradient(135deg, #ef4444 0%, #f43f5e 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 6px 14px -4px var(--danger-glow);
        }
        .cta-btn.pause {
            flex: 0.72;
            background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 6px 14px -4px rgba(139, 92, 246, 0.3);
        }
        .cta-btn.checkin-btn {
            width: 100%;
            background: linear-gradient(135deg, #10b981 0%, #059669 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 6px 14px -4px rgba(16, 185, 129, 0.3);
        }
        .cta-btn:disabled { opacity: 0.45; cursor: not-allowed; filter: none; box-shadow: none; }

        .status-bar {
            margin-top: 8px; padding: 6px 9px; border-radius: 10px;
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            display: flex; align-items: center; gap: 7px; font-size: 11px;
            color: var(--text-secondary); line-height: 1.35;
        }
        .status-text { flex: 1; word-break: break-word; }
    `;

    function createUI() {
        if (document.getElementById('tg-auto-sender-host')) return;

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '3.0.1';

        hostEl = document.createElement('div');
        hostEl.id = 'tg-auto-sender-host';
        hostEl.style.cssText = 'position: fixed; z-index: 999999; bottom: 84px; right: 24px;';

        if (store.pos && typeof store.pos.left === 'number' && typeof store.pos.top === 'number') {
            const safeLeft = Math.min(Math.max(8, store.pos.left), window.innerWidth - 120);
            const safeTop = Math.min(Math.max(8, store.pos.top), window.innerHeight - 60);
            hostEl.style.left = `${safeLeft}px`;
            hostEl.style.top = `${safeTop}px`;
            hostEl.style.right = 'auto';
            hostEl.style.bottom = 'auto';
        }

        ['keydown', 'keyup', 'keypress'].forEach(evt => {
            hostEl.addEventListener(evt, e => e.stopPropagation());
        });

        shadow = hostEl.attachShadow({ mode: 'open' });
        shadow.innerHTML = `
            <style>${STYLES}</style>
            <div class="root" id="tg-as-root" data-theme="${store.theme || 'light'}">
                <div class="pill" id="tg-as-pill" title="点击展开面板 / 拖动位置">
                    <span class="dot" id="tg-as-pill-dot"></span>
                    <span id="tg-as-pill-text">TG 助手</span>
                </div>

                <div class="panel" id="tg-as-panel">
                    <div class="header" id="tg-as-drag-handle" title="按住拖动位置">
                        <div class="brand">
                            <span class="dot" id="tg-as-header-dot"></span>
                            <span class="title">TG 发送器</span>
                            <span class="ver-badge">v${currentVer}</span>
                        </div>
                        <div class="actions">
                            <button class="icon-btn" id="tg-as-theme-btn" type="button" title="切换深/浅液态玻璃">${store.theme === 'dark' ? ICONS.sun : ICONS.moon}</button>
                            <button class="icon-btn" id="tg-as-saved-btn" type="button" title="本地保存记录与实时写入">${ICONS.save}<span class="save-count-dot"></span></button>
                            <button class="icon-btn" id="tg-as-log-btn" type="button" title="运行日志">${ICONS.log}</button>
                            <button class="icon-btn" id="tg-as-settings-btn" type="button" title="全局设置、本地OCR与备份">${ICONS.settings}</button>
                            <button class="icon-btn" id="tg-as-update-btn" type="button" title="检查更新">${ICONS.refresh}<span class="update-dot"></span></button>
                            <button class="icon-btn" id="tg-as-min-btn" type="button" title="收起为灵动胶囊">${ICONS.minimize}</button>
                        </div>
                    </div>

                    <div class="drawer" id="tg-as-saved-drawer">
                        <div class="drawer-title">
                            <span id="tg-as-saved-title">本地保存记录 (0)</span>
                            <button class="mini-btn" id="tg-as-bind-file-btn" type="button" title="选择电脑本地 .txt 文件，命中消息自动实时追加写入">绑定本地文件</button>
                        </div>
                        <div class="file-status-line" id="tg-as-file-status">未绑定本地文件（记录仍会自动持久化，可随时导出）</div>
                        <div class="chip-row" style="margin-bottom: 6px;">
                            <button class="mini-btn" id="tg-as-saved-txt" type="button">导出 TXT</button>
                            <button class="mini-btn" id="tg-as-saved-csv" type="button">导出 CSV</button>
                            <button class="mini-btn" id="tg-as-saved-copy" type="button">复制全部</button>
                            <button class="mini-btn danger" id="tg-as-saved-clear" type="button">清空</button>
                        </div>
                        <div class="saved-list" id="tg-as-saved-list"></div>
                    </div>

                    <div class="drawer" id="tg-as-settings-drawer">
                        <div class="drawer-title">
                            <span>全局设置与备份</span>
                        </div>
                        <div class="setting-row">
                            <span>草稿保护（输入时不覆盖）</span>
                            <button class="switch" id="tg-as-opt-draft" type="button" role="switch" aria-checked="${store.settings.protectDraft ? 'true' : 'false'}"><span class="switch-thumb"></span></button>
                        </div>
                        <div class="setting-row">
                            <span>桌面通知（停止 / 失败 / 签到）</span>
                            <button class="switch" id="tg-as-opt-notify" type="button" role="switch" aria-checked="${store.settings.notify ? 'true' : 'false'}"><span class="switch-thumb"></span></button>
                        </div>
                        <div class="ocr-config-box">
                            <div style="font-size:11px; font-weight:600; color:var(--orange);">本地 Python 识别接口</div>
                            <div class="ocr-url-row">
                                <input class="ocr-url-input" id="tg-as-ocr-url" type="text" placeholder="http://127.0.0.1:8765/solve" value="${escapeHtml(store.settings.ocrUrl || 'http://127.0.0.1:8765/solve')}">
                                <button class="mini-btn" id="tg-as-ocr-test" type="button">测试连接</button>
                            </div>
                            <div class="setting-hint" id="tg-as-ocr-status">需先在本机运行 python captcha_server.py</div>
                        </div>
                        <div class="chip-row" style="margin-top: 8px; margin-bottom: 4px;">
                            <button class="mini-btn" id="tg-as-export-btn" type="button">导出 JSON</button>
                            <button class="mini-btn" id="tg-as-import-btn" type="button">导入 JSON</button>
                            <button class="mini-btn danger" id="tg-as-clear-all-btn" type="button">清空全部</button>
                            <input type="file" id="tg-as-import-file" accept=".json" style="display:none;">
                        </div>
                        <div class="setting-hint">快捷键：<b>Alt+S</b> 开始/停止，<b>Alt+P</b> 暂停/继续。数据已存入油猴跨端存储。</div>
                    </div>

                    <div class="drawer" id="tg-as-log-drawer">
                        <div class="drawer-title">
                            <span>运行日志</span>
                            <button class="mini-btn" id="tg-as-clear-log-btn" type="button">清空</button>
                        </div>
                        <div class="log-list" id="tg-as-log-list">
                            <div class="log-item" style="opacity:0.6;">暂无日志</div>
                        </div>
                    </div>

                    <div class="segmented">
                        <button class="seg-btn" id="tg-as-tab-sender" type="button">定时发送</button>
                        <button class="seg-btn" id="tg-as-tab-checkin" type="button">每日签到</button>
                    </div>

                    <div class="view-pane" id="tg-as-pane-sender">
                        <div class="target-selector-row">
                            <select class="target-select" id="tg-as-target-select" title="选择要配置的用户"></select>
                            <button class="square-btn" id="tg-as-add-target" type="button" title="添加当前打开的聊天窗口">${ICONS.plus}</button>
                            <button class="square-btn subtle" id="tg-as-rename-target" type="button" title="重命名备注">${ICONS.edit}</button>
                            <button class="square-btn danger" id="tg-as-del-target" type="button" title="删除当前选中的用户">${ICONS.trash}</button>
                        </div>

                        <div class="empty-box" id="tg-as-sender-empty" style="margin-bottom: 9px;">
                            暂无发送对象<br>请先打开目标聊天窗口，再点上方 <b>+</b> 添加
                        </div>

                        <div id="tg-as-sender-form" style="display: none;">
                            <div class="target-meta">
                                <div class="meta-left">
                                    <span class="target-hash" id="tg-as-target-hash"></span>
                                    <span class="mismatch-tag" id="tg-as-target-mismatch">⚠ 非当前窗口</span>
                                </div>
                                <label style="display:flex; align-items:center; gap:4px; cursor:pointer; flex-shrink:0;">
                                    <span>参与发送</span>
                                    <button class="switch" id="tg-as-target-enabled" type="button" role="switch" aria-checked="true" style="transform:scale(0.84); transform-origin:right center;">
                                        <span class="switch-thumb"></span>
                                    </button>
                                </label>
                            </div>

                            <textarea class="main-textarea" id="tg-as-msg" rows="3" placeholder="输入定时发送的消息（支持多行）..."></textarea>

                            <div class="queue-strip">
                                <div class="queue-strip-top">
                                    <label class="queue-toggle-wrap" title="开启后可自定义添加多条链接/消息，命中切换触发词自动切到下一条">
                                        <span>逐条队列</span>
                                        <button class="switch" id="tg-as-queue-mode" type="button" role="switch" aria-checked="false" style="transform:scale(0.86); transform-origin:left center;">
                                            <span class="switch-thumb"></span>
                                        </button>
                                    </label>
                                    <div class="queue-controls" id="tg-as-queue-controls">
                                        <span class="queue-badge" id="tg-as-queue-progress">0/0</span>
                                        <button class="mini-btn" id="tg-as-queue-loop" type="button" title="全部排队完成后是否自动回到第1条循环">循环</button>
                                        <button class="mini-btn" id="tg-as-queue-next" type="button" title="手动切到下一条">下条</button>
                                        <button class="mini-btn" id="tg-as-queue-reset" type="button" title="重置回到第1条">重置</button>
                                    </div>
                                </div>

                                <div class="queue-body" id="tg-as-queue-body">
                                    <textarea class="queue-add-input" id="tg-as-queue-input" rows="2" placeholder="输入单条或粘贴多行链接，点下方 + 添加（Ctrl+Enter 快捷添加）"></textarea>
                                    <div class="queue-add-actions">
                                        <button class="queue-add-btn" id="tg-as-queue-add" type="button">${ICONS.plus} <span>添加到队列</span></button>
                                        <button class="mini-btn" id="tg-as-queue-import" type="button" title="从本地 .txt 文件逐行导入">导入 TXT</button>
                                        <button class="mini-btn danger" id="tg-as-queue-clear" type="button" title="清空所有队列条目">清空</button>
                                        <input type="file" id="tg-as-queue-import-file" accept=".txt,.csv" style="display:none;">
                                    </div>
                                    <div class="queue-items-list" id="tg-as-queue-list"></div>
                                </div>
                            </div>

                            <div class="bento-row">
                                <div class="bento-card">
                                    <span class="bento-label">间隔(秒)</span>
                                    <input class="num-input" id="tg-as-interval" type="number" min="0.1" step="0.01">
                                </div>
                                <div class="bento-card">
                                    <span class="bento-label">抖动±(秒)</span>
                                    <input class="num-input" id="tg-as-jitter" type="number" min="0" step="0.01">
                                </div>
                            </div>

                            <div class="bento-row">
                                <div class="bento-card" style="padding:5px 7px;">
                                    <span class="bento-label" title="0 表示不限制">限次/分</span>
                                    <div style="display:flex; gap:3px; align-items:center;">
                                        <input class="num-input mini" id="tg-as-max-count" type="number" min="0" step="1" title="最大发送次数 (0=不限)">
                                        <span style="font-size:10px; opacity:0.5;">/</span>
                                        <input class="num-input mini" id="tg-as-max-dur" type="number" min="0" step="0.5" title="最长运行时长/分钟 (0=不限)">
                                    </div>
                                </div>
                                <div class="bento-card" style="padding:5px 7px;">
                                    <div style="display:flex; align-items:center; gap:3px;">
                                        <span class="bento-label">规则</span>
                                        <button class="icon-btn" id="tg-as-rules-btn" type="button" title="展开/收起规则配置" style="width:20px; height:20px;">${ICONS.sliders}</button>
                                    </div>
                                    <button class="switch" id="tg-as-enable-rules" type="button" role="switch" aria-checked="true">
                                        <span class="switch-thumb"></span>
                                    </button>
                                </div>
                            </div>

                            <div class="drawer" id="tg-as-rules-drawer">
                                <div class="preset-row">
                                    <select class="preset-select" id="tg-as-preset-select"></select>
                                    <button class="mini-btn" id="tg-as-preset-apply" type="button">套用</button>
                                    <button class="mini-btn" id="tg-as-preset-save" type="button">存预设</button>
                                    <button class="mini-btn danger" id="tg-as-preset-del" type="button">删</button>
                                </div>

                                <div class="chip-row">
                                    <button class="mini-btn" id="tg-as-opt-regex" type="button">正则匹配</button>
                                    <button class="mini-btn" id="tg-as-opt-case" type="button">区分大小写</button>
                                    <button class="mini-btn" id="tg-as-copy-all-rules" type="button" title="将当前对象规则复制给列表中的其他所有对象">复制到全部</button>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-pink">队列切换下一条触发词（支持 A &amp;&amp; B）</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-next-kw" rows="2" placeholder="留空不启用，如：排队中 &amp;&amp; 预冻结"></textarea>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-teal">保存消息到本地触发词（支持 A &amp;&amp; B）</span>
                                        <button class="mini-btn" id="tg-as-save-on-next" type="button" title="开启后命中队列切换词时同步保存该条消息">切队列同步存</button>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-save-kw" rows="2" placeholder="留空不启用，如：排队中 &amp;&amp; 预冻结"></textarea>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-orange">图片算术验证触发词（本地 OCR 计算点选）</span>
                                        <button class="mini-btn" id="tg-as-math-fail-pause" type="button" title="识别失败或未匹配选项时自动暂停并通知人工接管">失败暂停</button>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-math-kw" rows="2" placeholder="留空不启用，如：算式的正确结果"></textarea>
                                    <div class="buffer-row">
                                        <span>点击后暂缓重发 (秒，0=不暂缓)</span>
                                        <input class="num-input" id="tg-as-math-wait" type="number" min="0" step="0.1" style="width:54px;">
                                    </div>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-cyan">表情/图标验证触发词（自动点一致表情）</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-emoji-kw" rows="2" placeholder="留空不启用，如：一致的图标以继续"></textarea>
                                    <div class="buffer-row">
                                        <span>点击后暂缓重发 (秒，0=不暂缓)</span>
                                        <input class="num-input" id="tg-as-emoji-wait" type="number" min="0" step="0.1" style="width:54px;">
                                    </div>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-blue">自动点击按钮（支持 A &gt; B 多步链）</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-click-kw" rows="2" placeholder="每行一条，留空不启用"></textarea>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-amber">智能延迟关键词</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-delay-kw" rows="2" placeholder="每行一个，留空不启用"></textarea>
                                    <div class="buffer-row">
                                        <span>触发后额外缓冲 (秒)</span>
                                        <input class="num-input" id="tg-as-delay-buf" type="number" min="0" step="0.05" style="width:54px;">
                                    </div>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-slate">无视关键词（继续发送）</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-ignore-kw" rows="2" placeholder="每行一个，留空不启用"></textarea>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-purple">条件自动回复（触发词 =&gt; 回复内容）</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-auto-reply" rows="2" placeholder="例如：确认 =&gt; 已收到"></textarea>
                                </div>

                                <div class="rule-group">
                                    <div class="rule-header">
                                        <span class="tag-green">自动停止关键词</span>
                                    </div>
                                    <textarea class="rule-textarea" id="tg-as-stop-kw" rows="2" placeholder="每行一个，留空不启用"></textarea>
                                </div>
                            </div>
                        </div>

                        <div class="cta-row">
                            <button class="cta-btn pause" id="tg-as-pause" type="button" style="display:none;">
                                ${ICONS.pause} <span>暂停</span>
                            </button>
                            <button class="cta-btn" id="tg-as-cta" type="button">
                                ${ICONS.play} <span>开始发送</span>
                            </button>
                        </div>
                    </div>

                    <div class="view-pane" id="tg-as-pane-checkin">
                        <div class="bento-row">
                            <div class="bento-card">
                                <span class="bento-label">自动签到</span>
                                <button class="switch" id="tg-as-checkin-enabled" type="button" role="switch" aria-checked="${store.checkin.enabled ? 'true' : 'false'}">
                                    <span class="switch-thumb"></span>
                                </button>
                            </div>
                            <div class="bento-card">
                                <span class="bento-label">时间</span>
                                <input class="time-input" id="tg-as-checkin-time" type="time" value="${store.checkin.time || '09:00'}">
                            </div>
                        </div>

                        <button class="checkin-add-btn" id="tg-as-checkin-add" type="button">
                            ${ICONS.plus} <span>添加当前打开的机器人</span>
                        </button>

                        <div class="checkin-list" id="tg-as-checkin-list"></div>

                        <button class="cta-btn checkin-btn" id="tg-as-checkin-run" type="button">
                            ${ICONS.check} <span>立即执行全部签到</span>
                        </button>
                    </div>

                    <div class="status-bar">
                        <span class="dot" id="tg-as-status-dot"></span>
                        <span class="status-text" id="tg-as-status">就绪</span>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(hostEl);

        applyActiveTab(store.activeTab || 'sender');
        renderTargetSelect();
        renderPresetSelect();
        loadActiveTargetToForm();
        renderCheckinList();
        renderSavedRecords();
        updateLocalFileUI();
        applyCollapsedState(!!store.collapsed);
        updateCtaButtons();
        bindEvents();
        attachDraftListeners();
        attachChatObserver();
        startCheckinMonitor();

        setTimeout(() => checkUpdate(true), 2500);
    }

    function addLinesToActiveQueue(rawText) {
        const t = getActiveTarget();
        if (!t) return 0;
        const lines = parseLines(rawText);
        if (!lines.length) {
            updateGlobalStatus('请先输入要添加到队列的内容', 'error', true);
            return 0;
        }
        const items = getQueueItems(t);
        items.push(...lines);
        ensureValidQueueIndex(t);
        saveStore();
        renderQueueUI();
        updateCtaButtons();
        addLog(`[${t.name}] 已添加 ${lines.length} 条至队列（共 ${items.length} 条）`, 'success');
        updateGlobalStatus(`已添加 ${lines.length} 条到队列`, currentStateType, true);
        return lines.length;
    }

    function bindEvents() {
        const themeBtn = shadow.getElementById('tg-as-theme-btn');
        const rootEl = shadow.getElementById('tg-as-root');
        themeBtn.addEventListener('click', () => {
            store.theme = store.theme === 'dark' ? 'light' : 'dark';
            rootEl.setAttribute('data-theme', store.theme);
            themeBtn.innerHTML = store.theme === 'dark' ? ICONS.sun : ICONS.moon;
            saveStore();
        });

        const savedBtn = shadow.getElementById('tg-as-saved-btn');
        const savedDrawer = shadow.getElementById('tg-as-saved-drawer');
        savedBtn.addEventListener('click', () => {
            const open = savedDrawer.classList.toggle('open');
            savedBtn.classList.toggle('active', open);
            if (open) renderSavedRecords();
        });

        shadow.getElementById('tg-as-bind-file-btn').addEventListener('click', toggleBindLocalFile);

        shadow.getElementById('tg-as-saved-txt').addEventListener('click', () => {
            if (!savedRecords.length) {
                updateGlobalStatus('暂无可导出的保存记录', 'error', true);
                return;
            }
            const content = [...savedRecords].reverse().map(formatRecordAsTxt).join('\n');
            downloadTextFile(`tg-saved-messages-${getTodayStr()}.txt`, content, 'text/plain;charset=utf-8');
            addLog(`已导出 ${savedRecords.length} 条记录 (TXT)`, 'success');
        });

        shadow.getElementById('tg-as-saved-csv').addEventListener('click', () => {
            if (!savedRecords.length) {
                updateGlobalStatus('暂无可导出的保存记录', 'error', true);
                return;
            }
            const header = ['时间', '对象', '发送内容', '收到消息', '附带链接'].map(escapeCsvField).join(',');
            const rows = [...savedRecords].reverse().map(r => [
                r.time,
                r.targetName,
                r.sentText || '',
                r.text || '',
                (r.links || []).join(' | ')
            ].map(escapeCsvField).join(','));
            const csv = '\uFEFF' + [header, ...rows].join('\r\n');
            downloadTextFile(`tg-saved-messages-${getTodayStr()}.csv`, csv, 'text/csv;charset=utf-8');
            addLog(`已导出 ${savedRecords.length} 条记录 (CSV)`, 'success');
        });

        shadow.getElementById('tg-as-saved-copy').addEventListener('click', async () => {
            if (!savedRecords.length) return;
            const content = [...savedRecords].reverse().map(formatRecordAsTxt).join('\n');
            try {
                await navigator.clipboard.writeText(content);
                updateGlobalStatus(`已复制 ${savedRecords.length} 条保存记录`, 'idle', true);
            } catch (e) {
                updateGlobalStatus('复制失败，请直接使用导出 TXT', 'error', true);
            }
        });

        shadow.getElementById('tg-as-saved-clear').addEventListener('click', () => {
            if (!savedRecords.length) return;
            if (!window.confirm(`确定清空已保存的 ${savedRecords.length} 条消息记录吗？（已写入本地硬盘文件的内容不受影响）`)) return;
            savedRecords = [];
            persistSavedRecords();
            renderSavedRecords();
            addLog('已清空内置保存记录库', 'warn');
        });

        const logBtn = shadow.getElementById('tg-as-log-btn');
        const logDrawer = shadow.getElementById('tg-as-log-drawer');
        logBtn.addEventListener('click', () => {
            const open = logDrawer.classList.toggle('open');
            logBtn.classList.toggle('active', open);
            if (open) renderLogs();
        });
        shadow.getElementById('tg-as-clear-log-btn').addEventListener('click', () => {
            logs.length = 0;
            renderLogs();
        });

        const settingsBtn = shadow.getElementById('tg-as-settings-btn');
        const settingsDrawer = shadow.getElementById('tg-as-settings-drawer');
        settingsBtn.addEventListener('click', () => {
            const open = settingsDrawer.classList.toggle('open');
            settingsBtn.classList.toggle('active', open);
        });

        const optDraft = shadow.getElementById('tg-as-opt-draft');
        optDraft.addEventListener('click', () => {
            store.settings.protectDraft = !store.settings.protectDraft;
            optDraft.setAttribute('aria-checked', store.settings.protectDraft ? 'true' : 'false');
            saveStore();
        });

        const optNotify = shadow.getElementById('tg-as-opt-notify');
        optNotify.addEventListener('click', () => {
            store.settings.notify = !store.settings.notify;
            optNotify.setAttribute('aria-checked', store.settings.notify ? 'true' : 'false');
            saveStore();
        });

        const ocrUrlInput = shadow.getElementById('tg-as-ocr-url');
        ocrUrlInput.addEventListener('input', () => {
            store.settings.ocrUrl = ocrUrlInput.value.trim() || 'http://127.0.0.1:8765/solve';
            saveStore();
        });
        shadow.getElementById('tg-as-ocr-test').addEventListener('click', testLocalOcrServer);

        shadow.getElementById('tg-as-export-btn').addEventListener('click', exportConfig);
        shadow.getElementById('tg-as-import-btn').addEventListener('click', () => {
            shadow.getElementById('tg-as-import-file').click();
        });
        shadow.getElementById('tg-as-import-file').addEventListener('change', importConfigFromFile);
        shadow.getElementById('tg-as-clear-all-btn').addEventListener('click', () => {
            if (!window.confirm('确定清空所有发送对象、签到机器人和规则预设吗？')) return;
            stopAll('已清空配置');
            const keepOcr = store.settings.ocrUrl;
            store = createEmptyStore();
            store.theme = rootEl.getAttribute('data-theme') || 'light';
            store.settings.ocrUrl = keepOcr;
            saveStore();
            renderTargetSelect();
            renderPresetSelect();
            loadActiveTargetToForm();
            renderCheckinList();
            updateCtaButtons();
            addLog('已清空全部配置', 'warn');
        });

        shadow.getElementById('tg-as-update-btn').addEventListener('click', () => checkUpdate(false));
        shadow.getElementById('tg-as-min-btn').addEventListener('click', () => {
            store.collapsed = true;
            applyCollapsedState(true);
            saveStore();
        });

        shadow.getElementById('tg-as-tab-sender').addEventListener('click', () => applyActiveTab('sender'));
        shadow.getElementById('tg-as-tab-checkin').addEventListener('click', () => applyActiveTab('checkin'));

        shadow.getElementById('tg-as-target-select').addEventListener('change', (e) => {
            if (!e.target.value) return;
            store.activeTargetId = e.target.value;
            saveStore();
            loadActiveTargetToForm();
            const t = getActiveTarget();
            if (t && !isRunning && !isCheckinRunning && t.hash && window.location.hash !== t.hash) {
                window.location.hash = t.hash;
            }
        });

        shadow.getElementById('tg-as-add-target').addEventListener('click', () => {
            const info = getCurrentChatInfo();
            if (!info.hash) {
                updateGlobalStatus('请先点开一个聊天窗口再添加', 'error', true);
                return;
            }
            const existing = store.targets.find(t => t.hash === info.hash);
            if (existing) {
                store.activeTargetId = existing.id;
                renderTargetSelect();
                loadActiveTargetToForm();
                updateGlobalStatus(`「${existing.name}」已在列表中，已切换`, currentStateType, true);
                return;
            }
            const newTarget = createDefaultTarget({ name: info.name, hash: info.hash });
            store.targets.push(newTarget);
            store.activeTargetId = newTarget.id;
            saveStore();
            renderTargetSelect();
            loadActiveTargetToForm();
            updateCtaButtons();
            addLog(`已添加发送对象「${newTarget.name}」`);
            updateGlobalStatus(`已添加「${newTarget.name}」`, currentStateType, true);
        });

        shadow.getElementById('tg-as-rename-target').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            const next = window.prompt('输入新的备注名称：', t.name);
            if (next && next.trim()) {
                t.name = next.trim().slice(0, 26);
                saveStore();
                renderTargetSelect();
            }
        });

        shadow.getElementById('tg-as-del-target').addEventListener('click', () => {
            const cur = getActiveTarget();
            if (!cur) return;
            store.targets = store.targets.filter(t => t.id !== cur.id);
            runtimeMap.delete(cur.id);
            store.activeTargetId = store.targets.length > 0 ? store.targets[0].id : null;
            saveStore();
            renderTargetSelect();
            loadActiveTargetToForm();
            if (isRunning && getEnabledTargets().filter(t => !getRuntime(t.id).stopped).length === 0) {
                stopAll('所有发送对象已移除');
            } else {
                updateCtaButtons();
                addLog(`已删除发送对象「${cur.name}」`, 'warn');
                updateGlobalStatus(`已删除「${cur.name}」`, currentStateType, true);
            }
        });

        shadow.getElementById('tg-as-queue-mode').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.queueMode = !t.queueMode;
            ensureValidQueueIndex(t);
            saveStore();
            renderQueueUI();
            updateCtaButtons();
        });

        shadow.getElementById('tg-as-queue-loop').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.loopQueue = !t.loopQueue;
            saveStore();
            renderQueueUI();
        });

        shadow.getElementById('tg-as-queue-next').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            const { items, index } = ensureValidQueueIndex(t);
            if (!items.length) return;
            t.queueIndex = (index + 1) % items.length;
            saveStore();
            renderQueueUI();
            const rt = getRuntime(t.id);
            rt.chainProgress.clear();
            if (isRunning && !rt.isCooldown) rt.nextRunAt = Math.min(rt.nextRunAt, Date.now() + 600);
            addLog(`[${t.name}] 手动切至第 ${t.queueIndex + 1}/${items.length} 条`);
        });

        shadow.getElementById('tg-as-queue-reset').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.queueIndex = 0;
            saveStore();
            renderQueueUI();
            const rt = getRuntime(t.id);
            rt.chainProgress.clear();
            addLog(`[${t.name}] 队列进度已重置为第 1 条`);
        });

        const queueInput = shadow.getElementById('tg-as-queue-input');
        shadow.getElementById('tg-as-queue-add').addEventListener('click', () => {
            if (addLinesToActiveQueue(queueInput.value) > 0) {
                queueInput.value = '';
                queueInput.focus();
            }
        });

        queueInput.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                if (addLinesToActiveQueue(queueInput.value) > 0) {
                    queueInput.value = '';
                }
            }
        });

        shadow.getElementById('tg-as-queue-import').addEventListener('click', () => {
            shadow.getElementById('tg-as-queue-import-file').click();
        });

        shadow.getElementById('tg-as-queue-import-file').addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                addLinesToActiveQueue(String(reader.result || ''));
                e.target.value = '';
            };
            reader.readAsText(file);
        });

        shadow.getElementById('tg-as-queue-clear').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            const items = getQueueItems(t);
            if (!items.length) return;
            if (!window.confirm(`确定清空「${t.name}」的 ${items.length} 条队列内容吗？`)) return;
            t.queueItems = [];
            t.queueIndex = 0;
            saveStore();
            renderQueueUI();
            updateCtaButtons();
            addLog(`[${t.name}] 已清空队列`, 'warn');
            if (isRunning && getEnabledTargets().filter(x => !getRuntime(x.id).stopped).length === 0) {
                stopAll('队列已清空');
            }
        });

        shadow.getElementById('tg-as-save-on-next').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.saveOnQueueNext = !t.saveOnQueueNext;
            shadow.getElementById('tg-as-save-on-next').classList.toggle('active', t.saveOnQueueNext);
            saveStore();
        });

        shadow.getElementById('tg-as-math-fail-pause').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.mathFailPause = !t.mathFailPause;
            shadow.getElementById('tg-as-math-fail-pause').classList.toggle('active', t.mathFailPause);
            saveStore();
        });

        [
            'tg-as-msg', 'tg-as-interval', 'tg-as-jitter', 'tg-as-max-count', 'tg-as-max-dur',
            'tg-as-next-kw', 'tg-as-save-kw', 'tg-as-math-kw', 'tg-as-math-wait',
            'tg-as-emoji-kw', 'tg-as-emoji-wait', 'tg-as-click-kw',
            'tg-as-delay-kw', 'tg-as-delay-buf', 'tg-as-ignore-kw', 'tg-as-auto-reply', 'tg-as-stop-kw'
        ].forEach(id => {
            const el = shadow.getElementById(id);
            el.addEventListener('change', syncFormToActiveTarget);
            el.addEventListener('input', syncFormToActiveTarget);
        });

        const enabledSwitch = shadow.getElementById('tg-as-target-enabled');
        enabledSwitch.addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.enabled = !t.enabled;
            enabledSwitch.setAttribute('aria-checked', t.enabled ? 'true' : 'false');
            saveStore();
            renderTargetSelect();
            updateCtaButtons();
        });

        const ruleSwitch = shadow.getElementById('tg-as-enable-rules');
        ruleSwitch.addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.enableRules = !t.enableRules;
            ruleSwitch.setAttribute('aria-checked', t.enableRules ? 'true' : 'false');
            saveStore();
        });

        const rulesBtn = shadow.getElementById('tg-as-rules-btn');
        const rulesDrawer = shadow.getElementById('tg-as-rules-drawer');
        rulesBtn.addEventListener('click', () => {
            const open = rulesDrawer.classList.toggle('open');
            rulesBtn.classList.toggle('active', open);
        });

        shadow.getElementById('tg-as-opt-regex').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.useRegex = !t.useRegex;
            badRegexLogged.clear();
            shadow.getElementById('tg-as-opt-regex').classList.toggle('active', t.useRegex);
            saveStore();
        });

        shadow.getElementById('tg-as-opt-case').addEventListener('click', () => {
            const t = getActiveTarget();
            if (!t) return;
            t.caseSensitive = !t.caseSensitive;
            shadow.getElementById('tg-as-opt-case').classList.toggle('active', t.caseSensitive);
            saveStore();
        });

        shadow.getElementById('tg-as-copy-all-rules').addEventListener('click', () => {
            const src = getActiveTarget();
            if (!src || store.targets.length <= 1) return;
            syncFormToActiveTarget();
            store.targets.forEach(t => {
                if (t.id === src.id) return;
                t.nextItemKeywords = src.nextItemKeywords;
                t.saveOnQueueNext = src.saveOnQueueNext;
                t.saveMsgKeywords = src.saveMsgKeywords;
                t.mathVerifyKeywords = src.mathVerifyKeywords;
                t.mathWaitSec = src.mathWaitSec;
                t.mathFailPause = src.mathFailPause;
                t.emojiVerifyKeywords = src.emojiVerifyKeywords;
                t.emojiWaitSec = src.emojiWaitSec;
                t.clickKeywords = src.clickKeywords;
                t.delayKeywords = src.delayKeywords;
                t.delayBuffer = src.delayBuffer;
                t.ignoreKeywords = src.ignoreKeywords;
                t.autoReplies = src.autoReplies;
                t.stopKeywords = src.stopKeywords;
                t.useRegex = src.useRegex;
                t.caseSensitive = src.caseSensitive;
            });
            saveStore();
            addLog(`已将「${src.name}」的规则复制到全部对象`, 'success');
            updateGlobalStatus('规则已复制到全部对象', currentStateType, true);
        });

        shadow.getElementById('tg-as-preset-save').addEventListener('click', () => {
            const src = getActiveTarget();
            if (!src) return;
            syncFormToActiveTarget();
            const name = window.prompt('输入预设模板名称：', '');
            if (!name || !name.trim()) return;
            store.presets.push({
                id: 'p_' + Date.now(),
                name: name.trim().slice(0, 20),
                rules: {
                    nextItemKeywords: src.nextItemKeywords,
                    saveOnQueueNext: src.saveOnQueueNext,
                    saveMsgKeywords: src.saveMsgKeywords,
                    mathVerifyKeywords: src.mathVerifyKeywords,
                    mathWaitSec: src.mathWaitSec,
                    mathFailPause: src.mathFailPause,
                    emojiVerifyKeywords: src.emojiVerifyKeywords,
                    emojiWaitSec: src.emojiWaitSec,
                    clickKeywords: src.clickKeywords,
                    delayKeywords: src.delayKeywords,
                    delayBuffer: src.delayBuffer,
                    ignoreKeywords: src.ignoreKeywords,
                    autoReplies: src.autoReplies,
                    stopKeywords: src.stopKeywords,
                    useRegex: src.useRegex,
                    caseSensitive: src.caseSensitive
                }
            });
            saveStore();
            renderPresetSelect();
            addLog(`已保存规则预设「${name.trim()}」`, 'success');
        });

        shadow.getElementById('tg-as-preset-apply').addEventListener('click', () => {
            const t = getActiveTarget();
            const pid = shadow.getElementById('tg-as-preset-select').value;
            const preset = store.presets.find(p => p.id === pid);
            if (!t || !preset) return;
            Object.assign(t, preset.rules);
            saveStore();
            loadActiveTargetToForm();
            addLog(`已向「${t.name}」套用预设「${preset.name}」`, 'success');
            updateGlobalStatus(`已套用预设「${preset.name}」`, currentStateType, true);
        });

        shadow.getElementById('tg-as-preset-del').addEventListener('click', () => {
            const pid = shadow.getElementById('tg-as-preset-select').value;
            if (!pid) return;
            store.presets = store.presets.filter(p => p.id !== pid);
            saveStore();
            renderPresetSelect();
        });

        shadow.getElementById('tg-as-cta').addEventListener('click', () => {
            if (isRunning) stopAll();
            else startAll();
        });

        shadow.getElementById('tg-as-pause').addEventListener('click', togglePause);

        const checkinSwitch = shadow.getElementById('tg-as-checkin-enabled');
        checkinSwitch.addEventListener('click', () => {
            store.checkin.enabled = !store.checkin.enabled;
            checkinSwitch.setAttribute('aria-checked', store.checkin.enabled ? 'true' : 'false');
            saveStore();
            updateGlobalStatus(
                store.checkin.enabled ? `已开启每日 ${store.checkin.time} 自动签到` : '已关闭每日自动签到',
                currentStateType,
                true
            );
        });

        shadow.getElementById('tg-as-checkin-time').addEventListener('change', (e) => {
            store.checkin.time = e.target.value || '09:00';
            saveStore();
        });

        shadow.getElementById('tg-as-checkin-add').addEventListener('click', () => {
            const info = getCurrentChatInfo();
            if (!info.hash) {
                updateGlobalStatus('请先点开一个机器人聊天窗口再添加', 'error', true);
                return;
            }
            if (store.checkin.bots.some(b => b.hash === info.hash)) {
                updateGlobalStatus(`「${info.name}」已在签到列表中`, currentStateType, true);
                return;
            }
            store.checkin.bots.push(createDefaultCheckinBot({ name: info.name, hash: info.hash }));
            saveStore();
            renderCheckinList();
            addLog(`已加入签到机器人「${info.name}」`);
            updateGlobalStatus(`已将「${info.name}」加入签到列表`, currentStateType, true);
        });

        shadow.getElementById('tg-as-checkin-run').addEventListener('click', () => runCheckinBatch(true));

        setupDrag(shadow.getElementById('tg-as-drag-handle'), false);
        setupDrag(shadow.getElementById('tg-as-pill'), true);

        window.addEventListener('hashchange', () => {
            updateMismatchBadge();
            setTimeout(attachChatObserver, 350);
        });

        window.addEventListener('keydown', (e) => {
            if (!e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.code === 'KeyS') {
                e.preventDefault();
                if (isRunning) stopAll('快捷键停止');
                else startAll();
            } else if (e.code === 'KeyP' && isRunning) {
                e.preventDefault();
                togglePause();
            }
        });
    }

    function attachDraftListeners() {
        document.addEventListener('keydown', (e) => {
            if (!e.isTrusted || isScriptInjecting) return;
            const inputBox = getInputBox();
            if (inputBox && (e.target === inputBox || inputBox.contains(e.target))) {
                lastUserKeyAt = Date.now();
            }
        }, true);
    }

    function attachChatObserver() {
        const container =
            document.querySelector('.bubbles-inner') ||
            document.querySelector('.messages-container') ||
            document.querySelector('.MessageList');
        if (!container || container === observedRoot) return;
        if (mutationObserver) mutationObserver.disconnect();
        observedRoot = container;
        mutationObserver = new MutationObserver(() => {
            if (!isRunning || isPaused || isSwitchingOrBusy || isCheckinRunning) return;
            if (mutationDebounceTimer) clearTimeout(mutationDebounceTimer);
            mutationDebounceTimer = setTimeout(() => {
                const currentHash = window.location.hash;
                const matched = getEnabledTargets().find(t => !t.hash || t.hash === currentHash);
                if (matched) checkRepliesForTarget(matched);
            }, 40);
        });
        mutationObserver.observe(container, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src'] });
    }

    function applyActiveTab(tab) {
        store.activeTab = tab;
        saveStore();
        if (!shadow) return;
        shadow.getElementById('tg-as-tab-sender').classList.toggle('active', tab === 'sender');
        shadow.getElementById('tg-as-tab-checkin').classList.toggle('active', tab === 'checkin');
        shadow.getElementById('tg-as-pane-sender').classList.toggle('active', tab === 'sender');
        shadow.getElementById('tg-as-pane-checkin').classList.toggle('active', tab === 'checkin');
        if (tab === 'checkin') renderCheckinList();
    }

    function updateLocalFileUI() {
        if (!shadow) return;
        const bindBtn = shadow.getElementById('tg-as-bind-file-btn');
        const statusEl = shadow.getElementById('tg-as-file-status');
        const headerBtn = shadow.getElementById('tg-as-saved-btn');
        if (localFileHandle) {
            bindBtn.textContent = '解绑本地文件';
            bindBtn.classList.add('bound');
            statusEl.textContent = `实时追加写入：${localFileHandle.name}`;
            statusEl.classList.add('active');
            headerBtn.classList.add('file-bound');
        } else {
            bindBtn.textContent = '绑定本地文件';
            bindBtn.classList.remove('bound');
            statusEl.textContent = '未绑定本地文件（记录仍会自动持久化，可随时导出）';
            statusEl.classList.remove('active');
            headerBtn.classList.remove('file-bound');
        }
    }

    function renderSavedRecords() {
        if (!shadow) return;
        const titleEl = shadow.getElementById('tg-as-saved-title');
        const listEl = shadow.getElementById('tg-as-saved-list');
        const headerBtn = shadow.getElementById('tg-as-saved-btn');
        titleEl.textContent = `本地保存记录 (${savedRecords.length})`;
        headerBtn.classList.toggle('has-saved', savedRecords.length > 0);

        if (!savedRecords.length) {
            listEl.innerHTML = `<div class="log-item" style="opacity:0.6;">暂无保存记录</div>`;
            return;
        }

        listEl.innerHTML = '';
        savedRecords.slice(0, 50).forEach(rec => {
            const card = document.createElement('div');
            card.className = 'saved-card';
            const linkLine = (rec.links && rec.links.length)
                ? `<div class="saved-card-meta" title="${escapeHtml(rec.links.join(' | '))}">附带链接: ${escapeHtml(rec.links[0])}</div>`
                : '';
            const sentLine = rec.sentText
                ? `<div class="saved-card-meta" style="color:var(--text-muted);" title="${escapeHtml(rec.sentText)}">发: ${escapeHtml(rec.sentText)}</div>`
                : '';
            card.innerHTML = `
                <div class="saved-card-head">
                    <span>${escapeHtml(rec.time)} · ${escapeHtml(rec.targetName)}</span>
                    <button class="icon-btn" data-del-rec="${rec.id}" type="button" title="删除此条" style="width:18px; height:18px;">${ICONS.trash}</button>
                </div>
                <div class="saved-card-body">${escapeHtml(rec.text)}</div>
                ${sentLine}
                ${linkLine}
            `;
            card.querySelector(`[data-del-rec="${rec.id}"]`).addEventListener('click', () => {
                savedRecords = savedRecords.filter(r => r.id !== rec.id);
                persistSavedRecords();
                renderSavedRecords();
            });
            listEl.appendChild(card);
        });
    }

    function renderTargetSelect() {
        if (!shadow) return;
        const selectEl = shadow.getElementById('tg-as-target-select');
        const renameBtn = shadow.getElementById('tg-as-rename-target');
        const delBtn = shadow.getElementById('tg-as-del-target');
        selectEl.innerHTML = '';

        if (store.targets.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '暂无发送对象（点右侧 + 添加）';
            opt.selected = true;
            selectEl.appendChild(opt);
            selectEl.disabled = true;
            renameBtn.disabled = true;
            delBtn.disabled = true;
            return;
        }

        selectEl.disabled = false;
        renameBtn.disabled = false;
        delBtn.disabled = false;
        store.targets.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            const prefix = t.enabled ? '● ' : '○ ';
            opt.textContent = `${prefix}${t.name}`;
            if (t.id === store.activeTargetId) opt.selected = true;
            selectEl.appendChild(opt);
        });
    }

    function renderQueueUI() {
        if (!shadow) return;
        const t = getActiveTarget();
        if (!t) return;

        const msgEl = shadow.getElementById('tg-as-msg');
        const modeSwitch = shadow.getElementById('tg-as-queue-mode');
        const controls = shadow.getElementById('tg-as-queue-controls');
        const bodyEl = shadow.getElementById('tg-as-queue-body');
        const progressEl = shadow.getElementById('tg-as-queue-progress');
        const loopBtn = shadow.getElementById('tg-as-queue-loop');
        const listEl = shadow.getElementById('tg-as-queue-list');

        const isQueue = !!t.queueMode;
        msgEl.style.display = isQueue ? 'none' : 'block';
        modeSwitch.setAttribute('aria-checked', isQueue ? 'true' : 'false');
        controls.classList.toggle('show', isQueue);
        bodyEl.classList.toggle('show', isQueue);
        loopBtn.classList.toggle('active', !!t.loopQueue);

        if (!isQueue) return;

        const { items, index } = ensureValidQueueIndex(t);
        progressEl.textContent = items.length ? `${index + 1}/${items.length}` : '0/0';
        listEl.innerHTML = '';

        if (!items.length) {
            listEl.innerHTML = `<div class="queue-empty-tip">队列为空，请在上方输入/粘贴链接点「+ 添加到队列」或导入 TXT</div>`;
            return;
        }

        items.forEach((item, idx) => {
            const isCurrent = idx === index;
            const card = document.createElement('div');
            card.className = 'queue-item-card' + (isCurrent ? ' current' : '');
            card.innerHTML = `
                <span class="queue-item-idx" title="点击设为当前发送项">${isCurrent ? `当前 #${idx + 1}` : `#${idx + 1}`}</span>
                <span class="queue-item-text" title="${escapeHtml(item)}">${escapeHtml(item)}</span>
                <div class="queue-item-btns">
                    <button class="icon-btn" data-q-up="${idx}" type="button" title="上移" style="width:18px; height:18px;" ${idx === 0 ? 'disabled' : ''}>${ICONS.up}</button>
                    <button class="icon-btn" data-q-down="${idx}" type="button" title="下移" style="width:18px; height:18px;" ${idx === items.length - 1 ? 'disabled' : ''}>${ICONS.down}</button>
                    <button class="icon-btn" data-q-edit="${idx}" type="button" title="编辑" style="width:18px; height:18px;">${ICONS.edit}</button>
                    <button class="icon-btn" data-q-del="${idx}" type="button" title="删除" style="width:18px; height:18px;">${ICONS.trash}</button>
                </div>
            `;

            const selectAsCurrent = () => {
                t.queueIndex = idx;
                saveStore();
                renderQueueUI();
                const rt = getRuntime(t.id);
                rt.chainProgress.clear();
                addLog(`[${t.name}] 已定位到队列第 ${idx + 1}/${items.length} 条`);
            };
            card.querySelector('.queue-item-idx').addEventListener('click', selectAsCurrent);
            card.querySelector('.queue-item-text').addEventListener('click', selectAsCurrent);

            card.querySelector(`[data-q-up="${idx}"]`).addEventListener('click', () => {
                if (idx <= 0) return;
                [items[idx - 1], items[idx]] = [items[idx], items[idx - 1]];
                if (t.queueIndex === idx) t.queueIndex = idx - 1;
                else if (t.queueIndex === idx - 1) t.queueIndex = idx;
                saveStore();
                renderQueueUI();
            });

            card.querySelector(`[data-q-down="${idx}"]`).addEventListener('click', () => {
                if (idx >= items.length - 1) return;
                [items[idx], items[idx + 1]] = [items[idx + 1], items[idx]];
                if (t.queueIndex === idx) t.queueIndex = idx + 1;
                else if (t.queueIndex === idx + 1) t.queueIndex = idx;
                saveStore();
                renderQueueUI();
            });

            card.querySelector(`[data-q-edit="${idx}"]`).addEventListener('click', () => {
                const next = window.prompt(`编辑第 ${idx + 1} 条队列内容：`, items[idx]);
                if (next !== null && next.trim()) {
                    items[idx] = next.trim();
                    saveStore();
                    renderQueueUI();
                }
            });

            card.querySelector(`[data-q-del="${idx}"]`).addEventListener('click', () => {
                items.splice(idx, 1);
                if (idx < t.queueIndex) t.queueIndex--;
                ensureValidQueueIndex(t);
                saveStore();
                renderQueueUI();
                updateCtaButtons();
                if (isRunning && items.length === 0) {
                    getRuntime(t.id).stopped = true;
                    checkIfAllStopped();
                }
            });

            listEl.appendChild(card);
        });
    }

    function renderPresetSelect() {
        if (!shadow) return;
        const sel = shadow.getElementById('tg-as-preset-select');
        sel.innerHTML = '';
        if (!store.presets.length) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = '暂无规则预设';
            sel.appendChild(opt);
            return;
        }
        store.presets.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.name;
            sel.appendChild(opt);
        });
    }

    function renderLogs() {
        if (!shadow) return;
        const listEl = shadow.getElementById('tg-as-log-list');
        if (!listEl) return;
        if (logs.length === 0) {
            listEl.innerHTML = `<div class="log-item" style="opacity:0.6;">暂无日志</div>`;
            return;
        }
        listEl.innerHTML = logs.map(l =>
            `<div class="log-item ${l.level}"><span class="log-time">[${l.time}]</span>${escapeHtml(l.msg)}</div>`
        ).join('');
        listEl.scrollTop = listEl.scrollHeight;
    }

    function updateMismatchBadge() {
        if (!shadow) return;
        const badge = shadow.getElementById('tg-as-target-mismatch');
        const t = getActiveTarget();
        const mismatch = !!(t && t.hash && window.location.hash && t.hash !== window.location.hash);
        badge.classList.toggle('show', mismatch);
    }

    function renderCheckinList() {
        if (!shadow) return;
        const listEl = shadow.getElementById('tg-as-checkin-list');
        const today = getTodayStr();
        listEl.innerHTML = '';

        if (!store.checkin.bots.length) {
            listEl.innerHTML = `<div class="empty-box">暂无签到机器人<br>请先打开机器人聊天窗口，再点上方按钮添加</div>`;
            return;
        }

        store.checkin.bots.forEach(bot => {
            let statusCls = '';
            let statusLabel = '待签到';
            if (bot.lastCheckinDate === today && bot.lastStatus === 'done') {
                statusCls = 'done'; statusLabel = '今日已签';
            } else if (bot.lastStatus === 'warn') {
                statusCls = 'warn'; statusLabel = '未匹配';
            } else if (bot.lastStatus === 'fail') {
                statusCls = 'fail'; statusLabel = '失败';
            }

            const card = document.createElement('div');
            card.className = 'checkin-card';
            card.innerHTML = `
                <div class="checkin-card-top">
                    <span class="checkin-bot-name" title="${escapeHtml(bot.hash)}">${escapeHtml(bot.name)}</span>
                    <span class="checkin-badge ${statusCls}">${statusLabel}</span>
                    <button class="icon-btn" data-run="${bot.id}" type="button" title="单独测试签到" style="width:19px; height:19px;">${ICONS.play}</button>
                    <button class="icon-btn" data-reset="${bot.id}" type="button" title="重置状态" style="width:19px; height:19px;">${ICONS.reset}</button>
                    <button class="icon-btn" data-rename="${bot.id}" type="button" title="重命名" style="width:19px; height:19px;">${ICONS.edit}</button>
                    <button class="icon-btn" data-del="${bot.id}" type="button" title="移除" style="width:19px; height:19px;">${ICONS.trash}</button>
                </div>
                <div class="checkin-inputs">
                    <input class="checkin-input" data-cmd="${bot.id}" type="text" placeholder="签到指令" value="${escapeHtml(bot.cmd || '')}">
                    <input class="checkin-input" data-btn="${bot.id}" type="text" placeholder="按钮词/链 (A > B)" value="${escapeHtml(bot.clickKeyword || '')}">
                </div>
                ${bot.lastReplySummary ? `<div class="checkin-summary" title="${escapeHtml(bot.lastReplySummary)}">${bot.lastTime ? `[${bot.lastTime}] ` : ''}${escapeHtml(bot.lastReplySummary)}</div>` : ''}
            `;

            card.querySelector('.checkin-bot-name').addEventListener('click', () => {
                if (!isRunning && !isCheckinRunning && bot.hash) window.location.hash = bot.hash;
            });
            card.querySelector(`[data-run="${bot.id}"]`).addEventListener('click', () => runCheckinBatch(true, bot.id));
            card.querySelector(`[data-reset="${bot.id}"]`).addEventListener('click', () => {
                bot.lastCheckinDate = '';
                bot.lastStatus = 'pending';
                bot.lastReplySummary = '';
                saveStore();
                renderCheckinList();
            });
            card.querySelector(`[data-rename="${bot.id}"]`).addEventListener('click', () => {
                const next = window.prompt('输入机器人备注名：', bot.name);
                if (next && next.trim()) {
                    bot.name = next.trim().slice(0, 26);
                    saveStore();
                    renderCheckinList();
                }
            });
            card.querySelector(`[data-del="${bot.id}"]`).addEventListener('click', () => {
                store.checkin.bots = store.checkin.bots.filter(b => b.id !== bot.id);
                saveStore();
                renderCheckinList();
            });
            card.querySelector(`[data-cmd="${bot.id}"]`).addEventListener('input', (e) => {
                bot.cmd = e.target.value;
                saveStore();
            });
            card.querySelector(`[data-btn="${bot.id}"]`).addEventListener('input', (e) => {
                bot.clickKeyword = e.target.value;
                saveStore();
            });

            listEl.appendChild(card);
        });
    }

    function loadActiveTargetToForm() {
        if (!shadow) return;
        const t = getActiveTarget();
        const emptyEl = shadow.getElementById('tg-as-sender-empty');
        const formEl = shadow.getElementById('tg-as-sender-form');

        if (!t) {
            emptyEl.style.display = 'block';
            formEl.style.display = 'none';
            return;
        }

        emptyEl.style.display = 'none';
        formEl.style.display = 'block';

        shadow.getElementById('tg-as-msg').value = t.msg || '';
        shadow.getElementById('tg-as-queue-input').value = '';
        shadow.getElementById('tg-as-interval').value = t.interval ?? 5;
        shadow.getElementById('tg-as-jitter').value = t.jitter ?? 0;
        shadow.getElementById('tg-as-max-count').value = t.maxCount ?? 0;
        shadow.getElementById('tg-as-max-dur').value = t.maxDurationMin ?? 0;
        shadow.getElementById('tg-as-next-kw').value = t.nextItemKeywords || '';
        shadow.getElementById('tg-as-save-kw').value = t.saveMsgKeywords || '';
        shadow.getElementById('tg-as-save-on-next').classList.toggle('active', !!t.saveOnQueueNext);
        shadow.getElementById('tg-as-math-kw').value = t.mathVerifyKeywords || '';
        shadow.getElementById('tg-as-math-wait').value = t.mathWaitSec ?? 2.5;
        shadow.getElementById('tg-as-math-fail-pause').classList.toggle('active', t.mathFailPause !== false);
        shadow.getElementById('tg-as-emoji-kw').value = t.emojiVerifyKeywords || '';
        shadow.getElementById('tg-as-emoji-wait').value = t.emojiWaitSec ?? 2.2;
        shadow.getElementById('tg-as-click-kw').value = t.clickKeywords || '';
        shadow.getElementById('tg-as-delay-kw').value = t.delayKeywords || '';
        shadow.getElementById('tg-as-delay-buf').value = t.delayBuffer ?? 0.3;
        shadow.getElementById('tg-as-ignore-kw').value = t.ignoreKeywords || '';
        shadow.getElementById('tg-as-auto-reply').value = t.autoReplies || '';
        shadow.getElementById('tg-as-stop-kw').value = t.stopKeywords || '';
        shadow.getElementById('tg-as-enable-rules').setAttribute('aria-checked', t.enableRules ? 'true' : 'false');
        shadow.getElementById('tg-as-target-enabled').setAttribute('aria-checked', t.enabled ? 'true' : 'false');
        shadow.getElementById('tg-as-opt-regex').classList.toggle('active', !!t.useRegex);
        shadow.getElementById('tg-as-opt-case').classList.toggle('active', !!t.caseSensitive);
        shadow.getElementById('tg-as-target-hash').textContent = t.hash || '未绑定聊天';
        renderQueueUI();
        updateMismatchBadge();
    }

    function syncFormToActiveTarget() {
        if (!shadow) return;
        const t = getActiveTarget();
        if (!t) return;
        t.msg = shadow.getElementById('tg-as-msg').value;
        const parsedInterval = parseFloat(shadow.getElementById('tg-as-interval').value);
        t.interval = (!isNaN(parsedInterval) && parsedInterval >= 0.1) ? parsedInterval : 5;
        const parsedJitter = parseFloat(shadow.getElementById('tg-as-jitter').value);
        t.jitter = (!isNaN(parsedJitter) && parsedJitter >= 0) ? parsedJitter : 0;
        const mc = parseInt(shadow.getElementById('tg-as-max-count').value, 10);
        t.maxCount = (!isNaN(mc) && mc >= 0) ? mc : 0;
        const md = parseFloat(shadow.getElementById('tg-as-max-dur').value);
        t.maxDurationMin = (!isNaN(md) && md >= 0) ? md : 0;
        t.nextItemKeywords = shadow.getElementById('tg-as-next-kw').value;
        t.saveMsgKeywords = shadow.getElementById('tg-as-save-kw').value;
        t.mathVerifyKeywords = shadow.getElementById('tg-as-math-kw').value;
        const mw = parseFloat(shadow.getElementById('tg-as-math-wait').value);
        t.mathWaitSec = (!isNaN(mw) && mw >= 0) ? mw : 2.5;
        t.emojiVerifyKeywords = shadow.getElementById('tg-as-emoji-kw').value;
        const ew = parseFloat(shadow.getElementById('tg-as-emoji-wait').value);
        t.emojiWaitSec = (!isNaN(ew) && ew >= 0) ? ew : 2.2;
        t.clickKeywords = shadow.getElementById('tg-as-click-kw').value;
        t.delayKeywords = shadow.getElementById('tg-as-delay-kw').value;
        const buf = parseFloat(shadow.getElementById('tg-as-delay-buf').value);
        t.delayBuffer = (!isNaN(buf) && buf >= 0) ? buf : 0.3;
        t.ignoreKeywords = shadow.getElementById('tg-as-ignore-kw').value;
        t.autoReplies = shadow.getElementById('tg-as-auto-reply').value;
        t.stopKeywords = shadow.getElementById('tg-as-stop-kw').value;
        saveStore();
        updateCtaButtons();
    }

    function exportConfig() {
        const payload = JSON.stringify(store, null, 2);
        downloadTextFile(`tg-assistant-config-${getTodayStr()}.json`, payload, 'application/json');
        addLog('已导出配置文件 JSON', 'success');
    }

    function importConfigFromFile(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result));
                if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.targets) && !parsed.checkin)) {
                    throw new Error('无效配置结构');
                }
                stopAll();
                store = normalizeStore(parsed);
                saveStore();
                shadow.getElementById('tg-as-root').setAttribute('data-theme', store.theme || 'light');
                shadow.getElementById('tg-as-theme-btn').innerHTML = store.theme === 'dark' ? ICONS.sun : ICONS.moon;
                shadow.getElementById('tg-as-opt-draft').setAttribute('aria-checked', store.settings.protectDraft ? 'true' : 'false');
                shadow.getElementById('tg-as-opt-notify').setAttribute('aria-checked', store.settings.notify ? 'true' : 'false');
                shadow.getElementById('tg-as-ocr-url').value = store.settings.ocrUrl || 'http://127.0.0.1:8765/solve';
                shadow.getElementById('tg-as-checkin-enabled').setAttribute('aria-checked', store.checkin.enabled ? 'true' : 'false');
                shadow.getElementById('tg-as-checkin-time').value = store.checkin.time || '09:00';
                renderTargetSelect();
                renderPresetSelect();
                loadActiveTargetToForm();
                renderCheckinList();
                updateCtaButtons();
                addLog('已成功导入配置 JSON', 'success');
                updateGlobalStatus('导入配置成功', 'idle', true);
            } catch (err) {
                addLog(`导入失败: ${err.message}`, 'error');
                updateGlobalStatus('导入失败：JSON 格式无效', 'error', true);
            } finally {
                e.target.value = '';
            }
        };
        reader.readAsText(file);
    }

    function applyCollapsedState(collapsed) {
        shadow.getElementById('tg-as-panel').classList.toggle('hidden', collapsed);
        shadow.getElementById('tg-as-pill').classList.toggle('visible', collapsed);
    }

    function setupDrag(handle, isPill) {
        let dragging = false, moved = false;
        let startX = 0, startY = 0, origLeft = 0, origTop = 0;

        handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || e.target.closest('button')) return;
            dragging = true; moved = false;
            const rect = hostEl.getBoundingClientRect();
            origLeft = rect.left; origTop = rect.top;
            startX = e.clientX; startY = e.clientY;
            e.preventDefault();
        });

        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX, dy = e.clientY - startY;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
            if (!moved) return;
            const rect = hostEl.getBoundingClientRect();
            hostEl.style.left = `${Math.min(Math.max(8, origLeft + dx), window.innerWidth - rect.width - 8)}px`;
            hostEl.style.top = `${Math.min(Math.max(8, origTop + dy), window.innerHeight - rect.height - 8)}px`;
            hostEl.style.right = 'auto';
            hostEl.style.bottom = 'auto';
        });

        window.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            if (moved) {
                const rect = hostEl.getBoundingClientRect();
                store.pos = { left: Math.round(rect.left), top: Math.round(rect.top) };
                saveStore();
            } else if (isPill) {
                store.collapsed = false;
                applyCollapsedState(false);
                saveStore();
            }
        });
    }

    function getInputBox() {
        return document.querySelector('.input-message-input[contenteditable="true"]') ||
               document.querySelector('#editable-message-text');
    }

    function getSendButton() {
        return document.querySelector('button.btn-send') ||
               document.querySelector('button.send') ||
               document.querySelector('button[title="Send Message"]');
    }

    function getIncomingBubbles() {
        const webK = document.querySelectorAll('.bubble.is-in');
        if (webK.length > 0) return Array.from(webK);
        return Array.from(document.querySelectorAll('.Message:not(.own)'));
    }

    function getBubbleId(el) {
        const attrId = el.getAttribute('data-mid') ||
                       el.getAttribute('data-message-id') ||
                       el.getAttribute('data-msg-id') ||
                       el.id;
        if (attrId) return attrId;
        if (!nodeFallbackIds.has(el)) {
            nodeFallbackIds.set(el, 'dom_' + (++fallbackIdSeq));
        }
        return nodeFallbackIds.get(el);
    }

    function getBubbleButtons(el) {
        return Array.from(el.querySelectorAll('.reply-markup-button, .InlineButtons button, .reply-markup button'));
    }

    function extractNodeTextWithEmojis(root, skipNonBody = false) {
        if (!root) return '';
        const SKIP_SELECTOR = '.reply-markup, .InlineButtons, .time, .MessageMeta, .reactions-container, reactions-element, .Reactions';
        let out = '';
        function walk(node) {
            if (node.nodeType === Node.TEXT_NODE) {
                out += node.nodeValue || '';
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            if (skipNonBody && node.matches && node.matches(SKIP_SELECTOR)) return;
            const tag = node.tagName;
            if (tag === 'IMG') {
                const alt = node.getAttribute('alt') || node.getAttribute('data-emoji') || '';
                if (alt) out += alt;
                return;
            }
            if (tag === 'BR') {
                out += '\n';
                return;
            }
            if (!node.childNodes.length) {
                const dataEmoji = node.getAttribute('data-emoji') || node.getAttribute('alt');
                if (dataEmoji) {
                    out += dataEmoji;
                    return;
                }
            }
            const isBlock = tag === 'DIV' || tag === 'P' || tag === 'LI';
            if (isBlock && out && !out.endsWith('\n')) out += '\n';
            for (const child of node.childNodes) walk(child);
            if (isBlock && out && !out.endsWith('\n')) out += '\n';
        }
        walk(root);
        return out.trim();
    }

    function extractCustomEmojiDocIds(root, skipNonBody = false) {
        if (!root) return [];
        const SKIP_SELECTOR = '.reply-markup, .InlineButtons, .reactions-container, reactions-element, .Reactions';
        const nodes = root.querySelectorAll('[data-doc-id], [data-document-id]');
        const ids = [];
        for (const n of nodes) {
            if (skipNonBody && n.closest && n.closest(SKIP_SELECTOR)) continue;
            const id = n.getAttribute('data-doc-id') || n.getAttribute('data-document-id');
            if (id) ids.push(id);
        }
        return ids;
    }

    function extractBodyLinks(root) {
        if (!root) return [];
        const SKIP_SELECTOR = '.reply-markup, .InlineButtons, .time, .MessageMeta, .reactions-container, reactions-element, .Reactions';
        const anchors = root.querySelectorAll('a[href]');
        const urls = [];
        for (const a of anchors) {
            if (a.closest && a.closest(SKIP_SELECTOR)) continue;
            const href = (a.getAttribute('href') || '').trim();
            if (href && /^(https?|tg):\/\//i.test(href) && !urls.includes(href)) {
                urls.push(href);
            }
        }
        return urls;
    }

    function findBubbleCaptchaMedia(bubbleEl) {
        const EXCLUDE_CLOSEST = '.reply-markup, .InlineButtons, .avatar, .Avatar, .reactions-container, reactions-element, .Reactions, .custom-emoji, .emoji';
        const imgs = Array.from(bubbleEl.querySelectorAll('img')).filter(img => {
            if (img.closest(EXCLUDE_CLOSEST)) return false;
            if (img.classList.contains('emoji') || img.classList.contains('thumbnail')) return false;
            if (img.getAttribute('alt') && img.getAttribute('alt').length <= 4) return false;
            const w = img.naturalWidth || img.clientWidth || 0;
            const h = img.naturalHeight || img.clientHeight || 0;
            return img.complete && w >= 60 && h >= 25 && (img.currentSrc || img.src);
        });
        if (imgs.length) {
            imgs.sort((a, b) => ((b.naturalWidth || b.clientWidth) * (b.naturalHeight || b.clientHeight)) - ((a.naturalWidth || a.clientWidth) * (a.naturalHeight || a.clientHeight)));
            const best = imgs[0];
            return {
                el: best,
                type: 'img',
                sig: `${best.currentSrc || best.src}|${best.naturalWidth}x${best.naturalHeight}`
            };
        }

        const canvases = Array.from(bubbleEl.querySelectorAll('canvas')).filter(c => {
            if (c.closest(EXCLUDE_CLOSEST)) return false;
            if (c.classList.contains('thumbnail')) return false;
            return c.width >= 60 && c.height >= 25;
        });
        if (canvases.length) {
            canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height));
            const best = canvases[0];
            return {
                el: best,
                type: 'canvas',
                sig: `canvas|${best.width}x${best.height}`
            };
        }
        return null;
    }

    async function extractMediaAsBase64(media) {
        if (!media || !media.el) return null;
        if (media.type === 'canvas') {
            try {
                return media.el.toDataURL('image/png');
            } catch (e) {
                return null;
            }
        }
        const img = media.el;
        try {
            const w = img.naturalWidth || img.clientWidth;
            const h = img.naturalHeight || img.clientHeight;
            if (!w || !h) return null;
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            return c.toDataURL('image/png');
        } catch (e) {
            try {
                const resp = await fetch(img.currentSrc || img.src);
                const blob = await resp.blob();
                return await new Promise((res, rej) => {
                    const fr = new FileReader();
                    fr.onload = () => res(String(fr.result));
                    fr.onerror = rej;
                    fr.readAsDataURL(blob);
                });
            } catch (err) {
                return null;
            }
        }
    }

    function getBubbleSnapshot(el) {
        const buttons = getBubbleButtons(el);
        const btnTexts = buttons.map(b => extractNodeTextWithEmojis(b, false));
        const btnDocIds = buttons.map(b => extractCustomEmojiDocIds(b, false));
        const buttonsSig = btnTexts.join('||');
        const msgBodyEl = el.querySelector('.message, .text-content');
        const bodyRoot = msgBodyEl || el;
        const textOnly = extractNodeTextWithEmojis(bodyRoot, true);
        const bodyDocIds = extractCustomEmojiDocIds(bodyRoot, true);
        const bodyLinks = extractBodyLinks(bodyRoot);
        const media = findBubbleCaptchaMedia(el);
        const mediaSig = media ? media.sig : '';
        const fullText = [textOnly, buttonsSig].filter(Boolean).join('\n');
        return { textOnly, fullText, buttons, btnTexts, btnDocIds, bodyDocIds, bodyLinks, buttonsSig, media, mediaSig };
    }

    function markCurrentChatSeenFor(target) {
        const rt = getRuntime(target.id);
        getIncomingBubbles().slice(-25).forEach(el => {
            const id = getBubbleId(el);
            const snap = getBubbleSnapshot(el);
            rt.msgStateMap.set(id, {
                textOnly: snap.textOnly,
                buttonsSig: snap.buttonsSig,
                mediaSig: snap.mediaSig,
                firedDelaySig: snap.textOnly,
                firedStopSig: snap.textOnly,
                firedNext: true,
                firedSave: true,
                lastEmojiSig: '',
                lastMathSig: snap.mediaSig ? `${snap.mediaSig}::${snap.buttonsSig}` : '',
                mathInFlight: false,
                firedReplies: new Set(parseAutoReplyLines(target.autoReplies).map(r => r.raw))
            });
        });
    }

    async function switchToChatHash(hash) {
        if (!hash || window.location.hash === hash) return !!getInputBox();
        window.location.hash = hash;
        for (let i = 0; i < 20; i++) {
            await sleep(120);
            if (window.location.hash === hash && getInputBox()) {
                await sleep(220);
                attachChatObserver();
                return true;
            }
        }
        return !!getInputBox();
    }

    function extractWaitSeconds(text) {
        const parseCompound = (expr) => {
            let total = 0;
            const minM = expr.match(/([\d.]+)\s*(?:分钟?|分|mins?|minutes?|m\b)/i);
            const secM = expr.match(/([\d.]+)\s*(?:秒钟?|秒|secs?|seconds?|s\b)/i);
            if (minM) total += parseFloat(minM[1]) * 60;
            if (secM) total += parseFloat(secM[1]);
            return total > 0 ? total : null;
        };

        const anchorRe = /(?:请?等待|稍等|请?在?约|wait(?:\s+for)?|retry(?:\s+in|\s+after)?|try\s+again\s+in)\D{0,12}((?:\d+(?:\.\d+)?\s*(?:分钟?|分|mins?|minutes?|m\b)\s*)?(?:\d+(?:\.\d+)?\s*(?:秒钟?|秒|secs?|seconds?|s\b))?)/gi;
        let m;
        while ((m = anchorRe.exec(text)) !== null) {
            if (m[1]) {
                const val = parseCompound(m[1]);
                if (val !== null) return val;
            }
        }

        const cleaned = text.replace(/(?:耗时|用时|duration|elapsed)\D{0,6}(?:\d+(?:\.\d+)?\s*(?:分钟?|分|m|秒|s)\s*)+/gi, ' ');
        const compoundMatch = cleaned.match(/(\d+(?:\.\d+)?\s*(?:分钟?|分|mins?|minutes?|m\b)\s*(?:\d+(?:\.\d+)?\s*(?:秒钟?|秒|secs?|seconds?|s\b))?|\d+(?:\.\d+)?\s*(?:秒钟?|秒|secs?|seconds?|s\b))/i);
        if (compoundMatch) return parseCompound(compoundMatch[1]);
        return null;
    }

    async function sendMessageToActiveDOM(text, ignoreDraft = false) {
        const inputBox = getInputBox();
        if (!inputBox) return { ok: false, reason: 'no_input' };

        if (!ignoreDraft && store.settings.protectDraft) {
            const existing = (inputBox.innerText || inputBox.textContent || '').trim();
            const isRecentAttempt = existing && existing === lastSentAttemptText && (Date.now() - lastSentAttemptAt < 2500);
            const isTyping = document.activeElement === inputBox && (Date.now() - lastUserKeyAt < 2500);
            if (isTyping || (existing.length > 0 && !isRecentAttempt)) {
                return { ok: false, reason: 'draft' };
            }
        }

        isScriptInjecting = true;
        try {
            inputBox.focus();
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(inputBox);
            sel.removeAllRanges();
            sel.addRange(range);
            try { document.execCommand('delete', false); } catch (e) {}

            let inserted = false;
            try {
                inserted = document.execCommand('insertText', false, text);
            } catch (e) {}

            const afterInsert = (inputBox.innerText || inputBox.textContent || '').trim();
            if (!inserted || !afterInsert) {
                inputBox.innerHTML = '';
                text.split('\n').forEach((line, idx) => {
                    if (idx > 0) inputBox.appendChild(document.createElement('br'));
                    inputBox.appendChild(document.createTextNode(line));
                });
                inputBox.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
            }

            lastSentAttemptText = text.trim();
            lastSentAttemptAt = Date.now();

            await sleep(35);
            const sendBtn = getSendButton();
            if (sendBtn) {
                sendBtn.click();
            } else {
                inputBox.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
                }));
            }
            await sleep(25);
            return { ok: true };
        } finally {
            isScriptInjecting = false;
        }
    }

    function tryAutoMathVerify(bubbleEl, snap, target, rt, st, mathKwLines, useRegex, caseSens) {
        if (!mathKwLines.length || !snap.buttons.length || !snap.textOnly) return false;
        if (st.mathInFlight) return true;

        const hitRule = mathKwLines.find(line => matchRuleLine(snap.textOnly, line, useRegex, caseSens));
        if (!hitRule) return false;

        const numericBtns = [];
        snap.buttons.forEach((btn, idx) => {
            const label = (snap.btnTexts[idx] || '').trim();
            if (/^-?\d+(?:\.\d+)?$/.test(label)) {
                numericBtns.push({ btn, label });
            }
        });
        if (!numericBtns.length) return false;

        if (!snap.media) {
            if (rt.nextRunAt < Date.now() + 2500) rt.nextRunAt = Date.now() + 2500;
            return true;
        }

        const mathSig = `${snap.mediaSig}::${snap.buttonsSig}`;
        if (st.lastMathSig === mathSig) return false;

        st.mathInFlight = true;
        st.lastMathSig = mathSig;

        const waitSec = parseFloat(target.mathWaitSec);
        const waitMs = (!isNaN(waitSec) && waitSec >= 0) ? Math.round(waitSec * 1000) : 2500;
        if (rt.nextRunAt < Date.now() + Math.max(waitMs, 5000)) {
            rt.nextRunAt = Date.now() + Math.max(waitMs, 5000);
        }

        const handleMathFail = (reason) => {
            const msg = `[${target.name}] 算术验证失败：${reason}`;
            addLog(msg, 'error');
            updateGlobalStatus(msg, 'error', true);
            if (target.mathFailPause !== false && isRunning && !isPaused) {
                isPaused = true;
                pausedAt = Date.now();
                updateCtaButtons();
                playAlertBeep();
                sendNotification('Telegram消息助手 - 需人工处理验证码', msg);
                updateGlobalStatus('算术验证失败，已暂停等待人工处理', 'paused', true);
            }
        };

        (async () => {
            try {
                updateGlobalStatus(`[${target.name}] 正在本地识别算术图片...`, 'waiting', true);
                const b64 = await extractMediaAsBase64(snap.media);
                if (!b64) {
                    st.lastMathSig = '';
                    handleMathFail('无法读取验证图片');
                    return;
                }

                const options = numericBtns.map(x => x.label);
                const res = await requestLocalOcrSolve(b64, options);

                if (!isRunning || isPaused) return;
                if (!res || !res.ok || !res.answer) {
                    const rawHint = (res && Array.isArray(res.raw) && res.raw.length) ? ` [OCR:${res.raw.slice(0, 3).join('/')}]` : '';
                    handleMathFail((res && res.error ? res.error : '未得出结果') + rawHint);
                    return;
                }

                const ansStr = String(res.answer).trim();
                const matched = numericBtns.filter(x => x.label === ansStr);
                if (matched.length !== 1) {
                    handleMathFail(`结果「${ansStr}」未唯一匹配候选按钮 [${options.join(', ')}]`);
                    return;
                }

                const targetBtn = matched[0].btn;
                if (!document.contains(targetBtn)) {
                    addLog(`[${target.name}] 验证按钮已刷新，跳过旧点击`, 'warn');
                    return;
                }

                if (waitMs > 0 && rt.nextRunAt < Date.now() + waitMs) {
                    rt.nextRunAt = Date.now() + waitMs;
                }

                await sleep(60);
                if (!isRunning || isPaused) return;
                targetBtn.click();
                const exprLabel = res.expr ? `${res.expr}=${ansStr}` : ansStr;
                const msTag = res.ms ? ` (${res.ms}ms)` : '';
                addLog(`[${target.name}] 算术验证识别「${exprLabel}」${msTag}，已点击「${ansStr}」`, 'success');
                updateGlobalStatus(`[${target.name}] 算术验证已点「${ansStr}」${msTag}`, 'running', true);
            } finally {
                st.mathInFlight = false;
            }
        })();

        return true;
    }

    function tryAutoEmojiVerify(snap, target, rt, st, emojiKwLines, useRegex, caseSens) {
        if (!emojiKwLines.length || !snap.buttons.length || !snap.textOnly) return false;

        let matchRange = null;
        for (const line of emojiKwLines) {
            const r = findRuleMatchRange(snap.textOnly, line, useRegex, caseSens);
            if (r) {
                matchRange = r;
                break;
            }
        }
        if (!matchRange) {
            st.lastEmojiSig = '';
            return false;
        }

        const btnInfos = snap.buttons.map((btn, idx) => {
            const rawText = snap.btnTexts[idx] || '';
            const emojis = extractEmojis(rawText);
            const rest = rawText.replace(EMOJI_TOKEN_RE, '').trim();
            return {
                btn,
                rawText,
                emojis,
                docIds: snap.btnDocIds[idx] || [],
                pureEmoji: emojis.length > 0 && !rest
            };
        });

        const pickBtnByEmoji = (emojiList) => {
            for (const em of emojiList) {
                const pureHit = btnInfos.find(b => b.pureEmoji && b.emojis.includes(em));
                if (pureHit) return { btn: pureHit.btn, label: em };
                const anyHit = btnInfos.find(b => b.emojis.includes(em));
                if (anyHit) return { btn: anyHit.btn, label: em };
            }
            return null;
        };

        const afterText = snap.textOnly.slice(matchRange.end);
        let picked = pickBtnByEmoji(extractEmojis(afterText));

        if (!picked) {
            const beforeText = snap.textOnly.slice(0, matchRange.start);
            picked = pickBtnByEmoji(extractEmojis(beforeText).reverse());
        }

        if (!picked) {
            const shortToken = afterText.replace(/^[\s:：\-–—]+/, '').split(/\s+/)[0] || '';
            if (shortToken && shortToken.length <= 6) {
                const hit = btnInfos.find(b => normalizeEmoji(b.rawText) === normalizeEmoji(shortToken));
                if (hit) picked = { btn: hit.btn, label: shortToken };
            }
        }

        if (!picked && snap.bodyDocIds.length) {
            for (const docId of [...snap.bodyDocIds].reverse()) {
                const hit = btnInfos.find(b => b.docIds.includes(docId));
                if (hit) {
                    picked = { btn: hit.btn, label: hit.rawText || `表情#${docId.slice(-4)}` };
                    break;
                }
            }
        }

        if (!picked) return false;

        const emojiSig = `${picked.label}::${snap.buttonsSig}`;
        if (st.lastEmojiSig === emojiSig) return false;
        st.lastEmojiSig = emojiSig;

        const waitSec = parseFloat(target.emojiWaitSec);
        const waitMs = (!isNaN(waitSec) && waitSec >= 0) ? Math.round(waitSec * 1000) : 2200;
        if (waitMs > 0 && rt.nextRunAt < Date.now() + waitMs) {
            rt.nextRunAt = Date.now() + waitMs;
        }

        setTimeout(() => {
            picked.btn.click();
            addLog(`[${target.name}] 表情验证自动点击「${picked.label}」`, 'success');
            updateGlobalStatus(`[${target.name}] 表情验证已点「${picked.label}」`, 'running', true);
        }, 120);
        return true;
    }

    function startCheckinMonitor() {
        if (checkinMonitorTimer) workerTimer.clearInterval(checkinMonitorTimer);
        checkinMonitorTimer = workerTimer.setInterval(() => {
            if (!store.checkin.enabled || isCheckinRunning || !store.checkin.bots.length) return;
            const now = new Date();
            const [targetH, targetM] = (store.checkin.time || '09:00').split(':').map(Number);
            const nowMins = now.getHours() * 60 + now.getMinutes();
            const targetMins = (targetH || 0) * 60 + (targetM || 0);
            const today = getTodayStr();

            if (nowMins >= targetMins) {
                const hasPending = store.checkin.bots.some(b =>
                    (b.cmd || '').trim() && !(b.lastCheckinDate === today && b.lastStatus === 'done')
                );
                if (hasPending) runCheckinBatch(false);
            }
        }, 15000);
    }

    async function runCheckinBatch(forceAll, onlyBotId = null) {
        if (isCheckinRunning) return;
        const today = getTodayStr();
        const queue = store.checkin.bots.filter(b => {
            if (onlyBotId && b.id !== onlyBotId) return false;
            if (!(b.cmd || '').trim()) return false;
            return forceAll || !(b.lastCheckinDate === today && b.lastStatus === 'done');
        });

        if (queue.length === 0) {
            updateGlobalStatus(forceAll ? '请先添加机器人并填写签到指令' : '今日所有机器人均已签到', 'idle', true);
            return;
        }

        isCheckinRunning = true;
        const runBtn = shadow ? shadow.getElementById('tg-as-checkin-run') : null;
        if (runBtn) runBtn.disabled = true;

        while (isSwitchingOrBusy) await sleep(120);
        isSwitchingOrBusy = true;

        let okCount = 0;
        let warnCount = 0;
        let failCount = 0;

        try {
            for (let i = 0; i < queue.length; i++) {
                const bot = queue[i];
                updateGlobalStatus(`正在签到 (${i + 1}/${queue.length})：${bot.name}...`, 'running', true);

                const switched = await switchToChatHash(bot.hash);
                if (!switched) {
                    bot.lastStatus = 'fail';
                    bot.lastTime = getNowTimeStr();
                    bot.lastReplySummary = '未找到聊天输入框';
                    failCount++;
                    addLog(`[签到失败] ${bot.name}: 未找到输入框`, 'error');
                    saveStore();
                    renderCheckinList();
                    continue;
                }

                const beforeState = new Map();
                getIncomingBubbles().slice(-20).forEach(el => {
                    const snap = getBubbleSnapshot(el);
                    beforeState.set(getBubbleId(el), snap.fullText + '||' + snap.buttonsSig);
                });

                const sendRes = await sendMessageToActiveDOM(bot.cmd.trim(), true);
                if (!sendRes.ok) {
                    bot.lastStatus = 'fail';
                    bot.lastTime = getNowTimeStr();
                    bot.lastReplySummary = '指令发送失败';
                    failCount++;
                    addLog(`[签到失败] ${bot.name}: 发送失败`, 'error');
                    saveStore();
                    renderCheckinList();
                    continue;
                }

                await sleep(500);

                const chainSteps = (bot.clickKeyword || '')
                    .split('>')
                    .map(s => s.trim())
                    .filter(Boolean);

                let allStepsClicked = true;
                let missedStep = '';

                if (chainSteps.length > 0) {
                    for (let sIdx = 0; sIdx < chainSteps.length; sIdx++) {
                        const kw = chainSteps[sIdx];
                        let clicked = false;
                        for (let attempt = 0; attempt < 12 && !clicked; attempt++) {
                            await sleep(350);
                            const recent = getIncomingBubbles().slice(-8);
                            for (const el of recent) {
                                const id = getBubbleId(el);
                                const snap = getBubbleSnapshot(el);
                                const sig = snap.fullText + '||' + snap.buttonsSig;
                                if (beforeState.get(id) === sig) continue;
                                const btnIdx = snap.btnTexts.findIndex(txt => txt.includes(kw));
                                if (btnIdx !== -1) {
                                    snap.buttons[btnIdx].click();
                                    beforeState.set(id, sig);
                                    clicked = true;
                                    addLog(`[签到点击] ${bot.name}: 「${kw}」(${sIdx + 1}/${chainSteps.length})`, 'success');
                                    await sleep(450);
                                    break;
                                }
                            }
                        }
                        if (!clicked) {
                            allStepsClicked = false;
                            missedStep = kw;
                            break;
                        }
                    }
                } else {
                    await sleep(900);
                }

                let replySnippet = '';
                const latestBubbles = getIncomingBubbles().slice(-6).reverse();
                for (const el of latestBubbles) {
                    const id = getBubbleId(el);
                    const snap = getBubbleSnapshot(el);
                    const sig = snap.fullText + '||' + snap.buttonsSig;
                    if (beforeState.get(id) !== sig && snap.textOnly) {
                        replySnippet = snap.textOnly.replace(/\s+/g, ' ').slice(0, 48);
                        break;
                    }
                }

                bot.lastTime = getNowTimeStr();
                if (allStepsClicked) {
                    bot.lastCheckinDate = today;
                    bot.lastStatus = 'done';
                    bot.lastReplySummary = replySnippet || '已发送指令';
                    okCount++;
                    addLog(`[签到成功] ${bot.name}: ${bot.lastReplySummary}`, 'success');
                } else {
                    bot.lastStatus = 'warn';
                    bot.lastReplySummary = `未匹配按钮「${missedStep}」${replySnippet ? ' · ' + replySnippet : ''}`;
                    warnCount++;
                    addLog(`[签到待确认] ${bot.name}: 未匹配按钮「${missedStep}」`, 'warn');
                }

                saveStore();
                renderCheckinList();
                await sleep(900);
            }

            const summary = `签到完成：成功 ${okCount} / 未匹配 ${warnCount} / 失败 ${failCount}`;
            updateGlobalStatus(summary, failCount > 0 ? 'error' : (warnCount > 0 ? 'waiting' : 'idle'), true);
            if (!onlyBotId) sendNotification('Telegram消息助手 - 每日签到', summary);
        } finally {
            isSwitchingOrBusy = false;
            isCheckinRunning = false;
            if (runBtn) runBtn.disabled = false;
        }
    }

    function advanceTargetQueue(target, rt, hitKw) {
        const { items, index } = ensureValidQueueIndex(target);
        if (!items.length) return false;

        rt.chainProgress.clear();
        const doneNum = index + 1;

        if (index + 1 < items.length) {
            target.queueIndex = index + 1;
            saveStore();
            if (getActiveTarget()?.id === target.id) renderQueueUI();
            if (!rt.isCooldown) {
                rt.nextRunAt = Date.now() + Math.min(calcNextIntervalMs(target), 1500);
            }
            const msg = `[${target.name}] 第 ${doneNum}/${items.length} 条命中「${hitKw}」，切至第 ${target.queueIndex + 1} 条`;
            addLog(msg, 'success');
            updateGlobalStatus(msg, 'running', true);
            return false;
        }

        if (target.loopQueue) {
            target.queueIndex = 0;
            saveStore();
            if (getActiveTarget()?.id === target.id) renderQueueUI();
            if (!rt.isCooldown) {
                rt.nextRunAt = Date.now() + Math.min(calcNextIntervalMs(target), 1500);
            }
            const msg = `[${target.name}] 全部 ${items.length} 条已排队，循环回到第 1 条`;
            addLog(msg, 'success');
            updateGlobalStatus(msg, 'running', true);
            return false;
        }

        target.queueIndex = 0;
        saveStore();
        if (getActiveTarget()?.id === target.id) renderQueueUI();
        rt.stopped = true;
        rt.stateType = 'idle';
        const msg = `[${target.name}] 队列全部 ${items.length} 条已排队完成，已停止`;
        addLog(msg, 'success');
        updateGlobalStatus(msg, 'idle', true);
        sendNotification('Telegram消息助手 - 队列完成', msg);
        checkIfAllStopped();
        return true;
    }

    function checkRepliesForTarget(target) {
        if (!isRunning || isPaused || !target.enableRules) return;
        if (target.hash && window.location.hash !== target.hash) return;

        const rt = getRuntime(target.id);
        if (rt.stopped) return;

        const useRegex = !!target.useRegex;
        const caseSens = !!target.caseSensitive;
        const nextKwLines = parseLines(target.nextItemKeywords);
        const saveKwLines = parseLines(target.saveMsgKeywords);
        const mathKwLines = parseLines(target.mathVerifyKeywords);
        const emojiKwLines = parseLines(target.emojiVerifyKeywords);
        const clickLines = parseLines(target.clickKeywords);
        const ignoreList = parseLines(target.ignoreKeywords);
        const delayList = parseLines(target.delayKeywords);
        const autoReplies = parseAutoReplyLines(target.autoReplies);
        const stopList = parseLines(target.stopKeywords);

        const recent = getIncomingBubbles().slice(-20);

        for (const el of recent) {
            const id = getBubbleId(el);
            const snap = getBubbleSnapshot(el);
            if (!snap.fullText && !snap.buttons.length) continue;

            let st = rt.msgStateMap.get(id);
            const isBrandNew = !st;
            const textChanged = !st || st.textOnly !== snap.textOnly;
            const btnChanged = !st || st.buttonsSig !== snap.buttonsSig;
            const mediaChanged = !st || st.mediaSig !== snap.mediaSig;

            if (!isBrandNew && !textChanged && !btnChanged && !mediaChanged) continue;

            if (!st) {
                st = {
                    textOnly: snap.textOnly,
                    buttonsSig: snap.buttonsSig,
                    mediaSig: snap.mediaSig,
                    firedDelaySig: '',
                    firedStopSig: '',
                    firedNext: false,
                    firedSave: false,
                    lastEmojiSig: '',
                    lastMathSig: '',
                    mathInFlight: false,
                    firedReplies: new Set()
                };
                rt.msgStateMap.set(id, st);
            } else {
                st.textOnly = snap.textOnly;
                st.buttonsSig = snap.buttonsSig;
                st.mediaSig = snap.mediaSig;
            }

            let mathHandled = false;
            if (mathKwLines.length && snap.buttons.length && (isBrandNew || textChanged || btnChanged || mediaChanged)) {
                mathHandled = tryAutoMathVerify(el, snap, target, rt, st, mathKwLines, useRegex, caseSens);
            }

            let emojiClicked = false;
            if (!mathHandled && emojiKwLines.length && snap.buttons.length && (isBrandNew || textChanged || btnChanged)) {
                emojiClicked = tryAutoEmojiVerify(snap, target, rt, st, emojiKwLines, useRegex, caseSens);
            }

            if (!mathHandled && !emojiClicked && clickLines.length && snap.buttons.length && (isBrandNew || btnChanged)) {
                for (const line of clickLines) {
                    const steps = line.split('>').map(s => s.trim()).filter(Boolean);
                    if (!steps.length) continue;

                    let prog = rt.chainProgress.get(line);
                    if (!prog || (prog.stepIdx > 0 && Date.now() - prog.lastStepAt > 20000)) {
                        prog = { stepIdx: 0, lastStepAt: 0 };
                    }
                    const expectedKw = steps[prog.stepIdx];
                    const hitKey = `${id}::${line}::${prog.stepIdx}::${snap.buttonsSig}`;
                    if (rt.clickedKeys.has(hitKey)) continue;

                    const btnIdx = snap.btnTexts.findIndex(txt => matchKeyword(txt, expectedKw, useRegex, caseSens));
                    if (btnIdx !== -1) {
                        const btn = snap.buttons[btnIdx];
                        const btnLabel = snap.btnTexts[btnIdx];
                        rt.clickedKeys.add(hitKey);
                        const stepNum = prog.stepIdx + 1;
                        prog.stepIdx = stepNum >= steps.length ? 0 : stepNum;
                        prog.lastStepAt = Date.now();
                        rt.chainProgress.set(line, prog);
                        setTimeout(() => {
                            btn.click();
                            addLog(`[${target.name}] 点击按钮「${btnLabel}」(${stepNum}/${steps.length})`, 'success');
                            updateGlobalStatus(`[${target.name}] 已点击「${btnLabel}」`, 'running', true);
                        }, 100);
                        break;
                    }
                }
            }

            if (!snap.textOnly || (!isBrandNew && !textChanged)) continue;

            if (!st.firedSave) {
                let saveReason = '';
                if (saveKwLines.length) {
                    const hitSave = saveKwLines.find(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens));
                    if (hitSave) saveReason = hitSave;
                }
                if (!saveReason && target.queueMode && target.saveOnQueueNext && nextKwLines.length) {
                    const hitNextSave = nextKwLines.find(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens));
                    if (hitNextSave) saveReason = hitNextSave;
                }
                if (saveReason) {
                    st.firedSave = true;
                    saveCapturedMessage(target, rt, snap, saveReason);
                }
            }

            const hitStop = stopList.find(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens));
            if (hitStop && st.firedStopSig !== snap.textOnly) {
                st.firedStopSig = snap.textOnly;
                rt.stopped = true;
                rt.stateType = 'idle';
                const msg = `[${target.name}] 命中停止词「${hitStop}」，已停止`;
                addLog(msg, 'warn');
                updateGlobalStatus(msg, 'idle', true);
                sendNotification('Telegram消息助手 - 自动停止', msg);
                checkIfAllStopped();
                return;
            }

            if (target.queueMode && nextKwLines.length && !st.firedNext) {
                const hitNext = nextKwLines.find(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens));
                if (hitNext) {
                    st.firedNext = true;
                    const stoppedAll = advanceTargetQueue(target, rt, hitNext);
                    if (stoppedAll) return;
                    continue;
                }
            }

            if (ignoreList.some(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens))) {
                continue;
            }

            for (const ar of autoReplies) {
                if (st.firedReplies.has(ar.raw)) continue;
                if (matchRuleLine(snap.textOnly, ar.pattern, useRegex, caseSens)) {
                    st.firedReplies.add(ar.raw);
                    setTimeout(async () => {
                        if (!isRunning || isPaused || isSwitchingOrBusy) return;
                        if (target.hash && window.location.hash !== target.hash) return;
                        const r = await sendMessageToActiveDOM(ar.reply);
                        if (r.ok) {
                            addLog(`[${target.name}] 自动回复「${ar.reply.slice(0, 20)}」`, 'success');
                        }
                    }, 220);
                }
            }

            if (delayList.some(kw => matchRuleLine(snap.textOnly, kw, useRegex, caseSens)) && st.firedDelaySig !== snap.textOnly) {
                const waitSec = extractWaitSeconds(snap.textOnly);
                if (waitSec !== null && !isNaN(waitSec) && waitSec > 0) {
                    st.firedDelaySig = snap.textOnly;
                    const totalSec = waitSec + (parseFloat(target.delayBuffer) || 0);
                    rt.nextRunAt = Date.now() + Math.ceil(totalSec * 1000);
                    rt.isCooldown = true;
                    rt.stateType = 'waiting';
                    const msg = `[${target.name}] 限流延迟 ${totalSec.toFixed(2)}s 后继续`;
                    addLog(msg, 'warn');
                    updateGlobalStatus(msg, 'waiting', true);
                }
            }
        }
    }

    function getEnabledTargets() {
        return store.targets.filter(t => {
            if (!t.enabled) return false;
            if (t.queueMode) return getQueueItems(t).length > 0;
            return !!(t.msg || '').trim();
        });
    }

    function getTotalSentCount() {
        let total = 0;
        runtimeMap.forEach(rt => { total += rt.sentCount; });
        return total;
    }

    function checkIfAllStopped() {
        const active = getEnabledTargets().filter(t => !getRuntime(t.id).stopped);
        if (active.length === 0 && isRunning) {
            stopAll('所有用户均已停止');
        }
    }

    async function schedulerTick() {
        if (!isRunning || isPaused || isSwitchingOrBusy || isCheckinRunning) return;

        const enabledList = getEnabledTargets();
        const now = Date.now();

        for (const t of enabledList) {
            const rt = getRuntime(t.id);
            if (!rt.stopped && t.maxDurationMin > 0 && now - rt.startedAt >= t.maxDurationMin * 60000) {
                rt.stopped = true;
                addLog(`[${t.name}] 达到最长运行时长 (${t.maxDurationMin}m)，已停止`, 'warn');
                sendNotification('Telegram消息助手', `[${t.name}] 达到最长运行时长，已停止`);
            }
        }
        checkIfAllStopped();
        if (!isRunning) return;

        const dueTarget = enabledList.find(t => {
            const rt = getRuntime(t.id);
            return !rt.stopped && now >= rt.nextRunAt;
        });
        if (!dueTarget) return;

        isSwitchingOrBusy = true;
        try {
            const rt = getRuntime(dueTarget.id);
            const isMulti = enabledList.length > 1;

            const switched = await switchToChatHash(dueTarget.hash);
            if (!isRunning || isPaused) return;
            if (!switched) {
                rt.nextRunAt = Date.now() + 3000;
                addLog(`[${dueTarget.name}] 未找到输入框，3秒后重试`, 'error');
                updateGlobalStatus(`[${dueTarget.name}] 未找到输入框`, 'error', true);
                return;
            }

            if (rt.sentCount === 0 && rt.msgStateMap.size === 0) {
                markCurrentChatSeenFor(dueTarget);
            }

            checkRepliesForTarget(dueTarget);
            if (rt.stopped || isPaused || Date.now() < rt.nextRunAt) return;

            let textToSend = dueTarget.msg.trim();
            let queueTag = '';
            if (dueTarget.queueMode) {
                const { items, index } = ensureValidQueueIndex(dueTarget);
                if (!items.length) return;
                textToSend = items[index];
                queueTag = `[${index + 1}/${items.length}] `;
            }

            const res = await sendMessageToActiveDOM(textToSend);
            if (!res.ok) {
                if (res.reason === 'draft') {
                    rt.nextRunAt = Date.now() + 1200;
                    updateGlobalStatus('检测到手动草稿输入，暂缓发送', 'waiting', true);
                } else {
                    rt.nextRunAt = Date.now() + 2000;
                }
                return;
            }

            rt.lastSentText = textToSend;
            rt.sentCount++;
            rt.isCooldown = false;
            rt.stateType = 'running';
            const nextMs = calcNextIntervalMs(dueTarget);
            rt.nextRunAt = Date.now() + nextMs;

            addLog(`[${dueTarget.name}] ${queueTag}已发送 #${rt.sentCount}（下次 ${(nextMs / 1000).toFixed(2)}s）`);

            if (dueTarget.maxCount > 0 && rt.sentCount >= dueTarget.maxCount) {
                rt.stopped = true;
                addLog(`[${dueTarget.name}] 达到最大次数 (${dueTarget.maxCount})，已停止`, 'warn');
                sendNotification('Telegram消息助手', `[${dueTarget.name}] 已发满 ${dueTarget.maxCount} 次，已停止`);
                checkIfAllStopped();
                return;
            }

            if (isMulti && !isPaused) {
                for (let i = 0; i < 4; i++) {
                    await sleep(300);
                    if (!isRunning || isPaused) return;
                    checkRepliesForTarget(dueTarget);
                }
            }
        } finally {
            isSwitchingOrBusy = false;
        }
    }

    function updateCountdownDisplay() {
        if (!isRunning || isPaused || isCheckinRunning) return;
        if (Date.now() < transientStatusUntil) return;

        const active = getEnabledTargets().filter(t => !getRuntime(t.id).stopped);
        if (!active.length) return;

        const now = Date.now();
        let nextTarget = active[0];
        let minWait = Infinity;
        for (const t of active) {
            const w = getRuntime(t.id).nextRunAt - now;
            if (w < minWait) {
                minWait = w;
                nextTarget = t;
            }
        }
        const rt = getRuntime(nextTarget.id);
        const total = getTotalSentCount();
        let queueInfo = '';
        if (nextTarget.queueMode) {
            const { items, index } = ensureValidQueueIndex(nextTarget);
            if (items.length) queueInfo = ` · 队列 ${index + 1}/${items.length}`;
        }
        const prefix = rt.isCooldown ? `[${nextTarget.name}] 冷却` : (active.length > 1 ? `[${nextTarget.name}] 下次` : '下次发送');
        updateGlobalStatus(`${prefix} ${formatRemaining(minWait)}${queueInfo} · 已发 ${total} 次`, rt.isCooldown ? 'waiting' : 'running', false);
    }

    function startAll() {
        syncFormToActiveTarget();
        const enabledList = getEnabledTargets();
        if (enabledList.length === 0) {
            updateGlobalStatus(
                store.targets.length === 0 ? '请先点击 + 添加发送对象' : '暂无已启用且包含消息/队列条目的对象',
                'error',
                true
            );
            return;
        }

        const now = Date.now();
        runtimeMap.clear();
        enabledList.forEach(t => {
            if (t.queueMode) {
                ensureValidQueueIndex(t);
                if (!parseLines(t.nextItemKeywords).length) {
                    addLog(`[${t.name}] 提示：已开逐条队列但未填「队列切换触发词」`, 'warn');
                }
            }
            const rt = getRuntime(t.id);
            rt.startedAt = now;
            rt.nextRunAt = 0;
            rt.stopped = false;
            rt.stateType = 'running';
            if (!t.hash || window.location.hash === t.hash) {
                markCurrentChatSeenFor(t);
            }
        });

        isRunning = true;
        isPaused = false;
        updateCtaButtons();
        addLog(`启动任务（${enabledList.length} 个对象）`, 'success');

        if (schedulerTimer) workerTimer.clearInterval(schedulerTimer);
        schedulerTimer = workerTimer.setInterval(schedulerTick, 100);

        if (watchTimer) workerTimer.clearInterval(watchTimer);
        watchTimer = workerTimer.setInterval(() => {
            if (!isRunning || isPaused || isSwitchingOrBusy || isCheckinRunning) return;
            const currentHash = window.location.hash;
            const matched = getEnabledTargets().find(t => !t.hash || t.hash === currentHash);
            if (matched) checkRepliesForTarget(matched);
        }, 180);

        if (countdownTimer) workerTimer.clearInterval(countdownTimer);
        countdownTimer = workerTimer.setInterval(updateCountdownDisplay, 200);

        schedulerTick();
    }

    function togglePause() {
        if (!isRunning) return;
        if (!isPaused) {
            isPaused = true;
            pausedAt = Date.now();
            addLog('任务已暂停', 'warn');
            updateGlobalStatus(`已暂停 · 共发送 ${getTotalSentCount()} 次`, 'paused', true);
        } else {
            const delta = Date.now() - pausedAt;
            runtimeMap.forEach(rt => {
                if (rt.startedAt) rt.startedAt += delta;
                if (rt.nextRunAt) rt.nextRunAt += delta;
            });
            isPaused = false;
            addLog('任务已继续', 'success');
            updateGlobalStatus('继续运行...', 'running', true);
        }
        updateCtaButtons();
    }

    function stopAll(customMsg) {
        if (!isRunning && !customMsg) return;
        isRunning = false;
        isPaused = false;
        if (schedulerTimer) { workerTimer.clearInterval(schedulerTimer); schedulerTimer = null; }
        if (watchTimer) { workerTimer.clearInterval(watchTimer); watchTimer = null; }
        if (countdownTimer) { workerTimer.clearInterval(countdownTimer); countdownTimer = null; }
        updateCtaButtons();
        const msg = customMsg || `已停止 · 总计发送 ${getTotalSentCount()} 次`;
        addLog(msg);
        updateGlobalStatus(msg, 'idle', true);
    }

    function updateCtaButtons() {
        if (!shadow) return;
        const btn = shadow.getElementById('tg-as-cta');
        const pauseBtn = shadow.getElementById('tg-as-pause');
        const enabledCount = getEnabledTargets().length;

        if (isRunning) {
            pauseBtn.style.display = 'flex';
            pauseBtn.innerHTML = isPaused ? `${ICONS.play} <span>继续</span>` : `${ICONS.pause} <span>暂停</span>`;
            btn.classList.add('running');
            btn.disabled = false;
            btn.innerHTML = `${ICONS.stop} <span>停止全部</span>`;
        } else {
            pauseBtn.style.display = 'none';
            btn.classList.remove('running');
            btn.disabled = enabledCount === 0;
            let label = '开始发送';
            if (store.targets.length === 0) label = '请先添加对象';
            else if (enabledCount === 0) label = '无可用对象';
            else if (enabledCount > 1) label = `开始发送 (${enabledCount} 个)`;
            btn.innerHTML = `${ICONS.play} <span>${label}</span>`;
        }
    }

    function updateGlobalStatus(text, stateType = 'idle', isTransient = false) {
        currentStateType = stateType;
        if (isTransient) transientStatusUntil = Date.now() + 2200;
        if (!shadow) return;

        const statusEl = shadow.getElementById('tg-as-status');
        const pillText = shadow.getElementById('tg-as-pill-text');
        const dots = [
            shadow.getElementById('tg-as-header-dot'),
            shadow.getElementById('tg-as-status-dot'),
            shadow.getElementById('tg-as-pill-dot')
        ];

        if (statusEl) statusEl.textContent = text;
        if (pillText) {
            if (isCheckinRunning) pillText.textContent = '签到中...';
            else if (isRunning && isPaused) pillText.textContent = `已暂停 · ${getTotalSentCount()}`;
            else if (isRunning) pillText.textContent = `发送中 · ${getTotalSentCount()}`;
            else pillText.textContent = 'TG 助手';
        }
        dots.forEach(dot => {
            if (!dot) return;
            dot.className = 'dot' + (stateType !== 'idle' ? ` ${stateType}` : '');
        });
    }

    function isNewerVersion(remote, local) {
        const r = remote.split('.').map(Number);
        const l = local.split('.').map(Number);
        for (let i = 0; i < Math.max(r.length, l.length); i++) {
            const rv = r[i] || 0;
            const lv = l[i] || 0;
            if (rv > lv) return true;
            if (rv < lv) return false;
        }
        return false;
    }

    function decodeGithubContent(text) {
        const trimmed = (text || '').trim();
        if (trimmed.startsWith('{')) {
            try {
                const json = JSON.parse(trimmed);
                if (json.content) {
                    const bin = atob(json.content.replace(/\s+/g, ''));
                    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
                    return new TextDecoder('utf-8').decode(bytes);
                }
            } catch (e) {}
        }
        return text;
    }

    function handleRemoteScriptText(rawText, currentVer, silent) {
        const content = decodeGithubContent(rawText);
        const match = content.match(/\/\/\s*@version\s+([^\s]+)/);
        if (!match) {
            if (!silent) updateGlobalStatus('未解析到远程版本号', 'error', true);
            return;
        }
        const remoteVer = match[1].trim();
        if (isNewerVersion(remoteVer, currentVer)) {
            shadow.getElementById('tg-as-update-btn').classList.add('has-update');
            addLog(`检测到新版本 v${remoteVer}`, 'success');
            if (!silent) {
                updateGlobalStatus(`发现新版本 v${remoteVer}，正在打开安装页...`, 'running', true);
                if (typeof GM_openInTab === 'function') {
                    GM_openInTab(SCRIPT_RAW_URL, { active: true, insert: true });
                } else {
                    window.open(SCRIPT_RAW_URL, '_blank');
                }
            }
        } else {
            shadow.getElementById('tg-as-update-btn').classList.remove('has-update');
            if (!silent) updateGlobalStatus(`当前已是最新版本 (v${currentVer})`, currentStateType, true);
        }
    }

    function checkUpdateFromRaw(currentVer, silent) {
        GM_xmlhttpRequest({
            method: 'GET',
            url: `${SCRIPT_RAW_URL}?t=${Date.now()}`,
            nocache: true,
            onload: (res) => {
                if (res.status === 200) handleRemoteScriptText(res.responseText, currentVer, silent);
                else if (!silent) updateGlobalStatus(`检查更新失败 (HTTP ${res.status})`, 'error', true);
            },
            onerror: () => {
                if (!silent) updateGlobalStatus('网络请求失败，请检查代理', 'error', true);
            }
        });
    }

    function checkUpdate(silent = false) {
        const currentVer = GM_info.script.version;
        if (!silent) updateGlobalStatus('正在检查更新...', currentStateType, true);

        GM_xmlhttpRequest({
            method: 'GET',
            url: `${SCRIPT_API_URL}&t=${Date.now()}`,
            headers: { 'Accept': 'application/vnd.github.raw+json' },
            nocache: true,
            onload: (res) => {
                if (res.status === 200) {
                    handleRemoteScriptText(res.responseText, currentVer, silent);
                } else {
                    checkUpdateFromRaw(currentVer, silent);
                }
            },
            onerror: () => checkUpdateFromRaw(currentVer, silent)
        });
    }

    window.addEventListener('load', () => {
        setTimeout(createUI, 1500);
    });
})();
