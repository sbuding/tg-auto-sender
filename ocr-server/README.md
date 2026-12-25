# 本地算术验证码识别服务 (`ocr-server`)

配套 `tg-auto-sender.user.js` 使用的本地 Python HTTP 识别服务，默认监听 `127.0.0.1:8765`。

## 支持模式 (`config.json` 中的 `mode`)
- `hybrid`（默认）：本地 `ddddocr` + OpenCV 优先识别，未命中候选答案时自动回退 Gemini Vision API。
- `gemini_only`：直接调用 Gemini Vision API（`gemini-2.5-flash`），对高畸变/干扰线算术验证码准确率最高。
- `local_only`：纯本地离线识别，无需任何 API Key。

## Windows 一键启动
1. 安装 Python 3.9+（安装时勾选 Add Python to PATH）。
2. 双击运行 `启动识别服务.bat`（首次运行会自动复制生成 `config.json` 并安装依赖）。
3. 如使用 `hybrid` 或 `gemini_only` 模式，打开 `config.json` 填入 `gemini_api_key`（如需代理可填写 `gemini_proxy`，例如本地代理地址与端口）。
4. 回到 Telegram Web 油猴面板，在设置中点击 **测试本地 OCR 连接**，显示连接成功即可。

## 接口说明
- `GET /health`：返回服务状态、当前模式、已加载模型及 OpenCV 就绪状态。
- `POST /solve`：接收 `{"image": "<base64>", "options": ["12", "15"]}`，返回 `{"ok": true, "answer": "15", "expr": "7+8", "ms": 120, "source": "local|gemini"}`。
