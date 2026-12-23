// ==UserScript==
// @name         Telegram消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      2.4.1
// @description  Liquid Glass 液态玻璃悬浮面板：支持多用户高精度定时发送、自定义回复规则、自动点击按钮、每日批量机器人自动签到与一键更新
// @author       sbuding
// @match        https://web.telegram.org/k/*
// @match        https://web.telegram.org/a/*
// @updateURL    https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @downloadURL  https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_info
// @connect      raw.githubusercontent.com
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js';
    const STORAGE_KEY = 'tg_auto_sender_config_v2';
    const OLD_STORAGE_KEY = 'tg_auto_sender_config_v1';

    function createDefaultTarget(overrides = {}) {
        return Object.assign({
            id: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name: '当前聊天',
            hash: '',
            enabled: true,
            msg: '',
            interval: 5,
            enableRules: true,
            clickKeywords: '',
            delayKeywords: '',
            delayBuffer: 0.3,
            ignoreKeywords: '',
            stopKeywords: ''
        }, overrides);
    }

    function createDefaultCheckinBot(overrides = {}) {
        return Object.assign({
            id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            name: '未命名机器人',
            hash: '',
            cmd: '',
            clickKeyword: '',
            lastCheckinDate: ''
        }, overrides);
    }

    const DEFAULT_STORE = {
        theme: 'light',
        collapsed: false,
        pos: null,
        activeTab: 'sender', // sender | checkin
        activeTargetId: null,
        targets: [],
        checkin: {
            enabled: false,
            time: '09:00',
            bots: []
        }
    };

    let store = loadStore();
    let shadow = null;
    let hostEl = null;

    let isRunning = false;
    let isCheckinRunning = false;
    let schedulerTimer = null;
    let watchTimer = null;
    let checkinMonitorTimer = null;
    let isSwitchingOrBusy = false;
    let currentStateType = 'idle';
    const runtimeMap = new Map();

    function getTodayStr() {
        const d = new Date();
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function loadStore() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = Object.assign({}, DEFAULT_STORE, JSON.parse(raw));
                if (!Array.isArray(parsed.targets)) parsed.targets = [];
                if (parsed.targets.length === 0) {
                    const t = createDefaultTarget();
                    parsed.targets.push(t);
                    parsed.activeTargetId = t.id;
                } else if (!parsed.targets.some(t => t.id === parsed.activeTargetId)) {
                    parsed.activeTargetId = parsed.targets[0].id;
                }
                if (!parsed.checkin || typeof parsed.checkin !== 'object') {
                    parsed.checkin = { enabled: false, time: '09:00', bots: [] };
                }
                if (!Array.isArray(parsed.checkin.bots)) parsed.checkin.bots = [];
                return parsed;
            }
            const oldRaw = localStorage.getItem(OLD_STORAGE_KEY);
            if (oldRaw) {
                const old = JSON.parse(oldRaw);
                const t = createDefaultTarget({
                    name: '默认聊天',
                    hash: window.location.hash || '',
                    msg: old.msg || '',
                    interval: old.interval || 5,
                    enableRules: old.enableRules !== false,
                    delayBuffer: old.delayBuffer ?? 0.3
                });
                return Object.assign({}, DEFAULT_STORE, {
                    theme: old.theme || 'light',
                    collapsed: !!old.collapsed,
                    pos: old.pos || null,
                    activeTargetId: t.id,
                    targets: [t]
                });
            }
        } catch (e) {}

        const initial = createDefaultTarget({ hash: window.location.hash || '' });
        return Object.assign({}, DEFAULT_STORE, {
            activeTargetId: initial.id,
            targets: [initial]
        });
    }

    function saveStore() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        } catch (e) {}
    }

    function getActiveTarget() {
        return store.targets.find(t => t.id === store.activeTargetId) || store.targets[0];
    }

    function getRuntime(targetId) {
        if (!runtimeMap.has(targetId)) {
            runtimeMap.set(targetId, {
                sentCount: 0,
                nextRunAt: 0,
                stopped: false,
                stateType: 'idle',
                seenMsgIds: new Set(),
                clickedMsgIds: new Set()
            });
        }
        return runtimeMap.get(targetId);
    }

    function parseLines(str) {
        return (str || '').split('\n').map(s => s.trim()).filter(Boolean);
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
        return { name: name.slice(0, 22), hash };
    }

    const ICONS = {
        sun: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
        moon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
        sliders: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>`,
        refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
        minimize: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>`,
        plus: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
        trash: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`,
        play: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8V4z"/></svg>`,
        stop: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`,
        check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
    };

    const STYLES = `
        :host {
            all: initial;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
            -webkit-font-smoothing: antialiased;
        }
        * { box-sizing: border-box; }

        .root {
            --glass-bg: rgba(255, 255, 255, 0.74);
            --glass-border: rgba(255, 255, 255, 0.65);
            --glass-outer-ring: rgba(15, 23, 42, 0.08);
            --glass-highlight: rgba(255, 255, 255, 0.92);
            --glass-shadow: 0 20px 44px -10px rgba(15, 23, 42, 0.18), 0 4px 14px rgba(15, 23, 42, 0.06);
            --surface-bg: rgba(255, 255, 255, 0.56);
            --surface-hover: rgba(255, 255, 255, 0.82);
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
            --scroll-thumb: rgba(15, 23, 42, 0.18);
            --pill-bg: rgba(255, 255, 255, 0.8);
            color: var(--text-primary);
            user-select: none;
        }

        .root[data-theme="dark"] {
            --glass-bg: rgba(18, 20, 26, 0.76);
            --glass-border: rgba(255, 255, 255, 0.12);
            --glass-outer-ring: rgba(0, 0, 0, 0.45);
            --glass-highlight: rgba(255, 255, 255, 0.22);
            --glass-shadow: 0 24px 52px -12px rgba(0, 0, 0, 0.62), 0 6px 16px rgba(0, 0, 0, 0.35);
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
            --scroll-thumb: rgba(255, 255, 255, 0.2);
            --pill-bg: rgba(18, 20, 26, 0.82);
        }

        .panel {
            width: 320px;
            background: var(--glass-bg);
            backdrop-filter: blur(28px) saturate(190%);
            -webkit-backdrop-filter: blur(28px) saturate(190%);
            border-radius: 22px;
            padding: 14px;
            box-shadow:
                inset 0 1px 0 var(--glass-highlight),
                inset 0 0 0 1px var(--glass-border),
                0 0 0 1px var(--glass-outer-ring),
                var(--glass-shadow);
            transition: background 0.25s ease;
        }
        .panel.hidden { display: none; }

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
            padding: 2px 2px 0;
        }
        .header:active { cursor: grabbing; }

        .brand { display: flex; align-items: center; gap: 6px; }
        .title { font-size: 13.5px; font-weight: 700; letter-spacing: -0.01em; white-space: nowrap; }
        .ver-badge {
            font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 999px;
            background: var(--surface-bg); border: 1px solid var(--surface-border); color: var(--text-muted);
        }
        .actions { display: flex; align-items: center; gap: 3px; }

        .icon-btn {
            width: 25px; height: 25px; border-radius: 8px; border: 1px solid transparent;
            background: transparent; color: var(--text-secondary);
            display: inline-flex; align-items: center; justify-content: center;
            cursor: pointer; padding: 0; transition: all 0.18s ease;
        }
        .icon-btn:hover { background: var(--surface-hover); border-color: var(--surface-border); color: var(--text-primary); }
        .icon-btn.active { background: var(--accent-glow); color: var(--accent); }

        /* 顶部模式分段切换 */
        .segmented {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 4px;
            padding: 3px;
            border-radius: 12px;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            margin-bottom: 10px;
        }
        .seg-btn {
            border: none;
            background: transparent;
            color: var(--text-secondary);
            font-family: inherit;
            font-size: 12px;
            font-weight: 600;
            padding: 5px 0;
            border-radius: 9px;
            cursor: pointer;
            transition: all 0.2s ease;
        }
        .seg-btn.active {
            background: var(--option-bg);
            color: var(--accent);
            box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
        }

        .view-pane { display: none; }
        .view-pane.active { display: block; }

        /* 用户下拉选择栏 */
        .target-selector-row {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-bottom: 8px;
        }
        .target-select {
            flex: 1;
            min-width: 0;
            height: 30px;
            padding: 0 10px;
            border-radius: 10px;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            color: var(--text-primary);
            font-family: inherit;
            font-size: 12.5px;
            font-weight: 600;
            outline: none;
            cursor: pointer;
            transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        }
        .target-select:hover { background: var(--surface-hover); }
        .target-select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); }
        .target-select option { background: var(--option-bg); color: var(--text-primary); }

        .square-btn {
            width: 30px; height: 30px; border-radius: 10px; flex-shrink: 0;
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            color: var(--accent); cursor: pointer;
            display: inline-flex; align-items: center; justify-content: center;
            transition: all 0.18s ease;
        }
        .square-btn:hover { background: var(--accent-glow); border-color: var(--accent); }
        .square-btn.danger { color: var(--text-muted); }
        .square-btn.danger:hover { background: var(--danger-glow); border-color: var(--danger); color: var(--danger); }
        .square-btn:disabled { opacity: 0.35; cursor: not-allowed; pointer-events: none; }

        .target-meta {
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 11px;
            color: var(--text-muted);
            margin-bottom: 8px;
            padding: 0 2px;
        }
        .target-hash {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 10.5px;
            opacity: 0.85;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            max-width: 175px;
        }

        .dot {
            width: 7px; height: 7px; border-radius: 50%;
            background: var(--text-muted); flex-shrink: 0; transition: background 0.2s ease;
        }
        .dot.running { background: var(--success); animation: pulse-green 1.8s infinite; }
        .dot.waiting { background: var(--warning); animation: pulse-amber 1.4s infinite; }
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

        textarea, input[type="number"], input[type="text"], input[type="time"] {
            font-family: inherit; color: var(--text-primary);
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 10px; outline: none;
            transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        }
        textarea:focus, input[type="number"]:focus, input[type="text"]:focus, input[type="time"]:focus {
            border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); background: var(--surface-hover);
        }
        textarea::placeholder, input::placeholder { color: var(--text-muted); }

        textarea::-webkit-scrollbar, .rules-drawer::-webkit-scrollbar, .checkin-list::-webkit-scrollbar { width: 5px; }
        textarea::-webkit-scrollbar-track, .rules-drawer::-webkit-scrollbar-track, .checkin-list::-webkit-scrollbar-track { background: transparent; }
        textarea::-webkit-scrollbar-thumb, .rules-drawer::-webkit-scrollbar-thumb, .checkin-list::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 99px; }

        .main-textarea {
            width: 100%; min-height: 64px; padding: 9px 11px;
            font-size: 12.5px; line-height: 1.45; resize: vertical;
            margin-bottom: 9px; display: block; border-radius: 12px;
        }

        .bento-row {
            display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 9px;
        }
        .bento-card {
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 13px; padding: 7px 10px;
            display: flex; align-items: center; justify-content: space-between; gap: 6px;
        }
        .bento-label { font-size: 12px; font-weight: 500; color: var(--text-secondary); white-space: nowrap; }
        .num-input { width: 64px; padding: 3px 5px; font-size: 12.5px; font-weight: 600; text-align: center; border-radius: 8px; }
        .time-input { padding: 2px 5px; font-size: 12px; font-weight: 600; border-radius: 8px; width: 78px; }

        .switch {
            position: relative; width: 34px; height: 19px; border-radius: 999px;
            background: rgba(120, 120, 128, 0.32); border: none; cursor: pointer;
            padding: 0; flex-shrink: 0; transition: background 0.25s ease;
        }
        .switch[aria-checked="true"] { background: var(--success); }
        .switch-thumb {
            position: absolute; top: 2px; left: 2px; width: 15px; height: 15px;
            border-radius: 50%; background: #ffffff; box-shadow: 0 2px 5px rgba(0, 0, 0, 0.22);
            transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .switch[aria-checked="true"] .switch-thumb { transform: translateX(15px); }

        .rules-drawer {
            display: none; background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 14px; padding: 10px; margin-bottom: 9px;
            max-height: 230px; overflow-y: auto;
        }
        .rules-drawer.open { display: block; }
        .rule-group { margin-bottom: 9px; }
        .rule-group:last-child { margin-bottom: 0; }
        .rule-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; font-size: 11.5px; font-weight: 600; }
        .tag-blue { color: var(--accent); }
        .tag-amber { color: var(--warning); }
        .tag-slate { color: var(--text-secondary); }
        .tag-green { color: var(--success); }
        .rule-textarea { width: 100%; padding: 6px 8px; font-size: 12px; line-height: 1.4; border-radius: 9px; resize: vertical; display: block; }
        .buffer-row { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; font-size: 11.5px; color: var(--text-muted); }

        /* 每日签到列表 */
        .checkin-add-btn {
            width: 100%;
            height: 32px;
            border-radius: 11px;
            background: var(--surface-bg);
            border: 1px dashed var(--accent);
            color: var(--accent);
            font-family: inherit;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 5px;
            margin-bottom: 9px;
            transition: all 0.18s ease;
        }
        .checkin-add-btn:hover { background: var(--accent-glow); }

        .checkin-list {
            max-height: 210px;
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: 7px;
            margin-bottom: 10px;
        }
        .checkin-empty {
            text-align: center;
            font-size: 11.5px;
            color: var(--text-muted);
            padding: 18px 8px;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 12px;
        }
        .checkin-card {
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 12px;
            padding: 8px 9px;
        }
        .checkin-card-top {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 6px;
            gap: 6px;
        }
        .checkin-bot-name {
            font-size: 12px;
            font-weight: 600;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            cursor: pointer;
        }
        .checkin-bot-name:hover { color: var(--accent); }
        .checkin-badge {
            font-size: 10px;
            font-weight: 600;
            padding: 2px 6px;
            border-radius: 999px;
            white-space: nowrap;
            background: rgba(148, 163, 184, 0.16);
            color: var(--text-muted);
        }
        .checkin-badge.done {
            background: rgba(16, 185, 129, 0.16);
            color: var(--success);
        }
        .checkin-inputs {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px;
        }
        .checkin-input {
            width: 100%;
            padding: 4px 7px;
            font-size: 11.5px;
            border-radius: 8px;
        }

        .cta-btn {
            width: 100%; height: 38px; border: none; border-radius: 13px;
            font-family: inherit; font-size: 13px; font-weight: 600; color: #ffffff;
            cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;
            background: linear-gradient(135deg, #007aff 0%, #0ea5e9 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 6px 16px -4px var(--accent-glow);
            transition: transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1), filter 0.2s ease;
        }
        .cta-btn:hover { filter: brightness(1.06); }
        .cta-btn:active { transform: scale(0.97); }
        .cta-btn.running {
            background: linear-gradient(135deg, #ef4444 0%, #f43f5e 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 6px 16px -4px var(--danger-glow);
        }
        .cta-btn.checkin-btn {
            background: linear-gradient(135deg, #10b981 0%, #059669 100%);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.3), 0 6px 16px -4px rgba(16, 185, 129, 0.3);
        }
        .cta-btn:disabled { opacity: 0.6; cursor: not-allowed; }

        .status-bar {
            margin-top: 9px; padding: 7px 10px; border-radius: 10px;
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            display: flex; align-items: center; gap: 7px; font-size: 11.5px;
            color: var(--text-secondary); line-height: 1.35;
        }
        .status-text { flex: 1; word-break: break-word; }
    `;

    // 1. 创建 UI
    function createUI() {
        if (document.getElementById('tg-auto-sender-host')) return;

        if (store.targets.length === 1 && !store.targets[0].hash && window.location.hash) {
            const info = getCurrentChatInfo();
            store.targets[0].name = info.name;
            store.targets[0].hash = info.hash;
            saveStore();
        }

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '2.4.1';

        hostEl = document.createElement('div');
        hostEl.id = 'tg-auto-sender-host';
        hostEl.style.cssText = 'position: fixed; z-index: 999999; bottom: 84px; right: 24px;';

        if (store.pos && typeof store.pos.left === 'number' && typeof store.pos.top === 'number') {
            const safeLeft = Math.min(Math.max(8, store.pos.left), window.innerWidth - 120);
            const safeTop = Math.min(Math.max(8, store.pos.top), window.innerHeight - 60);
            hostEl.style.left = `${safeLeft}px`; hostEl.style.top = `${safeTop}px`;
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
                            <button class="icon-btn" id="tg-as-rules-btn" type="button" title="回复规则设置">${ICONS.sliders}</button>
                            <button class="icon-btn" id="tg-as-update-btn" type="button" title="检查更新">${ICONS.refresh}</button>
                            <button class="icon-btn" id="tg-as-min-btn" type="button" title="收起为灵动胶囊">${ICONS.minimize}</button>
                        </div>
                    </div>

                    <!-- 模式切换 -->
                    <div class="segmented">
                        <button class="seg-btn" id="tg-as-tab-sender" type="button">定时发送</button>
                        <button class="seg-btn" id="tg-as-tab-checkin" type="button">每日签到</button>
                    </div>

                    <!-- 模式一：定时发送 -->
                    <div class="view-pane" id="tg-as-pane-sender">
                        <div class="target-selector-row">
                            <select class="target-select" id="tg-as-target-select" title="选择要配置的用户"></select>
                            <button class="square-btn" id="tg-as-add-target" type="button" title="添加当前打开的聊天窗口">${ICONS.plus}</button>
                            <button class="square-btn danger" id="tg-as-del-target" type="button" title="删除当前选中的用户">${ICONS.trash}</button>
                        </div>

                        <div class="target-meta">
                            <span class="target-hash" id="tg-as-target-hash">跟随当前窗口</span>
                            <label style="display:flex; align-items:center; gap:5px; cursor:pointer;">
                                <span>参与发送</span>
                                <button class="switch" id="tg-as-target-enabled" type="button" role="switch" aria-checked="true" style="transform:scale(0.82); transform-origin:right center;">
                                    <span class="switch-thumb"></span>
                                </button>
                            </label>
                        </div>

                        <textarea class="main-textarea" id="tg-as-msg" rows="3" placeholder="输入给该用户定时发送的消息..."></textarea>

                        <div class="bento-row">
                            <div class="bento-card">
                                <span class="bento-label">间隔(秒)</span>
                                <input class="num-input" id="tg-as-interval" type="number" min="0.1" step="0.01">
                            </div>
                            <div class="bento-card">
                                <span class="bento-label">规则检测</span>
                                <button class="switch" id="tg-as-enable-rules" type="button" role="switch" aria-checked="true">
                                    <span class="switch-thumb"></span>
                                </button>
                            </div>
                        </div>

                        <div class="rules-drawer" id="tg-as-rules-drawer">
                            <div class="rule-group">
                                <div class="rule-header">
                                    <span class="tag-blue">自动点击按钮关键词</span>
                                    <span style="font-size:10.5px; color:var(--
