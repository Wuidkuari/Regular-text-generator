"""
将本项目打包为成品网页单文件与独立 Windows EXE（PyInstaller + PyWebView）。

用法：
    npm run build:exe
或：
    npm run build
    python desktop/build_exe.py
"""

from __future__ import annotations

import math
import shutil
import subprocess
import sys
from pathlib import Path


def generate_app_icon(ico_path: Path) -> None:
    """Render a crisp 4x-supersampled multi-size .ico matching the web neon sine favicon."""
    from PIL import Image, ImageDraw, ImageFilter

    size = 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded dark obsidian square background + subtle slate border
    pad = 32
    radius = 230
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=(8, 11, 20, 255),
        outline=(35, 49, 77, 255),
        width=36,
    )

    # Exact neon gradient stops matching CurveCard & web favicon
    stops = [
        (0.00, (56, 232, 255)),
        (0.34, (99, 102, 241)),
        (0.68, (236, 72, 153)),
        (1.00, (244, 114, 182)),
    ]

    def sample_color(t: float) -> tuple[int, int, int]:
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1:
                k = 0.0 if t1 == t0 else (t - t0) / (t1 - t0)
                return (
                    int(round(c0[0] + (c1[0] - c0[0]) * k)),
                    int(round(c0[1] + (c1[1] - c0[1]) * k)),
                    int(round(c0[2] + (c1[2] - c0[2]) * k)),
                )
        return stops[-1][1]

    # Sample full-wave sine curve points
    x_start = 176.0
    x_end = size - 176.0
    y_mid = size * 0.5
    amp = 250.0
    steps = 220
    pts: list[tuple[float, float, float]] = []
    for i in range(steps + 1):
        t = i / steps
        x = x_start + (x_end - x_start) * t
        y = y_mid - math.sin(t * 2.0 * math.pi) * amp
        pts.append((x, y, t))

    # Soft bloom glow layer
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    for i in range(len(pts) - 1):
        x0, y0, t0 = pts[i]
        x1, y1, _ = pts[i + 1]
        r, g, b = sample_color(t0)
        gdraw.line([(x0, y0), (x1, y1)], fill=(r, g, b, 150), width=110)
    glow = glow.filter(ImageFilter.GaussianBlur(radius=38))
    img = Image.alpha_composite(img, glow)

    # Crisp neon main stroke
    draw = ImageDraw.Draw(img)
    stroke_r = 40
    for i in range(len(pts) - 1):
        x0, y0, t0 = pts[i]
        x1, y1, _ = pts[i + 1]
        r, g, b = sample_color(t0)
        draw.line([(x0, y0), (x1, y1)], fill=(r, g, b, 255), width=stroke_r * 2)
        draw.ellipse(
            [x0 - stroke_r, y0 - stroke_r, x0 + stroke_r, y0 + stroke_r],
            fill=(r, g, b, 255),
        )

    # Glowing cyan start & pink end dots
    dot_r = 56
    sx, sy, _ = pts[0]
    ex, ey, _ = pts[-1]
    draw.ellipse([sx - dot_r, sy - dot_r, sx + dot_r, sy + dot_r], fill=(56, 232, 255, 255))
    draw.ellipse([ex - dot_r, ey - dot_r, ex + dot_r, ey + dot_r], fill=(244, 114, 182, 255))

    ico_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(
        ico_path,
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


def main() -> None:
    project_root = Path(__file__).resolve().parent.parent
    dist_index = project_root / "dist" / "index.html"
    entry_script = project_root / "desktop" / "app.py"
    icon_path = project_root / "desktop" / "app.ico"
    output_dir = project_root / "release"
    tmp_dir = project_root / "build_exe_tmp"

    if not dist_index.exists():
        print("错误：未找到 dist/index.html，请先执行 `npm run build`。", file=sys.stderr)
        sys.exit(1)

    output_dir.mkdir(parents=True, exist_ok=True)

    # Export standalone web deliverable alongside EXE (English filenames for GitHub Release)
    web_release = output_dir / "Regular-Text-Generator.html"
    shutil.copy2(dist_index, web_release)
    print(f"已导出成品网页版：{web_release}")

    # Generate custom icon for the EXE
    generate_app_icon(icon_path)
    print(f"已生成应用图标：{icon_path}")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "Regular-Text-Generator",
        "--icon",
        str(icon_path),
        "--distpath",
        str(output_dir),
        "--workpath",
        str(tmp_dir),
        "--specpath",
        str(tmp_dir),
        "--add-data",
        f"{project_root / 'dist'};dist",
        "--collect-all",
        "webview",
        "--collect-all",
        "clr_loader",
        "--collect-all",
        "pythonnet",
        str(entry_script),
    ]

    print("正在打包 Windows EXE ...")
    subprocess.run(cmd, cwd=str(project_root), check=True)

    # Clean up temporary PyInstaller build artifacts
    if tmp_dir.exists():
        shutil.rmtree(tmp_dir, ignore_errors=True)

    exe_path = output_dir / "Regular-Text-Generator.exe"
    print(f"打包完成！成品 EXE：{exe_path}")


if __name__ == "__main__":
    main()
