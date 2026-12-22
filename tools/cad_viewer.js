// tools/cad_viewer.py 가 3d/viewer.js 의 화면 코드 뒤에 붙여 묶는 부분: 파일 형식별 읽기
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import DxfParser from "dxf-parser";

const TYPES = ["step", "stp", "iges", "igs", "brep", "brp", "stl", "obj", "ply", "3mf", "glb", "dxf"];
const NATIVE = ["sldprt", "sldasm", "slddrw", "dwg", "ipt", "iam", "catpart", "catproduct", "prt", "asm", "x_t", "x_b", "3dm", "f3d"];
let occt = null, busy = false;

// 한글 윈도우에서 저장한 파일은 이름·글자가 CP949 인 경우가 많음
function decode(bytes) {
	try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
	catch { return new TextDecoder("euc-kr").decode(bytes); }
}

const grey = () => new THREE.MeshStandardMaterial({ color: 0x9aa6bd });

/* STEP · IGES · BREP */
async function readOcct(bytes, ext) {
	occt ||= await occtimportjs({
		wasmBinary: Uint8Array.from(atob(document.getElementById("wasm").textContent), c => c.charCodeAt(0))
	});
	const read = /^(step|stp)$/.test(ext) ? "ReadStepFile" : /^(iges|igs)$/.test(ext) ? "ReadIgesFile" : "ReadBrepFile";
	if (read === "ReadStepFile") bytes = new TextEncoder().encode(decode(bytes));
	const result = occt[read](bytes, {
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
			const material = grey();
			if (m.color) material.color.setRGB(...m.color, THREE.SRGBColorSpace);
			const mesh = new THREE.Mesh(geometry, material);
			mesh.userData.name = node.name || m.name;
			group.add(mesh);
		}
		node.children.forEach(walk);
	})(result.root);
	// BREP 에는 단위 정보가 없어 변환이 적용되지 않으므로 mm 로 봄
	if (read === "ReadBrepFile") group.scale.setScalar(0.001);
	return group;
}

/* STL · OBJ · PLY · 3MF : 단위 정보를 쓰지 않고 mm 로 봄 */
async function readMesh(buffer, ext, name) {
	let object;
	if (ext === "stl" || ext === "ply") {
		const geometry = new (ext === "stl" ? STLLoader : PLYLoader)().parse(buffer);
		if (ext === "ply" && !geometry.index) throw new Error("점만 있는 파일");
		if (!geometry.attributes.normal) geometry.computeVertexNormals();
		const mesh = new THREE.Mesh(geometry, grey());
		mesh.userData.name = name;
		object = new THREE.Group().add(mesh);
	} else if (ext === "obj") object = new OBJLoader().parse(decode(new Uint8Array(buffer)));
	else object = new ThreeMFLoader().parse(buffer);
	let count = 0;
	object.traverse(o => {
		if (!o.isMesh) return;
		count++;
		o.material = grey();
		o.userData.name ||= o.name;
	});
	if (!count) throw new Error("empty");
	const holder = new THREE.Group().add(object);
	object.scale.multiplyScalar(0.001);
	return holder.children.length === 1 && object.children.length === 1 && object.children[0].isMesh ? object : holder;
}

/* DXF (2D 도면) */
function parseDxf(bytes) {
	const text = decode(bytes);
	if (text.startsWith("AutoCAD Binary DXF")) throw new Error("binary dxf");
	return new DxfParser().parseSync(text);
}

