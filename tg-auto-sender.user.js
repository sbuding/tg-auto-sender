// ==UserScript==
// @name         Telegram 定时重复发送消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      2.1.0
// @description  Liquid Glass 液态玻璃悬浮面板：在 Telegram Web (K/A版) 按固定频率发送重复消息，支持自定义回复规则、自动点击按钮与一键更新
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
    const STORAGE_KEY = 'tg_auto_sender_config_v1';

    const DEFAULT_CONFIG = {
        msg: '',
        interval: 5,
        enableRules: true,
        clickKeywords: '继续验证',
        delayKeywords: '您发送消息过快',
        delayBuffer: 0.3,
        ignoreKeywords: '当前验证队列已满',
        stopKeywords: '',
        theme: 'light',
        collapsed: false,
        pos: null
    };

    let config = loadConfig();
    let shadow = null;
    let hostEl = null;
    let timerId = null;
    let watchTimerId = null;
    let isRunning = false;
    let sentCount = 0;
    let currentMsg = '';
    let baseIntervalMs = 5000;
    let currentStateType = 'idle'; // idle | running | waiting | error
    const seenMsgIds = new Set();
    const clickedMsgIds = new Set();

    function loadConfig() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) return Object.assign({}, DEFAULT_CONFIG, JSON.parse(raw));
        } catch (e) {}
        return Object.assign({}, DEFAULT_CONFIG);
    }

    function saveConfig() {
        if (!shadow) return;
        const msgEl = shadow.getElementById('tg-as-msg');
        const intervalEl = shadow.getElementById('tg-as-interval');
        const clickKwEl = shadow.getElementById('tg-as-click-kw');
        const delayKwEl = shadow.getElementById('tg-as-delay-kw');
        const delayBufEl = shadow.getElementById('tg-as-delay-buf');
        const ignoreKwEl = shadow.getElementById('tg-as-ignore-kw');
        const stopKwEl = shadow.getElementById('tg-as-stop-kw');

        if (msgEl) {
            config.msg = msgEl.value;
            config.interval = parseFloat(intervalEl.value) || 5;
            config.clickKeywords = clickKwEl.value;
            config.delayKeywords = delayKwEl.value;
            config.delayBuffer = isNaN(parseFloat(delayBufEl.value)) ? 0.3 : parseFloat(delayBufEl.value);
            config.ignoreKeywords = ignoreKwEl.value;
            config.stopKeywords = stopKwEl.value;
        }

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
        } catch (e) {}
    }

    function parseLines(str) {
        return (str || '').split('\n').map(s => s.trim()).filter(Boolean);
    }

    // SVG 图标集
    const ICONS = {
        sun: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`,
        moon: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`,
        sliders: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="4" y1="21" y2="14"/><line x1="4" x2="4" y1="10" y2="3"/><line x1="12" x2="12" y1="21" y2="12"/><line x1="12" x2="12" y1="8" y2="3"/><line x1="20" x2="20" y1="21" y2="16"/><line x1="20" x2="20" y1="12" y2="3"/><line x1="2" x2="6" y1="14" y2="14"/><line x1="10" x2="14" y1="8" y2="8"/><line x1="18" x2="22" y1="16" y2="16"/></svg>`,
        refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
        minimize: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>`,
        play: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l15 8-15 8V4z"/></svg>`,
        stop: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`
    };

    const STYLES = `
        :host {
            all: initial;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
            -webkit-font-smoothing: antialiased;
        }

        * {
            box-sizing: border-box;
        }

        .root {
            --glass-bg: rgba(255, 255, 255, 0.72);
            --glass-border: rgba(255, 255, 255, 0.65);
            --glass-outer-ring: rgba(15, 23, 42, 0.08);
            --glass-highlight: rgba(255, 255, 255, 0.92);
            --glass-shadow: 0 20px 44px -10px rgba(15, 23, 42, 0.18), 0 4px 14px rgba(15, 23, 42, 0.06);
            --surface-bg: rgba(255, 255, 255, 0.52);
            --surface-hover: rgba(255, 255, 255, 0.78);
            --surface-border: rgba(15, 23, 42, 0.09);
            --text-primary: #0f172a;
            --text-secondary: #475569;
            --text-muted: #64748b;
            --accent: #007aff;
            --accent-glow: rgba(0, 122, 255, 0.25);
            --danger: #ff3b30;
            --danger-glow: rgba(255, 59, 48, 0.25);
            --success: #10b981;
            --warning: #f59e0b;
            --scroll-thumb: rgba(15, 23, 42, 0.18);
            --pill-bg: rgba(255, 255, 255, 0.78);
            color: var(--text-primary);
            user-select: none;
        }

        .root[data-theme="dark"] {
            --glass-bg: rgba(18, 20, 26, 0.74);
            --glass-border: rgba(255, 255, 255, 0.12);
            --glass-outer-ring: rgba(0, 0, 0, 0.45);
            --glass-highlight: rgba(255, 255, 255, 0.22);
            --glass-shadow: 0 24px 52px -12px rgba(0, 0, 0, 0.62), 0 6px 16px rgba(0, 0, 0, 0.35);
            --surface-bg: rgba(255, 255, 255, 0.06);
            --surface-hover: rgba(255, 255, 255, 0.11);
            --surface-border: rgba(255, 255, 255, 0.1);
            --text-primary: #f8fafc;
            --text-secondary: #cbd5e1;
            --text-muted: #94a3b8;
            --accent: #38bdf8;
            --accent-glow: rgba(56, 189, 248, 0.28);
            --danger: #fb7185;
            --danger-glow: rgba(251, 113, 133, 0.28);
            --success: #34d399;
            --warning: #fbbf24;
            --scroll-thumb: rgba(255, 255, 255, 0.2);
            --pill-bg: rgba(18, 20, 26, 0.8);
        }

        .panel {
            width: 304px;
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
            transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, background 0.25s ease;
        }

        .panel.hidden {
            display: none;
        }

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
            margin-bottom: 12px;
            cursor: grab;
            padding: 2px 2px 0;
        }
        .header:active { cursor: grabbing; }

        .brand {
            display: flex;
            align-items: center;
            gap: 7px;
        }

        .title {
            font-size: 13.5px;
            font-weight: 700;
            letter-spacing: -0.01em;
        }

        .ver-badge {
            font-size: 10px;
            font-weight: 600;
            padding: 2px 6px;
            border-radius: 999px;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            color: var(--text-muted);
        }

        .actions {
            display: flex;
            align-items: center;
            gap: 4px;
        }

        .icon-btn {
            width: 26px;
            height: 26px;
            border-radius: 8px;
            border: 1px solid transparent;
            background: transparent;
            color: var(--text-secondary);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            padding: 0;
            transition: all 0.18s ease;
        }

        .icon-btn:hover {
            background: var(--surface-hover);
            border-color: var(--surface-border);
            color: var(--text-primary);
        }

        .icon-btn.active {
            background: var(--accent-glow);
            color: var(--accent);
            border-color: transparent;
        }

        .dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: var(--text-muted);
            flex-shrink: 0;
            transition: background 0.2s ease;
        }

        .dot.running {
            background: var(--success);
            box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.5);
            animation: pulse-green 1.8s infinite;
        }

        .dot.waiting {
            background: var(--warning);
            box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.5);
            animation: pulse-amber 1.4s infinite;
        }

        .dot.error { background: var(--danger); }

        @keyframes pulse-green {
            0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55); }
            70% { box-shadow: 0 0 0 6px rgba(16, 185, 129, 0); }
            100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
        }

        @keyframes pulse-amber {
            0% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55); }
            70% { box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
            100% { box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
        }

        textarea, input[type="number"] {
            font-family: inherit;
            color: var(--text-primary);
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 12px;
            outline: none;
            transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
        }

        textarea:focus, input[type="number"]:focus {
            border-color: var(--accent);
            box-shadow: 0 0 0 3px var(--accent-glow);
            background: var(--surface-hover);
        }

        textarea::placeholder { color: var(--text-muted); }

        textarea::-webkit-scrollbar,
        .rules-drawer::-webkit-scrollbar { width: 5px; }
        textarea::-webkit-scrollbar-track,
        .rules-drawer::-webkit-scrollbar-track { background: transparent; }
        textarea::-webkit-scrollbar-thumb,
        .rules-drawer::-webkit-scrollbar-thumb {
            background: var(--scroll-thumb);
            border-radius: 99px;
        }

        .main-textarea {
            width: 100%;
            min-height: 70px;
            padding: 10px 11px;
            font-size: 12.5px;
            line-height: 1.45;
            resize: vertical;
            margin-bottom: 10px;
            display: block;
        }

        .bento-row {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
            margin-bottom: 10px;
        }

        .bento-card {
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 13px;
            padding: 8px 10px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
        }

        .bento-label {
            font-size: 12px;
            font-weight: 500;
            color: var(--text-secondary);
            white-space: nowrap;
        }

        .num-input {
            width: 54px;
            padding: 3px 6px;
            font-size: 12.5px;
            font-weight: 600;
            text-align: center;
            border-radius: 8px;
        }

        .switch {
            position: relative;
            width: 36px;
            height: 20px;
            border-radius: 999px;
            background: rgba(120, 120, 128, 0.32);
            border: none;
            cursor: pointer;
            padding: 0;
            flex-shrink: 0;
            transition: background 0.25s ease;
        }

        .switch[aria-checked="true"] { background: var(--success); }

        .switch-thumb {
            position: absolute;
            top: 2px;
            left: 2px;
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: #ffffff;
            box-shadow: 0 2px 5px rgba(0, 0, 0, 0.22);
            transition: transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
        }

        .switch[aria-checked="true"] .switch-thumb { transform: translateX(16px); }

        .rules-drawer {
            display: none;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            border-radius: 14px;
            padding: 10px;
            margin-bottom: 10px;
            max-height: 260px;
            overflow-y: auto;
            animation: slideDown 0.2s cubic-bezier(0.22, 1, 0.36, 1);
        }

        .rules-drawer.open { display: block; }

        @keyframes slideDown {
            from { opacity: 0; transform: translateY(-6px); }
            to { opacity: 1; transform: translateY(0); }
        }

        .rule-group { margin-bottom: 9px; }
        .rule-group:last-child { margin-bottom: 0; }

        .rule-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: 4px;
            font-size: 11.5px;
            font-weight: 600;
        }

        .tag-blue { color: var(--accent); }
        .tag-amber { color: var(--warning); }
        .tag-slate { color: var(--text-secondary); }
        .tag-green { color: var(--success); }

        .rule-textarea {
            width: 100%;
            padding: 6px 8px;
            font-size: 12px;
            line-height: 1.4;
            border-radius: 9px;
            resize: vertical;
            display: block;
        }

        .buffer-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-top: 6px;
            font-size: 11.5px;
            color: var(--text-muted);
        }

        .cta-btn {
            width: 100%;
            height: 38px;
            border: none;
            border-radius: 13px;
            font-family: inherit;
            font-size: 13px;
            font-weight: 600;
            color: #ffffff;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            background: linear-gradient(135deg, #007aff 0%, #0ea5e9 100%);
            box-shadow:
                inset 0 1px 0 rgba(255, 255, 255, 0.35),
                0 6px 16px -4px var(--accent-glow);
            transition: transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1), filter 0.2s ease, background 0.25s ease;
        }

        .cta-btn:hover { filter: brightness(1.06); }
        .cta-btn:active { transform: scale(0.97); }

        .cta-btn.running {
            background: linear-gradient(135deg, #ef4444 0%, #f43f5e 100%);
            box-shadow:
                inset 0 1px 0 rgba(255, 255, 255, 0.3),
                0 6px 16px -4px var(--danger-glow);
        }

        .status-bar {
            margin-top: 10px;
            padding: 7px 10px;
            border-radius: 10px;
            background: var(--surface-bg);
            border: 1px solid var(--surface-border);
            display: flex;
            align-items: center;
            gap: 7px;
            font-size: 11.5px;
            color: var(--text-secondary);
            line-height: 1.35;
        }

        .status-text {
            flex: 1;
            word-break: break-word;
        }
    `;

    // 1. 创建 Shadow DOM 液态玻璃 UI
    function createUI() {
        if (document.getElementById('tg-auto-sender-host')) return;

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '2.1.0';

        hostEl = document.createElement('div');
        hostEl.id = 'tg-auto-sender-host';
        hostEl.style.cssText = 'position: fixed; z-index: 999999; bottom: 84px; right: 24px;';

        if (config.pos && typeof config.pos.left === 'number' && typeof config.pos.top === 'number') {
            const safeLeft = Math.min(Math.max(8, config.pos.left), window.innerWidth - 120);
            const safeTop = Math.min(Math.max(8, config.pos.top), window.innerHeight - 60);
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
            <div class="root" id="tg-as-root" data-theme="${config.theme || 'light'}">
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
                            <button class="icon-btn" id="tg-as-theme-btn" type="button" title="切换深/浅液态玻璃">${config.theme === 'dark' ? ICONS.sun : ICONS.moon}</button>
                            <button class="icon-btn" id="tg-as-rules-btn" type="button" title="回复规则设置">${ICONS.sliders}</button>
                            <button class="icon-btn" id="tg-as-update-btn" type="button" title="检查更新">${ICONS.refresh}</button>
                            <button class="icon-btn" id="tg-as-min-btn" type="button" title="收起为灵动胶囊">${ICONS.minimize}</button>
                        </div>
                    </div>

                    <textarea class="main-textarea" id="tg-as-msg" rows="3" placeholder="输入要定时重复发送的消息..."></textarea>

                    <div class="bento-row">
                        <div class="bento-card">
                            <span class="bento-label">间隔(秒)</span>
                            <input class="num-input" id="tg-as-interval" type="number" min="1" step="0.5">
                        </div>
                        <div class="bento-card">
                            <span class="bento-label">规则检测</span>
                            <button class="switch" id="tg-as-enable-rules" type="button" role="switch" aria-checked="${config.enableRules ? 'true' : 'false'}">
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
                            <textarea class="rule-textarea" id="tg-as-click-kw" rows="2" placeholder="例如：继续验证"></textarea>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-amber">智能延迟关键词</span>
                                <span style="font-size:10.5px; color:var(--text-muted); font-weight:400;">每行一个</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-delay-kw" rows="2" placeholder="例如：您发送消息过快"></textarea>
                            <div class="buffer-row">
                                <span>触发后额外缓冲 (秒)</span>
                                <input class="num-input" id="tg-as-delay-buf" type="number" min="0" step="0.1" style="width:52px;">
                            </div>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-slate">无视关键词（继续发送）</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-ignore-kw" rows="2" placeholder="例如：当前验证队列已满"></textarea>
                        </div>

                        <div class="rule-group">
                            <div class="rule-header">
                                <span class="tag-green">自动停止关键词（留空不启用）</span>
                            </div>
                            <textarea class="rule-textarea" id="tg-as-stop-kw" rows="2" placeholder="例如：验证成功"></textarea>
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

        // 回填配置
        shadow.getElementById('tg-as-msg').value = config.msg;
        shadow.getElementById('tg-as-interval').value = config.interval;
        shadow.getElementById('tg-as-click-kw').value = config.clickKeywords;
        shadow.getElementById('tg-as-delay-kw').value = config.delayKeywords;
        shadow.getElementById('tg-as-delay-buf').value = config.delayBuffer;
        shadow.getElementById('tg-as-ignore-kw').value = config.ignoreKeywords;
        shadow.getElementById('tg-as-stop-kw').value = config.stopKeywords;

        applyCollapsedState(!!config.collapsed);

        ['tg-as-msg', 'tg-as-interval', 'tg-as-click-kw', 'tg-as-delay-kw', 'tg-as-delay-buf', 'tg-as-ignore-kw', 'tg-as-stop-kw']
            .forEach(id => {
                const el = shadow.getElementById(id);
                el.addEventListener('change', saveConfig);
                el.addEventListener('input', saveConfig);
            });

        const ruleSwitch = shadow.getElementById('tg-as-enable-rules');
        ruleSwitch.addEventListener('click', () => {
            config.enableRules = !config.enableRules;
            ruleSwitch.setAttribute('aria-checked', config.enableRules ? 'true' : 'false');
            saveConfig();
        });

        const themeBtn = shadow.getElementById('tg-as-theme-btn');
        const rootEl = shadow.getElementById('tg-as-root');
        themeBtn.addEventListener('click', () => {
            config.theme = config.theme === 'dark' ? 'light' : 'dark';
            rootEl.setAttribute('data-theme', config.theme);
            themeBtn.innerHTML = config.theme === 'dark' ? ICONS.sun : ICONS.moon;
            saveConfig();
        });

        const rulesBtn = shadow.getElementById('tg-as-rules-btn');
        const rulesDrawer = shadow.getElementById('tg-as-rules-drawer');
        rulesBtn.addEventListener('click', () => {
            const isOpen = rulesDrawer.classList.toggle('open');
            rulesBtn.classList.toggle('active', isOpen);
        });

        shadow.getElementById('tg-as-min-btn').addEventListener('click', () => {
            config.collapsed = true;
            applyCollapsedState(true);
            saveConfig();
        });

        shadow.getElementById('tg-as-update-btn').addEventListener('click', checkUpdate);

        shadow.getElementById('tg-as-cta').addEventListener('click', () => {
            if (isRunning) stopSending();
            else startSending();
        });

        setupDrag(shadow.getElementById('tg-as-drag-handle'), false);
        setupDrag(shadow.getElementById('tg-as-pill'), true);
    }

    function applyCollapsedState(collapsed) {
        const panel = shadow.getElementById('tg-as-panel');
        const pill = shadow.getElementById('tg-as-pill');
        panel.classList.toggle('hidden', collapsed);
        pill.classList.toggle('visible', collapsed);
    }

    function setupDrag(handle, isPill) {
        let dragging = false;
        let moved = false;
        let startX = 0, startY = 0;
        let origLeft = 0, origTop = 0;

        handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || e.target.closest('button')) return;
            dragging = true;
            moved = false;
            const rect = hostEl.getBoundingClientRect();
            origLeft = rect.left;
            origTop = rect.top;
            startX = e.clientX;
            startY = e.clientY;
            e.preventDefault();
        });

        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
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
                config.pos = { left: Math.round(rect.left), top: Math.round(rect.top) };
                saveConfig();
            } else if (isPill) {
                config.collapsed = false;
                applyCollapsedState(false);
                saveConfig();
            }
        });
    }

    // 2. 获取 Telegram 页面元素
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

    // 3. 回复规则检测 + 自动点击选项按钮
    function markExistingMessagesSeen() {
        seenMsgIds.clear();
        clickedMsgIds.clear();
        getIncomingBubbles().forEach(el => {
            const id = getBubbleId(el);
            if (id) {
                seenMsgIds.add(id);
                clickedMsgIds.add(id);
            }
        });
    }

    function extractWaitSeconds(text) {
        const secMatch = text.match(/([\d.]+)\s*(?:秒|s|sec)/i);
        if (secMatch) return parseFloat(secMatch[1]);

        const minMatch = text.match(/([\d.]+)\s*(?:分钟|分|min)/i);
        if (minMatch) return parseFloat(minMatch[1]) * 60;

        return null;
    }

    function tryAutoClickButton(bubbleEl, bubbleId, clickList) {
        if (!clickList.length || clickedMsgIds.has(bubbleId)) return;

        // 兼容 Web K (.reply-markup-button) 与 Web A (.InlineButtons button)
        const buttons = bubbleEl.querySelectorAll('.reply-markup-button, .InlineButtons button, .reply-markup button');
        if (!buttons.length) return;

        for (const btn of buttons) {
            const btnText = (btn.innerText || btn.textContent || '').trim();
            const hitKw = clickList.find(kw => btnText.includes(kw));
            if (hitKw) {
                clickedMsgIds.add(bubbleId);
                setTimeout(() => {
                    btn.click();
                    updateStatus(`已自动点击「${hitKw}」· 已发 ${sentCount} 次`, 'running');
                }, 200);
                return;
            }
        }
    }

    function checkIncomingReplies() {
        if (!isRunning || !config.enableRules) return;

        const clickList = parseLines(config.clickKeywords);
        const ignoreList = parseLines(config.ignoreKeywords);
        const delayList = parseLines(config.delayKeywords);
        const stopList = parseLines(config.stopKeywords);

        const recent = getIncomingBubbles().slice(-5);

        for (const el of recent) {
            const id = getBubbleId(el);
            if (!id) continue;

            // 独立检测新消息中的内联选项按钮
            tryAutoClickButton(el, id, clickList);

            if (seenMsgIds.has(id)) continue;
            seenMsgIds.add(id);

            const text = (el.innerText || '').trim();
            if (!text) continue;

            const hitStop = stopList.find(kw => text.includes(kw));
            if (hitStop) {
                stopSending();
                updateStatus(`命中停止词「${hitStop}」，已停止（共 ${sentCount} 次）`, 'idle');
                return;
            }

            if (ignoreList.some(kw => text.includes(kw))) {
                continue;
            }

            if (delayList.some(kw => text.includes(kw))) {
                const waitSec = extractWaitSeconds(text);
                if (waitSec !== null && !isNaN(waitSec) && waitSec > 0) {
                    const totalSec = waitSec + (config.delayBuffer || 0);
                    const delayMs = Math.ceil(totalSec * 1000);
                    scheduleNext(delayMs);
                    updateStatus(`限流延迟 ${totalSec.toFixed(1)}s 后继续 · 已发 ${sentCount} 次`, 'waiting');
                }
            }
        }
    }

    // 4. 发送与调度
    function sendMessage(text) {
        const inputBox = getInputBox();
        if (!inputBox) {
            updateStatus('未找到输入框，请先打开聊天窗口', 'error');
            return false;
        }

        inputBox.focus();
        inputBox.textContent = text;
        inputBox.dispatchEvent(new Event('input', { bubbles: true }));

        setTimeout(() => {
            const sendBtn = getSendButton();
            if (sendBtn) {
                sendBtn.click();
            } else {
                const enterEvent = new KeyboardEvent('keydown', {
                    key: 'Enter',
                    code: 'Enter',
                    keyCode: 13,
                    which: 13,
                    bubbles: true
                });
                inputBox.dispatchEvent(enterEvent);
            }

            sentCount++;
            if (isRunning) {
                updateStatus(`运行中 · 已发送 ${sentCount} 次`, 'running');
            }
        }, 150);

        return true;
    }

    function scheduleNext(delayMs) {
        if (timerId) {
            clearTimeout(timerId);
            timerId = null;
        }
        if (!isRunning) return;

        timerId = setTimeout(() => {
            if (!isRunning) return;
            sendMessage(currentMsg);
            scheduleNext(baseIntervalMs);
        }, delayMs);
    }

    // 5. 启动 / 停止控制
    function startSending() {
        saveConfig();
        const msg = config.msg.trim();
        const intervalSec = config.interval;

        if (!msg) {
            updateStatus('请先输入要发送的消息内容', 'error');
            return;
        }
        if (isNaN(intervalSec) || intervalSec < 1) {
            updateStatus('间隔时间请至少设置为 1 秒', 'error');
            return;
        }

        currentMsg = msg;
        baseIntervalMs = Math.round(intervalSec * 1000);
        sentCount = 0;
        isRunning = true;

        markExistingMessagesSeen();
        updateCtaButton(true);

        if (watchTimerId) clearInterval(watchTimerId);
        watchTimerId = setInterval(checkIncomingReplies, 300);

        sendMessage(currentMsg);
        scheduleNext(baseIntervalMs);
    }

    function stopSending() {
        isRunning = false;
        if (timerId) {
            clearTimeout(timerId);
            timerId = null;
        }
        if (watchTimerId) {
            clearInterval(watchTimerId);
            watchTimerId = null;
        }
        updateCtaButton(false);
        updateStatus(`已停止 · 共发送 ${sentCount} 次`, 'idle');
    }

    function updateCtaButton(running) {
        const btn = shadow.getElementById('tg-as-cta');
        if (!btn) return;
        btn.classList.toggle('running', running);
        btn.innerHTML = running
            ? `${ICONS.stop} <span>停止发送</span>`
            : `${ICONS.play} <span>开始发送</span>`;
    }

    function updateStatus(text, stateType = 'idle') {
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
            pillText.textContent = isRunning ? `发送中 · ${sentCount}` : 'TG 助手';
        }

        dots.forEach(dot => {
            if (!dot) return;
            dot.className = 'dot' + (stateType !== 'idle' ? ` ${stateType}` : '');
        });
    }

    // 6. 一键检查更新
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
        updateStatus('正在检查更新...', currentStateType);

        GM_xmlhttpRequest({
            method: 'GET',
            url: `${SCRIPT_RAW_URL}?t=${Date.now()}`,
            nocache: true,
            onload: (res) => {
                if (res.status !== 200) {
                    updateStatus(`检查更新失败 (HTTP ${res.status})`, 'error');
                    return;
                }
                const match = res.responseText.match(/\/\/\s*@version\s+([^\s]+)/);
                if (!match) {
                    updateStatus('未解析到远程版本号', 'error');
                    return;
                }
                const remoteVer = match[1].trim();
                if (isNewerVersion(remoteVer, currentVer)) {
                    updateStatus(`发现新版本 v${remoteVer}，正在打开安装页...`, 'running');
                    if (typeof GM_openInTab === 'function') {
                        GM_openInTab(SCRIPT_RAW_URL, { active: true, insert: true });
                    } else {
                        window.open(SCRIPT_RAW_URL, '_blank');
                    }
                } else {
                    updateStatus(`当前已是最新版本 (v${currentVer})`, currentStateType);
                }
            },
            onerror: () => {
                updateStatus('网络请求失败，请检查代理', 'error');
            }
        });
    }

    window.addEventListener('load', () => {
        setTimeout(createUI, 1500);
    });
})();
