#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Telegram 消息助手 (tg-auto-sender) 本地算术验证码识别服务
支持三种运行模式：hybrid | gemini_only | local_only
默认监听: 127.0.0.1:8765 (/health, /solve)
"""

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
CONFIG_PATH = BASE_DIR / "config.json"
GEMINI_API_BASE = "https://" + "generativelanguage.googleapis.com/v1beta/models"

DEFAULT_CONFIG = {
    "host": "127.0.0.1",
    "port": 8765,
    "mode": "hybrid",
    "gemini_api_key": "",
    "gemini_model": "gemini-2.5-flash",
    "gemini_proxy": "",
    "timeout_sec": 15,
}

try:
    import cv2
    import numpy as np
    HAS_OPENCV = True
except Exception:
    cv2 = None
    np = None
    HAS_OPENCV = False

OCR_ENGINES = []
try:
    import ddddocr
    try:
        OCR_ENGINES.append(("beta", ddddocr.DdddOcr(beta=True, show_ad=False)))
    except Exception:
        pass
    try:
        OCR_ENGINES.append(("std", ddddocr.DdddOcr(show_ad=False)))
    except Exception:
        pass
except Exception:
    pass


def load_config():
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                user_cfg = json.load(f)
            if isinstance(user_cfg, dict):
                cfg.update(user_cfg)
        except Exception as e:
            print(f"[WARN] 读取 config.json 失败，使用默认配置: {e}")
    return cfg


def strip_data_uri(b64_str: str):
    mime = "image/png"
    raw = (b64_str or "").strip()
    m = re.match(r"^data:([^;]+);base64,(.+)$", raw, re.DOTALL)
    if m:
        mime = m.group(1).strip()
        raw = m.group(2).strip()
    return mime, raw


def normalize_expr(text: str) -> str:
    s = (text or "").strip()
    rep = {
        "×": "*", "x": "*", "X": "*", "·": "*", "＊": "*",
        "÷": "/", "／": "/",
        "＋": "+", "－": "-", "—": "-", "–": "-",
        "＝": "=", "？": "", "?": "", " ": "",
        "o": "0", "O": "0", "l": "1", "I": "1",
    }
    for k, v in rep.items():
        s = s.replace(k, v)
    return s


def eval_simple_math(text: str):
    norm = normalize_expr(text)
    m = re.search(r"(\d{1,4})\s*([+\-*/])\s*(\d{1,4})", norm)
    if not m:
        return None, None
    a, op, b = int(m.group(1)), m.group(2), int(m.group(3))
    expr = f"{a}{op}{b}"
    if op == "+":
        ans = a + b
    elif op == "-":
        ans = a - b
    elif op == "*":
        ans = a * b
    elif op == "/":
        if b == 0 or a % b != 0:
            return expr, None
        ans = a // b
    else:
        return None, None
    return expr, str(ans)


def build_image_variants(img_bytes: bytes):
    variants = [img_bytes]
    if not HAS_OPENCV:
        return variants
    try:
        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return variants
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        up = cv2.resize(gray, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)
        _, otsu = cv2.threshold(up, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        inv = cv2.bitwise_not(otsu)
        blur = cv2.GaussianBlur(up, (3, 3), 0)
        _, otsu_blur = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        for mat in (up, otsu, inv, otsu_blur):
            ok, buf = cv2.imencode(".png", mat)
            if ok:
                variants.append(buf.tobytes())
    except Exception:
        pass
    return variants


def solve_local(img_bytes: bytes, options):
    if not OCR_ENGINES:
        return {"ok": False, "error": "未安装本地 ddddocr 引擎", "raw": []}
    raw_texts = []
    votes = {}
    opt_set = set(str(x).strip() for x in (options or []))
    for _, engine in OCR_ENGINES:
        for vbytes in build_image_variants(img_bytes):
            try:
                txt = (engine.classification(vbytes) or "").strip()
            except Exception:
                continue
            if txt and txt not in raw_texts:
                raw_texts.append(txt)
            expr, ans = eval_simple_math(txt)
            if ans is not None and (not opt_set or ans in opt_set):
                votes[ans] = (votes.get(ans, (0, expr))[0] + 1, expr)
    if votes:
        best_ans, (_, best_expr) = max(votes.items(), key=lambda kv: kv[1][0])
        return {"ok": True, "answer": best_ans, "expr": best_expr, "raw": raw_texts[:6], "source": "local"}
    return {"ok": False, "error": "本地 OCR 未匹配到有效候选答案", "raw": raw_texts[:6], "source": "local"}


def solve_gemini(mime: str, raw_b64: str, options, cfg):
    api_key = (cfg.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return {"ok": False, "error": "未配置 gemini_api_key", "raw": [], "source": "gemini"}
    model = (cfg.get("gemini_model") or "gemini-2.5-flash").strip()
    timeout_sec = int(cfg.get("timeout_sec") or 15)
    url = f"{GEMINI_API_BASE}/{model}:generateContent?key={api_key}"
    opt_hint = f"Candidate button options: {options}. " if options else ""
    prompt = (
        "Read the arithmetic math captcha in this image and compute the exact integer result. "
        + opt_hint
        + 'Return ONLY valid JSON with keys "expr" and "answer", e.g. {"expr": "12+5", "answer": "17"}.'
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}, {"inline_data": {"mime_type": mime, "data": raw_b64}}]}],
        "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
    }
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST",
    )
    proxy = (cfg.get("gemini_proxy") or "").strip()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy})) if proxy else urllib.request.build_opener()
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"Gemini HTTP {e.code}", "raw": [], "source": "gemini"}
    except Exception as e:
        return {"ok": False, "error": f"Gemini 请求失败: {e}", "raw": [], "source": "gemini"}
    try:
        text = body["candidates"][0]["content"]["parts"][0]["text"].strip()
        text_clean = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
        parsed = json.loads(text_clean)
        ans = str(parsed.get("answer", "")).strip()
        expr = str(parsed.get("expr", "")).strip()
        if not ans and expr:
            _, ans = eval_simple_math(expr)
        if ans:
            return {"ok": True, "answer": ans, "expr": expr, "raw": [text_clean], "source": "gemini"}
        return {"ok": False, "error": "Gemini 未返回有效答案", "raw": [text_clean], "source": "gemini"}
    except Exception as e:
        return {"ok": False, "error": f"Gemini 响应解析失败: {e}", "raw": [], "source": "gemini"}


class CaptchaHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print(f"[{time.strftime('%H:%M:%S')}] {fmt % args}")

    def _send_json(self, code: int, data: dict):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/health":
            cfg = load_config()
            mode = cfg.get("mode", "hybrid")
            has_key = bool((cfg.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY") or "").strip())
            engine_names = [name for name, _ in OCR_ENGINES]
            if has_key and mode in ("hybrid", "gemini_only"):
                engine_names.append(cfg.get("gemini_model", "gemini-2.5-flash"))
            self._send_json(200, {
                "ok": True, "mode": mode,
                "engines": "+".join(engine_names) if engine_names else "none",
                "opencv": HAS_OPENCV, "gemini_configured": has_key,
            })
            return
        self._send_json(404, {"ok": False, "error": "Not Found"})

    def do_POST(self):
        if self.path.split("?")[0] != "/solve":
            self._send_json(404, {"ok": False, "error": "Not Found"})
            return
        t0 = time.perf_counter()
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "请求体必须为合法 JSON"})
            return
        image_b64 = payload.get("image") or ""
        options = payload.get("options") or []
        if not image_b64:
            self._send_json(400, {"ok": False, "error": "缺少 image 字段"})
            return
        mime, raw_b64 = strip_data_uri(image_b64)
        try:
            img_bytes = base64.b64decode(raw_b64)
        except Exception:
            self._send_json(400, {"ok": False, "error": "Base64 解码失败"})
            return
        cfg = load_config()
        mode = (cfg.get("mode") or "hybrid").strip().lower()
        if mode == "gemini_only":
            res = solve_gemini(mime, raw_b64, options, cfg)
        elif mode == "local_only":
            res = solve_local(img_bytes, options)
        else:
            res = solve_local(img_bytes, options)
            if not res.get("ok"):
                g_res = solve_gemini(mime, raw_b64, options, cfg)
                if g_res.get("ok"):
                    res = g_res
                else:
                    res["error"] = f"{res.get('error', '')} | 回退失败: {g_res.get('error', '')}"
        res["ms"] = int((time.perf_counter() - t0) * 1000)
        self._send_json(200, res)


def main():
    cfg = load_config()
    host = cfg.get("host", "127.0.0.1")
    port = int(cfg.get("port", 8765))
    server = ThreadingHTTPServer((host, port), CaptchaHandler)
    print(f"TG 消息助手本地验证码识别服务已启动: {host}:{port} (mode={cfg.get('mode', 'hybrid')})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
