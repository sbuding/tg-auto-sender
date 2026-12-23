// ==UserScript==
// @name         Telegram 定时重复发送消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      1.0.4
// @description  在 Telegram Web (K/A版) 当前聊天窗口中按固定频率发送重复消息，支持自定义回复检测规则与一键检查更新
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
        delayKeywords: '您发送消息过快',
        delayBuffer: 0.3,
        ignoreKeywords: '当前验证队列已满',
        stopKeywords: ''
    };

    let config = loadConfig();
    let timerId = null;
    let watchTimerId = null;
    let isRunning = false;
    let sentCount = 0;
    let currentMsg = '';
    let baseIntervalMs = 5000;
    const seenMsgIds = new Set();

    function loadConfig() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) return Object.assign({}, DEFAULT_CONFIG, JSON.parse(raw));
        } catch (e) {}
        return Object.assign({}, DEFAULT_CONFIG);
    }

    function saveConfig() {
        const msgEl = document.getElementById('tg-as-msg');
        const intervalEl = document.getElementById('tg-as-interval');
        const delayKwEl = document.getElementById('tg-as-delay-kw');
        const delayBufEl = document.getElementById('tg-as-delay-buf');
        const ignoreKwEl = document.getElementById('tg-as-ignore-kw');
        const stopKwEl = document.getElementById('tg-as-stop-kw');

        if (!msgEl) return;

        config = {
            msg: msgEl.value,
            interval: parseFloat(intervalEl.value) || 5,
            enableRules: !!config.enableRules,
            delayKeywords: delayKwEl.value,
            delayBuffer: isNaN(parseFloat(delayBufEl.value)) ? 0.3 : parseFloat(delayBufEl.value),
            ignoreKeywords: ignoreKwEl.value,
            stopKeywords: stopKwEl.value
        };

        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
        } catch (e) {}
    }

    function renderRuleToggleBtn() {
        const btn = document.getElementById('tg-as-enable-rules');
        if (!btn) return;
        if (config.enableRules) {
            btn.textContent = '规则: 开';
            btn.style.background = '#2e7d32';
            btn.style.color = '#ffffff';
            btn.style.borderColor = '#4caf50';
        } else {
            btn.textContent = '规则: 关';
            btn.style.background = '#3a3a3a';
            btn.style.color = '#aaaaaa';
            btn.style.borderColor = '#555555';
        }
    }

    function parseLines(str) {
        return (str || '')
            .split('\n')
            .map(s => s.trim())
            .filter(Boolean);
    }

    // 1. 创建悬浮控制面板
    function createUI() {
        if (document.getElementById('tg-auto-sender-panel')) return;

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '1.0.4';

        const panel = document.createElement('div');
        panel.id = 'tg-auto-sender-panel';
        panel.style.cssText = `
            position: fixed;
            bottom: 80px;
            right: 20px;
            width: 280px;
            background: #212121;
            color: #ffffff;
            border: 1px solid #3d3d3d;
            border-radius: 10px;
            padding: 12px;
            z-index: 99999;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 13px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.45);
        `;

        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; font-weight:bold;">
                <span>TG 定时发送器 <span style="font-size:11px; color:#888; font-weight:normal;">v${currentVer}</span></span>
                <div style="display:flex; align-items:center; gap:8px;">
                    <button id="tg-as-toggle-settings" type="button" title="回复规则设置" style="background:none; border:none; color:#bbb; cursor:pointer; font-size:12px; padding:0;">规则</button>
                    <button id="tg-as-update" type="button" title="检查更新" style="background:none; border:none; color:#3390ec; cursor:pointer; font-size:12px; padding:0;">更新</button>
                    <button id="tg-as-toggle-min" type="button" title="折叠/展开" style="background:none; border:none; color:#aaa; cursor:pointer; font-size:14px; padding:0 2px;">—</button>
                </div>
            </div>

            <div id="tg-as-body">
                <textarea id="tg-as-msg" rows="3" placeholder="输入要重复发送的消息..." style="width:100%; box-sizing:border-box; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:6px; padding:6px; resize:vertical; margin-bottom:8px; font-family:inherit; font-size:12px;"></textarea>

                <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
                    <div style="display:flex; align-items:center; gap:6px;">
                        <label for="tg-as-interval">间隔(秒):</label>
                        <input id="tg-as-interval" type="number" min="1" step="0.5" style="width:64px; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:3px 5px;">
                    </div>
                    <button id="tg-as-enable-rules" type="button" style="border:1px solid #4caf50; border-radius:4px; padding:3px 8px; font-size:12px; cursor:pointer; line-height:1.2;"></button>
                </div>

                <!-- 可折叠的自定义回复规则区 -->
                <div id="tg-as-settings-box" style="display:none; background:#1a1a1a; border:1px solid #383838; border-radius:6px; padding:8px; margin-bottom:8px; font-size:12px;">
                    <div style="margin-bottom:6px;">
                        <div style="color:#ff9800; margin-bottom:3px;">智能延迟关键词（每行一个，自动提取秒/分）</div>
                        <textarea id="tg-as-delay-kw" rows="2" placeholder="例如：您发送消息过快" style="width:100%; box-sizing:border-box; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:4px; font-size:12px; resize:vertical;"></textarea>
                        <div style="display:flex; align-items:center; gap:6px; margin-top:4px; color:#bbb;">
                            <label for="tg-as-delay-buf">额外缓冲(秒):</label>
                            <input id="tg-as-delay-buf" type="number" min="0" step="0.1" style="width:56px; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:2px 4px;">
                        </div>
                    </div>

                    <div style="margin-bottom:6px;">
                        <div style="color:#aaa; margin-bottom:3px;">无视关键词（每行一个，匹配后继续发）</div>
                        <textarea id="tg-as-ignore-kw" rows="2" placeholder="例如：当前验证队列已满" style="width:100%; box-sizing:border-box; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:4px; font-size:12px; resize:vertical;"></textarea>
                    </div>

                    <div>
                        <div style="color:#4caf50; margin-bottom:3px;">自动停止关键词（每行一个，留空不启用）</div>
                        <textarea id="tg-as-stop-kw" rows="2" placeholder="例如：验证成功" style="width:100%; box-sizing:border-box; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:4px; font-size:12px; resize:vertical;"></textarea>
                    </div>
                </div>

                <div style="display:flex; gap:8px; margin-bottom:8px;">
                    <button id="tg-as-start" type="button" style="flex:1; background:#3390ec; color:#fff; border:none; border-radius:6px; padding:6px; cursor:pointer; font-weight:bold;">开始发送</button>
                    <button id="tg-as-stop" type="button" disabled style="flex:1; background:#555; color:#ccc; border:none; border-radius:6px; padding:6px; cursor:not-allowed;">停止</button>
                </div>
                <div id="tg-as-status" style="font-size:12px; color:#aaa; line-height:1.4;">状态：未运行（已发送 0 次）</div>
            </div>
        `;

        document.body.appendChild(panel);

        document.getElementById('tg-as-msg').value = config.msg;
        document.getElementById('tg-as-interval').value = config.interval;
        document.getElementById('tg-as-delay-kw').value = config.delayKeywords;
        document.getElementById('tg-as-delay-buf').value = config.delayBuffer;
        document.getElementById('tg-as-ignore-kw').value = config.ignoreKeywords;
        document.getElementById('tg-as-stop-kw').value = config.stopKeywords;
        renderRuleToggleBtn();

        ['tg-as-msg', 'tg-as-interval', 'tg-as-delay-kw', 'tg-as-delay-buf', 'tg-as-ignore-kw', 'tg-as-stop-kw']
            .forEach(id => {
                document.getElementById(id).addEventListener('change', saveConfig);
                document.getElementById(id).addEventListener('input', saveConfig);
            });

        document.getElementById('tg-as-enable-rules').addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            config.enableRules = !config.enableRules;
            renderRuleToggleBtn();
            saveConfig();
        });

        const toggleBtn = document.getElementById('tg-as-toggle-min');
        const bodyDiv = document.getElementById('tg-as-body');
        toggleBtn.addEventListener('click', () => {
            const isHidden = bodyDiv.style.display === 'none';
            bodyDiv.style.display = isHidden ? 'block' : 'none';
            toggleBtn.textContent = isHidden ? '—' : '+';
        });

        const settingsBtn = document.getElementById('tg-as-toggle-settings');
        const settingsBox = document.getElementById('tg-as-settings-box');
        settingsBtn.addEventListener('click', () => {
            const isHidden = settingsBox.style.display === 'none';
            settingsBox.style.display = isHidden ? 'block' : 'none';
            settingsBtn.style.color = isHidden ? '#3390ec' : '#bbb';
        });

        document.getElementById('tg-as-update').addEventListener('click', checkUpdate);
        document.getElementById('tg-as-start').addEventListener('click', startSending);
        document.getElementById('tg-as-stop').addEventListener('click', stopSending);
    }

    // 2. 获取输入框、发送按钮和接收到的消息气泡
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

    // 3. 监听机器人回复逻辑（按自定义规则处理）
    function markExistingMessagesSeen() {
        seenMsgIds.clear();
        getIncomingBubbles().forEach(el => {
            const id = getBubbleId(el);
            if (id) seenMsgIds.add(id);
        });
    }

    function extractWaitSeconds(text) {
        const secMatch = text.match(/([\d.]+)\s*(?:秒|s|sec)/i);
        if (secMatch) return parseFloat(secMatch[1]);

        const minMatch = text.match(/([\d.]+)\s*(?:分钟|分|min)/i);
        if (minMatch) return parseFloat(minMatch[1]) * 60;

        return null;
    }

    function checkIncomingReplies() {
        if (!isRunning || !config.enableRules) return;

        const ignoreList = parseLines(config.ignoreKeywords);
        const delayList = parseLines(config.delayKeywords);
        const stopList = parseLines(config.stopKeywords);

        const recent = getIncomingBubbles().slice(-5);

        for (const el of recent) {
            const id = getBubbleId(el);
            if (!id || seenMsgIds.has(id)) continue;
            seenMsgIds.add(id);

            const text = (el.innerText || '').trim();
            if (!text) continue;

            const hitStop = stopList.find(kw => text.includes(kw));
            if (hitStop) {
                stopSending();
                updateStatus(`命中停止词「${hitStop}」，已自动停止（共发 ${sentCount} 次）`, '#4caf50');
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
                    updateStatus(`命中延迟规则，等待 ${totalSec.toFixed(1)} 秒后继续（已发 ${sentCount} 次）`, '#ff9800');
                }
            }
        }
    }

    // 4. 执行单次发送与动态调度
    function sendMessage(text) {
        const inputBox = getInputBox();
        if (!inputBox) {
            updateStatus('未找到输入框，请先打开一个聊天窗口！', '#ff6b6b');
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
                updateStatus(`运行中（已发送 ${sentCount} 次）`, '#4caf50');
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

    // 5. 启动与停止控制
    function startSending() {
        saveConfig();
        const msg = config.msg.trim();
        const intervalSec = config.interval;

        if (!msg) {
            alert('请先输入要发送的消息内容！');
            return;
        }
        if (isNaN(intervalSec) || intervalSec < 1) {
            alert('间隔时间请至少设置为 1 秒！');
            return;
        }

        currentMsg = msg;
        baseIntervalMs = Math.round(intervalSec * 1000);
        sentCount = 0;
        isRunning = true;

        markExistingMessagesSeen();
        toggleButtons(true);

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
        toggleButtons(false);
        updateStatus(`已停止（共发送 ${sentCount} 次）`, '#aaa');
    }

    function toggleButtons(running) {
        const startBtn = document.getElementById('tg-as-start');
        const stopBtn = document.getElementById('tg-as-stop');

        startBtn.disabled = running;
        startBtn.style.background = running ? '#555' : '#3390ec';
        startBtn.style.cursor = running ? 'not-allowed' : 'pointer';

        stopBtn.disabled = !running;
        stopBtn.style.background = running ? '#e53935' : '#555';
        stopBtn.style.color = running ? '#fff' : '#ccc';
        stopBtn.style.cursor = running ? 'pointer' : 'not-allowed';
    }

    function updateStatus(text, color) {
        const statusEl = document.getElementById('tg-as-status');
        if (statusEl) {
            statusEl.textContent = `状态：${text}`;
            statusEl.style.color = color || '#aaa';
        }
    }

    // 6. 一键检查更新逻辑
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
        updateStatus('正在检查更新...', '#3390ec');

        GM_xmlhttpRequest({
            method: 'GET',
            url: `${SCRIPT_RAW_URL}?t=${Date.now()}`,
            nocache: true,
            onload: (res) => {
                if (res.status !== 200) {
                    updateStatus(`检查更新失败 (HTTP ${res.status})`, '#ff6b6b');
                    return;
                }
                const match = res.responseText.match(/\/\/\s*@version\s+([^\s]+)/);
                if (!match) {
                    updateStatus('未解析到远程版本号', '#ff6b6b');
                    return;
                }
                const remoteVer = match[1].trim();
                if (isNewerVersion(remoteVer, currentVer)) {
                    updateStatus(`发现新版本 v${remoteVer}，正在打开安装页...`, '#4caf50');
                    if (typeof GM_openInTab === 'function') {
                        GM_openInTab(SCRIPT_RAW_URL, { active: true, insert: true });
                    } else {
                        window.open(SCRIPT_RAW_URL, '_blank');
                    }
                } else {
                    updateStatus(`当前已是最新版本 (v${currentVer})`, '#aaa');
                }
            },
            onerror: () => {
                updateStatus('网络请求失败（请检查代理或仓库公开状态）', '#ff6b6b');
            }
        });
    }

    window.addEventListener('load', () => {
        setTimeout(createUI, 1500);
    });
})();