function drawing(dxf) {
	const layers = dxf.tables?.layer?.layers || {};
	const fg = 0x222222;   // 2D 도면은 종이처럼 흰 바탕
	const paint = c => (c === undefined || c === 0 || c === 0xffffff) ? fg : c;
	const lines = new Map(), labels = [];
	let segments = 0;

	const clean = s => String(s ?? "")
		.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
		.replace(/\\P/g, "\n").replace(/\\[A-Za-z][^\\;{}]*;/g, "").replace(/\\[LlOoKk]/g, "").replace(/[{}]/g, "")
		.replace(/%%c/gi, "⌀").replace(/%%d/gi, "°").replace(/%%p/gi, "±").replace(/%%u/gi, "");

	function walk(entities, matrix, inherit, depth) {
		for (const e of entities || []) {
			const layer = layers[e.layer];
			if (e.visible === false || layer?.visible === false || layer?.frozen) continue;
			// 블록 안의 0 레이어 · BYBLOCK 객체는 삽입한 객체의 색을 따름
			const color = e.colorIndex === 0 || (e.color === undefined && e.layer === "0" && inherit !== undefined)
				? inherit : paint(e.color ?? layer?.color);
			let m = matrix;
			if (e.extrusionDirection?.z < 0 || e.extrusionDirectionZ < 0) m = matrix.clone().multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
			const V = p => new THREE.Vector3(p.x, p.y, 0).applyMatrix4(m);
			const add = points => {
				if (!lines.has(color)) lines.set(color, []);
				const out = lines.get(color);
				const v = points.map(V);
				for (let i = 1; i < v.length; i++) {
					out.push(v[i - 1].x, v[i - 1].y, v[i].x, v[i].y);
					if (++segments > 2e6) throw new Error("too big");
				}
			};
			const arc = (c, r, a0, a1) => {
				let sweep = a1 - a0;
				while (sweep <= 0) sweep += Math.PI * 2;
				const n = Math.max(4, Math.ceil(sweep / (Math.PI / 36)));
				add(Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos(a0 + sweep * i / n), y: c.y + r * Math.sin(a0 + sweep * i / n) })));
			};
			const label = (p, height, str, degrees, ax, ay) => {
				const s = clean(str);
				if (!s.trim() || !p) return;
				const a = THREE.MathUtils.degToRad(degrees || 0);
				const origin = V(p);
				const along = V({ x: p.x + Math.cos(a), y: p.y + Math.sin(a) }).sub(origin);
				labels.push({ origin, angle: Math.atan2(along.y, along.x), height: (height || 2.5) * along.length(), text: s, color, ax, ay });
			};

			if (e.type === "LINE") add(e.vertices);
			else if (e.type === "LWPOLYLINE" || e.type === "POLYLINE") {
				const v = e.vertices || [];
				if (!v.length) continue;
				const path = [v[0]];
				const count = e.shape ? v.length : v.length - 1;
				for (let i = 0; i < count; i++) {
					const a = v[i], b = v[(i + 1) % v.length];
					if (a.bulge) {   // 호 구간
						const theta = 4 * Math.atan(a.bulge), dx = b.x - a.x, dy = b.y - a.y;
						const k = 1 / (2 * Math.tan(theta / 2));
						const cx = (a.x + b.x) / 2 - dy * k, cy = (a.y + b.y) / 2 + dx * k;
						const r = Math.hypot(a.x - cx, a.y - cy), from = Math.atan2(a.y - cy, a.x - cx);
						const n = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 36)));
						for (let j = 1; j < n; j++) path.push({ x: cx + r * Math.cos(from + theta * j / n), y: cy + r * Math.sin(from + theta * j / n) });
					}
					path.push(b);
				}
				add(path);
			} else if (e.type === "CIRCLE") arc(e.center, e.radius, 0, Math.PI * 2);
			else if (e.type === "ARC") arc(e.center, e.radius, e.startAngle, e.endAngle);
			else if (e.type === "ELLIPSE") {
				const u = e.majorAxisEndPoint, k = e.axisRatio;
				let sweep = e.endAngle - e.startAngle;
				while (sweep <= 0) sweep += Math.PI * 2;
				add(Array.from({ length: 73 }, (_, i) => {
					const t = e.startAngle + sweep * i / 72, c = Math.cos(t), s = Math.sin(t) * k;
					return { x: e.center.x + u.x * c - u.y * s, y: e.center.y + u.y * c + u.x * s };
				}));
			} else if (e.type === "SPLINE") {
				const p = e.controlPoints, knots = e.knotValues, d = e.degreeOfSplineCurve;
				if (p?.length > d && knots?.length === p.length + d + 1) {
					const from = knots[d], to = knots[p.length], n = Math.min(1000, p.length * 12);
					add(Array.from({ length: n + 1 }, (_, i) => {   // de Boor
						const t = from + (to - from) * i / n;
						let s = d;
						while (s < p.length - 1 && t >= knots[s + 1]) s++;
						const q = Array.from({ length: d + 1 }, (_, j) => ({ x: p[s - d + j].x, y: p[s - d + j].y }));
						for (let r = 1; r <= d; r++) for (let j = d; j >= r; j--) {
							const low = knots[s - d + j], w = (t - low) / ((knots[s + j - r + 1] - low) || 1);
							q[j] = { x: (1 - w) * q[j - 1].x + w * q[j].x, y: (1 - w) * q[j - 1].y + w * q[j].y };
						}
						return q[d];
					}));
				} else if (e.fitPoints?.length > 2) {   // 통과점만 있는 곡선은 근사
					add(new THREE.CatmullRomCurve3(e.fitPoints.map(q => new THREE.Vector3(q.x, q.y, 0)), false, "centripetal").getPoints(e.fitPoints.length * 12));
				} else add(e.fitPoints || p || []);
			} else if (e.type === "SOLID" || e.type === "3DFACE") {
				const v = e.points || e.vertices || [];
				const q = e.type === "SOLID" && v.length === 4 ? [v[0], v[1], v[3], v[2]] : v;
				if (q.length) add([...q, q[0]]);
			} else if (e.type === "TEXT" || e.type === "ATTDEF") {
				const aligned = (e.halign || e.valign) && e.endPoint;
				label(aligned ? e.endPoint : e.startPoint, e.textHeight, e.text, e.rotation,
					[0, 0.5, 1, 0, 0.5][e.halign || 0] ?? 0, [0, 0, 0.5, 1][e.valign || 0]);
			} else if (e.type === "MTEXT") {
				const at = (e.attachmentPoint || 1) - 1;   // 1~9: 왼쪽 위부터 오른쪽 아래
				const degrees = e.directionVector ? THREE.MathUtils.radToDeg(Math.atan2(e.directionVector.y, e.directionVector.x)) : e.rotation;
				label(e.position, e.height, e.text, degrees, (at % 3) / 2, 1 - Math.floor(at / 3) / 2);
			} else if (e.type === "INSERT" || e.type === "DIMENSION") {
				const block = dxf.blocks?.[e.type === "INSERT" ? e.name : e.block];
				if (!block || depth > 8) continue;
				if (e.type === "DIMENSION") { walk(block.entities, matrix, color, depth + 1); continue; }
				const base = block.position || { x: 0, y: 0 };
				for (let r = 0; r < Math.min(e.rowCount || 1, 100); r++) for (let c = 0; c < Math.min(e.columnCount || 1, 100); c++) {
					const t = m.clone()
						.multiply(new THREE.Matrix4().makeTranslation(e.position.x, e.position.y, 0))
						.multiply(new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(e.rotation || 0)))
						.multiply(new THREE.Matrix4().makeTranslation(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0), 0))
						.multiply(new THREE.Matrix4().makeScale(e.xScale || 1, e.yScale || 1, 1))
						.multiply(new THREE.Matrix4().makeTranslation(-base.x, -base.y, 0));
					walk(block.entities, t, color, depth + 1);
				}
			}
		}
	}
	walk(dxf.entities, new THREE.Matrix4(), undefined, 0);
	if (!segments && !labels.length) throw new Error("empty");

	// 좌표가 큰 도면도 흔들리지 않게 원점 근처로 옮김
	const box = new THREE.Box2(), p = new THREE.Vector2();
	for (const a of lines.values()) for (let i = 0; i < a.length; i += 2) box.expandByPoint(p.set(a[i], a[i + 1]));
	for (const l of labels) box.expandByPoint(p.set(l.origin.x, l.origin.y));
	const c = box.getCenter(new THREE.Vector2()), size = box.getSize(new THREE.Vector2());
	const group = new THREE.Group();
	for (const [color, a] of lines) {
		const xyz = [];
		for (let i = 0; i < a.length; i += 2) xyz.push((a[i] - c.x) / 1000, (a[i + 1] - c.y) / 1000, 0);
		const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
		group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color })));
	}
	// 글자만 있어도 화면 범위가 잡히도록 도면 모서리에 보이지 않는 점을 둠
	const corners = new THREE.BufferGeometry().setFromPoints([-1, 1].map(s => new THREE.Vector3(s * size.x / 2000, s * size.y / 2000, 0)));
	group.add(new THREE.Points(corners, new THREE.PointsMaterial({ visible: false })));
	return { group, labels, c, size };
}

