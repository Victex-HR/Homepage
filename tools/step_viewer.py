#!/usr/bin/env python3
"""STEP 파일을 골라 바로 보는 단일 HTML 을 만듦 (인터넷·서버 없이 더블클릭으로 실행).

    npm i --no-save three@0.169.0 esbuild occt-import-js@0.0.23
    python3 tools/step_viewer.py 결과.html

STEP 해석에는 occt-import-js (Open CASCADE, LGPL-2.1)를 씁니다. 결과 파일에 설계 자료는 들어 있지 않습니다.
"""
import base64
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

if len(sys.argv) != 2:
    sys.exit(__doc__)
out = sys.argv[1]
read = lambda p: open(os.path.join(ROOT, p), encoding="utf-8").read()

js = read("3d/viewer.js").split("/* ---------- 로그인·불러오기")[0].replace("const CFG = window.VIEWER_CONFIG;\n", "")
js += r"""
let occt = null, busy = false;

// 한글 윈도우에서 저장한 STEP 은 이름이 CP949 라서 UTF-8 로 바꿔 넘김
function toUtf8(bytes) {
	try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return bytes; }
	catch { return new TextEncoder().encode(new TextDecoder("euc-kr").decode(bytes)); }
}

async function readStep(bytes) {
	occt ||= await occtimportjs({
		wasmBinary: Uint8Array.from(atob(document.getElementById("wasm").textContent), c => c.charCodeAt(0))
	});
	const result = occt.ReadStepFile(toUtf8(bytes), {
		linearUnit: "meter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.0005, angularDeflection: 0.5
	});
	if (!result.success || !result.meshes.length) throw new Error("empty");
	const group = new THREE.Group();
	(function walk(node) {
		for (const i of node.meshes) {
			const m = result.meshes[i];
			const geometry = new THREE.BufferGeometry();
			geometry.setAttribute("position", new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
			if (m.attributes.normal) geometry.setAttribute("normal", new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
			geometry.setIndex(m.index.array);
			if (!m.attributes.normal) geometry.computeVertexNormals();
			const material = new THREE.MeshStandardMaterial();
			if (m.color) material.color.setRGB(...m.color, THREE.SRGBColorSpace);
			else material.color.set(0x9aa6bd);
			const mesh = new THREE.Mesh(geometry, material);
			mesh.userData.name = node.name || m.name;
			group.add(mesh);
		}
		node.children.forEach(walk);
	})(result.root);
	return group;
}

async function open_(file) {
	if (!file || busy) return;
	busy = true;
	disposeModel();
	$("#info").hidden = $("#bar").hidden = true;
	$("#panel").hidden = false;
	$("#title").textContent = "불러오는 중… (큰 파일은 오래 걸립니다)";
	$("#msg").textContent = "";
	await new Promise(r => setTimeout(r, 50));   // 안내 문구를 먼저 그림
	try {
		if (/\.glb$/i.test(file.name)) await show(await file.arrayBuffer());
		else showModel(await readStep(new Uint8Array(await file.arrayBuffer())));
		$("#name").textContent = file.name;
	} catch (e) {
		console.error(e);
		occt = null;
		$("#panel").hidden = false;
		$("#msg").textContent = "파일을 읽지 못했습니다. STEP(.step, .stp) 파일인지 확인해 주세요.";
		$("#name").textContent = "";
	}
	$("#title").textContent = "STEP 파일 열기";
	busy = false;
}

for (const input of document.querySelectorAll("input[type=file]"))
	input.addEventListener("change", e => { open_(e.target.files[0]); e.target.value = ""; });
$("#openBtn").addEventListener("click", () => $("#again").click());
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); open_(e.dataTransfer.files[0]); });
"""
bundle = subprocess.run(
    [os.path.join("node_modules", ".bin", "esbuild"), "--bundle", "--minify", "--format=iife", "--loader=js"],
    input=js, capture_output=True, text=True, encoding="utf-8", check=True,
    env={**os.environ, "NODE_PATH": os.path.abspath("node_modules")}).stdout

page = read("3d/index.html")
page = re.sub(r'<script type="importmap">.*?</script>\n', "", page, flags=re.S)
page = re.sub(r'<select id="models".*?</button>\n',
              '<span id="name"></span>\n\t<button type="button" id="openBtn">파일 열기</button>\n'
              '\t<input type="file" id="again" accept=".step,.stp,.glb" hidden>\n', page, flags=re.S)
page = page.replace("불러오는 중…", "STEP 파일 열기")
page = re.sub(r'\t\t<form id="login".*?<p id="msg" role="status"></p>\n',
              '\t\t<p>STEP 파일을 고르거나 화면에 끌어다 놓으세요. 파일은 이 컴퓨터 밖으로 나가지 않습니다.</p>\n'
              '\t\t<input type="file" accept=".step,.stp,.glb">\n\t\t<p id="msg" role="status"></p>\n', page, flags=re.S)

safe = lambda s: s.replace("</script", "<\\/script")
occt_js = open("node_modules/occt-import-js/dist/occt-import-js.js", encoding="utf-8").read()
wasm = base64.b64encode(open("node_modules/occt-import-js/dist/occt-import-js.wasm", "rb").read()).decode()
scripts = (f'<script type="application/octet-stream" id="wasm">{wasm}</script>\n'
           f"<script>{safe(occt_js)}</script>\n<script>{safe(bundle)}</script>\n")
page = re.sub(r'<script src="config.js">.*?viewer.js"></script>\n', lambda m: scripts, page, flags=re.S)
open(out, "w", encoding="utf-8").write(page)
print("완료:", out, os.path.getsize(out), "bytes")
