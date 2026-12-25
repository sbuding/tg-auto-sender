@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Telegram 消息助手 - 本地验证码识别服务

if not exist "config.json" (
    copy /Y "config.example.json" "config.json" >nul
    echo [提示] 已自动生成 config.json，如需使用 Gemini 视觉识别请编辑填入 gemini_api_key。
)

python -c "import ddddocr, cv2" >nul 2>&1
if errorlevel 1 (
    echo [提示] 检测到缺少依赖，正在安装 requirements.txt ...
    pip install -r requirements.txt
)

echo [启动] 正在启动本地验证码识别服务...
python captcha_server.py
pause
