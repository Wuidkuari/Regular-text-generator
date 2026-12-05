"""
正则文本生成器 — 本地桌面端入口 (PyWebView + Edge WebView2)

支持：
1. 直接加载编译后的单文件前端 dist/index.html（源码运行或 PyInstaller 打包 EXE 均可）
2. 可选传入 --dev 参数连接到本地 Vite 开发服务器 (http://localhost:5173)
3. 暴露原生 Windows 文件保存对话框给前端（下载按钮自动调用）
"""

from __future__ import annotations

import argparse
import ctypes
import sys
from pathlib import Path
import webview


def get_base_dir() -> Path:
    """Resolve asset base directory for both dev mode and PyInstaller onefile bundle."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent.parent


class DesktopApi:
    """JS-to-Python bridge exposed as `window.pywebview.api`."""

    def __init__(self) -> None:
        self._window: webview.Window | None = None

    def bind_window(self, window: webview.Window) -> None:
        self._window = window

    def save_text_file(self, content: str, suggested_name: str = "regular text output.txt") -> dict:
        if self._window is None:
            return {"saved": False, "error": "Window not ready"}

        try:
            save_dialog = getattr(webview, "FileDialog", None)
            dialog_type = save_dialog.SAVE if save_dialog is not None else webview.SAVE_DIALOG
            result = self._window.create_file_dialog(
                dialog_type,
                save_filename=suggested_name,
                file_types=("Text Files (*.txt)", "All files (*.*)"),
            )
            if not result:
                return {"saved": False, "cancelled": True}

            target_path = result[0] if isinstance(result, (list, tuple)) else str(result)
            Path(target_path).write_text(content, encoding="utf-8")
            return {"saved": True, "path": target_path}
        except Exception as exc:  # pragma: no cover
            return {"saved": False, "error": str(exc)}


def apply_windows_dark_titlebar(title: str) -> None:
    """Enable native Windows 10/11 dark titlebar if available."""
    if sys.platform != "win32":
        return
    try:
        hwnd = ctypes.windll.user32.FindWindowW(None, title)
        if not hwnd:
            return
        value = ctypes.c_int(1)
        # DWMWA_USE_IMMERSIVE_DARK_MODE = 20 (Windows 11 / Win10 20H1+)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            hwnd, 20, ctypes.byref(value), ctypes.sizeof(value)
        )
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="启动正则文本生成器桌面端")
    parser.add_argument(
        "--dev",
        action="store_true",
        help="连接 Vite 开发服务器 (http://localhost:5173)",
    )
    parser.add_argument(
        "--url",
        type=str,
        default="http://localhost:5173",
        help="开发模式下自定义加载的 URL",
    )
    args = parser.parse_args()

    window_title = "正则文本生成器 · Regular Text Generator"
    api = DesktopApi()

    if args.dev:
        target = args.url
    else:
        index_html = get_base_dir() / "dist" / "index.html"
        if not index_html.exists():
            raise FileNotFoundError(
                f"未找到前端构建产物: {index_html}\n"
                "请先在项目根目录运行 `npm run build`，或使用 `--dev` 连接 Vite 开发服务器。"
            )
        target = index_html.as_uri()

    window = webview.create_window(
        title=window_title,
        url=target,
        width=1260,
        height=820,
        min_size=(980, 680),
        background_color="#070a13",
        js_api=api,
    )
    api.bind_window(window)

    def on_shown() -> None:
        apply_windows_dark_titlebar(window_title)

    window.events.shown += on_shown
    webview.start(gui="edgechromium", debug=args.dev)


if __name__ == "__main__":
    main()
