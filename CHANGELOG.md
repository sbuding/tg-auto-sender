# Changelog

All notable changes to **Telegram 消息助手 (`tg-auto-sender`)** will be documented in this file.

## [v3.0.2] - 2026-12-25

### ✨ 新增功能
- **配套本地 Python 验证码识别服务（`ocr-server/`）**：
  - 新增 `captcha_server.py`（默认监听 `127.0.0.1:8765`，提供 `GET /health` 与 `POST /solve` 接口），支持 `hybrid`（本地 `ddddocr` + OpenCV 优先，未命中自动回退 `gemini-2.5-flash`）、`gemini_only`（纯 Gemini Vision）和 `local_only`（纯离线识别）三种模式。
  - 新增 Windows 一键启动脚本 `启动识别服务.bat`（自动生成 `config.json` 并安装依赖）、`config.example.json` 模板、`requirements.txt`、`ocr-server/README.md` 与 `.gitignore`（保护本地 API Key 不泄露）。
- **GitHub Actions 自动迭代发布流水线（`.github/workflows/auto-release.yml`）**：
  - 推送更新时自动执行 JS / Python 语法校验、自动同步 `README.md` 版本号徽章，并自动从 `CHANGELOG.md` 提取详细中文更新说明发布最新 Release。

### 🐛 修复与优化
- **修复油猴脚本元数据块标记（关键修复）**：补全标准 `// ==UserScript==` 与 `// ==/UserScript==` 标记，并补充 `@homepageURL`、`@license MIT`，确保一键安装与油猴自动更新正常触发。
- **修复悬浮面板初始化时机**：兼容 `document.readyState === 'complete'`，避免页面已加载完成时 `load` 事件不触发导致面板未挂载。
- **增强自动更新稳定性**：为 GitHub API（`8s`）与 Raw（`10s`）检查更新请求增加超时回退机制，并对更新按钮节点增加空值保护。
- **增强本地 OCR 算术验证容错**：为 `tryAutoMathVerify` 异步识别流程补充 `catch` 异常捕获并联动失败暂停提示，同时将本地识别请求超时从 `10s` 放宽至 `20s` 以兼容视觉模型回退。
- **修复 Web Worker 异常资源清理**：在 `worker.onerror` 降级前主动调用 `worker.terminate()` 释放资源。

## [v3.0.1] - 2026-12

### Highlights
- **Liquid Glass 悬浮面板**：Shadow DOM 隔离 UI，支持深浅主题切换、自由拖拽与折叠展开。
- **多目标高精度定时发送**：Web Worker 后台计时器，支持多聊天目标切换、随机抖动、次数与时长上限及草稿保护。
- **自定义逐条队列与预设**：支持逐条推进、循环队列、关键字切换下一条与预设管理。
- **智能规则引擎**：支持正则/大小写匹配、多步按钮点击链、延迟缓冲、自动回复与忽略/停止关键字。
- **双重自动验证**：支持本地 OCR 图片算术验证（`/solve` & `/health`）与标准/自定义表情一致验证。
- **排队回执实时落盘**：最多缓存 1000 条记录，支持绑定本地文件实时追加及 TXT/CSV 导出。
- **每日自动签到**：支持多签到机器人定时任务与状态/回复摘要记录。
- **配置导入导出与一键更新**：支持 JSON 备份恢复与 GitHub 一键检查更新。

### Fixes
- 优化导出下载时的 URL 延迟释放逻辑，提升导出稳定性。
