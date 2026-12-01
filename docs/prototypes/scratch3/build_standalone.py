#!/usr/bin/env python3
"""把 source.html + styles.css + app.js + assets/ 打包成单文件原型。

用法：python3 build_standalone.py
产物：index.html（可直接双击，图片全部内嵌）
"""
from __future__ import annotations

import base64
import mimetypes
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MIME = {
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
}


def data_uri(path: Path) -> str:
    mime = MIME.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode('ascii')}"


def main() -> None:
    html = (ROOT / 'source.html').read_text(encoding='utf-8')
    css = (ROOT / 'styles.css').read_text(encoding='utf-8')
    js = (ROOT / 'app.js').read_text(encoding='utf-8')
    shapes = (ROOT / 'shapes.js').read_text(encoding='utf-8')

    html = html.replace('<link rel="stylesheet" href="styles.css">', f'<style>\n{css}\n</style>')
    html = html.replace('<script src="app.js"></script>', f'<script>\n{js}\n</script>')
    html = html.replace('<script src="shapes.js"></script>', f'<script>\n{shapes}\n</script>')

    def embed(match: re.Match[str]) -> str:
        name = match.group(1)
        return f'src="{data_uri(ROOT / "assets" / name)}"'

    html = re.sub(r'src="assets/([^"]+)"', embed, html)
    (ROOT / 'index.html').write_text(html, encoding='utf-8')
    print(f'index.html: {len(html) / 1024 / 1024:.2f} MB')


if __name__ == '__main__':
    main()
