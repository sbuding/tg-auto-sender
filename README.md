<div align="center">

# 🚀 Telegram 消息助手 (`tg-auto-sender`)

**Liquid Glass 液态玻璃风格的 Telegram Web (K / A) 自动化油猴脚本 + 本地 Python 验证码识别服务**

多目标高精度定时发送 · 自定义逐条队列 · 智能规则引擎 · 本地 OCR / Gemini Vision 算术验证 · 表情一致验证 · 实时存本地 · 每日自动签到

<p>
  <a href="https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js">
    <img src="https://img.shields.io/badge/⚡_一键安装脚本-v3.0.2-0088cc?style=for-the-badge&logo=tampermonkey&logoColor=white" alt="一键安装脚本" />
  </a>
</p>

<p>
  <img src="https://img.shields.io/badge/Version-3.0.2-blue?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/Telegram_Web-K_%26_A-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram Web K & A" />
  <img src="https://img.shields.io/badge/Python-3.9%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.9+" />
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
| **🔐 双重自动验证** | 内置配套本地 Python 识别服务（支持 `ddddocr` + OpenCV 离线识别与 Gemini Vision 视觉回退），以及标准/自定义表情一致验证 |
| **💾 排队回执实时存本地** | 最多缓存 1000 条记录，支持绑定本地文件实时追加写入，支持 TXT / CSV 格式化保存 |
| **📅 每日自动签到** | 独立签到机器人列表，定时执行签到指令与按钮点击，自动记录当日状态与回复摘要 |
| **🔄 配置备份与自动迭代** | 支持 JSON 配置文件导入/导出，内置 GitHub 一键更新与 Actions 自动发版流水线 |

---

## 📁 项目结构

```text
tg-auto-sender/
├── tg-auto-sender.user.js          # 油猴核心脚本（支持 Telegram Web K & A）
├── ocr-server/                     # 配套本地 Python 算术验证码识别服务
│   ├── captcha_server.py           # 本地 HTTP 识别服务（支持 hybrid / gemini_only / local_only）
│   ├── 启动识别服务.bat              # Windows 一键安装依赖并启动脚本
│   ├── config.example.json         # 配置文件模板（首次启动自动生成 config.json）
│   ├── requirements.txt            # Python 依赖清单
│   └── README.md                   # 本地识别服务详细文档
├── .github/workflows/
│   └── auto-release.yml            # GitHub Actions 自动校验语法、同步版本并发布 Release
├── CHANGELOG.md                    # 完整版本更新日志
└── LICENSE                         # MIT 开源协议
```

---

## 🚀 快速开始

### 1. 安装油猴脚本
1. 在 Chrome / Edge / Firefox 中安装 [Tampermonkey（油猴）](https://www.tampermonkey.net/) 或 [Violentmonkey（暴力猴）](https://violentmonkey.github.io/)。
2. 点击下方链接一键安装：
   👉 **[点此一键安装 Telegram 消息助手 v3.0.2](https://raw.githubusercontent.com/sbuding/tg-auto-sender/main/tg-auto-sender.user.js)**
3. 打开 [Telegram Web K](https://web.telegram.org/k/) 或 [Telegram Web A](https://web.telegram.org/a/)，页面自动加载悬浮面板即可使用。

### 2. 部署本地 Python 验证码识别服务（可选）
如果你需要自动识别机器人发送的**图片算术验证码**，可使用仓库内置的 [`ocr-server/`](./ocr-server) 服务：

1. 安装 **Python 3.9+**（Windows 安装时请勾选 `Add Python to PATH`）。
2. 下载本仓库并进入 `ocr-server/` 目录，双击运行 **`启动识别服务.bat`**（首次运行会自动生成 `config.json` 并安装 `ddddocr` / `opencv-python-headless` 等依赖）。
3. 按需编辑 `ocr-server/config.json` 选择识别模式（`config.json` 已加入 `.gitignore`，不会误上传 API Key）：
   - `hybrid`（默认）：本地 `ddddocr` + OpenCV 优先，未命中候选答案时自动回退 `gemini-2.5-flash` 视觉模型。
   - `gemini_only`：直接调用 Gemini Vision API，适合高畸变/干扰线验证码。
   - `local_only`：纯本地离线识别，无需任何 API Key。
4. 回到 Telegram Web 油猴面板，在通用设置中点击 **测试本地 OCR 连接**，提示就绪即可使用。

更多接口详情请参阅 [ocr-server/README.md](./ocr-server/README.md)。

---

## 🛠️ 进阶功能说明

<details>
<summary><b>1. 规则引擎与多步按钮链</b></summary>

每个聊天目标均可独立启用规则引擎，支持以下自动化动作：
- **多步按钮链**：按关键字自动点击机器人返回的 Inline 按钮。
- **延迟等待与缓冲**：自动提取消息中的等待秒数并叠加缓冲时间（默认 `0.3s`）。
- **队列推进与回执保存**：匹配指定关键字时自动推进队列下一条，或将回执内容实时写入本地绑定文件。
- **自动回复 / 忽略 / 停止**：遇到风控或结束提示时自动停止任务并触发系统通知与提示音。

</details>

<details>
<summary><b>2. 配置导入 / 导出与一键更新</b></summary>

- **配置备份**：在面板中一键导出完整配置为 `tg-assistant-config-YYYY-MM-DD.json`，换设备或重装浏览器后可直接导入恢复。
- **一键更新**：面板内置更新检查，自动对比 GitHub 最新版本并拉起油猴更新。

</details>

---

## 📝 更新日志

完整更新历史请参阅 [CHANGELOG.md](./CHANGELOG.md) 或前往 [Releases 页面](https://github.com/sbuding/tg-auto-sender/releases)。

### `v3.0.2`
- **新增配套本地 Python 识别服务（`ocr-server/`）**：内置 `captcha_server.py`、`启动识别服务.bat`、`config.example.json`、`requirements.txt` 与部署文档，支持 `hybrid` / `gemini_only` / `local_only` 三种模式。
- **修复油猴脚本元数据块标记**：补全标准 `// ==UserScript==` / `// ==/UserScript==` 标记与 `@homepageURL` / `@license MIT`，确保一键安装与自动更新正常生效。
- **增强稳定性与容错**：修复页面已加载时悬浮面板初始化时机、为自动更新增加超时回退与判空保护、为 OCR 异步验证补全异常捕获并将超时放宽至 20s、修复 Web Worker 异常降级时的资源清理。
- **上线 GitHub Actions 自动迭代流水线**：提交新版本自动执行语法校验、同步 README 版本号并提取 `CHANGELOG.md` 发布正式 Release。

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
