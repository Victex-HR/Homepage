#!/usr/bin/env python3
"""CAD 파일을 골라 바로 보는 단일 HTML 을 만듦 (인터넷·서버 없이 더블클릭으로 실행).

    npm i --no-save three@0.169.0 esbuild occt-import-js@0.0.23 dxf-parser@1.1.2
    python3 tools/cad_viewer.py 결과.html

DWG 까지 열려면 (LibreDWG, GPL-3.0 — 밖으로 배포하면 전체를 GPL 조건으로 소스와 함께 제공해야 함)
    npm i --no-save @mlightcad/libredwg-web@0.9.16   (위 패키지와 한 번에 설치)
    python3 tools/cad_viewer.py --dwg 결과.html

3D: STEP, IGES, BREP, STL, OBJ, PLY, 3MF, GLB / 2D: DXF (--dwg: DWG). 결과 파일에 설계 자료는 들어 있지 않습니다.
"""
import base64
import html
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

args = sys.argv[1:]
dwg = "--dwg" in args
args = [a for a in args if a != "--dwg"]
if len(args) != 1:
    sys.exit(__doc__)
out = args[0]
read = lambda p: open(os.path.join(ROOT, p), encoding="utf-8").read()
pkg = lambda p: open(os.path.join("node_modules", p), encoding="utf-8").read()

js = read("3d/viewer.js").split("/* ---------- 로그인·불러오기")[0].replace("const CFG = window.VIEWER_CONFIG;\n", "")
js += read("tools/cad_viewer.js")
js = (f'import {{ readDwg }} from "{ROOT}/tools/dwg_reader.js";\n' if dwg else "const readDwg = null;\n") + js
bundle = subprocess.run(
    [os.path.join("node_modules", ".bin", "esbuild"), "--bundle", "--minify", "--format=iife", "--loader=js",
     "--define:import.meta.url=location.href", "--platform=browser",
     "--external:module", "--external:fs", "--external:path", "--external:url", "--external:node:*"],
    input=js, capture_output=True, text=True, encoding="utf-8", check=False,
    env={**os.environ, "NODE_PATH": os.path.abspath("node_modules")})
if bundle.returncode: sys.exit(bundle.stderr[-3000:])
bundle = bundle.stdout

notice = """이 뷰어는 아래 오픈소스를 사용합니다. 각 라이브러리는 해당 라이선스를 따르며, 교체·수정해서 다시 만들 수 있습니다.

- three.js 0.169.0 (MIT) https://github.com/mrdoob/three.js
- fflate (MIT) https://github.com/101arrowz/fflate
- dxf-parser 1.1.2 (MIT) https://github.com/gdsestimating/dxf-parser
- occt-import-js 0.0.23 (LGPL-2.1) 소스: https://github.com/kovacsv/occt-import-js
- Open CASCADE Technology (LGPL-2.1 + Open CASCADE 예외) 소스: https://dev.opencascade.org
"""
licenses = [("three.js", "three/LICENSE"), ("dxf-parser", "dxf-parser/LICENSE"),
            ("occt-import-js", "occt-import-js/dist/license.occt-import-js.txt"),
            ("Open CASCADE Technology", "occt-import-js/dist/license.occt.txt")]
if dwg:
    notice = notice.replace("각 라이브러리는", "DWG 읽기(GPL-3.0)가 들어 있으므로 이 HTML 을 배포할 때는 전체를 GPL-3.0 으로 소스와 함께 제공해야 합니다.\n각 라이브러리는")
    notice += ("- LibreDWG / libredwg-web 0.9.16 (GPL-3.0) 소스: https://github.com/mlightcad/libredwg-web\n"
               "- 뷰어 화면 코드 소스: https://github.com/victex-hr/homepage (3d/, tools/)\n")
    gpl = open(os.path.join(ROOT, "tools", "GPL-3.0.txt"), encoding="utf-8").read()
    licenses.append(("LibreDWG", None))
notice += "".join(f"\n\n===== {n} =====\n\n{pkg(p) if p else gpl}" for n, p in licenses)

page = read("3d/index.html")
page = page.replace("VICTEX 3D 도면 보기", "VICTEX CAD 뷰어")
page = re.sub(r'<script type="importmap">.*?</script>\n', "", page, flags=re.S)
page = re.sub(r'<select id="models".*?</button>\n',
              '<span id="name"></span>\n\t<button type="button" id="openBtn">파일 열기</button>\n'
              '\t<button type="button" id="printBtn" hidden>인쇄</button>\n'
              '\t<button type="button" id="licenseBtn">라이선스</button>\n'
              '\t<input type="file" id="again" hidden>\n', page, flags=re.S)
page = page.replace("불러오는 중…", "CAD 파일 열기")
page = re.sub(r'\t\t<form id="login".*?<p id="msg" role="status"></p>\n',
              '\t\t<p>파일을 고르거나 화면에 끌어다 놓으세요. 파일은 이 컴퓨터 밖으로 나가지 않습니다.</p>\n'
              '\t\t<p>3D: STEP · IGES · BREP · STL · OBJ · PLY · 3MF · GLB<br>2D: DXF</p>\n'
              '\t\t<input type="file">\n\t\t<p id="msg" role="status"></p>\n', page, flags=re.S)
if dwg:
    page = page.replace("2D: DXF", "2D: DWG · DXF")
    scripts_dwg = base64.b64encode(open("node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm", "rb").read()).decode()
page = page.replace('<button type="button" id="showAll">모두 보기</button>\n',
                    '<button type="button" id="showAll">모두 보기</button>\n\t<button type="button" id="fit" class="flat" hidden>전체 보기</button>\n\t<label class="flat" hidden><input type="checkbox" id="mono" checked>흑백 인쇄</label>\n')

# 인쇄할 때는 화면 대신 인쇄용 한 장(#sheet)만 보임
page = page.replace("</style>\n", """	#sheet { display: none; }
	@media print {
		:root, body { display: block; height: auto; margin: 0; background: #fff; color: #000; color-scheme: light; }
		body > :not(#sheet) { display: none !important; }
		#sheet { display: flex; flex-direction: column; height: 100vh; overflow: hidden; break-inside: avoid; }
		#sheet img { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
		#sheet p { margin: 0; font-size: 10pt; }
	}
</style>
<style id="pageStyle"></style>
""", 1)
page = page.replace("</body>", '<div id="sheet"><img alt=""><p></p></div>\n</body>')

safe = lambda s: s.replace("</script", "<\\/script")
wasm = base64.b64encode(open("node_modules/occt-import-js/dist/occt-import-js.wasm", "rb").read()).decode()
scripts = ('<dialog id="license" style="width:min(720px,92vw);max-height:80vh"><form method="dialog"><button>닫기</button></form>'
           f'<pre style="white-space:pre-wrap;font-size:12px">{html.escape(notice)}</pre></dialog>\n'
           f'<script type="application/octet-stream" id="wasm">{wasm}</script>\n'
           + (f'<script type="application/octet-stream" id="dwgwasm">{scripts_dwg}</script>\n' if dwg else "")
           +            f"<script>{safe(pkg('occt-import-js/dist/occt-import-js.js'))}</script>\n<script>{safe(bundle)}</script>\n")
page = re.sub(r'<script src="config.js">.*?viewer.js"></script>\n', lambda m: scripts, page, flags=re.S)
open(out, "w", encoding="utf-8").write(page)
print("완료:", out, os.path.getsize(out), "bytes")