function textPlane(l, c) {
	const rows = l.text.split("\n"), px = 48, line = px * 1.5;
	const canvas = document.createElement("canvas");
	let g = canvas.getContext("2d");
	const font = `${px}px "Malgun Gothic", sans-serif`;
	g.font = font;
	canvas.width = Math.min(4096, Math.ceil(Math.max(...rows.map(r => g.measureText(r).width))) + 8);
	canvas.height = Math.ceil(line * rows.length);
	g = canvas.getContext("2d");
	g.font = font;
	g.fillStyle = "#" + l.color.toString(16).padStart(6, "0");
	rows.forEach((r, i) => g.fillText(r, 4, line * i + px * 1.1));
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	const unit = l.height / (px * 0.72) / 1000;   // 대문자 높이 = 도면의 글자 높이
	const w = canvas.width * unit, h = canvas.height * unit;
	const geometry = new THREE.PlaneGeometry(w, h).translate(w * (0.5 - l.ax), h * (0.5 - l.ay), 0);
	const plane = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
	plane.position.set((l.origin.x - c.x) / 1000, (l.origin.y - c.y) / 1000, 0);
	plane.rotation.z = l.angle;
	return plane;
}

/* 2D 도면은 회전을 끄고 끌기 = 이동 */
function mode(flat) {
	controls.enableRotate = !flat;
	controls.zoomToCursor = flat;
	controls.screenSpacePanning = true;
	controls.mouseButtons.LEFT = flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
	controls.touches.ONE = flat ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
	for (const el of $("#bar").children) el.hidden = el.classList.contains("flat") ? !flat : flat;
	view.style.background = flat ? "#fff" : "";
}

