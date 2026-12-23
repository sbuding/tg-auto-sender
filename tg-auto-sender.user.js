// ==UserScript==
// @name         Telegram 定时重复发送消息助手
// @namespace    https://github.com/sbuding/tg-auto-sender
// @version      1.0.0
// @description  在 Telegram Web (K/A版) 当前聊天窗口中按固定频率发送重复消息，支持一键检查更新
// @author       sbuding
// @match        https://web.telegram.org/k/*
// @match        https://web.telegram.org/a/*
// @updateURL    https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @downloadURL  https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @connect      raw.githubusercontent.com
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js';

    let timerId = null;
    let sentCount = 0;

    // 1. 创建悬浮控制面板
    function createUI() {
        if (document.getElementById('tg-auto-sender-panel')) return;

        const currentVer = (typeof GM_info !== 'undefined' && GM_info.script) ? GM_info.script.version : '1.0.0';

        const panel = document.createElement('div');
        panel.id = 'tg-auto-sender-panel';
        panel.style.cssText = `
            position: fixed;
            bottom: 80px;
            right: 20px;
            width: 268px;
            background: #212121;
            color: #ffffff;
            border: 1px solid #3d3d3d;
            border-radius: 10px;
            padding: 12px;
            z-index: 99999;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            font-size: 13px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.4);
        `;

        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; font-weight:bold;">
                <span>TG 定时发送器 <span style="font-size:11px; color:#888; font-weight:normal;">v${currentVer}</span></span>
                <div style="display:flex; align-items:center; gap:6px;">
                    <button id="tg-as-update" title="检查更新" style="background:none; border:none; color:#3390ec; cursor:pointer; font-size:12px; padding:0;">更新</button>
                    <button id="tg-as-toggle-min" title="折叠/展开" style="background:none; border:none; color:#aaa; cursor:pointer; font-size:14px; padding:0 2px;">—</button>
                </div>
            </div>
            <div id="tg-as-body">
                <textarea id="tg-as-msg" rows="3" placeholder="输入要重复发送的消息..." style="width:100%; box-sizing:border-box; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:6px; padding:6px; resize:vertical; margin-bottom:8px; font-family:inherit; font-size:13px;"></textarea>
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:10px;">
                    <label for="tg-as-interval">间隔(秒):</label>
                    <input id="tg-as-interval" type="number" min="5" value="60" style="width:70px; background:#2c2c2c; color:#fff; border:1px solid #444; border-radius:4px; padding:4px;">
                </div>
                <div style="display:flex; gap:8px; margin-bottom:8px;">
                    <button id="tg-as-start" style="flex:1; background:#3390ec; color:#fff; border:none; border-radius:6px; padding:6px; cursor:pointer; font-weight:bold;">开始发送</button>
                    <button id="tg-as-stop" disabled style="flex:1; background:#555; color:#ccc; border:none; border-radius:6px; padding:6px; cursor:not-allowed;">停止</button>
                </div>
                <div id="tg-as-status" style="font-size:12px; color:#aaa; line-height:1.4;">状态：未运行（已发送 0 次）</div>
            </div>
        `;

        document.body.appendChild(panel);

        // 折叠/展开逻辑
        const toggleBtn = document.getElementById('tg-as-toggle-min');
        const bodyDiv = document.getElementById('tg-as-body');
        toggleBtn.addEventListener('click', () => {
            const isHidden = bodyDiv.style.display === 'none';
            bodyDiv.style.display = isHidden ? 'block' : 'none';
            toggleBtn.textContent = isHidden ? '—' : '+';
        });

        document.getElementById('tg-as-update').addEventListener('click', checkUpdate);
        document.getElementById('tg-as-start').addEventListener('click', startSending);
        document.getElementById('tg-as-stop').addEventListener('click', stopSending);
    }

    // 2. 获取当前版本的输入框和发送按钮
    function getInputBox() {
        return document.querySelector('.input-message-input[contenteditable="true"]') ||
               document.querySelector('#editable-message-text');
    }

    function getSendButton() {
        return document.querySelector('button.btn-send') ||
               document.querySelector('button.send') ||
               document.querySelector('button[title="Send Message"]');
    }

    // 3. 执行单次发送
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
            updateStatus(`运行中（已发送 ${sentCount} 次）`, '#4caf50');
        }, 150);

        return true;
    }

    // 4. 启动与停止控制
    function startSending() {
        const msg = document.getElementById('tg-as-msg').value.trim();
        const intervalSec = parseInt(document.getElementById('tg-as-interval').value, 10);

        if (!msg) {
            alert('请先输入要发送的消息内容！');
            return;
        }
        if (isNaN(intervalSec) || intervalSec < 5) {
            alert('为避免触发风控，间隔时间请至少设置为 5 秒！');
            return;
        }

        sentCount = 0;
        toggleButtons(true);

        sendMessage(msg);
        timerId = setInterval(() => {
            sendMessage(msg);
        }, intervalSec * 1000);
    }

    function stopSending() {
        if (timerId) {
            clearInterval(timerId);
            timerId = null;
        }
        toggleButtons(false);
        updateStatus(`已停止（共发送 ${sentCount} 次）`, '#aaa');
    }

    function toggleButtons(isRunning) {
        const startBtn = document.getElementById('tg-as-start');
        const stopBtn = document.getElementById('tg-as-stop');

        startBtn.disabled = isRunning;
        startBtn.style.background = isRunning ? '#555' : '#3390ec';
        startBtn.style.cursor = isRunning ? 'not-allowed' : 'pointer';

        stopBtn.disabled = !isRunning;
        stopBtn.style.background = isRunning ? '#e53935' : '#555';
        stopBtn.style.color = isRunning ? '#fff' : '#ccc';
        stopBtn.style.cursor = isRunning ? 'pointer' : 'not-allowed';
    }

    function updateStatus(text, color) {
        const statusEl = document.getElementById('tg-as-status');
        if (statusEl) {
            statusEl.textContent = `状态：${text}`;
            statusEl.style.color = color || '#aaa';
        }
    }

    // 5. 一键检查更新逻辑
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
                    updateStatus(`发现新版本 v${remoteVer}，正在拉起更新...`, '#4caf50');
                    window.open(`${SCRIPT_RAW_URL}?t=${Date.now()}`, '_blank');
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
