<div align="center">

# 🚀 Telegram 消息助手 (`tg-auto-sender`)

**Liquid Glass 液态玻璃风格的 Telegram Web (K / A) 自动化油猴脚本**

多目标高精度定时发送 · 自定义逐条队列 · 智能规则引擎 · 本地 OCR 算术 / 表情验证 · 实时存本地 · 每日自动签到

<p>
  <a href="https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js">
    <img src="https://img.shields.io/badge/⚡_一键安装脚本-v3.0.1-0088cc?style=for-the-badge&logo=tampermonkey&logoColor=white" alt="一键安装脚本" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Version-3.0.1-blue?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/Telegram_Web-K_%26_A-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram Web K & A" />
  <img src="https://img.shields.io/badge/License-MIT-green?style=flat-square" alt="License" />
  <a href="https://github.com/sbuding/tg-auto-sender/releases">
    <img src="https://img.shields.io/github/v/release/sbuding/tg-auto-sender?style=flat-square&label=Release" alt="Release" />
  </a>
  <a href="https://github.com/sbuding/tg-auto-sender/stargazers">
    <img src="https://img.shields.io/github/stars/sbuding/tg-auto-sender?style=flat-square" alt="Stars" />
  </a>
</p>

</div>

---

## ✨ 核心特性

| 模块 | 功能亮点 |
| :--- | :--- |
| **🎨 Liquid Glass 悬浮面板** | 采用 Shadow DOM 样式隔离，支持深浅主题切换、自由拖拽定位与一键折叠展开，不干扰原版页面 |
| **⏱️ 多目标高精度定时发送** | 内置 Web Worker 后台高精度计时器，支持多聊天目标独立配置、随机抖动（Jitter）、次数/时长上限与草稿保护 |
| **📋 自定义逐条队列与预设** | 支持逐条推进发送、循环队列、关键字触发切换下一条，以及常用消息预设快速调用 |
| **⚙️ 回复监听与规则引擎** | 实时监听新消息气泡，支持正则与大小写敏感匹配、多步按钮点击链、延迟缓冲、自动回复、忽略/停止关键字 |
| **🔐 双重自动验证** | 支持对接本地 OCR 服务自动解图片算术验证码（支持失败自动暂停），以及标准/自定义表情一致验证 |
| **💾 排队回执实时存本地** | 最多缓存 1000 条记录，支持绑定本地文件实时追加写入，支持 TXT / CSV 格式化保存 |
| **📅 每日自动签到** | 独立签到机器人列表，定时执行签到指令与按钮点击，自动记录当日状态与回复摘要 |
| **🔄 配置备份与一键更新** | 支持 JSON 配置文件导入/导出，内置 GitHub 版本检测与一键更新 |

---

## 🚀 快速开始

### 1. 安装脚本管理器
在 Chrome / Edge / Firefox 浏览器中安装任意一款用户脚本管理器（推荐 **Tampermonkey** 或 **Violentmonkey**）：
- [Tampermonkey（油猴）](https://www.tampermonkey.net/)
- [Violentmonkey（暴力猴）](https://violentmonkey.github.io/)

### 2. 一键安装脚本
点击下方链接，在弹出的脚本管理器页面点击 **「安装」** 即可：

👉 **[点此一键安装 Telegram 消息助手 v3.0.2](https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js)**

### 3. 开始使用
1. 打开 [Telegram Web K](https://web.telegram.org/k/) 或 [Telegram Web A](https://web.telegram.org/a/) 并登录账号。
2. 页面将自动加载 **Liquid Glass 悬浮面板**，可自由拖动或折叠。
3. 添加目标聊天、设置发送内容/队列与间隔参数，点击启动即可运行。

---

## 🛠️ 进阶功能说明

<details>
<summary><b>1. 本地 OCR 图片算术验证接口（可选）</b></summary>

脚本内置本地 OCR 识别对接能力，默认请求地址为 `http://127.0.0.1:8765/solve`（可在面板通用设置中自定义 `ocrUrl`），并提供 `/health` 接口用于一键连通性检测。

- 触发方式：在目标任务的规则设置中配置 **算术验证关键字**、等待时间（默认 `2.5s`）以及 **失败自动暂停** 开关。
- 识别流程：脚本自动抓取验证码图片并转为 Base64 发送至本地识别服务，获取结果后自动匹配对应选项。

</details>

<details>
<summary><b>2. 规则引擎与多步按钮链</b></summary>

每个聊天目标均可独立启用规则引擎，支持以下自动化动作：
- **多步按钮链**：按关键字自动点击机器人返回的 Inline 按钮。
- **延迟等待与缓冲**：自动提取消息中的等待秒数并叠加缓冲时间（默认 `0.3s`）。
- **队列推进与回执保存**：匹配指定关键字时自动推进队列下一条，或将回执内容实时写入本地绑定文件。
- **自动回复 / 忽略 / 停止**：遇到风控或结束提示时自动停止任务并触发系统通知与提示音。

</details>

<details>
<summary><b>3. 配置导入 / 导出与更新</b></summary>

- **配置备份**：在面板中一键导出完整配置为 `tg-assistant-config-YYYY-MM-DD.json`，换设备或重装浏览器后可直接导入恢复。
- **一键更新**：面板内置更新检查，自动对比 GitHub 最新版本并拉起油猴更新。

</details>

---

## 📝 更新日志

完整更新历史请参阅 [CHANGELOG.md](./CHANGELOG.md) 或前往 [Releases 页面](https://github.com/sbuding/tg-auto-sender/releases)。

### `v3.0.1`
- 修复导出下载时的临时 URL 释放时机问题，提升导出稳定性。
- 完善 Liquid Glass 液态玻璃悬浮面板交互、多目标调度、逐条队列、本地 OCR/表情验证及每日签到功能。

---

## ❓ 常见问题

- **安装后页面没有出现悬浮面板？**
  请确认当前网址为 `https://web.telegram.org/k/` 或 `https://web.telegram.org/a/`，并检查油猴扩展中脚本是否处于启用状态，刷新页面即可。
- **浏览器后台运行会被限频吗？**
  脚本内置 Web Worker 独立计时器，能有效缓解浏览器切后台后的定时器休眠问题；但仍建议保持标签页处于打开状态。
- **配置数据保存在哪里？**
  所有配置均通过油猴本地存储（`GM_setValue`）保存在你的浏览器本地，不会上传至任何第三方服务器。

---

## ⚠️ 免责声明

本项目仅供学习交流与个人效率提升使用，请合理设置发送频率与随机抖动，遵守 Telegram 服务条款。因滥用或违规使用导致账号受限等后果由使用者自行承担。

## 📄 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
