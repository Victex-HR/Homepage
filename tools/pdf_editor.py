#!/usr/bin/env python3
"""PDF 를 합치고 지우고 편집하는 단일 HTML 을 만듦 (인터넷·서버 없이 더블클릭으로 실행).

    npm i --no-save pdf-lib@1.17.1 pdfjs-dist@4.10.38 esbuild
    python3 tools/pdf_editor.py 결과.html
"""
import base64
import html
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if len(sys.argv) != 2:
    sys.exit(__doc__)
out = sys.argv[1]
read = lambda p: open(p, encoding="utf-8").read()
b64dir = lambda d, keep: {n: base64.b64encode(open(os.path.join(d, n), "rb").read()).decode()
                          for n in sorted(os.listdir(d)) if keep(n)}

r = subprocess.run(
    [os.path.join("node_modules", ".bin", "esbuild"), "--bundle", "--minify", "--format=iife", "--loader=js",
     "--platform=browser", "--define:import.meta.url=location.href"],
    input=read(os.path.join(ROOT, "tools", "pdf_editor.js")), capture_output=True, text=True, encoding="utf-8",
    env={**os.environ, "NODE_PATH": os.path.abspath("node_modules")})
if r.returncode:
    sys.exit(r.stderr[-3000:])

# 글꼴을 품지 않은 PDF(한글 포함)를 그리기 위한 문자표·기본 글꼴
assets = {"cmaps": b64dir("node_modules/pdfjs-dist/cmaps", lambda n: n.endswith(".bcmap")),
          "fonts": b64dir("node_modules/pdfjs-dist/standard_fonts", lambda n: not n.startswith("LICENSE"))}

notice = """이 프로그램은 아래 오픈소스를 사용합니다.

- pdf-lib 1.17.1 (MIT) https://github.com/Hopding/pdf-lib
- PDF.js (pdfjs-dist) 4.10.38 (Apache-2.0) https://github.com/mozilla/pdf.js
"""
for name, path in [("pdf-lib", "pdf-lib/LICENSE.md"), ("PDF.js", "pdfjs-dist/LICENSE"),
                   ("Foxit 글꼴", "pdfjs-dist/standard_fonts/LICENSE_FOXIT"),
                   ("Liberation 글꼴", "pdfjs-dist/standard_fonts/LICENSE_LIBERATION")]:
    notice += f"\n\n===== {name} =====\n\n" + read(os.path.join("node_modules", path))

safe = lambda s: s.replace("</script", "<\\/script")
page = read(os.path.join(ROOT, "tools", "pdf_editor.html"))
page = page.replace("<!--NOTICE-->", html.escape(notice))
page = page.replace("<!--SCRIPTS-->", f'<script type="application/json" id="assets">{json.dumps(assets)}</script>\n'
                                      f"<script>{safe(r.stdout)}</script>")
open(out, "w", encoding="utf-8").write(page)
print("완료:", out, os.path.getsize(out), "bytes")
