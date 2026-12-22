#!/usr/bin/env python3
"""인터넷·서버 없이 더블클릭으로 여는 3D 보기 HTML 한 개를 만듦.

    npm i --no-save three@0.169.0 esbuild
    python3 tools/offline.py ab300-laser.glb "AB300 레이저 어셈블리" 결과.html

결과 파일에는 3D 모델이 들어 있으므로 저장소에 커밋하지 마세요.
"""
import base64
import html
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if len(sys.argv) != 4:
    sys.exit(__doc__)
glb, title, out = sys.argv[1:]
read = lambda p: open(os.path.join(ROOT, p), encoding="utf-8").read()

# 화면 코드는 3d/ 것을 그대로 쓰고, 로그인 부분만 파일에 담은 모델 불러오기로 바꿈
js = read("3d/viewer.js").split("/* ---------- 로그인·불러오기")[0].replace("const CFG = window.VIEWER_CONFIG;\n", "")
js += """
const raw = atob(document.getElementById("model").textContent);
show(Uint8Array.from(raw, c => c.charCodeAt(0)).buffer)
	.catch(() => document.getElementById("title").textContent = "모델을 열 수 없습니다");
"""
bundle = subprocess.run(
    [os.path.join("node_modules", ".bin", "esbuild"), "--bundle", "--minify", "--format=iife", "--loader=js"],
    input=js, capture_output=True, text=True, encoding="utf-8", check=True,
    env={**os.environ, "NODE_PATH": os.path.abspath("node_modules")}).stdout

page = read("3d/index.html")
page = re.sub(r'<script type="importmap">.*?</script>\n', "", page, flags=re.S)
page = re.sub(r'<select id="models".*?</button>\n', f"<span>{html.escape(title)}</span>\n", page, flags=re.S)
page = re.sub(r'\t\t<form id="login".*?<p id="msg" role="status"></p>\n', "", page, flags=re.S)
data = base64.b64encode(open(glb, "rb").read()).decode()
scripts = (f'<script type="application/octet-stream" id="model">{data}</script>\n'
           f"<script>{bundle.replace('</script', '<' + chr(92) + '/script')}</script>\n")
page = re.sub(r'<script src="config.js">.*?viewer.js"></script>\n', lambda m: scripts, page, flags=re.S)
open(out, "w", encoding="utf-8").write(page)
print("완료:", out, os.path.getsize(out), "bytes")
