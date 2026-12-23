// ==UserScript==
// @name         Telegram 定时重复发送消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      2.3.0
// @description  Liquid Glass 液态玻璃悬浮面板：支持多用户独立配置、高精度定时发送、自定义回复规则、自动点击按钮与一键更新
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

    const DEFAULT_STORE = {
        theme: 'light',
        collapsed: false,
        pos: null,
        activeTargetId: null,
        targets: []
    };

    let store = loadStore();
    let shadow = null;
    let hostEl = null;

    let isRunning = false;
    let schedulerTimer = null;
    let watchTimer = null;
    let isSwitchingOrBusy = false;
    let currentStateType = 'idle';
    const runtimeMap = new Map();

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
                return {
                    theme: old.theme || 'light',
                    collapsed: !!old.collapsed,
                    pos: old.pos || null,
                    activeTargetId: t.id,
                    targets: [t]
                };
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
        stop: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`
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
            width: 316px;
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

        .brand { display: flex; align-items: center; gap: 7px; }
        .title { font-size: 13.5px; font-weight: 700; letter-spacing: -0.01em; }
        .ver-badge {
            font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 999px;
            background: var(--surface-bg); border: 1px solid var(--surface-border); color: var(--text-muted);
        }
        .actions { display: flex; align-items: center; gap: 4px; }

        .icon-btn {
            width: 26px; height: 26px; border-radius: 8px; border: 1px solid transparent;
            background: transparent; color: var(--text-secondary);
            display: inline-flex; align-items: center; justify-content: center;
            cursor: pointer; padding: 0; transition: all 0.18s ease;
        }
        .icon-btn:hover { background: var(--surface-hover); border-color: var(--surface-border); color: var(--text-primary); }
        .icon-btn.active { background: var(--accent-glow); color: var(--accent); }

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
        .target-select option {
            background: var(--option-bg);
            color: var(--text-primary);
        }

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

        textarea, input[type="number"] {
            font-family: inherit; color: var(--text-primary);
            background: var(--surface-bg); border: 1px solid var(--surface-border);
            border-radius: 12px; outline: none;
            transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        }
        textarea:focus, input[type="number"]:focus {
            border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); background: var(--surface-hover);
        }
        textarea::placeholder { color: var(--text-muted); }

        textarea::-webkit-scrollbar, .rules-drawer::-webkit-scrollbar { width: 5px; }
        textarea::-webkit-scrollbar-track, .rules-drawer::-webkit-scrollbar-track { background: transparent; }
        textarea::-webkit-scrollbar-thumb, .rules-drawer::-webkit-scrollbar-thumb { background: var(--scroll-thumb); border-radius: 99px; }

        .main-textarea {
            width: 100%; min-height: 64px; padding: 9px 11px;
            font-size: 12.5px; line-height: 1.45; resize: vertical;
            margin-bottom: 9px; display: block;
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
            max-height: 240px; overflow-y: auto;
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

        // 如果默认项还没绑定，且当前已打开聊天，自动识别名称和 hash
        if (store.targets.length === 1 && !store.targets[0].hash && window.location.hash) {
            const info = getCurrentChatInfo();
            store.targets[0].name = info.name;
            store.targets[0].hash = info.hash;
            saveStore();
        }

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '2.3.0';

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
                            <button class="icon-btn" id="tg-as-rules-btn" type="button" title="当前用户回复规则设置">${ICONS.sliders}</button>
                            <button class="icon-btn" id="tg-as-update-btn" type="button" title="检查更新">${ICONS.refresh}</button>
                            <button class="icon-btn" id="tg-as-min-btn" type="button" title="收起为灵动胶囊">${ICONS.minimize}</button>
                        </div>
                    </div>

                    <!-- 下拉选择用户 + 添加当前聊天 + 删除 -->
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
                                <span style="font-size:10.5px; color:var(--text-muted); font-weight:400;">每行一个</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-click-kw" rows="2" placeholder="留空不启用"></textarea>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-amber">智能延迟关键词</span>
                                <span style="font-size:10.5px; color:var(--text-muted); font-weight:400;">每行一个</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-delay-kw" rows="2" placeholder="留空不启用"></textarea>
                            <div class="buffer-row">
                                <span>触发后额外缓冲 (秒)</span>
                                <input class="num-input" id="tg-as-delay-buf" type="number" min="0" step="0.05" style="width:58px;">
                            </div>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-slate">无视关键词（继续发送）</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-ignore-kw" rows="2" placeholder="留空不启用"></textarea>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-green">自动停止关键词</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-stop-kw" rows="2" placeholder="留空不启用"></textarea>
                        </div>
                    </div>

                    <button class="cta-btn" id="tg-as-cta" type="button">
                        ${ICONS.play} <span>开始发送</span>
                    </button>

                    <div class="status-bar">
                        <span class="dot" id="tg-as-status-dot"></span>
                        <span class="status-text" id="tg-as-status">就绪 · 已发送 0 次</span>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(hostEl);

        renderTargetSelect();
        loadActiveTargetToForm();
        applyCollapsedState(!!store.collapsed);
        updateCtaButton(false);

        ['tg-as-msg', 'tg-as-interval', 'tg-as-click-kw', 'tg-as-delay-kw', 'tg-as-delay-buf', 'tg-as-ignore-kw', 'tg-as-stop-kw']
            .forEach(id => {
                const el = shadow.getElementById(id);
                el.addEventListener('change', syncFormToActiveTarget);
                el.addEventListener('input', syncFormToActiveTarget);
            });

        // 下拉框切换用户
        shadow.getElementById('tg-as-target-select').addEventListener('change', (e) => {
            store.activeTargetId = e.target.value;
            saveStore();
            loadActiveTargetToForm();
            const t = getActiveTarget();
            if (!isRunning && t.hash && window.location.hash !== t.hash) {
                window.location.hash = t.hash;
            }
        });

        // 添加当前打开的聊天窗口
        shadow.getElementById('tg-as-add-target').addEventListener('click', () => {
            const info = getCurrentChatInfo();
            if (!info.hash) {
                updateGlobalStatus('请先点开一个 Telegram 聊天窗口再添加', 'error');
                return;
            }
            const existing = store.targets.find(t => t.hash === info.hash);
            if (existing) {
                store.activeTargetId = existing.id;
                renderTargetSelect();
                loadActiveTargetToForm();
                updateGlobalStatus(`「${existing.name}」已在列表中，已切换`, currentStateType);
                return;
            }
            // 如果列表里只有一个未绑定的空占位项，直接将其绑定为当前聊天
            if (store.targets.length === 1 && !store.targets[0].hash) {
                store.targets[0].name = info.name;
                store.targets[0].hash = info.hash;
                saveStore();
                renderTargetSelect();
                loadActiveTargetToForm();
                updateGlobalStatus(`已添加「${info.name}」`, currentStateType);
                return;
            }
            const newTarget = createDefaultTarget({
                name: info.name,
                hash: info.hash
            });
            store.targets.push(newTarget);
            store.activeTargetId = newTarget.id;
            saveStore();
            renderTargetSelect();
            loadActiveTargetToForm();
            updateCtaButton(isRunning);
            updateGlobalStatus(`已添加「${newTarget.name}」`, currentStateType);
        });

        // 删除当前选中的用户
        shadow.getElementById('tg-as-del-target').addEventListener('click', () => {
            if (store.targets.length <= 1) return;
            const cur = getActiveTarget();
            store.targets = store.targets.filter(t => t.id !== cur.id);
            runtimeMap.delete(cur.id);
            store.activeTargetId = store.targets[0].id;
            saveStore();
            renderTargetSelect();
            loadActiveTargetToForm();
            updateCtaButton(isRunning);
            updateGlobalStatus(`已删除「${cur.name}」`, currentStateType);
        });

        const enabledSwitch = shadow.getElementById('tg-as-target-enabled');
        enabledSwitch.addEventListener('click', () => {
            const t = getActiveTarget();
            t.enabled = !t.enabled;
            enabledSwitch.setAttribute('aria-checked', t.enabled ? 'true' : 'false');
            saveStore();
            renderTargetSelect();
            updateCtaButton(isRunning);
        });

        const ruleSwitch = shadow.getElementById('tg-as-enable-rules');
        ruleSwitch.addEventListener('click', () => {
            const t = getActiveTarget();
            t.enableRules = !t.enableRules;
            ruleSwitch.setAttribute('aria-checked', t.enableRules ? 'true' : 'false');
            saveStore();
        });

        const themeBtn = shadow.getElementById('tg-as-theme-btn');
        const rootEl = shadow.getElementById('tg-as-root');
        themeBtn.addEventListener('click', () => {
            store.theme = store.theme === 'dark' ? 'light' : 'dark';
            rootEl.setAttribute('data-theme', store.theme);
            themeBtn.innerHTML = store.theme === 'dark' ? ICONS.sun : ICONS.moon;
            saveStore();
        });

        const rulesBtn = shadow.getElementById('tg-as-rules-btn');
        const rulesDrawer = shadow.getElementById('tg-as-rules-drawer');
        rulesBtn.addEventListener('click', () => {
            const isOpen = rulesDrawer.classList.toggle('open');
            rulesBtn.classList.toggle('active', isOpen);
        });

        shadow.getElementById('tg-as-min-btn').addEventListener('click', () => {
            store.collapsed = true;
            applyCollapsedState(true);
            saveStore();
        });

        shadow.getElementById('tg-as-update-btn').addEventListener('click', checkUpdate);

        shadow.getElementById('tg-as-cta').addEventListener('click', () => {
            if (isRunning) stopAll();
            else startAll();
        });

        setupDrag(shadow.getElementById('tg-as-drag-handle'), false);
        setupDrag(shadow.getElementById('tg-as-pill'), true);
    }

    function renderTargetSelect() {
        if (!shadow) return;
        const selectEl = shadow.getElementById('tg-as-target-select');
        const delBtn = shadow.getElementById('tg-as-del-target');
        selectEl.innerHTML = '';

        store.targets.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            const prefix = t.enabled ? '● ' : '○ ';
            opt.textContent = `${prefix}${t.name}`;
            if (t.id === store.activeTargetId) opt.selected = true;
            selectEl.appendChild(opt);
        });

        delBtn.disabled = store.targets.length <= 1;
    }

    function loadActiveTargetToForm() {
        if (!shadow) return;
        const t = getActiveTarget();
        shadow.getElementById('tg-as-msg').value = t.msg || '';
        shadow.getElementById('tg-as-interval').value = t.interval ?? 5;
        shadow.getElementById('tg-as-click-kw').value = t.clickKeywords || '';
        shadow.getElementById('tg-as-delay-kw').value = t.delayKeywords || '';
        shadow.getElementById('tg-as-delay-buf').value = t.delayBuffer ?? 0.3;
        shadow.getElementById('tg-as-ignore-kw').value = t.ignoreKeywords || '';
        shadow.getElementById('tg-as-stop-kw').value = t.stopKeywords || '';
        shadow.getElementById('tg-as-enable-rules').setAttribute('aria-checked', t.enableRules ? 'true' : 'false');
        shadow.getElementById('tg-as-target-enabled').setAttribute('aria-checked', t.enabled ? 'true' : 'false');
        shadow.getElementById('tg-as-target-hash').textContent = t.hash ? t.hash : '跟随当前窗口';
    }

    function syncFormToActiveTarget() {
        if (!shadow) return;
        const t = getActiveTarget();
        t.msg = shadow.getElementById('tg-as-msg').value;
        const parsedInterval = parseFloat(shadow.getElementById('tg-as-interval').value);
        t.interval = (!isNaN(parsedInterval) && parsedInterval > 0) ? parsedInterval : 5;
        t.clickKeywords = shadow.getElementById('tg-as-click-kw').value;
        t.delayKeywords = shadow.getElementById('tg-as-delay-kw').value;
        const buf = parseFloat(shadow.getElementById('tg-as-delay-buf').value);
        t.delayBuffer = isNaN(buf) ? 0.3 : buf;
        t.ignoreKeywords = shadow.getElementById('tg-as-ignore-kw').value;
        t.stopKeywords = shadow.getElementById('tg-as-stop-kw').value;
        saveStore();
    }

    function applyCollapsedState(collapsed) {
        const panel = shadow.getElementById('tg-as-panel');
        const pill = shadow.getElementById('tg-as-pill');
        panel.classList.toggle('hidden', collapsed);
        pill.classList.toggle('visible', collapsed);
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
            const newLeft = Math.min(Math.max(8, origLeft + dx), window.innerWidth - rect.width - 8);
            const newTop = Math.min(Math.max(8, origTop + dy), window.innerHeight - rect.height - 8);
            hostEl.style.left = `${newLeft}px`;
            hostEl.style.top = `${newTop}px`;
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

    // 2. Telegram DOM 操作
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
        return el.getAttribute('data-mid') ||
               el.getAttribute('data-message-id') ||
               el.id ||
               el.innerText.trim().slice(0, 60);
    }

    function markCurrentChatSeenFor(target) {
        const rt = getRuntime(target.id);
        getIncomingBubbles().forEach(el => {
            const id = getBubbleId(el);
            if (id) {
                rt.seenMsgIds.add(id);
                rt.clickedMsgIds.add(id);
            }
        });
    }

    async function switchToTargetChat(target) {
        if (!target.hash || window.location.hash === target.hash) return true;
        window.location.hash = target.hash;
        for (let i = 0; i < 15; i++) {
            await sleep(120);
            if (window.location.hash === target.hash && getInputBox()) {
                await sleep(250);
                return true;
            }
        }
        return !!getInputBox();
    }

    function extractWaitSeconds(text) {
        const secMatch = text.match(/([\d.]+)\s*(?:秒|s|sec)/i);
        if (secMatch) return parseFloat(secMatch[1]);
        const minMatch = text.match(/([\d.]+)\s*(?:分钟|分|min)/i);
        if (minMatch) return parseFloat(minMatch[1]) * 60;
        return null;
    }

    // 3. 回复规则检测
    function checkRepliesForTarget(target) {
        if (!isRunning || !target.enableRules) return;
        if (target.hash && window.location.hash !== target.hash) return;

        const rt = getRuntime(target.id);
        if (rt.stopped) return;

        const clickList = parseLines(target.clickKeywords);
        const ignoreList = parseLines(target.ignoreKeywords);
        const delayList = parseLines(target.delayKeywords);
        const stopList = parseLines(target.stopKeywords);

        const recent = getIncomingBubbles().slice(-5);

        for (const el of recent) {
            const id = getBubbleId(el);
            if (!id) continue;

            if (clickList.length && !rt.clickedMsgIds.has(id)) {
                const buttons = el.querySelectorAll('.reply-markup-button, .InlineButtons button, .reply-markup button');
                for (const btn of buttons) {
                    const btnText = (btn.innerText || btn.textContent || '').trim();
                    const hitKw = clickList.find(kw => btnText.includes(kw));
                    if (hitKw) {
                        rt.clickedMsgIds.add(id);
                        setTimeout(() => {
                            btn.click();
                            updateGlobalStatus(`[${target.name}] 已自动点击「${hitKw}」`, 'running');
                        }, 180);
                        break;
                    }
                }
            }

            if (rt.seenMsgIds.has(id)) continue;
            rt.seenMsgIds.add(id);

            const text = (el.innerText || '').trim();
            if (!text) continue;

            const hitStop = stopList.find(kw => text.includes(kw));
            if (hitStop) {
                rt.stopped = true;
                rt.stateType = 'idle';
                updateGlobalStatus(`[${target.name}] 命中停止词「${hitStop}」，已停止该用户`, 'idle');
                checkIfAllStopped();
                return;
            }

            if (ignoreList.some(kw => text.includes(kw))) {
                continue;
            }

            if (delayList.some(kw => text.includes(kw))) {
                const waitSec = extractWaitSeconds(text);
                if (waitSec !== null && !isNaN(waitSec) && waitSec > 0) {
                    const totalSec = waitSec + (target.delayBuffer || 0);
                    rt.nextRunAt = Date.now() + Math.ceil(totalSec * 1000);
                    rt.stateType = 'waiting';
                    updateGlobalStatus(`[${target.name}] 限流延迟 ${totalSec.toFixed(2)}s 后继续`, 'waiting');
                }
            }
        }
    }

    function sendMessageToActiveDOM(text) {
        const inputBox = getInputBox();
        if (!inputBox) return false;

        inputBox.focus();
        inputBox.textContent = text;
        inputBox.dispatchEvent(new Event('input', { bubbles: true }));

        setTimeout(() => {
            const sendBtn = getSendButton();
            if (sendBtn) {
                sendBtn.click();
            } else {
                inputBox.dispatchEvent(new KeyboardEvent('keydown', {
                    key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
                }));
            }
        }, 120);

        return true;
    }

    // 4. 高精度多用户调度引擎
    function getEnabledTargets() {
        return store.targets.filter(t => t.enabled && (t.msg || '').trim());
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
        if (!isRunning || isSwitchingOrBusy) return;

        const enabledList = getEnabledTargets();
        const now = Date.now();
        const dueTarget = enabledList.find(t => {
            const rt = getRuntime(t.id);
            return !rt.stopped && now >= rt.nextRunAt;
        });

        if (!dueTarget) return;

        isSwitchingOrBusy = true;
        try {
            const rt = getRuntime(dueTarget.id);
            const isMulti = enabledList.length > 1;

            const ok = await switchToTargetChat(dueTarget);
            if (!isRunning) return;
            if (!ok) {
                rt.nextRunAt = Date.now() + 5000;
                updateGlobalStatus(`[${dueTarget.name}] 未找到输入框，5秒后重试`, 'error');
                return;
            }

            if (rt.sentCount === 0 && rt.seenMsgIds.size === 0) {
                markCurrentChatSeenFor(dueTarget);
            }

            checkRepliesForTarget(dueTarget);
            if (rt.stopped || Date.now() < rt.nextRunAt) return;

            const sent = sendMessageToActiveDOM(dueTarget.msg.trim());
            if (sent) {
                rt.sentCount++;
                rt.stateType = 'running';
                const intervalMs = Math.max(100, Math.round((dueTarget.interval || 5) * 1000));
                rt.nextRunAt = Date.now() + intervalMs;
                updateGlobalStatus(
                    isMulti
                        ? `[${dueTarget.name}] 已发 ${rt.sentCount} 次 · 总计 ${getTotalSentCount()} 次`
                        : `运行中 · 已发送 ${rt.sentCount} 次`,
                    'running'
                );

                if (isMulti) {
                    for (let i = 0; i < 4; i++) {
                        await sleep(350);
                        if (!isRunning) return;
                        checkRepliesForTarget(dueTarget);
                    }
                }
            }
        } finally {
            isSwitchingOrBusy = false;
        }
    }

    function startAll() {
        syncFormToActiveTarget();
        const enabledList = getEnabledTargets();
        if (enabledList.length === 0) {
            updateGlobalStatus('请至少为一个参与发送的用户填写消息内容', 'error');
            return;
        }

        runtimeMap.clear();
        enabledList.forEach(t => {
            const rt = getRuntime(t.id);
            rt.nextRunAt = 0;
            rt.stopped = false;
            rt.stateType = 'running';
            if (!t.hash || window.location.hash === t.hash) {
                markCurrentChatSeenFor(t);
            }
        });

        isRunning = true;
        isSwitchingOrBusy = false;
        updateCtaButton(true);

        if (schedulerTimer) clearInterval(schedulerTimer);
        schedulerTimer = setInterval(schedulerTick, 100);

        if (watchTimer) clearInterval(watchTimer);
        watchTimer = setInterval(() => {
            if (!isRunning || isSwitchingOrBusy) return;
            const currentHash = window.location.hash;
            const matched = getEnabledTargets().find(t => !t.hash || t.hash === currentHash);
            if (matched) checkRepliesForTarget(matched);
        }, 250);

        schedulerTick();
    }

    function stopAll(customMsg) {
        isRunning = false;
        isSwitchingOrBusy = false;
        if (schedulerTimer) { clearInterval(schedulerTimer); schedulerTimer = null; }
        if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
        updateCtaButton(false);
        updateGlobalStatus(customMsg || `已停止 · 总计发送 ${getTotalSentCount()} 次`, 'idle');
    }

    function updateCtaButton(running) {
        if (!shadow) return;
        const btn = shadow.getElementById('tg-as-cta');
        const count = getEnabledTargets().length;
        btn.classList.toggle('running', running);
        btn.innerHTML = running
            ? `${ICONS.stop} <span>停止全部发送</span>`
            : `${ICONS.play} <span>${count > 1 ? `开始发送 (${count} 个用户)` : '开始发送'}</span>`;
    }

    function updateGlobalStatus(text, stateType = 'idle') {
        currentStateType = stateType;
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
            pillText.textContent = isRunning ? `发送中 · ${getTotalSentCount()}` : 'TG 助手';
        }
        dots.forEach(dot => {
            if (!dot) return;
            dot.className = 'dot' + (stateType !== 'idle' ? ` ${stateType}` : '');
        });
    }

    // 5. 一键检查更新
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

    function checkUpdate() {
        const currentVer = GM_info.script.version;
        updateGlobalStatus('正在检查更新...', currentStateType);

        GM_xmlhttpRequest({
            method: 'GET',
            url: `${SCRIPT_RAW_URL}?t=${Date.now()}`,
            nocache: true,
            onload: (res) => {
                if (res.status !== 200) {
                    updateGlobalStatus(`检查更新失败 (HTTP ${res.status})`, 'error');
                    return;
                }
                const match = res.responseText.match(/\/\/\s*@version\s+([^\s]+)/);
                if (!match) {
                    updateGlobalStatus('未解析到远程版本号', 'error');
                    return;
                }
                const remoteVer = match[1].trim();
                if (isNewerVersion(remoteVer, currentVer)) {
                    updateGlobalStatus(`发现新版本 v${remoteVer}，正在打开安装页...`, 'running');
                    if (typeof GM_openInTab === 'function') {
                        GM_openInTab(SCRIPT_RAW_URL, { active: true, insert: true });
                    } else {
                        window.open(SCRIPT_RAW_URL, '_blank');
                    }
                } else {
                    updateGlobalStatus(`当前已是最新版本 (v${currentVer})`, currentStateType);
                }
            },
            onerror: () => {
                updateGlobalStatus('网络请求失败，请检查代理', 'error');
            }
        });
    }

    window.addEventListener('load', () => {
        setTimeout(createUI, 1500);
    });
})();