async function openFile(file) {
	if (!file || busy) return;
	const ext = file.name.split(".").pop().toLowerCase();
	if (!TYPES.includes(ext) && !(ext === "dwg" && readDwg)) {
		const msg = NATIVE.includes(ext)
			? `.${ext} 는 CAD 프로그램 전용 형식이라 열 수 없습니다. CAD 에서 3D 는 STEP, 2D 도면은 DXF 로 저장해 주세요.`
			: `.${ext} 형식은 지원하지 않습니다.`;
		if ($("#panel").hidden) alert(msg);
		else $("#msg").textContent = msg;
		return;
	}
	busy = true;
	disposeModel();
	$("#info").hidden = $("#bar").hidden = $("#printBtn").hidden = true;
	$("#panel").hidden = false;
	$("#title").textContent = "불러오는 중… (큰 파일은 오래 걸립니다)";
	$("#msg").textContent = "";
	await new Promise(r => setTimeout(r, 50));   // 안내 문구를 먼저 그림
	try {
		const buffer = await file.arrayBuffer();
		if (ext === "dxf" || ext === "dwg") {
			const bytes = new Uint8Array(buffer);
			const d = drawing(ext === "dwg" ? await readDwg(bytes) : parseDxf(bytes));
			mode(true);
			showModel(d.group);
			for (const l of d.labels.slice(0, 3000)) model.add(textPlane(l, d.c));
			$("#info").textContent = $("#info").dataset.base = `2D 도면 · 범위 ${d.size.x.toFixed(1)} × ${d.size.y.toFixed(1)} (도면 단위)`;
			setView("front");
		} else {
			mode(false);
			if (ext === "glb") await show(buffer);
			else showModel(["stl", "obj", "ply", "3mf"].includes(ext)
				? await readMesh(buffer, ext, file.name)
				: await readOcct(new Uint8Array(buffer), ext));
		}
		$("#name").textContent = file.name;
		$("#printBtn").hidden = false;
	} catch (e) {
		console.warn(e);
		occt = null;
		disposeModel();
		$("#info").hidden = $("#bar").hidden = true;
		$("#panel").hidden = false;
		$("#msg").textContent = "파일을 읽지 못했습니다. 손상되었거나 지원하지 않는 내용일 수 있습니다.";
		$("#name").textContent = "";
	}
	$("#title").textContent = "CAD 파일 열기";
	busy = false;
}

/* 인쇄 : 지금 보이는 화면을 큰 해상도로 다시 그려 종이 한 장에 담음 */
async function printView() {
	if (!model || busy || $("#printBtn").hidden) return;
	const flat = !controls.enableRotate, ratio = renderer.getPixelRatio();
	const big = Math.min(flat ? 4000 : 2200, renderer.capabilities.maxTextureSize) / Math.max(view.clientWidth, view.clientHeight);
	renderer.setPixelRatio(Math.max(1, big));
	draw();
	const canvas = document.createElement("canvas");
	canvas.width = renderer.domElement.width;
	canvas.height = renderer.domElement.height;
	const g = canvas.getContext("2d");
	g.drawImage(renderer.domElement, 0, 0);
	// 2D 선은 1픽셀이라 종이에서 흐리므로 조금 굵게 겹쳐 그림
	if (flat) for (const [x, y] of [[1, 0], [0, 1], [1, 1]]) g.drawImage(renderer.domElement, x, y);
	renderer.setPixelRatio(ratio);
	draw();
	if (flat && $("#mono").checked) {
		g.globalCompositeOperation = "source-in";
		g.fillRect(0, 0, canvas.width, canvas.height);
	}
	const image = $("#sheet img");
	image.src = canvas.toDataURL("image/png");
	await image.decode();
	const info = flat ? "" : " · " + $("#info").dataset.base;
	$("#sheet p").textContent = `${$("#name").textContent}${info} · 인쇄일 ${new Date().toLocaleDateString("ko-KR")}`;
	$("#pageStyle").textContent = `@page { size: ${canvas.width >= canvas.height ? "landscape" : "portrait"}; margin: 8mm; }`;
	print();
}
$("#printBtn").addEventListener("click", printView);
addEventListener("keydown", e => {
	if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") { e.preventDefault(); printView(); }
});

for (const input of document.querySelectorAll("input[type=file]"))
	input.addEventListener("change", e => { openFile(e.target.files[0]); e.target.value = ""; });
$("#openBtn").addEventListener("click", () => $("#again").click());
$("#fit").addEventListener("click", () => setView("front"));
$("#licenseBtn").addEventListener("click", () => $("#license").showModal());
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { e.preventDefault(); openFile(e.dataTransfer.files[0]); });
